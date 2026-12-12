// Domain-neutral dataset catalog: the single source of truth for what data exists, its
// join kind, its licensing/attribution, and its default colour scale. A dataset is
// display-agnostic (no channel, no encoding baked in); the composer binds it into a channel
// with a scale. World Bank WDI is one *source adapter* (wdiDataset) that emits `region`
// datasets from a flat indicator table; airports/flights are point/pair datasets.
//
// This module is PURE data + types (no import.meta / DOM), so the Node producer
// (scripts/build-data.ts) imports the indicator rows directly. `source.snapshot` is a bare
// filename under public/data/; data-loaders.ts resolves it to a URL (that is the only part
// that knows where snapshots are hosted). Types imported from the engine are type-only and
// erased at runtime, so this stays Node-safe.

// Pure vocabulary only (no DOM/d3), so the Node producer can import this module.
import type { CategoricalClass, DatasetKind, DivergingRamp, OrderedScaleType, RampRef } from '../engine/model'
import type { Taxonomy } from './taxonomy'
import { GEOGRAPHIES } from './geographies'
import type { CreditLinks, GeographyId, UnitField, UnitNameField } from './geographies'
import type { CartogramMode } from './cartogram'
import { KOPPEN_CLASSES } from './koppen-classes'
import { POLITY_PALETTE_SIZE } from './polities-format'

/** Thematic grouping for the composer. Open taxonomy: maritime/environment land in M3,
 *  hazards in M4. */
export type DomainId =
  | 'demographics'
  | 'economy'
  | 'society'
  | 'resources'
  | 'health'
  | 'transport'
  | 'maritime'
  | 'environment'
  | 'hazards'
  | 'history'

export const DOMAIN_ORDER: DomainId[] = [
  'demographics',
  'economy',
  'society',
  'resources',
  'health',
  'transport',
  'maritime',
  'environment',
  'hazards',
  'history',
]

export const DOMAIN_LABELS: Record<DomainId, string> = {
  demographics: 'Demographics',
  economy: 'Economy',
  society: 'Society',
  resources: 'Resources & environment',
  health: 'Health',
  transport: 'Transport',
  maritime: 'Maritime',
  environment: 'Environment',
  hazards: 'Hazards',
  history: 'History',
}

/** A source fetched from a URL: a re-hosted snapshot (basename under public/data/) or a client-side
 *  fetch joined on a key. Only these have a URL. */
export type UrlSource =
  | { mode: 'baked'; snapshot: string } // re-hosted open snapshot; basename under public/data/
  | { mode: 'client'; url: string; join: { sourceKey: string; geomKey: string } }

/** A region dataset whose values are a field of its geography's resolved units (a polity's
 *  identity colour, its dated area): no file of its own, values keyed by unit id at the map's year. */
export interface UnitSource {
  mode: 'unit'
  field: UnitField
}

export type DataSource = UrlSource | UnitSource

/** Colour defaults for a dataset whose values are magnitudes: an ordered scale type the binding may
 *  override, plus the ramp, breaks, and diverging split it draws with. Carries no class table. */
interface OrderedColorDefaults {
  /** default colour scale type when bound to a colour channel; size channels always use sqrt. */
  defaultScale?: OrderedScaleType
  /** default colour ramp: a d3-scale-chromatic scheme name or an explicit CSS stop-list. */
  defaultRamp?: RampRef
  /** `surface`/`threshold`: explicit band breaks (also the producer's contour levels) so the
   *  colour buckets align to the baked bands rather than quantile-derived ones. */
  defaultThresholds?: number[]
  /** `surface`: a diverging colour ramp whose two sides meet at a pivot (sea level for relief). */
  defaultDiverging?: DivergingRamp
  classes?: never
  palette?: never
}

/** Colour for a dataset whose values are class codes: the categorical scale is a property of the
 *  data (never overridden), and the class table it draws with is required. No ramp or breaks. */
interface CategoricalColor {
  defaultScale: 'categorical'
  /** the code book: each class's code, label, and colour (fill, legend, and tooltip read it). */
  classes: readonly CategoricalClass[]
  defaultRamp?: never
  defaultThresholds?: never
  defaultDiverging?: never
  palette?: never
}

/** Colour for a dataset whose values are indexes into a palette assigned at build time (a polity's
 *  identity colour, chosen so neighbours differ): the identity scale is a property of the data
 *  (never overridden), has no legend, and requires its palette. */
interface IdentityColor {
  defaultScale: 'identity'
  palette: readonly string[]
  classes?: never
  defaultRamp?: never
  defaultThresholds?: never
  defaultDiverging?: never
}

