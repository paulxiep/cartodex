// Binding resolver: turn the composer's channel bindings into the engine's ResolvedLayers.
// A binding is a dataset placed in a channel (with an optional scale override); this module
// loads the data and shapes each binding for its primitive. Two subtleties:
//   - a choropleth binding and an area binding on region geometry MERGE into ONE region
//     layer (fill + cartogram transform on the same path set) so a colored cartogram works;
//   - a binding whose snapshot is unreachable is dropped (its key returned in `failed`) so
//     the rest of the map still renders and the composer can flag it;
//   - each task declares the credits it earns (layer-tasks.ts), so the attribution lists exactly
//     the sources that drew.
// Geometry comes from the active geography through geography-providers.ts (land, and the units the
// base borders and the region channels draw); the context object carries the geography, tier and
// time axes so both callers (composer, bench) pass one value. The units are resolved ONCE per build
// and shared by the borders, choropleth, cartogram and bubbles (and by unit-field values), so a
// temporal geography resolves its year once and every layer draws the same features.
// Draw order is fixed: surface, base, lanes, region, reference outline, fields, arcs, bubbles,
// markers (markers on top).

import type { FeatureCollection } from 'geojson'
import { getChannel } from '../engine'
import type { ChannelId, ResolvedLayer, ScaleSpec } from '../engine'
import { scaleSpecFor } from './scale-policy'
import { DATASETS, LANE_TAXONOMY, PORT_TAXONOMY } from './catalog'
import type { Dataset } from './catalog'
import { markerStyleFor, PLATE_STYLE, SEA_BLUE, CABLE_AMBER, WINDS_COLOR, CURRENTS_COLOR } from './layer-styles'
import { topmostSelected } from './taxonomy'
import type { Taxonomy } from './taxonomy'
import { unitsNamedBy } from './unit-values'
import { bubbleUnits, cartogramUnits } from './unit-parts'
import { cartogramWeights } from './cartogram'
import { regionStyle } from './labels'
import type { UnitParts } from './unit-parts'
import { regionValues, loadPointsMerged, loadPairData, loadLinesData, loadLinesMerged, loadSurfaceData } from './data-loaders'
import { isFine } from './tiers'
import type { Tier } from './tiers'
import { GEOGRAPHIES, LAND_SOURCES } from './geographies'
import type { GeographyId } from './geographies'
import type { Binding } from './state'
import { landAt, unitsAt } from './geography-providers'
import { baseTasks, outlineTask, settleTasks, sharedUnits } from './layer-tasks'
import type { Task } from './layer-tasks'

/** A colour-channel legend source: the dataset label plus the resolved layer's values + scale,
 *  handed to the legend which resolves them through the same engine scale the renderer uses. */
export interface LegendEntry {
  label: string
  values: Iterable<number>
  scale: ScaleSpec
}

/** Everything a layer build depends on besides the bindings: the base-geometry tier, the active
 *  geography and the reference outline's, and the time axes (month for monthly datasets, year for
 *  whichever geography resolves at a year). */
export interface LayerContext {
  tier: Tier
  geo: GeographyId
  /** a second geography drawn stroke-only over the map (never equal to `geo`). */
  outline?: GeographyId
  month?: number
  year?: number
  /** set when a temporal geography's year axis failed this build: that geography's units (active or
   *  outline) are not requested, and every task drawing them rejects with `error`. */
  axisFailure?: { geo: GeographyId; error: Error }
  /** name the units on the region layer (see `regionLabels`). */
  labels?: boolean
}

// Flight-route density knob: keep only routes flown by at least this many airlines.
export const FLIGHT_MIN_COUNT = 2

/** Stable key for a binding, used to flag an unavailable dataset back to the composer. */
export function bindingKey(b: Binding): string {
  return b.channel === 'base' ? 'base' : `${b.channel}:${b.dataset}`
}

// Channels drawn on the active geography's units (choropleth, cartogram, bubbles).
const UNIT_CHANNELS: ReadonlySet<ChannelId> = new Set<ChannelId>(['choropleth', 'area', 'bubble'])

/** Whether a land-covering surface (relief, Köppen) is bound: the base then draws its borders only,
 *  so the surface shows through. An ocean-only surface (SST) leaves the land fill. */
