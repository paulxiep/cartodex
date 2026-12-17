// How the size channels treat a unit made of many parts, or of one concave part. The engine places a
// bubble at its feature's spherical centroid and scales a cartogram region about its planar centroid.
// For a unit whose parts lie oceans apart (a colonial empire: a homeland and overseas holdings) both
// centres can fall far from any of its land, so the bubble sits at sea and a scaled region throws its
// parts across the map; a concave unit (Chile, an empire round a sea) can have its centroid outside
// too. A geography whose units do so hands the size channels reshaped copies instead (ids and
// properties unchanged, so values still join and tooltips still name the unit): a bubble at a point
// inside the unit, a cartogram one feature per part. Pure, so the Node tests run it.

import { geoArea, geoCentroid, geoContains, geoInterpolate } from 'd3-geo'
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon, Position } from 'geojson'
import { locateInterior } from '../engine/lib/interior'
import type { InteriorStage } from '../engine/lib/interior'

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

/** A polygon read as its smaller side: d3 takes a ring's winding to say which side is inside, so a
 *  ring wound the other way means the rest of the globe. No polity covers a hemisphere, so a part
 *  whose area exceeds one is reversed (every ring) before it is tested. */
function smallerSide(part: Polygon): Polygon {
  return geoArea(part) > 2 * Math.PI ? { type: 'Polygon', coordinates: part.coordinates.map((r) => [...r].reverse()) } : part
}

/** Which stage found a part's anchor (see engine lib/interior.ts), for the sweep and the tests. */
export function locateAnchor(part: Polygon): { point: Position; stage: InteriorStage } | undefined {
  const inside = smallerSide(part)
  return locateInterior(inside.coordinates, {
    contains: (p) => geoContains(inside, p),
    centre: geoCentroid(inside),
    // Edges as d3 draws them: great-circle arcs.
    along: (a, b, t) => geoInterpolate(a, b)(t),
  })
}

/**
 * A point inside `part` and outside every hole, as d3 reads and draws it (great-circle edges), and
 * deterministic for the part: its spherical centroid when inside, else a scan or edge candidate
 * (engine lib/interior.ts); every point returned is accepted by `geoContains`. Undefined when none
 * is (a degenerate ring): the caller draws no mark.
 */
export function interiorPoint(part: Polygon): Position | undefined {
  return locateAnchor(part)?.point
}

/** The largest polygon of a unit by area on the sphere, either winding (the first on a tie). */
function largestPart(parts: readonly Polygon[]): Polygon | undefined {
  let best: Polygon | undefined
  let bestArea = -1
  for (const part of parts) {
    const raw = geoArea(part)
    const a = raw > 2 * Math.PI ? 4 * Math.PI - raw : raw
    if (a > bestArea) [best, bestArea] = [part, a]
  }
  return best
}

/** Where a scattered unit's bubble sits: a point inside its largest part (`interiorPoint`), or
 *  undefined when that part has no interior. */
export function bubbleAnchor(f: Feature): Position | undefined {
  const part = largestPart(partsOf(f))
  return part && interiorPoint(part)
}

// One result per source feature, so a scrub within a resident chunk returns the same objects (the
// engine's per-feature bounds cache stays warm) and they are dropped with the chunk. `null`: no anchor.
const anchored = new WeakMap<Feature, Feature | null>()
const split = new WeakMap<Feature, Feature[]>()

// The engine places a bubble at its feature's geoCentroid, which for a Point is the point itself,
// and culls it by the point's bounds, so a Point copy at the anchor places it exactly. A unit with no
// anchor gets no bubble (null), never one placed outside it.
function atAnchor(f: Feature): Feature | null {
  let copy = anchored.get(f)
  if (copy === undefined) {
    const at = bubbleAnchor(f)
    const geometry: Point | undefined = at && { type: 'Point', coordinates: at }
    anchored.set(f, (copy = geometry ? { ...f, geometry } : null))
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
  scattered: (units) => ({ ...units, features: units.features.map(atAnchor).filter((f): f is Feature => f !== null) }),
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