/** Where a dataset's values come from. A unit-field source reads its geography's resolved units, so
 *  it is a region dataset that names its geography explicitly; every other row is URL-backed. */
type Sourced =
  | {
      source: UrlSource
      /** `region`: the geography whose unit ids the values are keyed by (default `'modern'`, ISO
       *  numeric countries). A region dataset binds only while its geography is active. Read for
       *  region datasets only. */
      units?: GeographyId
      unitName?: never
      labelBy?: never
    }
  | {
      kind: 'region'
      source: UnitSource
      units: GeographyId
      /** a text field of the units shown as each unit's name in this dataset's tooltip (the composite
       *  view names a unit within its group); default the unit's own name. */
      unitName?: UnitNameField
      /** a text field of the units that labels them on the map (style.labels): units sharing its
       *  value get one label between them (one name per composite); default each unit by its name. */
      labelBy?: UnitNameField
    }

interface DatasetBase {
  id: string
  label: string
  kind: DatasetKind
  domain: DomainId
  /** ledger fields (rendered as in-app attribution and generated into docs/DATA_SOURCES.md). */
  provider: string
  license: string
  attribution: string
  /** `surface`: the field has land values (relief), so the base drops its land fill and the surface
   *  shows through. Omit for ocean-only surfaces (SST) so land keeps its normal fill. */
  coversLand?: boolean
  /** month-resolved snapshot: the baked file is per-month (`<id>-MM.json`) and the active month
   *  (from the composer's global month control) selects which one loads. Winds, currents, SST. */
  temporal?: 'monthly'
  /** for `pair` datasets: the `point` dataset whose ids the endpoints reference. */
  endpointsFrom?: string
  /** the disjoint LEAF fields this layer's value sums over (point: vessel-type counts, default
   *  `[value]`; lines: traffic classes, default `[magnitude]`). Datasets sharing one snapshot
   *  merge by unioning these fields and summing once, so an aggregate (Cargo) and its members
   *  never double-count; the renderer merges the top-most selected node in the taxonomy. */
  valueFields?: string[]
  /** a finer geometry tier exists at `<snapshot>-fine.json`, fetched when the user zooms in past the
   *  coarse default (WP-2 lazy geometry). The plain snapshot is the coarse tier. Heavy line/surface
   *  layers only (rivers today), so the world-fit view draws light geometry and detail loads on zoom. */
  hasFineTier?: boolean
  /** links inside `attribution` (see geographies.ts `CreditLinks`). */
  creditLinks?: CreditLinks
  /** region: what the value means on the area (cartogram) channel (see `CartogramMode`); default
   *  `magnitude`. `density` for a value that is itself an area. */
  cartogram?: CartogramMode
  /** what a reader should know about this dataset specifically, in one sentence: shown under the
   *  dataset in the composer and generated into the ledger. How to read the units it is drawn on
   *  belongs to the geography's note. */
  note?: string
  /** the rest of the note, disclosed on demand in the composer and in full in the ledger. */
  noteDetail?: string
}

/** A dataset row. Its colour defaults are ordered (magnitudes), categorical (class codes) or identity
 *  (palette indexes); a categorical row without a class table, an identity row without a palette, or
 *  a unit-field row without an explicit region geography does not compile. */
export type Dataset = DatasetBase & Sourced & (OrderedColorDefaults | CategoricalColor | IdentityColor)

// ── World Bank WDI indicator table (shared with the producer) ─────────────────────────────
// `id` is the dataset id and the wdi-<id>.json snapshot basename; `code` is the WB v2 code;
// `ramp` is the default colour ramp; `scale` overrides the default (linear) where the data is
// magnitude-skewed (money/counts → log; distributions → quantile).
export interface WdiIndicator {
  id: string
  label: string
  code: string
  domain: DomainId
  ramp: string
  scale?: OrderedScaleType
  /** signed indicator: a diverging ramp around a pivot (zero) so sign reads at a glance; overrides
   *  `ramp` for the fill. The default `linear` scale renders it as continuous half-ramps. */
  diverging?: DivergingRamp
}

// Shared diverging ramp for signed indicators (net migration, growth, FDI): blue below zero, red
// above, meeting at a pale neutral at the pivot. A colourblind-safe RdBu split; each side runs
// pivot-outward per DivergingRamp's convention (below: deep blue → pale; above: pale → deep red).
export const SIGNED_DIVERGING: DivergingRamp = {
  pivot: 0,
  below: ['#2166ac', '#4393c3', '#92c5de', '#d1e5f0'],
  above: ['#fddbc7', '#f4a582', '#d6604d', '#b2182b'],
}

