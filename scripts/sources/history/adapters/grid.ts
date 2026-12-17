// Source geometry -> the world grid that ships (pure). Every chunk is quantized on ONE fixed grid
// (1e5 steps over the whole world, as G5), so a vertex snaps to the same integer position in every
// chunk and a record continuing across a chunk boundary decodes to identical coordinates on both
// sides. Snapping happens once per record, here, and everything after it (rewinding, the audit, the
// adjacency topology, the chunk topologies) works on the snapped integers:
//   1. snap each vertex; drop consecutive repeats (including a repeat of the closing vertex);
//   2. drop rings left with fewer than three distinct positions or no area (exact integer test),
//      and a polygon whose exterior went;
//   3. rewind to d3's convention as read AFTER snapping (G5): an exterior encloses less than a
//      hemisphere, a hole read alone more (41% of v0.2.2's rows are wound the other way);
//   4. reject a segment that crosses the antimeridian (the source is cut at +/-180; a crossing here
//      would draw a band around the world).
// No simplification: every source vertex that survives snapping is kept (keep 1).

import type { MultiPolygon, Polygon, Position } from 'geojson'
import { ringArea } from '../../_topology'

export const GRID_STEPS = 1e5
export const WORLD_BBOX: [number, number, number, number] = [-180, -90, 180, 90]

// The same arithmetic as topojson-client's quantize on the world bbox, so the decoder's
// `q * scale + translate` returns exactly the position the producer audited.
const KX = (GRID_STEPS - 1) / (WORLD_BBOX[2] - WORLD_BBOX[0])
const KY = (GRID_STEPS - 1) / (WORLD_BBOX[3] - WORLD_BBOX[1])
export const WORLD_TRANSFORM = { scale: [1 / KX, 1 / KY] as [number, number], translate: [WORLD_BBOX[0], WORLD_BBOX[1]] as [number, number] }

/** A ring on the grid: closed, integer [x, y] positions. */
export type GridRing = Array<[number, number]>
/** Polygons on the grid: exterior first, then holes. */
export type GridPolygons = GridRing[][]

export const snap = (p: Position): [number, number] => [Math.round((p[0]! - WORLD_BBOX[0]) * KX), Math.round((p[1]! - WORLD_BBOX[1]) * KY)]

export const decode = (q: readonly number[]): [number, number] => [
  q[0]! * WORLD_TRANSFORM.scale[0] + WORLD_TRANSFORM.translate[0],
  q[1]! * WORLD_TRANSFORM.scale[1] + WORLD_TRANSFORM.translate[1],
]

/** Twice the signed area in grid units, exact (|coordinates| < 1e5, so every term is an integer
 *  well inside 2^53). */
export function gridArea2(ring: GridRing): number {
  let s = 0
  for (let i = 0; i + 1 < ring.length; i++) s += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1]
  return s
}

export interface GridStats {
  exteriors: number
  holes: number
  /** rings rewound to d3's convention */
  exteriorsReversed: number
  holesReversed: number
  /** rings dropped because snapping left them without area */
  ringsDropped: number
  /** polygons dropped with their exterior */
  polygonsDropped: number
}

export const newGridStats = (): GridStats => ({ exteriors: 0, holes: 0, exteriorsReversed: 0, holesReversed: 0, ringsDropped: 0, polygonsDropped: 0 })

/** Snap one closed ring; undefined when it has no area left. */
function snapRing(ring: Position[]): GridRing | undefined {
  const out: GridRing = []
  for (const p of ring) {
    const q = snap(p)
    const last = out[out.length - 1]
    if (!last || last[0] !== q[0] || last[1] !== q[1]) out.push(q)
  }
  // close it: drop a trailing repeat of the first position, then append the first position
  while (out.length > 1 && out[out.length - 1]![0] === out[0]![0] && out[out.length - 1]![1] === out[0]![1]) out.pop()
  if (out.length < 3) return undefined
  out.push([out[0]![0], out[0]![1]])
  return gridArea2(out) === 0 ? undefined : out
}

const crossesAntimeridian = (ring: GridRing): boolean => {
  for (let i = 0; i + 1 < ring.length; i++) if (Math.abs(ring[i + 1]![0] - ring[i]![0]) > (GRID_STEPS - 1) / 2) return true
  return false
}

/** Snap, clean and rewind one record's geometry. Throws on an antimeridian crossing. */
export function toGrid(geometry: Polygon | MultiPolygon, stats: GridStats = newGridStats(), label = 'geometry'): GridPolygons {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  const out: GridPolygons = []
  for (const rings of polygons) {
    const kept: GridRing[] = []
    for (let k = 0; k < rings.length; k++) {
      const ring = snapRing(rings[k]!)
      if (!ring) {
        stats.ringsDropped++
        if (k === 0) break // no exterior: the polygon goes, holes and all
        continue
      }
      if (crossesAntimeridian(ring)) throw new Error(`${label}: a ring crosses the antimeridian without a cut`)
      const area = ringArea(ring.map(decode))
      if (k === 0) {
        stats.exteriors++
        if (area > 2 * Math.PI) {
          ring.reverse()
          stats.exteriorsReversed++
        }
      } else {
        stats.holes++
        if (area < 2 * Math.PI) {
          ring.reverse()
          stats.holesReversed++
        }
      }
      kept.push(ring)
    }
    if (kept.length === 0) {
      stats.polygonsDropped++
      continue
    }
    out.push(kept)
  }
  return out
}
