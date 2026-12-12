// Engine type contracts. Cartodex models a map on two axes: a View (spatial layout) and
// a set of channel bindings (a dataset drawn through a display mode with a scale). This
// module defines the View/Projector abstraction, the display Channels and their capacity,
// the value→visual Scale spec, and the resolved-layer shape the app hands the renderer.
// The engine never fetches a topic dataset itself - the app resolves data and passes it
// in - which keeps `engine/` publishable and dataset-free.

import type { GeoPath, GeoProjection } from 'd3-geo'
import type { Selection } from 'd3-selection'
import type { FeatureCollection } from 'geojson'
import type { MarkerShape, Primitive, ScaleSpec } from './model'

// The dependency-free core vocabulary lives in model.ts (so pure consumers - the app catalog
// and the Node producer - share it without pulling the DOM-bound engine in). Re-exported here
// so the barrel and app import surface is unchanged.
export type {
  Primitive,
  ChannelId,
  ChannelCapacity,
  Channel,
  DatasetKind,
  ScaleType,
  OrderedScaleType,
  NominalScaleType,
  CategoricalClass,
  MarkerShape,
  ScaleSpec,
  OrderedScaleSpec,
  CategoricalScaleSpec,
  IdentityScaleSpec,
  RampRef,
  DivergingRamp,
} from './model'

export type ViewKind = 'projection'

export type ViewId =
  | 'equirectangular'
  | 'equal-earth'
  | 'azimuthal-equidistant'
  | 'orthographic'

/**
 * A Projector turns a lon/lat into screen coordinates (`null` only when d3 yields no point; a
 * globe's far-side points still project, folded onto the disc), and carries the d3 `path`
 * generator for area/line features plus the raw projection (for graticules and drag-to-rotate).
 */
export interface Projector {
  project(coord: [number, number]): [number, number] | null
  readonly path: GeoPath | null
  readonly projection: GeoProjection | null
}

export interface View {
  readonly id: ViewId
  readonly kind: ViewKind
  /** Equal-area base: required for the `area` channel (density-equalization assumes true
   *  areas). Only `equal-earth` sets this today. */
  readonly equalArea?: boolean
  /** Globe-like views: drag rotates the projection center (re-centers), wheel zooms. */
  readonly rotatable?: boolean
  /** Rotatable views: the angular distance (radians) from the projection center to a point `r`
   *  projection-scale units from it on screen. Lets the viewport cull size its visible cap to the
   *  frame; without it the cull falls back to the clip angle. */
  readonly radialAngle?: (r: number) => number
  /** Draw a marker at the projection center (helps read azimuthal / polar maps). */
  readonly showCenter?: boolean
  build(width: number, height: number): Projector
}

/** Per-layer visual options. Kept small and serializable. */
export interface LayerStyle {
  fill?: string
  stroke?: string
  strokeWidth?: number
  opacity?: number
  /** base: draw every feature into one path, so an edge shared by two features leaves no
   *  anti-aliasing seam (a land fill made of country shapes). The layer still culls per feature. */
  dissolve?: boolean
  /** base: stroke each feature's rings as open lines (fill is ignored), so a ring cut by a globe's
   *  horizon or the antimeridian is not closed along the cut (a reference outline). */
  rings?: 'lines'
  /** base: the paths never take the pointer, so a layer beneath keeps its hover (a reference outline
   *  over a choropleth). Leave unset on a fill that should mask what lies under it (land). */
  passThrough?: boolean
  /** point/bubble: marker radius range [min, max] in px, mapped from value via sqrt. */
  radiusRange?: [number, number]
  /** point: marker glyph (circle/triangle/square/diamond). Defaults to circle. */
  shape?: MarkerShape
  /** field: streamline stroke-width range [min, max] in px, mapped from magnitude via sqrt. */
  widthRange?: [number, number]
  /** field: draw a downstream arrowhead at each line's end (flow direction; streamlines only). */
  arrowhead?: boolean
  /** field: draw a wider casing stroke of `color` beneath the core (width = core + `width`), so a
   *  line reads over any background (e.g. plate boundaries over relief/SST). */
  casing?: { color: string; width: number }
  /** flow: arc color. */
  arcColor?: string
  /** flow/point: drop features whose value is below this threshold (density knob). */
  minValue?: number
  /** region: name the units on the map (lib/labels.ts). Off when unset: the layer draws exactly as
   *  without labels. */
  labels?: LabelStyle
}