function landCovered(bindings: Binding[]): boolean {
  const surface = bindings.find((b) => b.channel === 'surface')
  return surface != null && !!DATASETS[surface.dataset]?.coversLand
}

/** Whether moving from one base tier to another changes the map: the base's land when it is drawn
 *  and its source is tiered, the base borders and unit channels when the geography's units are
 *  tiered, the reference outline when ITS units are tiered, and a dataset's `-fine` snapshot only
 *  when the move crosses the default tier. So historical polities (one detail tier) stay put while
 *  their land or a modern outline re-tiers. */
export function tierChangeAffects(bindings: Binding[], from: Tier, to: Tier, s: { geo: GeographyId; outline?: GeographyId }): boolean {
  const fineChanged = isFine(from) !== isFine(to)
  const row = GEOGRAPHIES[s.geo]
  const landTiered = LAND_SOURCES[row.land].tiered && !landCovered(bindings)
  if (s.outline !== undefined && GEOGRAPHIES[s.outline].tiered) return true
  return bindings.some(
    (b) =>
      (b.channel === 'base' && (landTiered || row.tiered)) ||
      (row.tiered && UNIT_CHANNELS.has(b.channel)) ||
      (fineChanged && !!DATASETS[b.dataset]?.hasFineTier),
  )
}


// Surface: a baked scalar field (elevation/bathymetry relief, heatmap) drawn as value-filled
// contour bands. Single-occupancy background - drawn backmost so overlays (quakes, currents)
// read above it. Colour comes from the dataset's scale (threshold + diverging sea/land ramp).
async function resolveSurface(b: Binding, month: number | undefined, fine: boolean): Promise<ResolvedLayer> {
  const ds = DATASETS[b.dataset]!
  const d = await loadSurfaceData(ds, month, fine)
  return {
    id: `surface-${ds.id}`,
    primitive: 'surface',
    features: d.features,
    values: d.values,
    valueDomain: d.domain,
    scale: scaleSpecFor(ds, getChannel('surface').defaultScaleType, b.scale),
    style: { opacity: 1 },
  }
}

// Merge the (single) choropleth binding (colour) and the (single) area binding (cartogram)
// on region geometry into one region layer, so both encode the same path set.
// No units at the year (a real gap in a historical record) draws nothing, and so earns no credit.
async function resolveRegion(
  choro: Binding | undefined,
  area: Binding | undefined,
  units: () => Promise<FeatureCollection>,
  parts: UnitParts,
  labels: boolean,
): Promise<ResolvedLayer | null> {
  if (!choro && !area) return null
  const features = await units()
  if (!features.features.length) return null
  const layer: {
    values?: ResolvedLayer['values']
    scale?: ScaleSpec
    valueDomain?: [number, number]
    area?: ResolvedLayer['area']
  } = {}
  if (choro) {
    const ds = DATASETS[choro.dataset]!
    const rv = await regionValues(ds, units)
    layer.values = rv.values
    layer.valueDomain = rv.domain
    layer.scale = scaleSpecFor(ds, getChannel('choropleth').defaultScaleType, choro.scale)
  }
  if (area) {
    const ds = DATASETS[area.dataset]!
    const rv = await regionValues(ds, units)
    // Weights from the whole units (before any part split), so a unit has one factor.
    const weights = cartogramWeights(ds.cartogram ?? 'magnitude', features, rv.values)
    layer.area = { values: rv.values, domain: rv.domain, ...(weights ? { weights } : {}) }
  }
  // The colour dataset may name each unit its own way in the tooltip (the composite view); a
  // cartogram of scattered units scales each part in place.
  const named = choro ? DATASETS[choro.dataset]?.unitName : undefined
  const shown = named ? unitsNamedBy(features, named) : features
  return {
    id: `region-${choro?.dataset ?? 'x'}-${area?.dataset ?? 'x'}`,
    primitive: 'region',
    features: area ? cartogramUnits(shown, parts) : shown,
    style: regionStyle(labels, choro ? DATASETS[choro.dataset] : undefined),
    ...layer,
  }
}

async function resolveBubble(b: Binding, units: () => Promise<FeatureCollection>, parts: UnitParts): Promise<ResolvedLayer | null> {
  const ds = DATASETS[b.dataset]!
  const [features, rv] = await Promise.all([units(), regionValues(ds, units)])
  if (!features.features.length) return null
  return {
    id: `bubble-${ds.id}`,
    primitive: 'region-symbol',
    features: bubbleUnits(features, parts),
    values: rv.values,
    valueDomain: rv.domain,
    style: { fill: 'rgba(255,140,60,0.55)', stroke: 'rgba(20,10,0,0.6)', radiusRange: [2, 26] },
  }
}