export const WDI_INDICATORS: WdiIndicator[] = [
  // ── Demographics ──────────────────────────────────────────────────────────────
  { id: 'population', label: 'Population', code: 'SP.POP.TOTL', domain: 'demographics', ramp: 'YlGnBu', scale: 'quantile' },
  { id: 'pop-density', label: 'Population density (per km²)', code: 'EN.POP.DNST', domain: 'demographics', ramp: 'YlGnBu', scale: 'quantile' },
  { id: 'pop-growth', label: 'Population growth (%/yr)', code: 'SP.POP.GROW', domain: 'demographics', ramp: 'RdBu', diverging: SIGNED_DIVERGING },
  { id: 'life-expectancy', label: 'Life expectancy (years)', code: 'SP.DYN.LE00.IN', domain: 'demographics', ramp: 'RdYlGn' },
  { id: 'fertility', label: 'Fertility rate (births/woman)', code: 'SP.DYN.TFRT.IN', domain: 'demographics', ramp: 'BuPu' },
  { id: 'urban-pct', label: 'Urban population (%)', code: 'SP.URB.TOTL.IN.ZS', domain: 'demographics', ramp: 'PuBu' },
  { id: 'infant-mortality', label: 'Infant mortality (per 1k births)', code: 'SP.DYN.IMRT.IN', domain: 'demographics', ramp: 'OrRd' },
  { id: 'net-migration', label: 'Net migration', code: 'SM.POP.NETM', domain: 'demographics', ramp: 'RdBu', diverging: SIGNED_DIVERGING },

  // ── Economy ───────────────────────────────────────────────────────────────────
  { id: 'gdp', label: 'GDP (current US$)', code: 'NY.GDP.MKTP.CD', domain: 'economy', ramp: 'YlGn', scale: 'log' },
  { id: 'gdp-per-capita', label: 'GDP per capita (US$)', code: 'NY.GDP.PCAP.CD', domain: 'economy', ramp: 'Greens', scale: 'log' },
  { id: 'gdp-per-capita-ppp', label: 'GDP per capita, PPP (int$)', code: 'NY.GDP.PCAP.PP.CD', domain: 'economy', ramp: 'Greens', scale: 'log' },
  { id: 'gdp-growth', label: 'GDP growth (%/yr)', code: 'NY.GDP.MKTP.KD.ZG', domain: 'economy', ramp: 'RdBu', diverging: SIGNED_DIVERGING },
  { id: 'fdi-net-inflows', label: 'FDI net inflows (% of GDP)', code: 'BX.KLT.DINV.WD.GD.ZS', domain: 'economy', ramp: 'RdBu', diverging: SIGNED_DIVERGING },
  { id: 'gni-per-capita', label: 'GNI per capita (US$)', code: 'NY.GNP.PCAP.CD', domain: 'economy', ramp: 'Greens', scale: 'log' },
  { id: 'inflation', label: 'Inflation (%/yr)', code: 'FP.CPI.TOTL.ZG', domain: 'economy', ramp: 'OrRd' },
  { id: 'unemployment', label: 'Unemployment (%)', code: 'SL.UEM.TOTL.ZS', domain: 'economy', ramp: 'OrRd' },
  { id: 'gini', label: 'Gini index', code: 'SI.POV.GINI', domain: 'economy', ramp: 'YlOrRd' },
  { id: 'exports-pct-gdp', label: 'Exports (% of GDP)', code: 'NE.EXP.GNFS.ZS', domain: 'economy', ramp: 'BuGn' },
  { id: 'tourism-arrivals', label: 'Tourism arrivals', code: 'ST.INT.ARVL', domain: 'economy', ramp: 'YlOrBr', scale: 'log' },
  { id: 'tax-revenue', label: 'Tax revenue (% of GDP)', code: 'GC.TAX.TOTL.GD.ZS', domain: 'economy', ramp: 'BuGn' },

  // ── Society (connectivity, education, research) ───────────────────────────────────
  { id: 'internet-users', label: 'Internet users (%)', code: 'IT.NET.USER.ZS', domain: 'society', ramp: 'GnBu' },
  { id: 'mobile-subs', label: 'Mobile subscriptions (per 100)', code: 'IT.CEL.SETS.P2', domain: 'society', ramp: 'BuPu' },
  { id: 'literacy', label: 'Adult literacy (%)', code: 'SE.ADT.LITR.ZS', domain: 'society', ramp: 'YlGn' },
  { id: 'secondary-enrolment', label: 'Secondary enrolment (% gross)', code: 'SE.SEC.ENRR', domain: 'society', ramp: 'YlGnBu' },
  { id: 'rnd-spend', label: 'R&D spending (% of GDP)', code: 'GB.XPD.RSDV.GD.ZS', domain: 'society', ramp: 'Purples' },

  // ── Resources / environment ─────────────────────────────────────────────────────
  { id: 'co2-per-capita', label: 'CO₂ per capita (t)', code: 'EN.GHG.CO2.PC.CE.AR5', domain: 'resources', ramp: 'OrRd' },
  { id: 'forest-pct', label: 'Forest area (%)', code: 'AG.LND.FRST.ZS', domain: 'resources', ramp: 'Greens' },
  { id: 'arable-pct', label: 'Arable land (%)', code: 'AG.LND.ARBL.ZS', domain: 'resources', ramp: 'YlGn' },
  { id: 'agri-land-pct', label: 'Agricultural land (%)', code: 'AG.LND.AGRI.ZS', domain: 'resources', ramp: 'YlGn' },
  { id: 'renewable-energy-pct', label: 'Renewable energy (% of final)', code: 'EG.FEC.RNEW.ZS', domain: 'resources', ramp: 'Greens' },
  { id: 'electricity-access-pct', label: 'Electricity access (%)', code: 'EG.ELC.ACCS.ZS', domain: 'resources', ramp: 'YlOrBr' },
  { id: 'energy-use', label: 'Energy use per capita (kg oil eq)', code: 'EG.USE.PCAP.KG.OE', domain: 'resources', ramp: 'OrRd', scale: 'log' },
  { id: 'freshwater-per-capita', label: 'Renewable freshwater per capita (m³)', code: 'ER.H2O.INTR.PC', domain: 'resources', ramp: 'PuBu', scale: 'log' },
  { id: 'land-area', label: 'Land area (km²)', code: 'AG.LND.TOTL.K2', domain: 'resources', ramp: 'BuGn', scale: 'quantile' },
  { id: 'protected-areas', label: 'Terrestrial protected areas (%)', code: 'ER.LND.PTLD.ZS', domain: 'resources', ramp: 'BuGn' },

  // ── Health ──────────────────────────────────────────────────────────────────────
  { id: 'health-spend-pct-gdp', label: 'Health spending (% of GDP)', code: 'SH.XPD.CHEX.GD.ZS', domain: 'health', ramp: 'RdPu' },
  { id: 'physicians', label: 'Physicians (per 1k)', code: 'SH.MED.PHYS.ZS', domain: 'health', ramp: 'RdYlGn' },
  { id: 'hospital-beds', label: 'Hospital beds (per 1k)', code: 'SH.MED.BEDS.ZS', domain: 'health', ramp: 'RdYlGn' },
  { id: 'under5-mortality', label: 'Under-5 mortality (per 1k)', code: 'SH.DYN.MORT', domain: 'health', ramp: 'OrRd' },
  { id: 'dpt-immunization', label: 'DPT immunization (% of children)', code: 'SH.IMM.IDPT', domain: 'health', ramp: 'YlGn' },
]

