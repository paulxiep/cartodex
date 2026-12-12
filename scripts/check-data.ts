// Verify the data families in a snapshot directory: each family's index and every member it names
// (present, the recorded byte length, the content fingerprint in the name, and a structural read of
// the index and of each member). Two levels:
//   - structure: a well-formed family of the format (used by the staged write and the format tests);
//   - release:   structure plus the producer's release policy (pinned source identity, floors, the
//                per-member ceiling, the contract's palette size). build-data skips a rebuild only for a family that passes it, and
//                the seed preflight (check-static, seed-snapshot.ts) refuses anything else.
// Every check reads decoded JSON defensively and returns problems; it never throws, so a damaged
// index makes the family "not present" and the normal build regenerates it.
//
//   pnpm check-data [--release] [dir] [family ...]     (default: public/data, every family)
//
// Exit status 1 when any requested family has a problem (a missing index counts).

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  POLITIES_CALENDAR,
  POLITIES_FORMAT,
  POLITIES_INDEX_FILE,
  POLITIES_OBJECT,
  chunkFor,
} from '../src/app/polities-format'
import type { PolitiesChunkRef, PolitiesIndex } from '../src/app/polities-format'
import { diskReader, fingerprintMismatch, fingerprintPattern } from './data-family'
import type { FamilyLayout, FamilyReader } from './data-family'
import { POLITIES_RELEASE } from './sources/history/cliopatria'
import type { PolitiesRelease } from './sources/history/cliopatria'

const POLITIES_PREFIX = 'polities'

const isInt = (x: unknown): x is number => Number.isInteger(x)
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes))
const SOURCE_FIELDS = ['name', 'version', 'doi', 'license', 'sha256'] as const

/** Problems with a decoded polities index's own structure (not its members). Accepts any JSON. */
export function politiesIndexProblems(raw: unknown): string[] {
  if (!isObject(raw)) return ['the index is not a JSON object']
  const p: string[] = []
  if (raw['format'] !== POLITIES_FORMAT) p.push(`format is ${JSON.stringify(raw['format'])}, expected ${POLITIES_FORMAT}`)
  const source = raw['source']
  if (!isObject(source) || SOURCE_FIELDS.some((k) => typeof source[k] !== 'string' || source[k] === '')) {
    p.push(`source must name ${SOURCE_FIELDS.join(', ')}`)
  }
  if (JSON.stringify(raw['calendar']) !== JSON.stringify(POLITIES_CALENDAR)) p.push('calendar differs from the contract')
  const range = raw['range']
  const [first, last] = Array.isArray(range) ? range : []
  if (!Array.isArray(range) || range.length !== 2 || !isInt(first) || !isInt(last) || first > last) p.push('range must be two integers, first <= last')
  const bases = raw['bases']
  if (!Array.isArray(bases) || bases.length === 0 || bases.some((b) => typeof b !== 'string')) p.push('bases must list at least one basis')
  const palette = raw['palette']
  if (!isInt(palette) || palette < 1) p.push('palette must be a positive integer')
  for (const key of ['units', 'groups', 'changes', 'chunks'] as const) if (!Array.isArray(raw[key])) p.push(`${key} must be an array`)
  if (p.length) return p // the checks below iterate these shapes

  const index = raw as unknown as PolitiesIndex
  const named = (what: string, list: readonly unknown[]): void => {
    list.forEach((entry, i) => {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !isInt(entry[1]) || entry[1] < 0 || entry[1] >= index.palette) {
        p.push(`${what}[${i}] must be [name, colour < palette]`)
      } else if (i > 0 && Array.isArray(list[i - 1]) && !((list[i - 1] as unknown[])[0]! < entry[0])) {
        p.push(`${what} must be sorted by name without repeats (at ${i})`)
      }
    })
  }
  named('units', index.units)
  named('groups', index.groups)
  const changes = index.changes as readonly unknown[]
  if (changes[0] !== first) p.push('changes must start at range[0]')
  changes.forEach((y, i) => {
    if (!isInt(y) || y < first! || y > last! || y === 0 || (i > 0 && y <= (changes[i - 1] as number))) p.push(`changes[${i}] = ${JSON.stringify(y)} is not a sorted non-zero year in range`)
  })
  const chunks = index.chunks as readonly unknown[]
  if (chunks.length === 0) p.push('no chunks')
  chunks.forEach((c, i) => {
    if (!isObject(c)) return void p.push(`chunks[${i}] is not an object`)
    if (!isInt(c['from']) || !isInt(c['to']) || c['from'] > c['to']) p.push(`chunks[${i}] has a bad span`)
    if (typeof c['file'] !== 'string' || !fingerprintPattern(POLITIES_PREFIX).test(c['file'])) p.push(`chunks[${i}].file ${JSON.stringify(c['file'])} is not a fingerprinted chunk name`)
    if (!isInt(c['bytes']) || c['bytes'] <= 0) p.push(`chunks[${i}].bytes must be a positive integer`)
  })
  if (p.length) return p
  const refs = index.chunks
  refs.forEach((c, i) => {
    if (i === 0 && c.from !== first) p.push(`chunks[0] starts at ${c.from}, range at ${first}`)
    if (i > 0 && c.from !== refs[i - 1]!.to + 1) p.push(`chunks[${i}] starts at ${c.from}, not the year after ${refs[i - 1]!.to}`)
  })
  if (refs[refs.length - 1]!.to !== last) p.push(`the last chunk ends at ${refs[refs.length - 1]!.to}, range at ${last}`)
  if (new Set(refs.map((c) => c.file)).size !== refs.length) p.push('a chunk file is named twice')
  // The invariant itself, stated directly: every year in range resolves to exactly one chunk.
  if (p.length === 0) {
    for (let y = first!; y <= last!; y++) {
      const holding = refs.filter((c) => c.from <= y && y <= c.to).length
      if (holding !== 1 || !chunkFor(refs, y)) {
        p.push(`year ${y} is in ${holding} chunks`)
        break
      }
    }
  }
  return p
}

