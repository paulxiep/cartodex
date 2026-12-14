// The historical-polities data contract, shared by the producer (scripts/sources/history/) and the
// app's year resolver. One family of files in /data/: a stable index, `polities-index.json`, and
// immutable interval chunks it names. Each chunk is a TopoJSON topology whose one object holds the
// unit RECORDS valid at some year of the chunk's span: a record is one unit over an inclusive span of
// years with its dated fields. A year resolves by finding its chunk in the index and keeping the
// records active at that year (at most one per unit).
//
// Pure and dependency-free (type imports only): no engine, Vite, DOM or Node imports, so the
// producer, the app and the Node tests read the same definitions.

import type { Basis } from './geographies'

/** Bumped on any change a reader must know about (field, meaning, layout). */
export const POLITIES_FORMAT = 'cartodex-polities/1'

/** The index's file name: stable, so a reader always finds the current generation. */
export const POLITIES_INDEX_FILE = 'polities-index.json'

/** The name of the one object in every chunk topology. */
export const POLITIES_OBJECT = 'polities'

/** Unit and group colours are indexes into an identity palette of this many colours, assigned at
 *  build time so that units sharing a border at the same time get different indexes where the graph
 *  allows. The palette's actual colours are the app's choice. Equal-colour neighbours on Cliopatria
 *  v0.2.2 (unit view / composite view, the composite view counting group-group, group-unit and
 *  ungrouped unit-unit borders): 6 colours 40 / 72, 8: 1 / 19, 9: 0 / 6, 10: 0 / 2, 11: 0 / 1,
 *  12: 0 / 0. */
export const POLITY_PALETTE_SIZE = 12

/**
 * The year axis. Years are signed integers, negative for BCE, and a record's span is inclusive at
 * both ends. Zero is skipped: there is no year 0 between 1 BCE (-1) and 1 CE (1). A requested year 0
 * canonicalizes to -1. The producer rejects a source in which 0 would be a change point (a record
 * starting at 0 or ending at -1), so -1 and 0 always resolve to the same records; source endpoints
 * are kept as published (a span may end at 0, which reads as ending at 1 BCE).
 */
export interface PolitiesCalendar {
  kind: 'signed-year'
  bce: 'negative'
  zero: 'skip'
  inclusive: true
}

export const POLITIES_CALENDAR: PolitiesCalendar = { kind: 'signed-year', bce: 'negative', zero: 'skip', inclusive: true }

/** Where the records come from: enough to cite and to detect a different source build. */
export interface PolitiesSource {
  name: string
  version: string
  doi: string
  license: string
  /** SHA-256 of the source file the records were read from */
  sha256: string
}

/** A chunk the index names: the inclusive span of years it serves and its file. */
export interface PolitiesChunkRef {
  from: number
  to: number
  /** flat file name in /data/, carrying a content fingerprint (immutable once published) */
  file: string
  /** raw byte length of the file */
  bytes: number
}

/** `[name, colour]`: a unit's id is its name; it is invariant over every record of the unit. */
export type PolityUnit = readonly [name: string, color: number]

/** `[name, colour]` of a composite group (an empire, a confederation) that units can belong to. */
export type PolityGroup = readonly [name: string, color: number]

export interface PolitiesIndex {
  format: typeof POLITIES_FORMAT
  source: PolitiesSource
  calendar: PolitiesCalendar
  /** first and last year served, inclusive */
  range: readonly [first: number, last: number]
  /** the bases records may assert; a record's `b` indexes this list (absent = 0) */
  bases: readonly Basis[]
  /** colour indexes in `units` and `groups` are below this */
  palette: number
  /** sorted by name (code-unit order); a record's geometry `id` indexes this list */
  units: readonly PolityUnit[]
  /** sorted by name (code-unit order); a record's `g` indexes this list */
  groups: readonly PolityGroup[]
  /** sorted years at which the drawn state changes (a record starts, or a record has ended), within
   *  `range`; `range[0]` is the first. A state span runs from one change to the year before the next
   *  (or to `range[1]`). */
  changes: readonly number[]
  /** sorted, contiguous and covering `range`: every year maps to exactly one chunk */
  chunks: readonly PolitiesChunkRef[]
}

/** A record's dated fields. Keys are short because they repeat on every record of every chunk;
 *  `RECORD_FIELDS` names them. */
