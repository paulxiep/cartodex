// Scalar grid -> valid spherical contour bands (build-time). This is the projection-invariant
// geometry factory for the `surface` encoding: it turns a gridded scalar field (ETOPO elevation,
// OISST SST, climate later) into a FeatureCollection of value bands that render identically under
// every projection, because the geometry it emits is valid *on the sphere*.
//
// Producing seamless-on-the-sphere geometry is a build-time / data-layer concern, kept strictly
// outside the projection (render) layer: lon/lat is the canonical base coordinate, and flat / globe
// / polar are just flattenings of it. So this module owns the parts that make the lon/lat encoding
// faithful to the sphere - contouring, the grid->geo transform, and ring hygiene - and the engine
// renders whatever it is handed, view-agnostically.
//
// Registration rule: every grid value is a point sample AT its (lons[i], lats[j]). d3-contour puts
// sample i at contour coordinate i + 0.5 (its outer edges at 0 and w), so a contour coordinate x is
// sample-index position x - 0.5 (likewise y), clamped to [0, w-1] x [0, h-1]: the band boundary
// never extends past the outermost samples. The index position is mapped to lon/lat piecewise-
// linearly over the actual axis arrays (lons[k] + f * (lons[k+1] - lons[k])), which is exactly the
// linear interpolation d3-contour performs between adjacent samples, and is exact for a non-uniform
// axis too (the padded seam columns below make the axis non-uniform). A grid whose samples sit on
// lattice nodes including both +-180 and +-90 (ETOPO: -180..180, -90..90 at 1 deg) therefore yields
// bands whose clamped outer edges lie exactly on +-180 / +-90.
//
// Seam rule (periodic longitude): a global grid sampled at offset cell centres (OISST after
// scalarGridTo180: -179.875..179.125 at 1 deg) has no sample on the antimeridian, so its bands would
// stop short of +-180 with a one-step gap across the seam. When the longitude axis is periodic
// (span + step = 360, and +-180 not already present) the grid is padded with a column at exactly
// -180 and one at +180, each holding the linear interpolation between the last and first real
// samples across the seam (NaN if either is NaN) - the same interpolation d3-contour applies between
// any two adjacent samples, so nothing is invented and bands meet across the antimeridian. A periodic
// axis that contains exactly ONE endpoint (-180..179 or -179..180) gets the other as a copy of that
// seam column, since -180 and +180 are the same meridian. Grids that already contain both +-180
// (ETOPO) and regional grids are left unpadded. Latitude is never periodic and
// never extended: a grid whose rows stop short of the poles (OISST: -89.875..89.125) leaves the polar
// caps beyond its outermost rows unfilled.
//
// Antimeridian: d3-contour treats the first and last columns as the left/right edges, so each band
// is CUT at +-180 - edges lie exactly on +-180, which coincide on the sphere, giving valid
// non-wrapping polygons (RFC 7946's recommended form) that every projection, including the
// whole-sphere polar view, renders seamlessly. (d3-geo-projection's geoStitch would merge these into
// wrapping polygons instead, but that corrupts the winding of the cumulative bands larger than a
// hemisphere - the deep-ocean fills - so cut bands are the correct representation here.)
//
// Pipeline: pad a periodic seam -> prepend a coverage floor below the grid min (so the deepest cells
// stay enclosed) -> d3-contour marching squares at the given levels -> contour coordinate -> sample
// index -> lon/lat -> round + de-dupe ring vertices to the weight budget. Each band carries its level
// as `value`.

import { contours } from 'd3-contour'
import type { Feature, FeatureCollection, MultiPolygon, Position } from 'geojson'
import type { ScalarGrid } from './erddapGrid'

export interface ContourBandsOptions {
  /** decimals to round baked coordinates to (~1 km at 0.01deg). Default 2. */
  coordDecimals?: number
}

// Tolerance (degrees) for recognising a periodic longitude axis and an existing +-180 column.
const SEAM_EPS = 1e-6

function makeRound(dp: number): (n: number) => number {
  const f = 10 ** dp
  return (n) => Math.round(n * f) / f
}

// Round vertices, drop rounding-collapsed duplicates, keep the ring closed.
function cleanRing(ring: Position[], round: (n: number) => number): Position[] {
  const out: Position[] = []
  for (const pt of ring) {
    const p: Position = [round(pt[0]!), round(pt[1]!)]
    const last = out[out.length - 1]
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p)
  }
  if (out.length > 1) {
    const f = out[0]!
    const l = out[out.length - 1]!
    if (f[0] !== l[0] || f[1] !== l[1]) out.push([f[0]!, f[1]!])
  }
  return out
}

/**
 * Pad a periodic global longitude axis so it spans exactly -180..+180 (see the seam rule above).
 *   - Neither endpoint present (offset cell centres, e.g. OISST): add both, interpolated across the
 *     seam between the last and first samples.
 *   - Exactly one endpoint present (-180..179 or -179..180): -180 and +180 are the same meridian, so
 *     the missing endpoint is a copy of the existing seam column.
 * Returns the grid unchanged when the axis is regional, not periodic, or already contains both
 * endpoints (node-registered, e.g. ETOPO, whose span is already 360).
 */
