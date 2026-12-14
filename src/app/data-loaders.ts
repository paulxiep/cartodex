// Dataset loaders: fetch a baked snapshot and shape it for the engine. Split out from the
// catalog so the registry stays pure data; this module is the only one that knows WHERE
// snapshots live (DATA_BASE) and how each raw JSON maps to features + a value table.
//
// Loaders return the value Map plus its extent (for sqrt sizing / bubbles). They do NOT
// precompute a colour domain: colour scales (log/quantile) are built from the full value
// array at render time by the engine's resolveColorScale, so the loader just passes values
// through. Lazy by construction: a loader runs only when a binding is resolved.

import { extent } from 'd3-array'
import type { Feature, FeatureCollection, Point } from 'geojson'
import { flowFeature } from '../engine'
import { DATASETS } from './catalog'
import type { Dataset, UrlSource } from './catalog'
import type { Tier } from './tiers'
import { unitFieldValues } from './unit-values'

// Where the browser reads baked snapshots. Dev serves them from the app itself
// (`public/data/` -> `./data/`); production uses the same default, where a Worker route serves the
// producer's bucket same-origin, so data refreshes without an app redeploy. VITE_DATA_BASE points a
// build at an off-origin host instead (staging).
export const DATA_BASE: string = import.meta.env.VITE_DATA_BASE ?? `${import.meta.env.BASE_URL}data/`

/** URL of a self-hosted base-geometry tier (a `countries` topology), same-origin from DATA_BASE. Passed
 *  to the engine's geometry loaders, whose own default stays the CDN so the engine remains standalone. */
export function baseGeometryUrl(tier: Tier): string {
  return `${DATA_BASE}world-${tier}.json`
}

const mm = (m: number): string => String(m).padStart(2, '0')

// A dataset's URL-backed source. A unit-field dataset has no file: its values come from the resolved
// units (regionValues), so asking a file loader for it is a wiring error, reported by name.
function urlSourceOf(ds: Dataset): UrlSource {
  if (ds.source.mode === 'unit') throw new Error(`dataset ${ds.id} reads unit field "${ds.source.field}" and has no URL`)
  return ds.source
}

// Resolve a dataset to its snapshot URL. A `temporal: 'monthly'` dataset (winds/currents/SST) is
// baked per month as `<base>-MM.json`; the active month (from the composer's global month control)
// selects which one loads, so only the shown month is fetched. Non-temporal datasets ignore `month`.
function urlOf(ds: Dataset, month?: number, fine?: boolean): string {
  const source = urlSourceOf(ds)
  if (source.mode !== 'baked') return source.url
  let snapshot = source.snapshot
  if (ds.temporal === 'monthly' && month != null) snapshot = snapshot.replace(/\.json$/, `-${mm(month)}.json`)
  // Lazy geometry: a heavy layer with a finer tier reads `<snapshot>-fine.json` when zoomed in.
  if (fine && ds.hasFineTier) snapshot = snapshot.replace(/\.json$/, '-fine.json')
  return `${DATA_BASE}${snapshot}`
}

// Session cache keyed by URL so a tier-change rebuild (which re-runs buildLayers) re-shapes from
// memory instead of re-downloading every snapshot. Mirrors the engine's geodata cache; snapshots are
// treated as immutable for the session. Failures are evicted so a later apply can retry.
const jsonCache = new Map<string, Promise<unknown>>()

function fetchJson<T>(url: string): Promise<T> {
  let pending = jsonCache.get(url)
  if (!pending) {
    pending = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`dataset: ${r.status} fetching ${url}`)
      return r.json()
    })
    pending.catch(() => jsonCache.delete(url))
    jsonCache.set(url, pending)
  }
  return pending as Promise<T>
}

// `-fine` snapshots that failed to load this session. The layer falls back to its coarse snapshot, so
// a failed fine tier is reported once and not requested again on every rebuild.
const failedFine = new Set<string>()

