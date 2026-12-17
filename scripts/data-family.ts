// A data FAMILY is one stable index file plus the immutable member files it names (the historical
// polities: `polities-index.json` and its interval chunks). Members carry a content fingerprint in
// their flat file name, so a published member never changes and a reader holding an older index
// still finds its members while a new generation is written.
//
// `writeFamily` replaces a family in a directory without ever leaving it unresolvable:
//   1. validate the staged family in memory (nothing is written if it fails);
//   2. take the family's lock, `.<index>.lock` (exclusive create; see below);
//   3. write the members (temp file + rename; a member already present with the same bytes is kept);
//   4. re-validate against what is now on disk;
//   5. write the index being replaced to `.<index>.pending`;
//   6. replace the index LAST, atomically (temp file + rename);
//   7. promote pending to `.<index>.previous` (never overwritten before the swap succeeded);
//   8. delete members named by none of: the new index, the previous generation, the index replaced
//      in this run; so a reader that cached the replaced index keeps resolving until the generation
//      after;
//   9. release the lock.
// Any failure before step 6 removes the members this run added that neither the live index nor the
// previous generation names, so both still resolve. A crash between 5 and 7 is finished by the next
// writer under the lock (recover()).
//
// The lock serializes writers of one family in one directory. A second writer fails at once with a
// message naming the lock file and its holder (it never waits: a writer started from inside another
// would deadlock). A lock left by a crashed run is STALE: no build is running, yet the file stays.
// It is never removed automatically (a slow writer would look the same); delete it by hand after
// checking no build is running. The lock and the pending/previous records are dotfiles without a
// `.json` suffix, so neither is served, listed in the weight report, uploaded by the Makefile, nor
// copied by the seed snapshot.

import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { hostname } from 'node:os'
import { resolve } from 'node:path'

export interface StagedFile {
  file: string
  bytes: Uint8Array
}

export interface StagedFamily {
  index: StagedFile
  members: readonly StagedFile[]
}

/** Reads a file of the family by name; undefined when absent. */
export type FamilyReader = (file: string) => Uint8Array | undefined

/** What a family looks like on disk and how to check it. */
export interface FamilyLayout {
  /** the stable index file name */
  index: string
  /** whether a file name is a member of this family (the index itself is not) */
  isMember: (file: string) => boolean
  /** the member files an index names (throws on an unreadable index) */
  members: (indexBytes: Uint8Array) => string[]
  /** every structural problem with the family as `read` sees it; empty when complete and intact */
  check: (read: FamilyReader) => string[]
  /** structure plus the producer's release policy; empty only for a family fit to ship */
  release: (read: FamilyReader) => string[]
}

const FINGERPRINT_HEX = 16

/** `<prefix>-<first 16 hex of SHA-256>.json`: the flat, immutable name of a member. */
export function fingerprintedName(prefix: string, bytes: Uint8Array): string {
  return `${prefix}-${createHash('sha256').update(bytes).digest('hex').slice(0, FINGERPRINT_HEX)}.json`
}

/** Pattern of a fingerprinted member name of `prefix`. */
export const fingerprintPattern = (prefix: string): RegExp => new RegExp(`^${prefix}-([0-9a-f]{${FINGERPRINT_HEX}})\\.json$`)

/** Why `bytes` cannot be the member `file`, or undefined when its fingerprint matches. */
export function fingerprintMismatch(prefix: string, file: string, bytes: Uint8Array): string | undefined {
  const m = fingerprintPattern(prefix).exec(file)
  if (!m) return `${file}: not a fingerprinted ${prefix} member name`
  const sha = createHash('sha256').update(bytes).digest('hex')
  return sha.startsWith(m[1]!) ? undefined : `${file}: content SHA-256 ${sha.slice(0, FINGERPRINT_HEX)}… does not match its name`
}

export const diskReader = (dir: string): FamilyReader => (file) => {
  const path = resolve(dir, file)
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined
}

/** A reader that reads each file at most once and serves the same bytes thereafter, so a check
 *  and whatever follows it see one consistent view even if the directory changes underneath. */
export function onceReader(read: FamilyReader): FamilyReader & { seen: Map<string, Uint8Array | undefined> } {
  const seen = new Map<string, Uint8Array | undefined>()
  const r = (file: string): Uint8Array | undefined => {
    if (!seen.has(file)) seen.set(file, read(file))
    return seen.get(file)
  }
  return Object.assign(r, { seen })
}

export const stagedReader = (staged: StagedFamily): FamilyReader => {
  const files = new Map([staged.index, ...staged.members].map((f) => [f.file, f.bytes]))
  return (file) => files.get(file)
}

/** The family's lock and previous-generation record (non-served dotfiles). */
export const lockFile = (layout: Pick<FamilyLayout, 'index'>): string => `.${layout.index}.lock`
export const previousFile = (layout: Pick<FamilyLayout, 'index'>): string => `.${layout.index}.previous`
export const pendingFile = (layout: Pick<FamilyLayout, 'index'>): string => `.${layout.index}.pending`

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.compare(a, b) === 0

