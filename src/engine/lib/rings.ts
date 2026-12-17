// Polygon rings as open lines. A polygon stroked as a polygon is clipped as an area: where it
// crosses a globe's horizon (or the antimeridian on a flat view), d3 closes the clipped area along
// the cut, and the stroke paints that closing edge, a border that is not in the data. The same rings
// as a MultiLineString are clipped as lines: they stop at the cut. So a reference outline (a stroke
// with no fill) draws its rings as lines.

import type { Feature, Geometry, MultiLineString, Position } from 'geojson'

const cache = new WeakMap<Feature, Feature<MultiLineString>>()

function ringsOf(g: Geometry | null): Position[][] {
  if (!g) return []
  switch (g.type) {
    case 'Polygon':
      return g.coordinates
    case 'MultiPolygon':
      return g.coordinates.flat()
    case 'LineString':
      return [g.coordinates]
    case 'MultiLineString':
      return g.coordinates
    case 'GeometryCollection':
      return g.geometries.flatMap(ringsOf)
    default:
      return []
  }
}

/** The feature's rings (and any lines) as one MultiLineString feature with the same id. Cached per
 *  feature object, which persists across frames, so a redraw does not rebuild it. */
export function ringsAsLines(f: Feature): Feature<MultiLineString> {
  let lines = cache.get(f)
  if (!lines) {
    lines = { type: 'Feature', id: f.id, properties: {}, geometry: { type: 'MultiLineString', coordinates: ringsOf(f.geometry) } }
    cache.set(f, lines)
  }
  return lines
}
