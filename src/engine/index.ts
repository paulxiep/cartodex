// Cartodex engine - public API. This barrel is the package boundary: the app (and any
// future external consumer) imports only from here. The engine holds no datasets and
// no page chrome, so it can be published and reused as-is. One exception: views/meta.ts
// (pure view labels) is imported directly, so the gallery can name views without loading
// the engine and d3; this barrel does not re-export it for the same reason.

export { createMap } from './render'
export { VIEWS, VIEW_LIST, getView } from './views'
export { PRIMITIVES, getPrimitive } from './primitives'
export { CHANNELS, CHANNEL_LIST, getChannel } from './channels'
export { compatible } from './compatible'

// Geometry + geo helpers (generic, not topic datasets) for the app's data layer.
export { loadFeatures, loadCountries, loadBorders, loadLand } from './lib/geodata'
export { flowFeature, greatCirclePoints } from './lib/greatCircle'
export { resolveColorScale, radiusScale, valueOf, interpolatorByName } from './lib/scales'
export type { ColorFn, LabelFn, ResolvedScale, OrderedScale, CategoricalScale, IdentityScale } from './lib/scales'
export { isNominalScale } from './model'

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
  ViewKind,
  ViewId,
  View,
  Projector,
  LayerStyle,
  LabelStyle,
  ResolvedLayer,
  RenderContext,
  PrimitiveRenderer,
  MapOptions,
  MapHandle,
} from './types'