function wdiDataset(ind: WdiIndicator): Dataset {
  return {
    id: ind.id,
    label: ind.label,
    kind: 'region',
    domain: ind.domain,
    source: { mode: 'baked', snapshot: `wdi-${ind.id}.json` },
    provider: 'World Bank WDI',
    license: 'CC-BY 4.0',
    attribution: `${ind.label}: World Bank (${ind.code}, CC-BY 4.0) · ISO-3166 crosswalk`,
    defaultScale: ind.scale ?? 'linear',
    defaultRamp: ind.ramp,
    ...(ind.diverging ? { defaultDiverging: ind.diverging } : {}),
  }
}

// ── Shipping lanes (one snapshot, many traffic weightings) ────────────────────────────────
// The lane geometry (Shipping-Lanes, CC BY-SA) carries per-feature AIS traffic by vessel class
// (World Bank/IMF Global Ship Density, CC BY 4.0). `fields` are the disjoint LEAF vessel classes
// a layer covers; any selection merges by unioning fields (no double-count). Cargo and Non-cargo
// are PARENT aggregates (not leaves) - `LANE_TAXONOMY` nests the leaves under them, and the
// composer renders that nesting as an indented tree.
const CARGO_LEAVES = ['commercial', 'oilgas']
const OTHER_LEAVES = ['passenger', 'leisure', 'fishing']
interface LaneLayer { id: string; label: string; fields?: string[] }
const SHIPPING_LANES: LaneLayer[] = [
  { id: 'shipping', label: 'Shipping lanes (network)' },
  { id: 'shipping-all', label: 'All traffic', fields: [...CARGO_LEAVES, ...OTHER_LEAVES] },
  { id: 'shipping-cargo', label: 'Cargo', fields: CARGO_LEAVES },
  { id: 'shipping-commercial', label: 'Commercial', fields: ['commercial'] },
  { id: 'shipping-oilgas', label: 'Oil & gas', fields: ['oilgas'] },
  { id: 'shipping-others', label: 'Non-cargo', fields: OTHER_LEAVES },
  { id: 'shipping-passenger', label: 'Passenger', fields: ['passenger'] },
  { id: 'shipping-leisure', label: 'Leisure', fields: ['leisure'] },
  { id: 'shipping-fishing', label: 'Fishing', fields: ['fishing'] },
]

