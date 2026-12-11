// Geography registry: the political geographies a map can be drawn on. A geography supplies the
// units that region datasets join to (and whose borders the base draws) plus the land under them.
// Each row names its land source and unit loader by KEY; geography-providers.ts maps the keys to
// loaders, so this module stays pure data (no DOM, no d3, no engine runtime) and Node-importable,
// like catalog.ts: the hash parser, the binding policy, the composer and the generated ledger all
// read the same rows.
//
// The registry is open: another geography (historical polities, a fictional world) is a new row
// plus a provider, not a refactor of the callers.

/** A registered geography. `modern` today; M9 adds historical polities. */
export type GeographyId = 'modern'

/**
 * Which border relation a geography's units follow, in BorderDrift's vocabulary: `control` (de
 * facto administration), `sovereign` (recognised sovereignty), `claim` (claimed territory).
 */
export type Basis = 'control' | 'sovereign' | 'claim'

/** Land sources, keyed for geography-providers.ts. */
export type LandSourceId = 'natural-earth'

/** A land source: the ground drawn under a geography's units. It is credited on its own, so land
 *  and units from different providers each carry their own credit (and a land that drew while the
 *  units failed is still credited). */
export interface LandSource {
  id: LandSourceId
  label: string
  /** ledger fields, with the same meaning as a Dataset's. */
  provider: string
  license: string
  attribution: string
}

export const LAND_SOURCES: Record<LandSourceId, LandSource> = {
  // Same credit string as the modern geography, so a modern map shows it once.
  'natural-earth': {
    id: 'natural-earth',
    label: 'Natural Earth land',
    provider: 'Natural Earth',
    license: 'Public domain',
    attribution: 'Basemap: Natural Earth (public domain)',
  },
}

/** Unit loaders, keyed for geography-providers.ts. */
export type UnitLoaderId = 'natural-earth-countries'

export interface Geography {
  id: GeographyId
  label: string
  /** ledger fields, with the same meaning as a Dataset's: rendered as in-app attribution whenever
   *  this geography's land or units are drawn, and generated into docs/DATA_SOURCES.md. */
  provider: string
  license: string
  attribution: string
  /** the land drawn under the units (the base's land fill). */
  land: LandSourceId
  /** the loader that yields this geography's drawable units. */
  loader: UnitLoaderId
  /** whether the units change with the base-geometry tier (so a zoom across tiers reloads them). */
  tiered: boolean
  /** set when the units resolve at a year (the composer then shows and encodes a year). */
  temporal?: 'year'
  /** the border bases this geography offers; a `basis=` hash parameter is honoured only when there
   *  is more than one. */
  bases: readonly Basis[]
  defaultBasis: Basis
}

export const GEOGRAPHIES: Record<GeographyId, Geography> = {
  // Natural Earth's default country polygons follow its de facto policy (who administers the
  // ground), hence `control`.
  modern: {
    id: 'modern',
    label: 'Modern countries',
    provider: 'Natural Earth',
    license: 'Public domain',
    attribution: 'Basemap: Natural Earth (public domain)',
    land: 'natural-earth',
    loader: 'natural-earth-countries',
    tiered: true,
    bases: ['control'],
    defaultBasis: 'control',
  },
}

export const DEFAULT_GEOGRAPHY: GeographyId = 'modern'

export const GEOGRAPHY_LIST: Geography[] = Object.values(GEOGRAPHIES)

/** Whether a raw string (e.g. a hash parameter) names a registered geography. */
export function isGeographyId(raw: string): raw is GeographyId {
  return Object.hasOwn(GEOGRAPHIES, raw)
}