/** Problems with one decoded chunk against the index that names it; `records` collects the
 *  (unit, start) keys it holds. Accepts any JSON. */
export function politiesChunkProblems(index: PolitiesIndex, ref: PolitiesChunkRef, raw: unknown, records: Set<string> = new Set()): string[] {
  const where = ref.file
  const objects = isObject(raw) ? raw['objects'] : undefined
  const collection = isObject(objects) ? objects[POLITIES_OBJECT] : undefined
  const arcs = isObject(raw) ? raw['arcs'] : undefined
  if (!isObject(raw) || raw['type'] !== 'Topology' || !isObject(raw['transform']) || !Array.isArray(arcs) || !isObject(collection) || collection['type'] !== 'GeometryCollection' || !Array.isArray(collection['geometries'])) {
    return [`${where}: not a quantized topology with a "${POLITIES_OBJECT}" GeometryCollection`]
  }
  const p: string[] = []
  ;(collection['geometries'] as unknown[]).forEach((g, i) => {
    const bad = (why: string): void => void p.push(`${where}: record ${i} ${why}`)
    if (!isObject(g)) return bad('is not an object')
    const r = g['properties']
    if (g['type'] !== 'MultiPolygon' || !Array.isArray(g['arcs'])) return bad(`is not a MultiPolygon`)
    if (!isInt(g['id']) || g['id'] < 0 || g['id'] >= index.units.length) bad(`has unit id ${JSON.stringify(g['id'])} outside units`)
    if (!isObject(r) || !isInt(r['f']) || !isInt(r['t']) || r['f'] > r['t']) return bad('has a bad span')
    if (r['f'] > ref.to || r['t'] < ref.from) bad(`(${r['f']}..${r['t']}) does not meet the chunk span ${ref.from}..${ref.to}`)
    if (typeof r['a'] !== 'number' || !Number.isFinite(r['a'])) bad('has no area')
    if (r['g'] !== undefined && (!isInt(r['g']) || r['g'] < 0 || r['g'] >= index.groups.length)) bad(`has group ${JSON.stringify(r['g'])} outside groups`)
    if (r['b'] !== undefined && (!isInt(r['b']) || r['b'] < 0 || r['b'] >= index.bases.length)) bad(`has basis ${JSON.stringify(r['b'])} outside bases`)
    for (const rings of g['arcs'] as unknown[]) {
      if (!Array.isArray(rings) || rings.some((ring) => !Array.isArray(ring))) return bad('has malformed arcs')
      for (const ring of rings as unknown[][]) for (const s of ring) {
        if (!isInt(s) || (s < 0 ? ~s : s) >= arcs.length) return bad(`references arc ${JSON.stringify(s)}, which the chunk lacks`)
      }
    }
    records.add(`${g['id']}|${r['f']}`)
  })
  return p
}

/** What one pass over a polities family found. */
interface Inspection {
  problems: string[]
  index?: PolitiesIndex
  /** distinct records over every chunk */
  records: number
}

function inspectPolities(read: FamilyReader): Inspection {
  const indexBytes = read(POLITIES_INDEX_FILE)
  if (!indexBytes) return { problems: [`${POLITIES_INDEX_FILE} is missing`], records: 0 }
  let raw: unknown
  try {
    raw = decode(indexBytes)
  } catch (e) {
    return { problems: [`${POLITIES_INDEX_FILE} is not JSON: ${(e as Error).message}`], records: 0 }
  }
  const p = politiesIndexProblems(raw)
  if (p.length) return { problems: p.map((x) => `${POLITIES_INDEX_FILE}: ${x}`), records: 0 }
  const index = raw as PolitiesIndex
  const records = new Set<string>()
  for (const ref of index.chunks) {
    const bytes = read(ref.file)
    if (!bytes) {
      p.push(`${ref.file} is missing`)
      continue
    }
    if (bytes.length !== ref.bytes) p.push(`${ref.file} is ${bytes.length} bytes, the index records ${ref.bytes}`)
    const mismatch = fingerprintMismatch(POLITIES_PREFIX, ref.file, bytes)
    if (mismatch) {
      p.push(mismatch)
      continue
    }
    let chunk: unknown
    try {
      chunk = decode(bytes)
    } catch (e) {
      p.push(`${ref.file} is not JSON: ${(e as Error).message}`)
      continue
    }
    p.push(...politiesChunkProblems(index, ref, chunk, records))
  }
  return { problems: p, index, records: records.size }
}