/** Parent -> children over lane dataset ids: All -> {Cargo, Non-cargo} -> leaf classes. Drives
 *  both the nested-tree rendering and the parent/child checkbox cascade. */
export const LANE_TAXONOMY: Taxonomy = {
  'shipping-all': ['shipping-cargo', 'shipping-others'],
  'shipping-cargo': ['shipping-commercial', 'shipping-oilgas'],
  'shipping-others': ['shipping-passenger', 'shipping-leisure', 'shipping-fishing'],
}
const LANE_TRAFFIC_ATTRIB =
  'Shipping lanes: newzealandpaul/Shipping-Lanes (CC BY-SA 4.0); traffic weight: World Bank/IMF Global Ship Density (AIS 2015-2021, CC BY 4.0)'
function laneDataset(l: LaneLayer): Dataset {
  return {
    id: l.id,
    label: l.label,
    kind: 'lines',
    domain: 'maritime',
    source: { mode: 'baked', snapshot: 'shipping.json' },
    provider: l.fields ? 'Shipping-Lanes + Global Ship Density' : 'newzealandpaul/Shipping-Lanes',
    license: l.fields ? 'CC BY-SA 4.0 (lanes) · CC BY 4.0 (density)' : 'CC BY-SA 4.0',
    attribution: l.fields ? LANE_TRAFFIC_ATTRIB : 'Shipping lanes: newzealandpaul/Shipping-Lanes (CC BY-SA 4.0) — real lane network',
    ...(l.fields ? { valueFields: l.fields } : {}),
  }
}

// ── Seaports (one snapshot, several vessel-type weightings) ────────────────────────────────
// `Seaports` (all vessels) is the root; the cargo vessel types are its children directly - the
// only breakdown PortWatch gives is cargo, so there is no intermediate "Cargo" node to add. The
// renderer merges the top-most selected node, so Seaports shows the real all-vessels total and a
// subtype shows that type's volume (container hubs vs tanker terminals read differently).
interface PortLayer { id: string; label: string; fields?: string[] }
const SEAPORTS: PortLayer[] = [
  { id: 'ports', label: 'Seaports (all vessels)' },
  { id: 'ports-container', label: 'Container', fields: ['container'] },
  { id: 'ports-tanker', label: 'Tanker', fields: ['tanker'] },
  { id: 'ports-drybulk', label: 'Dry bulk', fields: ['dryBulk'] },
]

/** Seaports -> cargo vessel types: nested tree + parent/child cascade (mirrors LANE_TAXONOMY). */
export const PORT_TAXONOMY: Taxonomy = {
  ports: ['ports-container', 'ports-tanker', 'ports-drybulk'],
}
const PORT_ATTRIB =
  'Seaports: NGA World Port Index (public domain) joined to IMF PortWatch AIS vessel traffic'
function portDataset(p: PortLayer): Dataset {
  return {
    id: p.id,
    label: p.label,
    kind: 'point',
    domain: 'maritime',
    source: { mode: 'baked', snapshot: 'ports.json' },
    provider: 'NGA World Port Index + IMF PortWatch',
    license: 'Public domain (WPI) · IMF PortWatch (attribution)',
    attribution: `${PORT_ATTRIB} — sized by ${p.fields ? p.label.toLowerCase() : 'total'} vessel count`,
    ...(p.fields ? { valueFields: p.fields } : {}),
  }
}

// ── Hypsometric relief constants (shared by the producer and the catalog) ─────────────────
// One list of elevation levels in metres, used BOTH as the producer's d3-contour cut levels
// AND as the colour-scale thresholds, so each baked band's value equals a break and gets its
// own swatch. Spans deep ocean to high summits, symmetric enough around sea level (0) that the
// diverging ramp's seam lands at the coastline.
export const HYPSOMETRIC_LEVELS = [-8000, -4000, -2000, -1000, -200, 0, 200, 500, 1000, 2000, 4000]

