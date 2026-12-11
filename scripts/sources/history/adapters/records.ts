// Cliopatria rows -> unit records (pure). The source is one GeoJSON FeatureCollection of dated rows,
// one row per polity per span. Three row kinds share it, told apart by form (WP-0, G2):
//   - leaf:      Type POLITY, plain Name. The drawn units. The unit id is the Name.
//   - composite: Type POLITY, Name in parentheses, e.g. "(Holy Roman Empire)". An empire or other
//                grouping; its geometry duplicates its members', so it is never drawn. It is the
//                colour group of the leaves that list it in MemberOf.
//   - relation:  Type RELATION (personal unions, vassalage). Not drawn; not used in M9.
// A record is one leaf row: (Name, FromYear) over an inclusive span. `MemberOf` lists a leaf's
// whole chain of composite ancestors, not always outermost first, so the outermost group is resolved
// BY DATE (G4): a listed group is outermost when no other listed group contains it at the record's
// start year. Every structural assumption the build relies on is checked here and fails loudly.

import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { nextYear } from '../../../../src/app/polities-format'

/** The source's properties, as published in Cliopatria v0.2.2. */
export interface CliopatriaProps {
  Name: string
  FromYear: number
  ToYear: number
  /** km², EPSG:6933 */
  Area: number
  Type: string
  Wikipedia: string
  Wikidata: string
  /** `;`-list */
  SeshatID: string
  /** `;`-list */
  Components: string
  /** `;`-list of composite ancestors */
  MemberOf: string
}

export type CliopatriaFeature = Feature<Polygon | MultiPolygon | null, CliopatriaProps>

export type RowKind = 'leaf' | 'composite' | 'relation'

export function rowKind(p: Pick<CliopatriaProps, 'Name' | 'Type'>): RowKind {
  if (p.Type === 'RELATION') return 'relation'
  if (p.Type === 'POLITY') return p.Name.startsWith('(') ? 'composite' : 'leaf'
  throw new Error(`cliopatria: row "${p.Name}" has unknown Type "${p.Type}"`)
}

export const splitList = (s: string): string[] => (s ? s.split(';').map((x) => x.trim()).filter(Boolean) : [])

/** Code-unit string order: locale-independent, so the same input sorts the same everywhere. */
export const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** One drawable record: a leaf row with its effective group resolved. */
export interface LeafRecord {
  name: string
  from: number
  to: number
  /** source Area, km², unrounded */
  area: number
  /** outermost composite group at `from`, if any */
  group?: string
  wikipedia: string
  wikidata: string
  seshat: string
  geometry: Polygon | MultiPolygon
}

export interface RecordSet {
  /** sorted by (name, from) */
  records: LeafRecord[]
  /** sorted unit names */
  units: string[]
  /** sorted names of the groups some record resolves to */
  groups: string[]
  range: [number, number]
  /** sorted change points within range (see PolitiesIndex.changes) */
  changes: number[]
  stats: { rows: number; leaves: number; composites: number; relations: number; grouped: number; innerFirst: number }
}

function checkRow(p: CliopatriaProps, i: number): void {
  const where = `cliopatria: row ${i} ("${p?.Name}")`
  if (typeof p?.Name !== 'string' || p.Name.trim() === '' || p.Name !== p.Name.trim()) throw new Error(`${where}: Name must be a trimmed, non-empty string`)
  if (!Number.isInteger(p.FromYear) || !Number.isInteger(p.ToYear) || p.FromYear > p.ToYear) {
    throw new Error(`${where}: FromYear/ToYear must be integers with FromYear <= ToYear (got ${p.FromYear}..${p.ToYear})`)
  }
  if (typeof p.Area !== 'number' || !Number.isFinite(p.Area) || p.Area < 0) throw new Error(`${where}: Area must be a finite number >= 0`)
  for (const k of ['Wikipedia', 'Wikidata', 'SeshatID', 'Components', 'MemberOf'] as const) {
    if (typeof p[k] !== 'string') throw new Error(`${where}: ${k} must be a string`)
  }
}

/** Rows grouped by name, each list sorted by FromYear; throws if one name's intervals overlap. */
function byName(rows: CliopatriaProps[]): Map<string, CliopatriaProps[]> {
  const map = new Map<string, CliopatriaProps[]>()
  for (const r of rows) {
    const list = map.get(r.Name)
    if (list) list.push(r)
    else map.set(r.Name, [r])
  }
  for (const [name, list] of map) {
    list.sort((a, b) => a.FromYear - b.FromYear)
    for (let i = 1; i < list.length; i++) {
      if (list[i]!.FromYear <= list[i - 1]!.ToYear) {
        throw new Error(`cliopatria: "${name}" has overlapping rows ${list[i - 1]!.FromYear}..${list[i - 1]!.ToYear} and ${list[i]!.FromYear}..${list[i]!.ToYear}`)
      }
    }
  }
  return map
}