/** Structure: a complete, intact family of the format, whoever built it. */
export const politiesStructureProblems = (read: FamilyReader): string[] => inspectPolities(read).problems

/** Release: structure, and the family is this producer's release under `policy`. */
export function politiesReleaseProblems(read: FamilyReader, policy: PolitiesRelease = POLITIES_RELEASE): string[] {
  const { problems, index, records } = inspectPolities(read)
  if (problems.length || !index) return problems
  const p: string[] = []
  for (const k of SOURCE_FIELDS) {
    if (index.source[k] !== policy.source[k]) p.push(`source ${k} is ${JSON.stringify(index.source[k])}, the release pins ${JSON.stringify(policy.source[k])}`)
  }
  if (index.units.length < policy.floors.units) p.push(`${index.units.length} units, below the floor of ${policy.floors.units}`)
  if (records < policy.floors.records) p.push(`${records} records in the chunks, below the floor of ${policy.floors.records}`)
  if (index.palette !== policy.palette) p.push(`colours were assigned for a palette of ${index.palette}, the release uses ${policy.palette}`)
  for (const c of index.chunks) if (c.bytes > policy.ceiling) p.push(`${c.file} is ${c.bytes} bytes, over the ${policy.ceiling}-byte ceiling`)
  return p.map((x) => `${POLITIES_INDEX_FILE}: ${x}`)
}

/** Never throws: an unexpected failure is reported as a problem. */
const guarded = (check: (read: FamilyReader) => string[]) => (read: FamilyReader): string[] => {
  try {
    return check(read)
  } catch (e) {
    return [`check failed: ${(e as Error).message}`]
  }
}

export const POLITIES_FAMILY: FamilyLayout = {
  index: POLITIES_INDEX_FILE,
  isMember: (file) => fingerprintPattern(POLITIES_PREFIX).test(file),
  members: (bytes) => {
    const raw = decode(bytes)
    const chunks = isObject(raw) ? raw['chunks'] : undefined
    if (!Array.isArray(chunks)) throw new Error(`${POLITIES_INDEX_FILE} has no chunk list`)
    return chunks.flatMap((c) => (isObject(c) && typeof c['file'] === 'string' ? [c['file']] : []))
  },
  check: guarded(politiesStructureProblems),
  release: guarded((read) => politiesReleaseProblems(read)),
}

/** Every data family, keyed by id. */
export type FamilyId = 'polities'

export const DATA_FAMILIES: Record<FamilyId, FamilyLayout> = { polities: POLITIES_FAMILY }

const isFamilyId = (x: string): x is FamilyId => Object.hasOwn(DATA_FAMILIES, x)

export type CheckLevel = 'structure' | 'release'

/** Check families in a directory; returns problems per family (empty arrays when clean). */
export function checkDir(dir: string, families: readonly FamilyId[] = Object.keys(DATA_FAMILIES) as FamilyId[], level: CheckLevel = 'structure'): Record<string, string[]> {
  const read = diskReader(dir)
  return Object.fromEntries(families.map((id) => [id, level === 'release' ? DATA_FAMILIES[id].release(read) : DATA_FAMILIES[id].check(read)]))
}

function main(): void {
  const args = process.argv.slice(2)
  const level: CheckLevel = args.includes('--release') ? 'release' : 'structure'
  const [dirArg, ...names] = args.filter((a) => a !== '--release')
  const dir = resolve(dirArg ?? 'public/data')
  const unknown = names.filter((n) => !isFamilyId(n))
  if (unknown.length) {
    console.error(`check-data: unknown famil${unknown.length > 1 ? 'ies' : 'y'} ${unknown.join(', ')} (known: ${Object.keys(DATA_FAMILIES).join(', ')})`)
    process.exit(2)
  }
  const results = checkDir(dir, names.length ? (names as FamilyId[]) : undefined, level)
  let failed = false
  for (const [id, problems] of Object.entries(results)) {
    if (problems.length === 0) {
      const index = diskReader(dir)(DATA_FAMILIES[id as FamilyId].index)!
      console.log(`check-data: ${id} ok at ${level} level (${DATA_FAMILIES[id as FamilyId].members(index).length} members verified in ${dir})`)
      continue
    }
    failed = true
    console.error(`check-data: ${id} fails the ${level} check in ${dir} (${problems.length} problem(s)):`)
    for (const x of problems.slice(0, 20)) console.error(`  - ${x}`)
  }
  if (failed) process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