// The diverging sea/land ramp, meeting at sea level. Below: deep navy → pale shelf blue;
// above: lowland green → tan → upland brown → snow white. Custom stop-lists (not a stock d3
// scheme) tuned for app coherence; each side runs pivot-outward across its bands.
export const HYPSOMETRIC_RAMP: DivergingRamp = {
  pivot: 0,
  below: ['#0a2540', '#0e4a6e', '#1f77b4', '#5ba3d0', '#9ecae1'],
  above: ['#2e7d32', '#8bc34a', '#e6d27a', '#b5834f', '#8a6240', '#f5f5f5'],
}

// ── Sea-surface temperature constants (shared by the producer and the catalog) ────────────
// Band cut levels in °C, used BOTH as the producer's d3-contour levels AND the colour
// thresholds, and FIXED across all 12 months so a July map and a January map share one scale
// and read as directly comparable. Spans polar water (~-2) to the tropical warm pool (~30).
export const SST_LEVELS = [-2, 0, 4, 8, 12, 16, 20, 24, 28, 30]

// Sequential cold→warm thermal ramp (a custom stop-list, like the hypsometric one). Deep blue
// (cold) → cyan/green → yellow → orange → red (warm); monotonically warming, no light midpoint,
// so it reads as an ocean-heat scale rather than a diverging one.
export const SST_RAMP: RampRef = ['#04127a', '#1d54b5', '#2e8bcc', '#25b3a0', '#5fc95a', '#c3d92f', '#f2d024', '#f29423', '#e0562a', '#a11f1a']

// ── Historical polity identity palette (M9) ─────────────────────────────────────────────────────
// The producer assigns each unit (and group) a colour index below POLITY_PALETTE_SIZE so that units
// sharing a border at the same time differ; these are the colours the indexes draw. d3's Set3,
// with two swaps for the dark map (sphere #0d1826, land #2b3644): its grey (#d9d9d9) read as
// no-data and sat within OKLab 0.06 of the pink and the mint, so it becomes a tan (#c49c94); its
// second yellow (#ffed6f, 0.07 from #ffffb3) becomes a golden #ffd92f. Every colour has at least
// 4:1 contrast against the land, and the closest pair (lavender #bebada / blue #80b1d3) is 0.086
// apart in OKLab. Typed to the producer's size, so a palette of another length does not compile.
export const POLITY_PALETTE = [
  '#8dd3c7', '#ffffb3', '#bebada', '#fb8072', '#80b1d3', '#fdb462',
  '#b3de69', '#fccde5', '#c49c94', '#bc80bd', '#ccebc5', '#ffd92f',
] as const satisfies readonly string[] & { length: typeof POLITY_PALETTE_SIZE }