// Marker datasets that share one snapshot (seaports by type) merge into ONE layer sized by the
// summed union of selected fields - markers placed once, never stacked duplicates. Grouped by
// snapshot upstream, so airports and seaports stay distinct (and keep their per-dataset glyph).
// Shape + colour + outline come from the central marker palette (layer-styles.ts).
async function resolveMarkers(bindings: Binding[]): Promise<ResolvedLayer | null> {
  const datasets = topmostDatasets(bindings, PORT_TAXONOMY)
  if (!datasets.length) return null
  const d = await loadPointsMerged(datasets)
  const ms = markerStyleFor(datasets[0]!)
  return {
    id: `marker-${snapshotKey(datasets[0]!)}`,
    primitive: 'point',
    features: d.features,
    values: d.values,
    valueDomain: d.domain,
    style: { fill: ms.fill, shape: ms.shape, stroke: ms.stroke, strokeWidth: ms.strokeWidth, radiusRange: [1.5, 7] },
  }
}

/** Key that groups marker datasets drawn from the same snapshot. */
function snapshotKey(ds: Dataset): string {
  return ds.source.mode === 'baked' ? ds.source.snapshot : ds.id
}

async function resolveArc(b: Binding): Promise<ResolvedLayer> {
  const ds = DATASETS[b.dataset]!
  const d = await loadPairData(ds)
  return {
    id: `arc-${ds.id}`,
    primitive: 'flow',
    features: d.features,
    values: d.values,
    valueDomain: d.domain,
    style: { arcColor: 'rgba(255,180,120,0.55)', strokeWidth: 0.5, opacity: 0.5, minValue: FLIGHT_MIN_COUNT },
  }
}

// Shipping lanes: the real lane network. Unweighted, it is a subtle background context; a
// traffic-weighted variant (cargo, passenger, ...) renders each lane's width by real AIS traffic
// via the field primitive. All lane layers share one sea-blue tone (the hierarchy in the composer,
// not colour, distinguishes them), so overlapping selections merge instead of clashing.
// The datasets that actually drive a merged layer: the TOP-MOST selected nodes in the taxonomy.
// A selected parent subsumes its children (Seaports total wins over its cargo subtypes; All
// traffic over its classes), so volume is counted once at the level the user picked.
function topmostDatasets(bindings: Binding[], tax: Taxonomy): Dataset[] {
  const top = new Set(topmostSelected(tax, bindings.map((b) => b.dataset)))
  return bindings.filter((b) => top.has(b.dataset)).map((b) => DATASETS[b.dataset]).filter((d): d is Dataset => !!d)
}

// One lane layer per SNAPSHOT: datasets that share a snapshot (shipping by ship type) merge into one
// geometry (summed over the union of the top-most selected leaf fields, drawn once); different
// snapshots (shipping vs cables vs rivers) are distinct networks resolved separately. Grouped by
// snapshot upstream in buildLayers, so each network is drawn from its own file and keeps its tone.
async function resolveLanes(bindings: Binding[], fine: boolean): Promise<ResolvedLayer | null> {
  const datasets = topmostDatasets(bindings, LANE_TAXONOMY)
  if (!datasets.length) return null
  const d = await loadLinesMerged(datasets, fine)
  const first = datasets[0]!
  // Plate boundaries are a hazard context network, not a sea lane: a bright core over a dark casing
  // (layer-styles.ts) so they read over dark sea, bright bathymetry, and warm SST alike.
  if (first.id === 'plate-boundaries') {
    return {
      id: `lane-${snapshotKey(first)}`,
      primitive: 'field',
      features: d.features,
      values: d.values,
      valueDomain: d.domain,
      style: {
        stroke: PLATE_STYLE.core,
        casing: PLATE_STYLE.casing,
        widthRange: [PLATE_STYLE.width, PLATE_STYLE.width],
        opacity: PLATE_STYLE.opacity,
      },
    }
  }
  const weighted = d.values.size > 0
  const cable = first.id === 'cables'
  const stroke = cable
    ? weighted ? CABLE_AMBER : 'rgba(240,175,90,0.6)'
    : weighted ? SEA_BLUE : 'rgba(120,150,190,0.32)'
  return {
    id: `lane-${snapshotKey(first)}`,
    primitive: 'field',
    features: d.features,
    values: d.values,
    valueDomain: d.domain,
    style: {
      stroke,
      widthRange: weighted ? [0.4, 3] : [0.5, 0.5],
      opacity: weighted ? 0.75 : 0.5,
    },
  }
}