export interface PolityRecordProps {
  /** first year, inclusive */
  f: number
  /** last year, inclusive */
  t: number
  /** the source's area in km² (EPSG:6933), at source precision */
  a: number
  /** the outermost composite group at the record's start year, an index into `groups`; absent when
   *  the unit belongs to no group */
  g?: number
  /** the basis the record asserts, an index into `bases`; absent = 0 */
  b?: number
  /** Wikipedia article title; absent when the source has none */
  w?: string
  /** Wikidata id (e.g. `Q42585`); absent when the source has none */
  q?: string
  /** Seshat ids, `;`-separated as in the source; absent when the source has none */
  s?: string
}

/** Descriptive names for the record keys, so code reads `RECORD_FIELDS.area`, not `'a'`. */
export const RECORD_FIELDS = {
  from: 'f',
  to: 't',
  area: 'a',
  group: 'g',
  basis: 'b',
  wikipedia: 'w',
  wikidata: 'q',
  seshat: 's',
} as const satisfies Record<string, keyof PolityRecordProps>

/** The numeric record fields a region dataset can take its value from. */
export type PolityValueField = 'area'

export const POLITY_VALUE_FIELDS: Record<PolityValueField, 'a'> = { area: RECORD_FIELDS.area }

/** One record in a chunk: a (Multi)Polygon of arc indexes whose `id` indexes `units`. */
export interface PolityRecordGeometry {
  type: 'MultiPolygon'
  arcs: number[][][]
  id: number
  properties: PolityRecordProps
}

/** A chunk file: a quantized TopoJSON topology on a fixed world grid, so a record that continues
 *  across a chunk boundary decodes to identical coordinates in both chunks. */
export interface PolitiesChunk {
  type: 'Topology'
  bbox: [number, number, number, number]
  transform: { scale: [number, number]; translate: [number, number] }
  objects: { [POLITIES_OBJECT]: { type: 'GeometryCollection'; geometries: PolityRecordGeometry[] } }
  arcs: number[][][]
}

// ── Pure helpers ────────────────────────────────────────────────────────────────────────────

/** The calendar's form of a year: 0 is skipped and reads as -1 (1 BCE). */
export const canonicalYear = (year: number): number => (year === 0 ? -1 : year)

/** The year after `year` on this calendar (1 BCE is followed by 1 CE). */
export const nextYear = (year: number): number => (canonicalYear(year) === -1 ? 1 : canonicalYear(year) + 1)

/** The year before `year` on this calendar (1 CE is preceded by 1 BCE). */
export const prevYear = (year: number): number => (canonicalYear(year) === 1 ? -1 : canonicalYear(year) - 1)

/** Whether a record is active at `year` (inclusive span, year canonicalized). */
export const recordActive = (props: Pick<PolityRecordProps, 'f' | 't'>, year: number): boolean => {
  const y = canonicalYear(year)
  return props.f <= y && y <= props.t
}

/**
 * The change points of a set of inclusive record spans whose last served year is `last`: every start,
 * and the year after every end (on the skip-zero calendar), sorted. This is the definition of an
 * index's `changes`: the producer writes it from the records and the release check recomputes it
 * from the chunks, so a year control never steps on a list that disagrees with what is drawn.
 */
export function changePoints(spans: Iterable<{ from: number; to: number }>, last: number): number[] {
  const set = new Set<number>()
  for (const s of spans) {
    set.add(s.from)
    const after = nextYear(s.to)
    if (after <= last) set.add(after)
  }
  return [...set].sort((a, b) => a - b)
}

/** Index of the last element of a sorted list that is <= `year`, or -1. */
function floorIndex<T>(sorted: readonly T[], key: (x: T) => number, year: number): number {
  let lo = 0
  let hi = sorted.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (key(sorted[mid]!) <= year) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}

/** The chunk serving `year` (canonicalized), or undefined outside every chunk. */
export function chunkFor<C extends Pick<PolitiesChunkRef, 'from' | 'to'>>(chunks: readonly C[], year: number): C | undefined {
  const y = canonicalYear(year)
  const c = chunks[floorIndex(chunks, (x) => x.from, y)]
  return c && y <= c.to ? c : undefined
}

/** The state span containing `year` (canonicalized): from the last change at or before it to the
 *  year before the next change (or the range's end). Undefined outside the range. */
export function spanAt(index: Pick<PolitiesIndex, 'changes' | 'range'>, year: number): readonly [from: number, to: number] | undefined {
  const y = canonicalYear(year)
  if (y < index.range[0] || y > index.range[1]) return undefined
  const i = floorIndex(index.changes, (x) => x, y)
  if (i < 0) return undefined
  const next = index.changes[i + 1]
  return [index.changes[i]!, next === undefined ? index.range[1] : prevYear(next)]
}