export function padPeriodicSeam(grid: ScalarGrid): ScalarGrid {
  const { lons, lats, values } = grid
  const w = lons.length
  if (w < 2) return grid
  const first = lons[0]!
  const last = lons[w - 1]!
  const step = (last - first) / (w - 1)
  const periodic = Math.abs(last - first + step - 360) < SEAM_EPS
  if (!periodic) return grid
  const hasWest = Math.abs(first + 180) < SEAM_EPS
  const hasEast = Math.abs(last - 180) < SEAM_EPS
  if (hasWest && hasEast) return grid
  if (hasWest) return { lons: [...lons, 180], lats, values: values.map((row) => [...row, row[0]!]) }
  if (hasEast) return { lons: [-180, ...lons], lats, values: values.map((row) => [row[w - 1]!, ...row]) }
  // Fraction of the way from the last sample to the first sample's next-wrap copy (first + 360) at
  // which the antimeridian (+180, == -180) falls.
  const t = (180 - last) / (first + 360 - last)
  const padded = values.map((row) => {
    const vLast = row[w - 1]!
    const vFirst = row[0]!
    const v = Number.isFinite(vLast) && Number.isFinite(vFirst) ? vLast + t * (vFirst - vLast) : NaN
    return [v, ...row, v]
  })
  return { lons: [-180, ...lons, 180], lats, values: padded }
}

// Sample-index position p in [0, n-1] -> axis coordinate, piecewise-linear over the real axis.
function axisAt(axis: number[], p: number): number {
  const n = axis.length
  const k = Math.floor(p)
  if (k >= n - 1) return axis[n - 1]!
  const f = p - k
  if (f === 0) return axis[k]!
  return axis[k]! + f * (axis[k + 1]! - axis[k]!)
}

/**
 * Contour a scalar grid into value bands as valid spherical geometry. `levels` are the band cut
 * levels (also the colour thresholds downstream); a floor below the grid min is prepended so the
 * deepest cells are enclosed. Grid values are point samples at (lons[i], lats[j]); both axes must be
 * ascending. A global grid either contains the +-180 meridian (bands are clamped to it) or is
 * periodic in longitude (padded to +-180 across the seam); either way bands are cut at the
 * antimeridian. Latitude coverage is exactly the grid's first..last row.
 */
export function scalarGridToBands(
  input: ScalarGrid,
  levels: number[],
  opts: ContourBandsOptions = {},
): { features: FeatureCollection; bandCount: number; floor: number } {
  const round = makeRound(opts.coordDecimals ?? 2)
  if (input.lons.length < 2 || input.lats.length < 2) throw new Error(`degenerate grid ${input.lons.length}x${input.lats.length}`)
  const grid = padPeriodicSeam(input)
  const w = grid.lons.length
  const h = grid.lats.length

  // Flatten row-major (row y = latitude index, ascending north) for d3-contour; track the min so a
  // floor threshold below the deepest value still encloses it as the backmost band.
  const flat = new Array<number>(w * h)
  let min = Infinity
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = grid.values[y]![x]!
      flat[y * w + x] = v
      if (Number.isFinite(v) && v < min) min = v
    }
  }
  if (!Number.isFinite(min)) throw new Error('grid has no finite values')
  const floor = Math.floor(min) - 1
  // No-data cells (NaN land / masked ocean, e.g. SST over continents) get a sentinel strictly below
  // the floor threshold, so d3-contour drops them from every band - they fall under the lowest cut,
  // yield no polygon, and render transparent - while boundary interpolation between sentinel and real
  // ocean stays finite (no NaN vertices at coastlines). Elevation is fully defined, so this is a no-op
  // there; the floor band still encloses its deepest real cells.
  const noData = floor - 1e4
  for (let i = 0; i < flat.length; i++) if (!Number.isFinite(flat[i]!)) flat[i] = noData
  const bands = contours().size([w, h]).thresholds([floor, ...levels])(flat)

  // Contour coordinate -> sample index (x - 0.5, y - 0.5, clamped to the outermost samples) -> lon/lat
  // over the real axes. d3-contour returns image-space rings (y increasing downward); mapping y ->
  // latitude ascending flips them vertically, landing rings on the clockwise-exterior winding d3-geo
  // fills as interior - so no reversal is needed. The clamp puts outer edges exactly on the first /
  // last column and row (+-180 for a global grid: a clean antimeridian cut, no overshoot).
  const toGeo = (pt: Position): Position => {
    const gx = Math.min(Math.max(pt[0]! - 0.5, 0), w - 1)
    const gy = Math.min(Math.max(pt[1]! - 0.5, 0), h - 1)
    return [round(axisAt(grid.lons, gx)), round(axisAt(grid.lats, gy))]
  }

  const features: Feature<MultiPolygon>[] = []
  for (const band of bands) {
    const polys: Position[][][] = []
    for (const poly of band.coordinates) {
      const rings: Position[][] = []
      for (const ring of poly) {
        const cleaned = cleanRing(ring.map(toGeo), round)
        if (cleaned.length >= 4) rings.push(cleaned)
      }
      if (rings.length) polys.push(rings)
    }
    if (polys.length) features.push({ type: 'Feature', properties: { value: band.value }, geometry: { type: 'MultiPolygon', coordinates: polys } })
  }
  return { features: { type: 'FeatureCollection', features }, bandCount: features.length, floor }
}