// Fetch a baked FeatureCollection, honoring the fine tier when asked; a `-fine` file that fails to
// load falls back to the coarse snapshot (a tier can be absent without breaking the layer).
async function fetchFC(ds: Dataset, month: number | undefined, fine: boolean | undefined): Promise<FeatureCollection> {
  const fineUrl = fine && ds.hasFineTier ? urlOf(ds, month, true) : null
  if (fineUrl && !failedFine.has(fineUrl)) {
    try {
      return await fetchJson<FeatureCollection>(fineUrl)
    } catch (e) {
      failedFine.add(fineUrl)
      console.warn(`fine tier unavailable, using the coarse snapshot: ${(e as Error).message}`)
    }
  }
  return fetchJson<FeatureCollection>(urlOf(ds, month, false))
}

// ── Raw JSON shapes produced by the data pipeline ──────────────────────────────
type RegionTable = Record<string, number>
interface RawPoint {
  id: string
  name: string
  lon: number
  lat: number
  value?: number
  /** extra numeric metrics a dataset may select via `valueField` (e.g. per-vessel-type counts). */
  [metric: string]: string | number | undefined
}
interface RawPair {
  from: string
  to: string
  value?: number
}

function extentOf(values: Iterable<number>): [number, number] {
  const d = extent(values) as [number, number] | [undefined, undefined]
  return [d[0] ?? 0, d[1] ?? 1]
}

export interface RegionValues {
  values: Map<string | number, number>
  domain: [number, number]
}

export async function loadRegionValues(ds: Dataset): Promise<RegionValues> {
  const table = await fetchJson<RegionTable>(urlOf(ds))
  const values = new Map<string | number, number>()
  for (const [k, v] of Object.entries(table)) values.set(k, v)
  return { values, domain: extentOf(values.values()) }
}

/**
 * A region dataset's values, keyed by the unit ids of the geography it binds on. A URL-backed table
 * (`baked`, `client`) loads as before; a unit-field source reads `field` off `units()`, the units the
 * layer build resolved for this apply (the same collection the borders and region paths draw, at the
 * context's year), so the ids match by construction and nothing extra is fetched.
 */
export async function regionValues(ds: Dataset, units: () => Promise<FeatureCollection>): Promise<RegionValues> {
  return ds.source.mode === 'unit' ? unitFieldValues(await units(), ds.source.field) : loadRegionValues(ds)
}

export interface PointData {
  features: FeatureCollection
  values: Map<string | number, number>
  domain: [number, number]
  byId: Map<string, RawPoint>
}

/** Shape raw points into a PointData, summing `fields` per point for the marker value. */
function shapePoints(raw: RawPoint[], fields: string[]): PointData {
  const values = new Map<string | number, number>()
  const byId = new Map<string, RawPoint>()
  const features: Feature<Point>[] = raw.map((p) => {
    byId.set(p.id, p)
    let sum = 0
    let any = false
    for (const f of fields) {
      const v = p[f]
      if (typeof v === 'number' && Number.isFinite(v)) {
        sum += v
        any = true
      }
    }
    if (any) values.set(p.id, sum)
    return {
      type: 'Feature',
      id: p.id,
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: { name: p.name },
    }
  })
  return { features: { type: 'FeatureCollection', features }, values, domain: extentOf(values.values()), byId }
}

export async function loadPointData(ds: Dataset): Promise<PointData> {
  const raw = await fetchJson<RawPoint[]>(urlOf(ds))
  return shapePoints(raw, ds.valueFields ?? ['value'])
}

/**
 * Merge several point datasets that share ONE snapshot (seaports by vessel type) into a single
 * marker layer: markers are placed once, each sized by the sum over the UNION of the selected
 * datasets' fields. So Cargo (its subtypes) selected with a subtype never double-counts, and
 * there are never stacked duplicate markers at a port.
 */
export async function loadPointsMerged(datasets: Dataset[]): Promise<PointData> {
  const raw = await fetchJson<RawPoint[]>(urlOf(datasets[0]!))
  const fields = [...new Set(datasets.flatMap((d) => d.valueFields ?? ['value']))]
  return shapePoints(raw, fields)
}

export interface PairData {
  features: FeatureCollection
  values: Map<string | number, number>
  domain: [number, number]
}

