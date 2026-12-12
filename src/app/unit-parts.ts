// How the size channels treat a unit made of many parts, or of one concave part. The engine places a
// bubble at its feature's spherical centroid and scales a cartogram region about its planar centroid.
// For a unit whose parts lie oceans apart (a colonial empire: a homeland and overseas holdings) both
// centres can fall far from any of its land, so the bubble sits at sea and a scaled region throws its
// parts across the map; a concave unit (Chile, an empire round a sea) can have its centroid outside
// too. A geography whose units do so hands the size channels reshaped copies instead (ids and
// properties unchanged, so values still join and tooltips still name the unit): a bubble at a point
// inside the unit, a cartogram one feature per part. Pure, so the Node tests run it.

import { geoArea, geoBounds, geoCentroid, geoContains } from 'd3-geo'
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon, Position } from 'geojson'

/** `whole`: the units are drawn and sized as they are; `scattered`: a unit's parts may lie oceans
 *  apart, so its bubble sits inside its largest part (`bubbleAnchor`) and the cartogram scales each
 *  part about its own centre (a non-contiguous cartogram: the unit's total drawn area still tracks
 *  its value). */
export type UnitParts = 'whole' | 'scattered'

const polygons = (g: MultiPolygon): Polygon[] => g.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }))
const multipart = (f: Feature): f is Feature<MultiPolygon> => f.geometry?.type === 'MultiPolygon' && f.geometry.coordinates.length > 1

/** A unit's polygons: each part of a MultiPolygon, or the Polygon itself; none for other geometry. */
function partsOf(f: Feature): Polygon[] {
  const g = f.geometry
  if (g?.type === 'MultiPolygon') return polygons(g)
  if (g?.type === 'Polygon') return [g]
  return []
}

/** The inside spans of a polygon along the parallel at `lat`, widest first: every ring (holes
 *  included) crossed with the line, pairs of sorted crossings taken even-odd, so a span never lies
 *  in a hole. An edge counts when one end is at or below `lat` and the other above (half-open), so a
 *  vertex on the line is crossed once. Planar in lon/lat; the caller checks the result on the sphere. */
function spansAt(part: Polygon, lat: number): [number, number][] {
  const xs: number[] = []
  for (const ring of part.coordinates) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j] as [number, number]
      const [x2, y2] = ring[i] as [number, number]
      if (y1 <= lat !== y2 <= lat) xs.push(x1 + ((lat - y1) / (y2 - y1)) * (x2 - x1))
    }
  }
  xs.sort((a, b) => a - b)
  const spans: [number, number][] = []
  for (let i = 0; i + 1 < xs.length; i += 2) spans.push([xs[i]!, xs[i + 1]!])
  return spans.sort((a, b) => b[1] - b[0] - (a[1] - a[0]))
}

// Parallels tried after the centroid's, as fractions of the part's latitude extent: the middle,
// then fixed offsets either side of it.
const SCAN_FRACTIONS = [0.5, 0.25, 0.75, 0.375, 0.625, 0.125, 0.875, 0.0625, 0.9375]

/**
 * A point inside `part` and outside every hole, deterministic for the part: its spherical centroid
 * when that lies inside, else the midpoint of the widest inside span along the centroid's parallel,
 * then along fixed parallels across its extent, the first that `geoContains` accepts. The centroid
 * (outside) only when no candidate is accepted, which a non-degenerate part does not reach.
 */
export function interiorPoint(part: Polygon): Position {
  const c = geoCentroid(part)
  if (geoContains(part, c)) return c
  const [[, s], [, n]] = geoBounds(part)
  for (const lat of [c[1], ...SCAN_FRACTIONS.map((t) => s + t * (n - s))]) {
    for (const [a, b] of spansAt(part, lat)) {
      const p: [number, number] = [(a + b) / 2, lat]
      if (geoContains(part, p)) return p
    }
  }
  return c
}

/** The largest polygon of a unit by area on the sphere (the first on a tie). */
function largestPart(parts: readonly Polygon[]): Polygon | undefined {
  let best: Polygon | undefined
  let bestArea = -1
  for (const part of parts) {
    const a = geoArea(part)
    if (a > bestArea) [best, bestArea] = [part, a]
  }
  return best
}

/** Where a scattered unit's bubble sits: a point inside its largest part (`interiorPoint`). */
export function bubbleAnchor(f: Feature): Position | undefined {
  const part = largestPart(partsOf(f))
  return part && interiorPoint(part)
}

// One result per source feature, so a scrub within a resident chunk returns the same objects (the
// engine's per-feature bounds cache stays warm) and they are dropped with the chunk.
const anchored = new WeakMap<Feature, Feature>()
const split = new WeakMap<Feature, Feature[]>()

// The engine places a bubble at its feature's geoCentroid, which for a Point is the point itself,
// and culls it by the point's bounds, so a Point copy at the anchor places it exactly.
function atAnchor(f: Feature): Feature {
  let copy = anchored.get(f)
  if (!copy) {
    const at = bubbleAnchor(f)
    if (!at) return f
    const geometry: Point = { type: 'Point', coordinates: at }
    anchored.set(f, (copy = { ...f, geometry }))
  }
  return copy
}

function intoParts(f: Feature): Feature[] {
  if (!multipart(f)) return [f]
  let parts = split.get(f)
  if (!parts) split.set(f, (parts = polygons(f.geometry).map((geometry) => ({ ...f, geometry }))))
  return parts
}

const BUBBLES: Record<UnitParts, (units: FeatureCollection) => FeatureCollection> = {
  whole: (units) => units,
  scattered: (units) => ({ ...units, features: units.features.map(atAnchor) }),
}

const CARTOGRAM: Record<UnitParts, (units: FeatureCollection) => FeatureCollection> = {
  whole: (units) => units,
  scattered: (units) => ({ ...units, features: units.features.flatMap(intoParts) }),
}

/** The units as the bubble layer should place them. */
export function bubbleUnits(units: FeatureCollection, parts: UnitParts): FeatureCollection {
  return BUBBLES[parts](units)
}

/** The units as a region layer with an area (cartogram) binding should draw them. */
export function cartogramUnits(units: FeatureCollection, parts: UnitParts): FeatureCollection {
  return CARTOGRAM[parts](units)
}
