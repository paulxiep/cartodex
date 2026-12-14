// Historical polities, the pure half: read a manifest, decode a chunk into drawable unit features,
// and resolve the units active at a year. No Vite, DOM or network imports (topojson-client only
// decodes), so the Node tests run it over the fixture family; polities-source.ts is the loading half
// (fetch, cache) and geography-providers.ts wires it to the `polities` geography.
//
// A chunk decodes ONCE into one feature per record; resolving a year filters those features. So a
// scrub within a resident chunk returns the same feature objects (the renderer's per-feature caches
// stay warm), and a record continuing across a chunk boundary decodes to the same unit in both.

import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import type { Feature, FeatureCollection, MultiPolygon } from 'geojson'
import { isBasis } from './geographies'
import type { Basis, UnitField, UnitNameField } from './geographies'
import { POLITIES_FORMAT, POLITIES_OBJECT, POLITY_PALETTE_SIZE, recordActive } from './polities-format'
import type { PolitiesChunk, PolitiesChunkRef, PolitiesIndex, PolityRecordProps } from './polities-format'

/** A resolved unit's properties: everything the catalog reads at the record's year. The numeric
 *  `UnitField`s are what a `{ mode: 'unit', field }` dataset can take its values from. */
export interface PolityUnitProps extends Record<UnitField, number>, Record<UnitNameField, string> {
  /** the unit's name, which is its id (tooltips read `name`) */
  name: string
  /** identity colour: an index into the app's polity palette */
  color: number
  /** composite identity colour: the record's group's colour, or the unit's own when it has no group
   *  (the producer coloured groups and ungrouped units on one graph, so the two mix) */
  groupColor: number
  /** the unit named within its group, `compositeName(...)` */
  compositeName: string
  /** the group's own name, or the unit's without a group, `compositeGroup(...)` */
  compositeGroup: string
  /** the source's area in km² for this record */
  area: number
  /** the outermost composite group at the record's start, an index into the index's `groups` */
  group?: number
  /** the record's inclusive span */
  from: number
  to: number
  basis: Basis
}

/** One drawable unit: `id` is the unit name (stable across records, chunks and years). */
export type PolityFeature = Feature<MultiPolygon, PolityUnitProps> & { id: string }

export type PolityCollection = FeatureCollection<MultiPolygon, PolityUnitProps>

