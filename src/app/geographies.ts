// Geography registry: the political geographies a map can be drawn on. A geography supplies the
// units that region datasets join to (and whose borders the base draws) plus the land under them.
// Each row names its land source and unit loader by KEY; geography-providers.ts maps the keys to
// loaders, so this module stays pure data (no DOM, no d3, no engine runtime) and Node-importable,
// like catalog.ts: the hash parser, the binding policy, the composer and the generated ledger all
// read the same rows.
//
// The registry is open: another geography (historical polities, a fictional world) is a new row
// plus a provider, not a refactor of the callers.

import type { UnitParts } from './unit-parts'

/** A registered geography: modern countries, and historical polities resolved at a year. */
export type GeographyId = 'modern' | 'polities'

/**
 * Which border relation a geography's units follow, in BorderDrift's vocabulary: `control` (de
 * facto administration), `sovereign` (recognised sovereignty), `claim` (claimed territory).
 */
export const BASES = ['control', 'sovereign', 'claim'] as const
export type Basis = (typeof BASES)[number]

/** Whether a raw value (e.g. an entry of a fetched manifest) names a basis. */
export const isBasis = (raw: unknown): raw is Basis => (BASES as readonly unknown[]).includes(raw)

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
  /** whether the land changes with the base-geometry tier (so a zoom across tiers redraws it). */
  tiered: boolean
}

export const LAND_SOURCES: Record<LandSourceId, LandSource> = {
  // Same credit string as the modern geography, so a modern map shows it once.
  'natural-earth': {
    id: 'natural-earth',
    label: 'Natural Earth land',
    provider: 'Natural Earth',
    license: 'Public domain',
    attribution: 'Basemap: Natural Earth (public domain)',
    tiered: true,
  },
}

/** Unit loaders, keyed for geography-providers.ts. */
export type UnitLoaderId = 'natural-earth-countries' | 'cliopatria-polities'

/** Numeric fields a geography's resolved units can carry in `properties`, which a region dataset
 *  may read as its values (`{ mode: 'unit', field }`). `color` is a build-time identity palette
 *  index; `area` is the source's own area in km². */
export type UnitField = 'color' | 'groupColor' | 'area'

/** Text fields a geography's resolved units can carry, which a region dataset may show as each
 *  unit's name in its tooltip instead of `name` (`unitName`), or label units by (`labelBy`).
 *  `compositeName` names the unit within the composite it belonged to ("Holy Roman Empire (Kingdom
 *  of Bohemia)"); `compositeGroup` names the composite alone ("Holy Roman Empire"), or the unit when
 *  it belonged to none. */
export type UnitNameField = 'compositeName' | 'compositeGroup'

/** A credit link's target meaning "this row's own entry on the sources page" (credits.ts resolves it
 *  to the row's ledger anchor), so a row can link its "modified" to the changes it ships. */
export const LEDGER_ENTRY = 'ledger:entry'

/** Links inside a row's credit: each key is a phrase that occurs in that row's `attribution`, each
 *  value an absolute URL or LEDGER_ENTRY. Licence names link to their deeds without being listed. */
export type CreditLinks = Readonly<Record<string, string>>

export interface Geography {
  id: GeographyId
  label: string
  /** ledger fields, with the same meaning as a Dataset's: rendered as in-app attribution whenever
   *  this geography's land or units are drawn, and generated into docs/DATA_SOURCES.md. */
  provider: string
  license: string
  /** the in-app credit: short (source, release, licence; "modified" when changes ship). A licence
   *  name in it is rendered as a link to the deed (credits.ts). */
  attribution: string
  /** links inside `attribution` (the source's DOI, the changes shipped). */
  creditLinks?: CreditLinks
  /** the changes shipped, for a modified source: stated in full in the generated ledger. */
  changes?: string
  /** how to read the drawn units, in one sentence (what the borders assert, what they are drawn
   *  from): shown in the composer whenever these units drew, and in the ledger. */
  note?: string
  /** the rest of the reading note, disclosed on demand in the composer and in full in the ledger. */
  noteDetail?: string
  /** the land drawn under the units (the base's land fill). */
  land: LandSourceId
  /** the loader that yields this geography's drawable units. */
  loader: UnitLoaderId
  /** whether the units change with the base-geometry tier (so a zoom across tiers reloads them). */
  tiered: boolean
  /** the numeric unit fields this geography's resolved units carry (see `UnitField`). */
  unitFields: readonly UnitField[]
  /** the text unit fields they carry (see `UnitNameField`). */
  unitNames: readonly UnitNameField[]
  /** how the size channels treat a multipart unit (see `UnitParts`): `scattered` for units whose
   *  parts can lie oceans apart, so a bubble lands on the unit and a cartogram keeps its parts in place. */
  unitParts: UnitParts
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
    unitFields: [],
    unitNames: [],
    unitParts: 'whole',
    bases: ['control'],
    defaultBasis: 'control',
  },
  // Seshat's Cliopatria: polities reconstructed from 508 source maps, as records over inclusive year
  // spans, shipped as a manifest plus interval chunks (polities-format.ts). Leaf polities only (the
  // composite groups duplicate their members' geometry). The source has no de jure concept: every
  // record asserts `control`. Land stays Natural Earth's, so land changes tier on zoom while the
  // polity units (one detail tier) do not.
  polities: {
    id: 'polities',
    label: 'Historical polities',
    provider: 'Seshat Global History Databank, Cliopatria v0.2.2 (doi:10.5281/zenodo.24518977)',
    license: 'CC BY 4.0',
    attribution: 'Polities: Seshat Global History Databank, Cliopatria v0.2.2, CC BY 4.0, modified',
    creditLinks: { 'Cliopatria v0.2.2': 'https://doi.org/10.5281/zenodo.24518977', modified: LEDGER_ENTRY },
    note: 'A reconstruction from 508 source maps, not a survey; borders show who controlled the ground, not claims or recognised sovereignty.',
    noteDetail:
      'Each state holds between two source maps and is not verified for every year in between, and frontiers in sparsely documented regions are drawn conservatively. Polygons were traced from rasters and do not always follow the basemap’s coastlines; they are drawn as published, not clipped, so some fill extends over water and small islands keep their shape.',
    changes: 'leaf polities only (composite and relation rows not drawn); coordinates snapped to a 1e5 world grid; rings rewound to d3 winding',
    land: 'natural-earth',
    loader: 'cliopatria-polities',
    tiered: false,
    unitFields: ['color', 'groupColor', 'area'],
    unitNames: ['compositeName', 'compositeGroup'],
    // A colonial empire's record spans continents (the British Colonial Empire in 1900: 89 parts):
    // its whole centroid lies at sea, thousands of km from its land; 1,948 of 11,504 records have
    // their centroid outside the polity.
    unitParts: 'scattered',
    temporal: 'year',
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