/** Write a file by temp + rename, so a reader never sees it half written. */
function atomicWrite(dir: string, file: string, bytes: Uint8Array): void {
  const tmp = resolve(dir, `.${file}.tmp-${process.pid}`)
  try {
    writeFileSync(tmp, bytes)
    renameSync(tmp, resolve(dir, file))
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

/** Take the family's lock or fail at once; returns the release. Writers and the seed snapshot take
 *  it, so a snapshot never reads a family mid-swap or mid-prune. */
export function acquireLock(dir: string, layout: Pick<FamilyLayout, 'index'>): () => void {
  const path = resolve(dir, lockFile(layout))
  let fd: number
  try {
    fd = openSync(path, 'wx')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    let holder = 'unknown holder'
    try {
      holder = readFileSync(path, 'utf8').trim() || holder
    } catch {
      // released between the two calls: still report the conflict
    }
    throw new Error(
      `family ${layout.index}: another write holds ${path} (${holder}). If no build is running, the lock is stale: delete that file and run again.`,
      { cause: e },
    )
  }
  try {
    writeSync(fd, `pid ${process.pid} on ${hostname()} since ${new Date().toISOString()}\n`)
  } finally {
    closeSync(fd)
  }
  return () => rmSync(path, { force: true })
}

const membersOf = (layout: FamilyLayout, bytes: Uint8Array | undefined): string[] => {
  if (!bytes) return []
  try {
    return layout.members(bytes)
  } catch {
    return [] // an unreadable index protects nothing
  }
}

/**
 * Finish what an interrupted write left, under the lock. A pending record exists only between
 * "about to swap" and "previous generation recorded". If the live index still equals it, the swap
 * never happened: drop it and keep the recorded previous generation. Otherwise the swap happened:
 * the pending bytes ARE the previous generation, so promote them. Leftover temp files of this
 * family (a crash between write and rename) are removed.
 */
function recover(dir: string, layout: FamilyLayout): void {
  const read = diskReader(dir)
  const pending = read(pendingFile(layout))
  if (pending) {
    const live = read(layout.index)
    if (live && sameBytes(live, pending)) rmSync(resolve(dir, pendingFile(layout)), { force: true })
    else renameSync(resolve(dir, pendingFile(layout)), resolve(dir, previousFile(layout)))
  }
  const ours = (name: string): boolean =>
    name === layout.index || name === previousFile(layout) || name === pendingFile(layout) || layout.isMember(name)
  for (const f of readdirSync(dir)) {
    const m = /^\.(.+)\.tmp-\d+$/.exec(f)
    if (m && ours(m[1]!)) rmSync(resolve(dir, f), { force: true })
  }
}

export interface WriteResult {
  written: string[]
  unchanged: string[]
  pruned: string[]
}

export interface WriteHooks {
  /** runs after the members are on disk and verified, before anything about the index changes */
  beforeSwap?: () => void
  /** test seam: runs after the pending record is written, just before the index is replaced */
  beforeIndexWrite?: () => void
  /** test seam: runs after the index is replaced, before the previous generation is recorded */
  beforePromote?: () => void
}

export function writeFamily(dir: string, staged: StagedFamily, layout: FamilyLayout, hooks: WriteHooks = {}): WriteResult {
  if (staged.index.file !== layout.index) throw new Error(`family: staged index is ${staged.index.file}, layout expects ${layout.index}`)
  const stagedProblems = layout.check(stagedReader(staged))
  if (stagedProblems.length) throw new Error(`family ${layout.index}: staged family is invalid: ${stagedProblems.slice(0, 5).join('; ')}`)

  const release = acquireLock(dir, layout)
  try {
    recover(dir, layout)
    const read = diskReader(dir)
    const current = read(layout.index)
    // Members a reader may still need if this run stops anywhere: the live index's and the
    // recorded previous generation's.
    const keep = new Set([...membersOf(layout, current), ...membersOf(layout, read(previousFile(layout)))])
    const replacing = current !== undefined && !sameBytes(current, staged.index.bytes)

    const written: string[] = []
    const unchanged: string[] = []
    let swapped = false
    try {
      for (const m of staged.members) {
        const existing = read(m.file)
        if (existing && sameBytes(existing, m.bytes)) {
          unchanged.push(m.file)
          continue
        }
        atomicWrite(dir, m.file, m.bytes)
        written.push(m.file)
      }
      // The members as they now are on disk, under the staged index.
      const onDisk: FamilyReader = (file) => (file === layout.index ? staged.index.bytes : read(file))
      const diskProblems = layout.check(onDisk)
      if (diskProblems.length) throw new Error(`family ${layout.index}: written members do not verify: ${diskProblems.slice(0, 5).join('; ')}`)
      hooks.beforeSwap?.()
      // Two-phase record: the replaced index goes to `pending` first; `previous` is only ever
      // overwritten after the swap succeeded (here, or by recover() after a crash).
      if (replacing) atomicWrite(dir, pendingFile(layout), current!)
      hooks.beforeIndexWrite?.()
      atomicWrite(dir, layout.index, staged.index.bytes)
      swapped = true
    } catch (e) {
      // Not swapped: the live index is unchanged, so drop what this run added that nothing names.
      if (!swapped) {
        for (const file of written) if (!keep.has(file)) rmSync(resolve(dir, file), { force: true })
        rmSync(resolve(dir, pendingFile(layout)), { force: true })
      }
      throw e
    }
    if (replacing) {
      hooks.beforePromote?.()
      renameSync(resolve(dir, pendingFile(layout)), resolve(dir, previousFile(layout)))
    }

    const retained = new Set([
      ...staged.members.map((m) => m.file),
      ...membersOf(layout, read(previousFile(layout))),
      ...membersOf(layout, current),
    ])
    const pruned = readdirSync(dir).filter((f) => layout.isMember(f) && !retained.has(f)).sort()
    for (const f of pruned) rmSync(resolve(dir, f), { force: true })
    return { written, unchanged, pruned }
  } finally {
    release()
  }
}
