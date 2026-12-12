// Shared TopoJSON helpers for the polygon producers (Natural Earth base tiers, historical polities):
// topology-space ring access and the post-quantization ring audit. Each producer keeps its own
// geometry policy (Natural Earth's cut snapping and simplification thresholds stay in basemap.ts; the
// polities' world grid stays with the polities): only what both call lives here.
//
// d3-geo reads polygon winding on the sphere: an exterior ring encloses the area to its right, so a
// ring wound the wrong way covers the rest of the globe. The audit therefore runs on DECODED output,
// after quantization has snapped every vertex to the grid that ships, which is when a small ring can
// collapse or flip.

import { geoArea } from 'd3-geo'
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson'
import { feature } from 'topojson-client'
import type { GeometryCollection, GeometryObject, Topology } from 'topojson-specification'

/** A ring as arc indexes; `~i` is arc `i` reversed. */
export type Ring = number[]

/** The rings of a topology geometry, per polygon (exterior first, then holes). */
export const polygonsOf = (g: GeometryObject): Ring[][] =>
  g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []

/** Area on the sphere regardless of ring winding: every unit drawn is smaller than a hemisphere. */
export const sphereSize = (area: number): number => Math.min(area, 4 * Math.PI - area)

/** A closed ring's area on the sphere as d3 reads it (steradians, depends on winding). */
export const ringArea = (ring: Position[]): number => geoArea({ type: 'Polygon', coordinates: [ring] })

/** Twice the planar (lon/lat) signed area of a closed ring; 0 for a ring that encloses nothing. */
export function planarArea2(ring: Position[]): number {
  let s = 0
  for (let i = 0; i + 1 < ring.length; i++) s += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!
  return s
}

/** Segments of a ring that jump more than 180 degrees of longitude, i.e. cross the antimeridian
 *  without a cut there (an unsplit crossing, or a stitched ring that is meant to cross). */
export function antimeridianSegments(ring: Position[]): number {
  let n = 0
  for (let i = 0; i + 1 < ring.length; i++) if (Math.abs(ring[i + 1]![0]! - ring[i]![0]!) > 180) n++
  return n
}

export interface RingAudit {
  geometries: number
  /** geometries left with no polygon (a unit that would not draw) */
  empty: number
  polygons: number
  holes: number
  /** exteriors enclosing more than a hemisphere as d3 reads them (wound the wrong way) */
  exteriorsReversed: number
  /** holes that, read alone, enclose less than a hemisphere (wound like an exterior) */
  holesReversed: number
  /** rings with fewer than four positions or no planar area */
  degenerate: number
  /** ring segments crossing the antimeridian (see antimeridianSegments) */
  antimeridian: number
}

/** Audit every ring of one object of a (quantized) topology as d3 will draw it. */
export function auditRings(topology: Topology, object: string): RingAudit {
  const audit: RingAudit = { geometries: 0, empty: 0, polygons: 0, holes: 0, exteriorsReversed: 0, holesReversed: 0, degenerate: 0, antimeridian: 0 }
  const collection = topology.objects[object] as GeometryCollection | undefined
  if (!collection) throw new Error(`topology has no object "${object}"`)
  for (const g of collection.geometries) {
    audit.geometries++
    const geometry = (feature(topology, g) as Feature<Polygon | MultiPolygon | null>).geometry
    const polygons = !geometry ? [] : geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    if (polygons.length === 0) audit.empty++
    for (const rings of polygons) {
      audit.polygons++
      rings.forEach((ring, k) => {
        if (k > 0) audit.holes++
        audit.antimeridian += antimeridianSegments(ring)
        if (ring.length < 4 || planarArea2(ring) === 0) {
          audit.degenerate++
          return
        }
        const area = ringArea(ring)
        if (k === 0 && area > 2 * Math.PI) audit.exteriorsReversed++
        if (k > 0 && area < 2 * Math.PI) audit.holesReversed++
      })
    }
  }
  return audit
}

export const formatAudit = (a: RingAudit): string =>
  `${a.geometries} geometries, ${a.polygons} polygons, ${a.holes} holes; ` +
  `wound wrong: ${a.exteriorsReversed} exteriors, ${a.holesReversed} holes; ` +
  `${a.degenerate} degenerate rings, ${a.empty} empty geometries, ${a.antimeridian} antimeridian segments`