/** Region labels: which feature property holds each label's text, and optionally which property
 *  groups features into one label (units sharing a value pool their area and get one label, e.g. one
 *  name per empire). Without a group field, features sharing an id pool (a cartogram's parts). */
export interface LabelStyle {
  textField: string
  groupField?: string
}

/**
 * A layer with its geometry + values already resolved by the app. `features` holds
 * GeoJSON appropriate to the primitive (areas for base/region, points for point/bubble,
 * LineStrings for flow and field). `values` maps a feature id to the value that drives the
 * layer's primary channel (color for region/choropleth, size for point/bubble, width for
 * flow, streamline width/magnitude for field);
 * `scale` says how. A region layer may also carry an `area` binding (a second dataset that
 * scales each region around its centroid) so a colored cartogram composes fill + area on
 * one path set.
 */
export interface ResolvedLayer {
  readonly id: string
  readonly primitive: Primitive
  readonly features: FeatureCollection
  readonly style: LayerStyle
  readonly values?: Map<string | number, number>
  /** how `values` map to the visual channel (color scales need it; sqrt sizing uses `valueDomain`). */
  readonly scale?: ScaleSpec
  /** precomputed [min,max] of `values`, for sqrt sizing (point/bubble). */
  readonly valueDomain?: [number, number]
  /** region only: optional area (sqrt-scaled) transform driven by a second dataset. `values` are
   *  the dataset's values, which the tooltip shows; `weights`, when present, are what the scale
   *  reads instead (lib/cartogram.ts), for a dataset whose value is itself an area: its value over
   *  the region's own area, so the drawn area tracks the value instead of counting the region's
   *  geographic area twice. Without `weights` the values size the regions. */
  readonly area?: {
    values: Map<string | number, number>
    domain: [number, number]
    weights?: Map<string | number, number>
  }
}

/** Context handed to every primitive renderer for the active view + size. */
export interface RenderContext {
  readonly view: View
  readonly projector: Projector
  readonly width: number
  readonly height: number
  /** A group above every layer, cleared each paint and never taking the pointer: a primitive puts
   *  marks there that a later layer must not paint over (region labels under an outline or bubbles).
   *  Absent outside the renderer (tests); a primitive then draws into its own group. */
  readonly overlay?: SvgGroup
}

/** SVG group selection type alias used by the d3-svg primitive renderers. */
export type SvgGroup = Selection<SVGGElement, unknown, null, undefined>

/**
 * A primitive renderer draws one of the primitives into an SVG group for the active view.
 * Layers stay backend-agnostic GeoJSON; the renderer projects them.
 */
export interface PrimitiveRenderer {
  drawSVG(group: SvgGroup, layer: ResolvedLayer, ctx: RenderContext): void
  /** How far (px) this primitive draws past a feature's geometry, e.g. a marker's radius. The viewport
   *  cull widens its window by this much; `null` draws the layer without culling (its drawing moves
   *  geometry). Omitted means 0. */
  cullPadding?(layer: ResolvedLayer): number | null
}

export interface MapOptions {
  view: ViewId
  layers: ResolvedLayer[]
  /** Called on each zoom step (a wheel event), with the normalized zoom ratio `k` (1 = world-fit,
   *  higher = zoomed in) and the active view. The app uses it to drive lazy geometry tiers (fetch a
   *  finer tier when zoomed in). Optional - the engine works, and stays dataset-free, without it. */
  onZoom?: (z: { k: number; view: ViewId }) => void
}

export interface MapHandle {
  setView(view: ViewId): void
  setLayers(layers: ResolvedLayer[]): void
  destroy(): void
}