/** A decoded chunk: the span it serves and one feature per record, in the chunk's record order. */
export interface DecodedChunk {
  from: number
  to: number
  features: readonly PolityFeature[]
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isYear = (x: unknown): x is number => Number.isSafeInteger(x)

/**
 * Check a fetched manifest before anything reads it. Structural only (the producer's release check
 * is stricter): the format this reader understands, a palette no wider than the app's, a range, and
 * sorted change points and chunks. Throws with the reason, so a bad index fails its dependants
 * loudly instead of drawing wrong colours or years.
 */
export function checkIndex(raw: unknown): PolitiesIndex {
  const fail = (why: string): never => {
    throw new Error(`polities index: ${why}`)
  }
  if (!isObject(raw)) return fail('not an object')
  if (raw['format'] !== POLITIES_FORMAT) return fail(`format ${JSON.stringify(raw['format'])}, expected ${POLITIES_FORMAT}`)
  const { range, palette, units, groups, changes, chunks, bases } = raw
  if (!Array.isArray(range) || range.length !== 2 || !isYear(range[0]) || !isYear(range[1]) || range[0] > range[1]) return fail('bad range')
  if (!isYear(palette) || palette < 1 || palette > POLITY_PALETTE_SIZE) return fail(`palette ${String(palette)} outside 1..${POLITY_PALETTE_SIZE}`)
  if (!Array.isArray(units) || !Array.isArray(groups) || !Array.isArray(bases) || bases.length === 0) return fail('missing units, groups or bases')
  if (!bases.every(isBasis)) return fail(`unknown basis in ${JSON.stringify(bases)}`)
  if (!Array.isArray(changes) || changes.length === 0 || !changes.every(isYear)) return fail('bad change points')
  if (changes[0] !== range[0] || changes.some((y: number, i) => i > 0 && y <= (changes[i - 1] as number))) return fail('change points not sorted from the range start')
  if (!Array.isArray(chunks) || chunks.length === 0) return fail('no chunks')
  let next = range[0] as number
  for (const c of chunks) {
    if (!isObject(c) || !isYear(c['from']) || !isYear(c['to']) || typeof c['file'] !== 'string') return fail('bad chunk entry')
    if (c['from'] !== next || c['to'] < c['from']) return fail(`chunks not contiguous at ${next}`)
    next = c['to'] + 1
  }
  if (next !== (range[1] as number) + 1) return fail('chunks do not cover the range')
  return raw as unknown as PolitiesIndex
}

/**
 * A unit named within its composite: `Holy Roman Empire (Kingdom of Bohemia)`. The source writes
 * composite names in parentheses, `(Holy Roman Empire)`; one pair is dropped. A unit with no group,
 * or whose group carries its own name (`(Kingdom of Poland)` over Kingdom of Poland), reads as the
 * unit's name alone.
 */
export function compositeName(unit: string, group: string | undefined): string {
  const g = compositeGroup(unit, group)
  return g === unit ? unit : `${g} (${unit})`
}

/** The composite a unit belonged to, by its name without the source's parentheses (`Holy Roman
 *  Empire`); the unit's own name when it belonged to none. Units sharing it share one label. */
export function compositeGroup(unit: string, group: string | undefined): string {
  return group === undefined ? unit : (/^\((.*)\)$/.exec(group)?.[1] ?? group)
}

/**
 * Decode one chunk into unit features. Each record becomes a feature whose `id` is its unit's name
 * and whose properties carry the colour, area, group, span and basis. A record naming a unit the
 * index lacks means the chunk and index disagree: that throws (the chunk fails as a whole) rather
 * than drawing an unnamed shape. A record with no geometry is skipped.
 */
export function decodeChunk(index: PolitiesIndex, ref: Pick<PolitiesChunkRef, 'from' | 'to'>, topo: PolitiesChunk): DecodedChunk {
  const object = topo?.objects?.[POLITIES_OBJECT]
  if (!object) throw new Error(`polities chunk ${ref.from}..${ref.to}: no "${POLITIES_OBJECT}" object`)
  const decoded = feature(topo as unknown as Topology, object as unknown as GeometryCollection<PolityRecordProps>)
  const features: PolityFeature[] = []
  for (const f of decoded.features) {
    const unit = typeof f.id === 'number' ? index.units[f.id] : undefined
    if (!unit) throw new Error(`polities chunk ${ref.from}..${ref.to}: record unit ${String(f.id)} is not in the index`)
    if (!f.geometry || f.geometry.type !== 'MultiPolygon') continue
    const r = f.properties
    const basis = index.bases[r.b ?? 0]
    if (basis === undefined) throw new Error(`polities chunk ${ref.from}..${ref.to}: record basis ${String(r.b)} is not in the index`)
    const [name, color] = unit
    // The record's group is the producer's choice (the outermost composite at the record's start
    // year, G4); it is read as shipped, never re-resolved here.
    const group = r.g !== undefined ? index.groups[r.g] : undefined
    if (r.g !== undefined && !group) throw new Error(`polities chunk ${ref.from}..${ref.to}: record group ${r.g} is not in the index`)
    features.push({
      type: 'Feature',
      id: name,
      geometry: f.geometry,
      properties: {
        name,
        color,
        groupColor: group ? group[1] : color,
        compositeName: compositeName(name, group?.[0]),
        compositeGroup: compositeGroup(name, group?.[0]),
        area: r.a,
        ...(r.g !== undefined ? { group: r.g } : {}),
        from: r.f,
        to: r.t,
        basis,
      },
    })
  }
  return { from: ref.from, to: ref.to, features }
}

/**
 * The units active at `year` (0 reads as 1 BCE) on `basis`: one feature per unit, in the chunk's
 * record order. Units never have overlapping records in the source; should a chunk carry two active
 * records of one unit anyway, the first is kept, so a unit id is never drawn twice. An empty result
 * (a real gap in the record) is valid.
 */
export function resolveUnits(chunk: DecodedChunk, year: number, basis: Basis): PolityCollection {
  const seen = new Set<string>()
  const features: PolityFeature[] = []
  for (const f of chunk.features) {
    if (f.properties.basis !== basis || !recordActive({ f: f.properties.from, t: f.properties.to }, year) || seen.has(f.id)) continue
    seen.add(f.id)
    features.push(f)
  }
  return { type: 'FeatureCollection', features }
}