// Field: baked streamlines (winds, currents), width by per-feature magnitude, coloured by the
// dataset's identity ramp so multiple fields stay distinguishable.
async function resolveField(b: Binding, month: number | undefined, fine: boolean): Promise<ResolvedLayer> {
  const ds = DATASETS[b.dataset]!
  const d = await loadLinesData(ds, month, fine)
  const color = ds.id === 'currents' ? CURRENTS_COLOR : WINDS_COLOR
  return {
    id: `field-${ds.id}`,
    primitive: 'field',
    features: d.features,
    values: d.values,
    valueDomain: d.domain,
    style: { stroke: color, widthRange: [0.3, 2.4], opacity: 0.8, arrowhead: true },
  }
}

// Most resolvers yield at most one layer; the base is two tasks (layer-tasks.ts baseTasks).
const one = (pending: Promise<ResolvedLayer | null>): Promise<ResolvedLayer[]> => pending.then((l) => (l ? [l] : []))

/**
 * Resolve bindings into engine ResolvedLayers (in fixed draw order). Each task loads
 * independently; a task whose dataset is unreachable is dropped and its binding keys are
 * returned in `failed`, so the rest of the map still renders. `credits` are the attributions of
 * the tasks that drew, in binding order, deduplicated.
 */
export async function buildLayers(
  bindings: Binding[],
  ctx: LayerContext,
): Promise<{ layers: ResolvedLayer[]; failed: Set<string>; legends: LegendEntry[]; credits: string[]; drawn: ReadonlySet<GeographyId> }> {
  const { tier, month } = ctx
  const geoCredit = GEOGRAPHIES[ctx.geo].attribution
  // A geography's units at the context's tier and year under its own default basis, resolved once
  // per build; not requested at all when its year axis failed.
  const unitsOf = (geo: GeographyId): (() => Promise<FeatureCollection>) =>
    sharedUnits(() => unitsAt(geo, { tier, year: ctx.year }), ctx.axisFailure?.geo === geo ? ctx.axisFailure.error : undefined)
  const units = unitsOf(ctx.geo)
  const orderOf = (bs: Binding[]): number => Math.min(...bs.map((b) => bindings.indexOf(b)))
  // A task's credits: the geography's for bindings drawn on its units, then each dataset's, in
  // binding order. `datasets` narrows a merged group to the datasets that actually drive it.
  const creditsOf = (bs: Binding[], datasets: Dataset[] = bs.flatMap((b) => DATASETS[b.dataset] ?? [])): string[] => [
    ...(bs.some((b) => UNIT_CHANNELS.has(b.channel)) ? [geoCredit] : []),
    ...datasets.map((d) => d.attribution),
  ]
  const task = (bs: Binding[], run: () => Promise<ResolvedLayer | null>, datasets?: Dataset[]): Task => ({
    keys: bs.map(bindingKey),
    credits: creditsOf(bs, datasets),
    order: orderOf(bs),
    ...(bs.some((b) => UNIT_CHANNELS.has(b.channel)) ? { draws: ctx.geo } : {}),
    run: () => one(run()),
  })
  const choro = bindings.find((b) => b.channel === 'choropleth')
  const area = bindings.find((b) => b.channel === 'area')
  const surface = bindings.find((b) => b.channel === 'surface')

  // Datasets with a `-fine` snapshot read it once the user has zoomed past the default tier; the
  // loaders fall back to the coarse snapshot if a `-fine` file is absent.
  const fine = isFine(tier)

  // Draw order (back to front): surface (relief background), base land, base borders, lanes,
  // region, reference outline, field, arcs, bubbles, markers. A surface fills the whole map, so it
  // sits behind everything - and a land-covering one leaves the base borders-only, so they read
  // over it.
  const tasks: Task[] = []
  if (surface) tasks.push(task([surface], () => resolveSurface(surface, month, fine)))
  const base = bindings.find((b) => b.channel === 'base')
  if (base) {
    // A land-covering relief (elevation) shows through, so the base drops its land fill; an
    // ocean-only surface (SST) leaves land alone. Non-surface maps keep the opaque land fill.
    // Land is credited by its source, borders by the geography whose units they outline.
    tasks.push(
      ...baseTasks({
        bordersOnly: landCovered(bindings),
        order: orderOf([base]),
        land: { credit: LAND_SOURCES[GEOGRAPHIES[ctx.geo].land].attribution, load: () => landAt(ctx.geo, tier) },
        units: { credit: geoCredit, load: units, geo: ctx.geo },
      }),
    )
  }
  // Lane bindings that share a snapshot (shipping by ship type) merge into one layer; different
  // snapshots (shipping vs cables vs rivers) stay separate networks, each drawn from its own file.
  const laneGroups = new Map<string, Binding[]>()
  for (const b of bindings.filter((b) => b.channel === 'lane')) {
    const ds = DATASETS[b.dataset]
    if (!ds) continue
    const key = snapshotKey(ds)
    ;(laneGroups.get(key) ?? laneGroups.set(key, []).get(key)!).push(b)
  }
  for (const group of laneGroups.values()) {
    tasks.push(task(group, () => resolveLanes(group, fine), topmostDatasets(group, LANE_TAXONOMY)))
  }
  if (choro || area) {
    const region = [choro, area].filter((b): b is Binding => b != null).sort((a, b) => bindings.indexOf(a) - bindings.indexOf(b))
    tasks.push(task(region, () => resolveRegion(choro, area, units, GEOGRAPHIES[ctx.geo].unitParts, ctx.labels === true)))
  }
  // The reference outline: another geography's units, stroke-only, above the region and below the
  // overlays. Independent of the base toggle; credited after every binding, only when it drew.
  if (ctx.outline !== undefined) {
    const o = ctx.outline
    tasks.push(outlineTask({ order: bindings.length, units: { credit: GEOGRAPHIES[o].attribution, load: unitsOf(o), geo: o } }))
  }
  for (const b of bindings.filter((b) => b.channel === 'field')) tasks.push(task([b], () => resolveField(b, month, fine)))
  for (const b of bindings.filter((b) => b.channel === 'arc')) tasks.push(task([b], () => resolveArc(b)))
  for (const b of bindings.filter((b) => b.channel === 'bubble')) tasks.push(task([b], () => resolveBubble(b, units, GEOGRAPHIES[ctx.geo].unitParts)))
  // Marker bindings that share a snapshot (seaports by type) merge into one layer; different
  // snapshots (airports vs seaports) stay separate.
  const markerGroups = new Map<string, Binding[]>()
  for (const b of bindings.filter((b) => b.channel === 'marker')) {
    const ds = DATASETS[b.dataset]
    if (!ds) continue
    const key = snapshotKey(ds)
    ;(markerGroups.get(key) ?? markerGroups.set(key, []).get(key)!).push(b)
  }
  for (const group of markerGroups.values()) {
    tasks.push(task(group, () => resolveMarkers(group), topmostDatasets(group, PORT_TAXONOMY)))
  }

  const { layers, failed, credits, drawn } = await settleTasks(tasks)

  // Legend sources: the colour-encoding layers that actually resolved (surface, region choropleth).
  // Both channels are single-occupancy, so each matches at most one built layer by its primitive;
  // the label comes from the bound dataset, the values/scale from the layer the renderer draws.
  const legends: LegendEntry[] = []
  const colorLayer = (primitive: ResolvedLayer['primitive']): ResolvedLayer | undefined =>
    layers.find((l) => l.primitive === primitive && l.scale != null && l.values != null)
  const surfaceLayer = surface && colorLayer('surface')
  if (surface && surfaceLayer) {
    legends.push({ label: DATASETS[surface.dataset]!.label, values: surfaceLayer.values!.values(), scale: surfaceLayer.scale! })
  }
  const regionLayer = choro && colorLayer('region')
  if (choro && regionLayer) {
    legends.push({ label: DATASETS[choro.dataset]!.label, values: regionLayer.values!.values(), scale: regionLayer.scale! })
  }

  return { layers, failed, legends, credits, drawn }
}