export async function loadPairData(ds: Dataset): Promise<PairData> {
  if (!ds.endpointsFrom) throw new Error(`pair dataset ${ds.id} missing endpointsFrom`)
  const points = await loadPointData(DATASETS[ds.endpointsFrom]!)
  const raw = await fetchJson<RawPair[]>(urlOf(ds))
  const values = new Map<string | number, number>()
  const features: Feature[] = []
  let i = 0
  for (const f of raw) {
    const a = points.byId.get(f.from)
    const b = points.byId.get(f.to)
    if (!a || !b) continue
    const id = `${f.from}-${f.to}-${i++}`
    if (f.value != null) values.set(id, f.value)
    const feat = flowFeature([a.lon, a.lat], [b.lon, b.lat], { name: `${a.name} → ${b.name}` })
    feat.id = id
    features.push(feat)
  }
  return {
    features: { type: 'FeatureCollection', features },
    values,
    domain: extentOf(values.values()),
  }
}

export interface LinesData {
  features: FeatureCollection
  values: Map<string | number, number>
  domain: [number, number]
}

/**
 * Load a baked LineString network (shipping lanes) or a baked streamline field (winds,
 * currents). The snapshot is a FeatureCollection of LineStrings; a per-feature value property
 * drives line width. Which property is read is `ds.valueField` (e.g. a lane's `cargo` traffic),
 * defaulting to `magnitude` (winds/currents). A dataset with no matching value renders uniform
 * (the unweighted lane network). Feature ids are assigned by index so the scale can key off them.
 */
/** Sum a set of leaf fields per feature into a value map (0 and non-numeric skipped). */
function sumFields(fc: FeatureCollection, fields: Iterable<string>): Map<string | number, number> {
  const list = [...fields]
  const values = new Map<string | number, number>()
  fc.features.forEach((f, i) => {
    f.id = i
    let sum = 0
    let any = false
    for (const field of list) {
      const v = f.properties?.[field]
      if (typeof v === 'number' && v > 0) {
        sum += v
        any = true
      }
    }
    if (any) values.set(i, sum)
  })
  return values
}

export async function loadLinesData(ds: Dataset, month?: number, fine?: boolean): Promise<LinesData> {
  const fc = await fetchFC(ds, month, fine)
  const values = sumFields(fc, ds.valueFields ?? ['magnitude'])
  return { features: fc, values, domain: extentOf(values.values()) }
}

/**
 * Merge several line datasets that share ONE snapshot (shipping lanes by ship type) into a single
 * layer: the geometry is drawn once, and each feature's value is the sum over the UNION of the
 * selected datasets' leaf fields. So an aggregate (Cargo) selected alongside its members never
 * double-counts, and the network is drawn once, not stacked. A dataset with no fields (the plain
 * network) contributes nothing, so selecting it alone yields a uniform (unweighted) network.
 */
export async function loadLinesMerged(datasets: Dataset[], fine?: boolean): Promise<LinesData> {
  const fc = await fetchFC(datasets[0]!, undefined, fine)
  const fields = new Set(datasets.flatMap((d) => d.valueFields ?? []))
  const values = sumFields(fc, fields)
  return { features: fc, values, domain: extentOf(values.values()) }
}

export interface SurfaceData {
  features: FeatureCollection
  values: Map<string | number, number>
  domain: [number, number]
}

/**
 * Load a baked scalar surface (elevation/bathymetry, SST): a FeatureCollection of contour-band
 * polygons, each carrying a single numeric `value` (its band level) which drives colour, not
 * width. Mirrors `loadLinesData`, but reads one value field (default `value`) rather than
 * summing traffic classes. Feature ids are assigned by index so the colour scale can key off them.
 */
export async function loadSurfaceData(ds: Dataset, month?: number, fine?: boolean): Promise<SurfaceData> {
  const fc = await fetchFC(ds, month, fine)
  const field = ds.valueFields?.[0] ?? 'value'
  const values = new Map<string | number, number>()
  fc.features.forEach((f, i) => {
    f.id = i
    const v = f.properties?.[field]
    if (typeof v === 'number' && Number.isFinite(v)) values.set(i, v)
  })
  return { features: fc, values, domain: extentOf(values.values()) }
}