export const DATASETS: Record<string, Dataset> = {
  ...Object.fromEntries(WDI_INDICATORS.map((ind) => [ind.id, wdiDataset(ind)])),
  airports: {
    id: 'airports',
    label: 'Airports',
    kind: 'point',
    domain: 'transport',
    source: { mode: 'baked', snapshot: 'airports.json' },
    provider: 'OpenFlights',
    license: 'Open Database License',
    attribution: 'Airports: OpenFlights (ODbL)',
  },
  flights: {
    id: 'flights',
    label: 'Flight routes',
    kind: 'pair',
    domain: 'transport',
    source: { mode: 'baked', snapshot: 'flights.json' },
    provider: 'OpenFlights',
    license: 'Open Database License',
    attribution: 'Flight routes: OpenFlights (ODbL) — top routes by frequency',
    endpointsFrom: 'airports',
  },
  ...Object.fromEntries(SEAPORTS.map((p) => [p.id, portDataset(p)])),
  ...Object.fromEntries(SHIPPING_LANES.map((l) => [l.id, laneDataset(l)])),
  winds: {
    id: 'winds',
    label: 'Surface winds',
    kind: 'grid',
    domain: 'environment',
    source: { mode: 'baked', snapshot: 'winds.json' },
    provider: 'FNMOC via NOAA CoastWatch ERDDAP',
    license: 'Public domain (US Gov)',
    attribution: 'Winds: FNMOC 10 m ocean surface winds via NOAA CoastWatch ERDDAP (public domain) — monthly climatology, streamlines',
    defaultRamp: 'YlOrRd',
    temporal: 'monthly',
  },
  currents: {
    id: 'currents',
    label: 'Ocean currents',
    kind: 'grid',
    domain: 'environment',
    source: { mode: 'baked', snapshot: 'currents.json' },
    provider: 'Aviso via NOAA CoastWatch ERDDAP',
    license: 'Aviso+ altimetry (attribution)',
    attribution: 'Currents: Aviso geostrophic surface currents via NOAA CoastWatch ERDDAP — monthly climatology, streamlines',
    defaultRamp: 'PuBuGn',
    temporal: 'monthly',
  },
  // ── Sea-surface temperature (M5b): real OISST monthly climatology as contour bands ───────
  sst: {
    id: 'sst',
    label: 'Sea-surface temperature',
    kind: 'surface',
    domain: 'environment',
    source: { mode: 'baked', snapshot: 'sst.json' },
    provider: 'NOAA OISST v2.1 via NOAA ERDDAP',
    license: 'Public domain (US Gov)',
    attribution: 'SST: NOAA OISST v2.1 monthly climatology (public domain) via NOAA ERDDAP — contour bands, °C',
    defaultScale: 'threshold',
    defaultThresholds: SST_LEVELS,
    defaultRamp: SST_RAMP,
    temporal: 'monthly',
  },
  // ── Elevation & bathymetry (M5): real ETOPO relief as hypsometric contour bands ──────────
  elevation: {
    id: 'elevation',
    label: 'Elevation & bathymetry',
    kind: 'surface',
    domain: 'environment',
    source: { mode: 'baked', snapshot: 'elevation.json' },
    provider: 'NOAA NGDC (ETOPO1) via NOAA CoastWatch ERDDAP',
    license: 'Public domain (US Gov)',
    attribution: 'Relief: ETOPO1 global relief (NOAA NGDC, public domain) via NOAA CoastWatch ERDDAP — hypsometric contour bands',
    defaultScale: 'threshold',
    defaultThresholds: HYPSOMETRIC_LEVELS,
    defaultDiverging: HYPSOMETRIC_RAMP,
    coversLand: true,
  },
  // ── Köppen-Geiger climate zones (M8): a classified land surface, one polygon set per class ──
  koppen: {
    id: 'koppen',
    label: 'Köppen climate zones',
    kind: 'surface',
    domain: 'environment',
    source: { mode: 'baked', snapshot: 'koppen.json' },
    // Licence: the versioned DataCite record (the primary statement for this release) declares CC BY
    // 4.0, as does the publisher's text; the publisher page's licence link opens the BY-NC deed and
    // the Figshare licence field is empty. Evidence recorded in M8's step 2 gate.
    provider: 'Beck et al. 2023, Scientific Data, via Figshare (doi:10.6084/m9.figshare.21789074.v2)',
    license: 'CC BY 4.0 (versioned DataCite record)',
    attribution:
      'Climate zones: Köppen-Geiger 1991–2020, Beck et al. 2023, Scientific Data, doi:10.6084/m9.figshare.21789074.v2, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); changed: 0.5° raster converted to class polygons',
    defaultScale: 'categorical',
    classes: KOPPEN_CLASSES,
    coversLand: true,
  },
  // ── Hazards (M4): earthquakes, volcanoes, plate boundaries ──────────────────────────────
  'quakes-recent': {
    id: 'quakes-recent',
    label: 'Earthquakes (recent, significant)',
    kind: 'point',
    domain: 'hazards',
    source: { mode: 'baked', snapshot: 'quakes-recent.json' },
    provider: 'USGS',
    license: 'Public domain (US Gov)',
    attribution: 'Earthquakes: USGS FDSN event catalog (public domain); strongest events in a rolling 24-month window, sized by magnitude',
  },
  'quakes-historic': {
    id: 'quakes-historic',
    label: 'Earthquakes (great, since 1900)',
    kind: 'point',
    domain: 'hazards',
    source: { mode: 'baked', snapshot: 'quakes-historic.json' },
    provider: 'USGS',
    license: 'Public domain (US Gov)',
    attribution: 'Earthquakes: USGS FDSN event catalog (public domain); M 7+ since 1900, sized by magnitude',
  },
  volcanoes: {
    id: 'volcanoes',
    label: 'Volcanoes',
    kind: 'point',
    domain: 'hazards',
    source: { mode: 'baked', snapshot: 'volcanoes.json' },
    provider: 'NOAA NCEI',
    license: 'Public domain (US Gov)',
    attribution: 'Volcanoes: NOAA NCEI Significant Volcanic Eruptions (public domain); sized by summit elevation',
  },
  'plate-boundaries': {
    id: 'plate-boundaries',
    label: 'Tectonic plate boundaries',
    kind: 'lines',
    domain: 'hazards',
    source: { mode: 'baked', snapshot: 'plate-boundaries.json' },
    provider: 'fraxen/tectonicplates (Bird 2003)',
    license: 'ODC-BY 1.0',
    attribution: 'Plate boundaries: Hugo Ahlenius / Nordpil / Peter Bird, tectonicplates (ODC-BY 1.0); data from Bird (2003)',
  },
  // ── Reference geography (M4): cities, rivers ─────────────────────────────────────────────
  cities: {
    id: 'cities',
    label: 'World cities',
    kind: 'point',
    domain: 'demographics',
    source: { mode: 'baked', snapshot: 'cities.json' },
    provider: 'Natural Earth',
    license: 'Public domain',
    attribution: 'Cities: Natural Earth populated places (public domain); largest by population, sized by max population',
  },
  rivers: {
    id: 'rivers',
    label: 'Rivers & lakes',
    kind: 'lines',
    domain: 'environment',
    source: { mode: 'baked', snapshot: 'rivers.json' },
    provider: 'Natural Earth',
    license: 'Public domain',
    attribution: 'Rivers & lakes: Natural Earth 50m rivers + lake centerlines (public domain); major rivers drawn wider by Natural Earth rank',
    // Per-feature inverted scalerank drives lane width (major rivers wider); see buildRivers.
    valueFields: ['rank'],
    // Heaviest line layer: the coarse default (rivers.json, ~33k vertices) keeps the world-fit view
    // light, and the finer tier (rivers-fine.json, ~107k vertices) loads once zoom leaves the default
    // base tier.
    hasFineTier: true,
  },
  // ── Historical polities (M9): the polity map's own identity colouring ─────────────────────
  // Colour-only (a palette index is a class code, not a magnitude), so it binds the choropleth and
  // never a size channel (binding-policy.ts). Its values are the units' build-time colour indexes.
  polity: {
    id: 'polity',
    label: 'Polities (identity colour)',
    kind: 'region',
    domain: 'history',
    units: 'polities',
    source: { mode: 'unit', field: 'color' },
    provider: GEOGRAPHIES.polities.provider,
    license: GEOGRAPHIES.polities.license,
    // The same credit as the geography's units, so a polity map shows it once, with the same links.
    attribution: GEOGRAPHIES.polities.attribution,
    defaultScale: 'identity',
    palette: POLITY_PALETTE,
    note: 'Polities that coexist and share a border get different colours.',
  },
  // Composite identity (G4): each unit coloured as the outermost composite it belonged to at the start
  // of its record (an empire, a confederation), the producer's choice, read as shipped; a unit in no
  // composite keeps its own colour. Colour-only like `polity`. The tooltip names the unit within its
  // composite. Relation rows (personal unions, vassalage) are not drawn or named (deferred).
  'polity-composite': {
    id: 'polity-composite',
    label: 'Polities by composite (identity colour)',
    kind: 'region',
    domain: 'history',
    units: 'polities',
    source: { mode: 'unit', field: 'groupColor' },
    unitName: 'compositeName',
    // Labels name the composite once (one "Holy Roman Empire" over all its members), not each member.
    labelBy: 'compositeGroup',
    provider: GEOGRAPHIES.polities.provider,
    license: GEOGRAPHIES.polities.license,
    attribution: GEOGRAPHIES.polities.attribution,
    defaultScale: 'identity',
    palette: POLITY_PALETTE,
    note: 'Each polity takes the colour of the outermost composite (an empire, a confederation) it belonged to when its record starts; polities outside any composite keep their own colour.',
  },
  // Source area: each record's own km² figure (dated: it changes between records), bindable to every
  // region channel. Heavy-tailed (city-states to empires), so quantile colour like `land-area`; size
  // channels use their sqrt scale.
  'polity-area': {
    id: 'polity-area',
    label: 'Polity area (km², source)',
    kind: 'region',
    domain: 'history',
    units: 'polities',
    source: { mode: 'unit', field: 'area' },
    provider: GEOGRAPHIES.polities.provider,
    license: GEOGRAPHIES.polities.license,
    attribution: GEOGRAPHIES.polities.attribution,
    defaultScale: 'quantile',
    defaultRamp: 'BuGn',
    // An area on the area channel: drawn at its km², not scaled by it on top of its own size.
    cartogram: 'density',
    note: 'The source’s area for the whole record in km², not the area of the polygon as drawn here; it changes from one record of a polity to the next.',
  },
  // ── Submarine cables (M4, maritime): the other network under the sea ─────────────────────
  cables: {
    id: 'cables',
    label: 'Submarine cables',
    kind: 'lines',
    domain: 'maritime',
    source: { mode: 'baked', snapshot: 'cables.json' },
    provider: 'OpenStreetMap',
    license: 'ODbL',
    attribution: 'Submarine cables: © OpenStreetMap contributors (ODbL) via Overpass',
  },
}

export const DATASET_LIST: Dataset[] = Object.values(DATASETS)

/** Datasets of a given kind, in catalog order (for populating a channel's dataset options). */
export function datasetsOfKind(kind: DatasetKind): Dataset[] {
  return DATASET_LIST.filter((d) => d.kind === kind)
}
