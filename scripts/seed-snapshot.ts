// Freeze what one seed uploads. Each invocation validates the data directory, then creates its own
// private child `<parent>/run-XXXXXX` and copies into it: every data family from one consistent read
// taken under the family's lock (index once, members once, release-checked on exactly those bytes;
// members the index does not name are left out), plus every other snapshot. The child is checked
// again on disk (release level and the required list) and carries an ownership marker. Two seeds
// therefore never share files, and a rebuild cannot swap or prune a family mid-read.
//
//   pnpm --silent seed-snapshot <dataDir> <parentDir> [--require a.json,b.json]
//       prints ONLY the child's path (repo-relative, forward slashes) on stdout; logs go to stderr.
//   pnpm --silent seed-snapshot --remove <parentDir> <childDir>
//       deletes the child after a successful upload, only if it is a direct `run-` child of the
//       parent carrying this tool's marker.
//
// Nothing outside the child it creates is ever deleted or overwritten. On its own failure it removes
// only the partial child of this run. The parent must lie inside the repository (the container and
// the host see it at the same relative path) and must not overlap the data directory.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DATA_FAMILIES } from './check-data'
import { acquireLock, diskReader, onceReader } from './data-family'
import type { FamilyLayout } from './data-family'

/** The families a snapshot freezes and verifies (tests substitute a policy-free layout). */
export type Families = Readonly<Record<string, FamilyLayout>>

/** The ownership marker in every child (a dotfile without `.json`, so never uploaded). */
export const SEED_MARKER = '.seed-snapshot'
const MARKER_TEXT = 'cartodex seed-snapshot run\n'
const CHILD = /^run-[A-Za-z0-9]{6}$/

