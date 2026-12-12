// Dependency-free core vocabulary: the enums, small interfaces, and pure predicates over them that
// describe the map model (primitives, channels, dataset kinds, scales) with NO imports - not d3, not geojson,
// not DOM. This lets pure consumers (the app catalog, the Node data producer) share the
// exact same types without dragging the DOM-dependent engine (render/primitives) into a
// non-DOM TypeScript program. types.ts re-exports these alongside the DOM/d3-bound types.

/**
 * The rendering primitives - the low-level draw routines. A channel names a primitive;
 * topic content is data over these, not new code. `region-symbol` draws centroid bubbles;
 * `field` draws gridded vector streamlines (winds, ocean currents); `surface` fills baked
 * scalar contour bands by value (elevation/bathymetry relief, heatmaps).
 */
export type Primitive = 'base' | 'region' | 'region-symbol' | 'point' | 'flow' | 'field' | 'surface'

/**
 * A display-mode channel: how a dataset's values map to a visual channel. Channels carry a
 * capacity (see `ChannelCapacity`) and target one primitive. This is the public display
 * axis; `Primitive` is the renderer it dispatches to.
 */
export type ChannelId = 'base' | 'choropleth' | 'area' | 'bubble' | 'marker' | 'arc' | 'field' | 'lane' | 'surface'

/**
 * Channel capacity - how many datasets a channel can legibly hold at once.
 *   single      - one dataset (a second selection replaces the first): choropleth/area/bubble.
 *   multi       - many datasets, distinguished by style: marker/arc.
 *   structural  - not a data binding (the base geometry).
 */
export type ChannelCapacity = 'single' | 'multi' | 'structural'

/**
 * The dataset kinds a channel can bind.
 *   region - values keyed by the unit id of the active geography.
 *   point  - lon/lat markers.
 *   pair   - flow endpoints (two point ids).
 *   grid    - a gridded vector field (winds, currents), baked to streamline LineStrings.
 *   lines   - a baked LineString network (shipping lanes), drawn as context geometry.
 *   surface - value-carrying polygons drawn as a full-map background: contoured scalar bands
 *             (elevation, SST) or classified areas (climate zones).
 */
export type DatasetKind = 'region' | 'point' | 'pair' | 'grid' | 'lines' | 'surface'

/** Scale types over an ordered numeric domain. `sqrt` is the size default. These are the only
 *  types a binding may override with, and only on a dataset whose own scale is ordered. */
export type OrderedScaleType = 'linear' | 'log' | 'quantile' | 'threshold' | 'sqrt'

/** Scale types over unordered codes: the value names a class, it is not a magnitude. A nominal
 *  scale is a property of the data, so it is never offered as an override. */
export type NominalScaleType = 'categorical' | 'identity'

/** How a value column maps to a color/size channel. */
export type ScaleType = OrderedScaleType | NominalScaleType

// Keyed by the union, so a new nominal type does not compile until it is listed
// here, and the override rule that reads `isNominalScale` cannot silently treat it as ordered.
const NOMINAL_SCALE_TYPES: Record<NominalScaleType, true> = { categorical: true, identity: true }

/** Whether a scale type is nominal (class codes) rather than ordered (magnitudes). */
export function isNominalScale(type: ScaleType): type is NominalScaleType {
  return Object.hasOwn(NOMINAL_SCALE_TYPES, type)
}

/** One declared class of a categorical scale: its code, its reader-facing label, and its colour.
 *  The class table is the single source of truth for fill, legend, and tooltip. */
export interface CategoricalClass {
  value: number
  label: string
  color: string
}

/** Marker glyph for the `point` primitive: distinguishes overlaid point datasets by shape as well
 *  as colour (airports vs volcanoes vs quakes vs cities). `triangle` is point-up. */
export type MarkerShape = 'circle' | 'triangle' | 'square' | 'diamond'

/**
 * A colour ramp reference: either a d3-scale-chromatic scheme name (e.g. "YlGnBu") or an
 * explicit list of CSS colour stops interpolated in order. Lets a dataset supply a stock
 * scheme or a custom palette without the engine hard-coding either.
 */
export type RampRef = string | string[]

/**
 * A diverging colour descriptor: below and above a `pivot` value each get their own ramp. Modular
 * per side (sea vs land for hypsometric relief; sign for signed indicators); each side is a stock
 * scheme or a custom stop-list. Applied by two scale types:
 *   - `threshold` (discrete bands): buckets split at the pivot, so the seam is insensitive to
 *     asymmetric extents. The seam lands exactly on the pivot only when the pivot is one of the
 *     threshold breakpoints (as it is for elevation: 0 ∈ HYPSOMETRIC_LEVELS); else on the nearest.
 *   - `linear` (continuous): two half-ramps meeting at the pivot over a symmetric bound, so a signed
 *     indicator (net migration, growth) reads opposite hues around zero with a neutral midpoint.
 * Each side runs pivot-outward: `below` from extreme→pivot (stop 0 = extreme), `above` from
 * pivot→extreme (stop 0 = pivot), so their inner ends should meet near a light neutral.
 */
export interface DivergingRamp {
  /** value the two ramps meet at (sea level for elevation, zero for signed indicators). Default 0. */
  pivot?: number
  below: RampRef
  above: RampRef
}

/** A scale over an ordered numeric domain. */
export interface OrderedScaleSpec {
  type: OrderedScaleType
  /** color ramp: a d3-scale-chromatic scheme name or an explicit CSS stop-list; ignored by `sqrt`. */
  ramp?: RampRef
  /** explicit breakpoints for `threshold`; if unset, quantile-derived. */
  thresholds?: number[]
  /** diverging colour (`threshold` bands or `linear` continuous): per-side ramps meeting at a pivot.
   *  Overrides `ramp`. */
  diverging?: DivergingRamp
  /** clamp the colour domain to a robust percentile window (default `[0.02, 0.98]`) and enable
   *  `.clamp(true)`, so outliers pin to the endpoints instead of flattening the ramp for everyone
   *  else. `linear` defaults to robust; `log` is opt-in. Set `false` to force the raw min/max extent. */
  robust?: boolean | [number, number]
}

/** A scale over class codes: each value is looked up in `classes`; there is no interpolation and
 *  no domain. A code with no declared class is no-data. */
export interface CategoricalScaleSpec {
  type: 'categorical'
  classes: readonly CategoricalClass[]
}

/** A scale over palette indexes assigned at build time (a historical polity's precomputed colour,
 *  so neighbours differ). Each value is an integer index into `palette`; there is no interpolation
 *  and no domain. An index that is not an integer within the palette is no-data. */
export interface IdentityScaleSpec {
  type: 'identity'
  palette: readonly string[]
}

export type ScaleSpec = OrderedScaleSpec | CategoricalScaleSpec | IdentityScaleSpec

/**
 * A channel definition. `encodes` names the visual variable the dataset values drive;
 * `defaultScaleType` is the scale used when neither the dataset nor the binding specifies
 * one (size channels are intrinsically sqrt, so they pin it here).
 */
export interface Channel {
  readonly id: ChannelId
  readonly label: string
  readonly primitive: Primitive
  readonly capacity: ChannelCapacity
  readonly encodes: 'color' | 'size' | 'width' | 'none'
  readonly datasetKind?: DatasetKind
  readonly defaultScaleType: OrderedScaleType
  /** When set, the channel is only meaningful on views with a matching flag (e.g. `area`
   *  needs an equal-area base). Checked by `compatible(view, channel)`. */
  readonly requiresEqualArea?: boolean
}