/**
 * The outermost of the composite groups a row lists, resolved at the row's start year: a listed
 * group is outermost when no other listed group contains it then (the containing group appears in
 * the listed group's own MemberOf at that year). Undefined when the row lists none. Throws when
 * more than one listed group is outermost: the rule is defined for ancestor chains, and v0.2.2 has
 * no row with two unrelated parents.
 */
export function outermostGroup(
  row: Pick<CliopatriaProps, 'Name' | 'FromYear' | 'MemberOf'>,
  compositeAt: (name: string, year: number) => Pick<CliopatriaProps, 'MemberOf'> | undefined,
): string | undefined {
  const listed = splitList(row.MemberOf)
  if (listed.length === 0) return undefined
  const outer = listed.filter((q) => {
    const parents = splitList(compositeAt(q, row.FromYear)?.MemberOf ?? '')
    return !listed.some((p) => p !== q && parents.includes(p))
  })
  if (outer.length !== 1) {
    throw new Error(`cliopatria: "${row.Name}" ${row.FromYear}: MemberOf "${row.MemberOf}" has ${outer.length} outermost groups at ${row.FromYear} (expected one chain)`)
  }
  return outer[0]
}

/** Change points of a set of inclusive spans within [first, last]: every start, and the year after
 *  every end (on the skip-zero calendar). */
export function changePoints(spans: ReadonlyArray<{ from: number; to: number }>, last: number): number[] {
  const set = new Set<number>()
  for (const s of spans) {
    set.add(s.from)
    const after = nextYear(s.to)
    if (after <= last) set.add(after)
  }
  return [...set].sort((a, b) => a - b)
}

/** Classify, validate and resolve the source rows into sorted leaf records. */
export function resolveRecords(features: readonly CliopatriaFeature[]): RecordSet {
  const rows = features.map((f, i) => {
    checkRow(f.properties, i)
    return f.properties
  })
  const kinds = rows.map(rowKind)
  const names = byName(rows)
  const composites = new Set(rows.filter((_, i) => kinds[i] === 'composite').map((r) => r.Name))
  const compositeAt = (name: string, year: number): CliopatriaProps | undefined =>
    names.get(name)?.find((r) => r.FromYear <= year && year <= r.ToYear)

  const records: LeafRecord[] = []
  let innerFirst = 0
  features.forEach((f, i) => {
    if (kinds[i] !== 'leaf') return
    const p = f.properties
    for (const parent of splitList(p.MemberOf)) {
      if (!composites.has(parent)) throw new Error(`cliopatria: "${p.Name}" ${p.FromYear}: MemberOf names "${parent}", which is not a composite polity`)
    }
    if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) {
      throw new Error(`cliopatria: "${p.Name}" ${p.FromYear}: geometry must be a Polygon or MultiPolygon`)
    }
    // G3: 0 is skipped, so it must never be a change point.
    if (p.FromYear === 0 || p.ToYear === -1) {
      throw new Error(`cliopatria: "${p.Name}" ${p.FromYear}..${p.ToYear} makes year 0 a change point, which the skip-zero calendar cannot represent`)
    }
    const group = outermostGroup(p, compositeAt)
    if (group !== undefined && splitList(p.MemberOf)[0] !== group) innerFirst++
    records.push({
      name: p.Name,
      from: p.FromYear,
      to: p.ToYear,
      area: p.Area,
      ...(group === undefined ? {} : { group }),
      wikipedia: p.Wikipedia,
      wikidata: p.Wikidata,
      seshat: p.SeshatID,
      geometry: f.geometry,
    })
  })
  if (records.length === 0) throw new Error('cliopatria: no leaf rows')
  records.sort((a, b) => byCodeUnits(a.name, b.name) || a.from - b.from)

  const units = [...new Set(records.map((r) => r.name))].sort(byCodeUnits)
  const groups = [...new Set(records.flatMap((r) => (r.group === undefined ? [] : [r.group])))].sort(byCodeUnits)
  const first = Math.min(...records.map((r) => r.from))
  const last = Math.max(...records.map((r) => r.to))
  return {
    records,
    units,
    groups,
    range: [first, last],
    changes: changePoints(records, last),
    stats: {
      rows: rows.length,
      leaves: records.length,
      composites: kinds.filter((k) => k === 'composite').length,
      relations: kinds.filter((k) => k === 'relation').length,
      grouped: records.filter((r) => r.group !== undefined).length,
      innerFirst,
    },
  }
}