const inside = (child: string, parent: string): boolean => {
  const r = relative(parent, child)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** Problems with the data directory, before anything is created. Returns the frozen bytes. */
function freeze(dataDir: string, required: readonly string[], families: Families): { files: Map<string, Uint8Array>; problems: string[] } {
  const problems: string[] = []
  if (!existsSync(dataDir) || !statSync(dataDir).isDirectory()) return { files: new Map(), problems: [`data directory ${dataDir} does not exist`] }
  const listing = readdirSync(dataDir).filter((f) => f.endsWith('.json') && !f.startsWith('.'))
  const files = new Map<string, Uint8Array>()
  const familyFiles = new Set<string>()
  for (const [id, layout] of Object.entries(families)) {
    for (const f of listing) if (f === layout.index || layout.isMember(f)) familyFiles.add(f)
    let release: () => void
    try {
      release = acquireLock(dataDir, layout)
    } catch (e) {
      problems.push(`${id}: ${(e as Error).message}`)
      continue
    }
    try {
      const read = onceReader(diskReader(dataDir))
      const p = layout.release(read)
      if (p.length) {
        problems.push(...p.map((x) => `${id}: ${x}`))
        continue
      }
      const index = read(layout.index)!
      for (const m of layout.members(index)) files.set(m, read(m)!)
      files.set(layout.index, index)
    } finally {
      release()
    }
  }
  for (const f of listing) {
    if (familyFiles.has(f)) continue
    const bytes = new Uint8Array(readFileSync(resolve(dataDir, f)))
    // Not a family, so no fingerprint: at least refuse a file that is not whole JSON (a writer
    // that does not write atomically, or a truncated copy).
    try {
      JSON.parse(new TextDecoder().decode(bytes))
    } catch (e) {
      problems.push(`${f} is not valid JSON (${(e as Error).message})`)
      continue
    }
    files.set(f, bytes)
  }
  for (const r of required) if (!files.has(r)) problems.push(`required snapshot ${r} is not in ${dataDir}`)
  return { files, problems }
}

/** Problems with a written child on disk: every family at release level, every required file. */
function verifyChild(child: string, required: readonly string[], families: Families): string[] {
  const problems: string[] = []
  for (const [id, layout] of Object.entries(families)) problems.push(...layout.release(diskReader(child)).map((x) => `${id}: ${x}`))
  for (const r of required) if (!existsSync(resolve(child, r))) problems.push(`required snapshot ${r} is missing from ${child}`)
  return problems
}

export interface SnapshotResult {
  /** the child created (absent when validation failed) */
  child?: string
  files: string[]
  problems: string[]
}

export function seedSnapshot(
  dataDir: string,
  parentDir: string,
  required: readonly string[] = [],
  root = process.cwd(),
  families: Families = DATA_FAMILIES,
): SnapshotResult {
  const data = resolve(dataDir)
  const parent = resolve(parentDir)
  if (!inside(parent, resolve(root)) || parent === resolve(root)) return { files: [], problems: [`seed directory ${parent} must be a directory inside ${resolve(root)}`] }
  if (inside(parent, data) || inside(data, parent)) return { files: [], problems: [`seed directory ${parent} and data directory ${data} overlap`] }
  const { files, problems } = freeze(data, required, families)
  if (problems.length) return { files: [], problems } // nothing created

  mkdirSync(parent, { recursive: true })
  const child = mkdtempSync(resolve(parent, 'run-'))
  try {
    writeFileSync(resolve(child, SEED_MARKER), MARKER_TEXT)
    for (const [f, bytes] of files) writeFileSync(resolve(child, f), bytes)
    const after = verifyChild(child, required, families)
    if (after.length) throw new Error(after.slice(0, 5).join('; '))
  } catch (e) {
    rmSync(child, { recursive: true, force: true }) // ours, created in this run
    return { files: [], problems: [`snapshot ${child} failed verification and was removed: ${(e as Error).message}`] }
  }
  return { child, files: [...files.keys()], problems: [] }
}

/** Why `childDir` is not a snapshot child this tool made under `parentDir`, or undefined. */
export function removalRefusal(parentDir: string, childDir: string): string | undefined {
  const parent = resolve(parentDir)
  const child = resolve(childDir)
  if (dirname(child) !== parent) return `${child} is not a direct child of ${parent}`
  if (!CHILD.test(basename(child))) return `${basename(child)} is not a run-XXXXXX snapshot name`
  const marker = resolve(child, SEED_MARKER)
  if (!existsSync(marker) || readFileSync(marker, 'utf8') !== MARKER_TEXT) return `${child} carries no seed-snapshot marker`
  return undefined
}

export function removeSnapshot(parentDir: string, childDir: string): void {
  const why = removalRefusal(parentDir, childDir)
  if (why) throw new Error(`seed-snapshot: refusing to remove: ${why}`)
  rmSync(resolve(childDir), { recursive: true, force: true })
}

const repoRelative = (path: string): string => relative(process.cwd(), path).split(sep).join('/')

function main(): void {
  const args = process.argv.slice(2)
  try {
    if (args[0] === '--remove') {
      const [, parent, child] = args
      if (!parent || !child) throw new Error('usage: seed-snapshot --remove <parentDir> <childDir>')
      removeSnapshot(parent, child)
      console.error(`seed-snapshot: removed ${child}`)
      return
    }
    const r = args.indexOf('--require')
    const required = r >= 0 ? (args[r + 1] ?? '').split(',').filter(Boolean) : []
    const [dataDir, parent] = args.filter((_, i) => r < 0 || (i !== r && i !== r + 1))
    if (!dataDir || !parent) throw new Error('usage: seed-snapshot <dataDir> <parentDir> [--require a.json,b.json]')
    const result = seedSnapshot(dataDir, parent, required)
    if (!result.child) {
      console.error('seed-snapshot: refused; nothing created:')
      for (const p of result.problems.slice(0, 20)) console.error(`  - ${p}`)
      process.exit(1)
    }
    console.error(`seed-snapshot: ${result.files.length} files frozen and verified in ${repoRelative(result.child)}`)
    process.stdout.write(`${repoRelative(result.child)}\n`)
  } catch (e) {
    console.error((e as Error).message)
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
