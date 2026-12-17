import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { geoOrthographic, geoPath } from 'd3-geo'
import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { ringsAsLines } from '../../src/engine/lib/rings'

// Clockwise in lon/lat: the d3 winding for an exterior ring.
function square(x: number, y: number, size: number): Feature<Polygon> {
  const ring = [[x, y], [x, y + size], [x + size, y + size], [x + size, y], [x, y]]
  return { type: 'Feature', id: 'sq', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }
}

// The globe the composer draws: orthographic, clipped at the horizon, radius R about the origin.
const R = 100
const globe = geoOrthographic().scale(R).translate([0, 0]).rotate([0, 0])
const path = geoPath(globe)

// Length of path drawn along the rim: segments whose two ends both lie on the horizon circle.
function rimLength(d: string): number {
  let len = 0
  for (const sub of d.split('M').filter(Boolean)) {
    const nums = (sub.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? []).map(Number)
    const pts: [number, number][] = []
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i]!, nums[i + 1]!])
    if (/Z/i.test(sub) && pts.length) pts.push(pts[0]!)
    const onRim = (p: [number, number]) => Math.abs(Math.hypot(p[0], p[1]) - R) < 0.01
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!
      if (onRim(a) && onRim(b)) len += Math.hypot(b[0] - a[0], b[1] - a[1])
    }
  }
  return len
}

describe('ringsAsLines', () => {
  it('turns polygon and multipolygon rings into one MultiLineString with the same id', () => {
    const mp: Feature<MultiPolygon> = {
      type: 'Feature', id: 7, properties: { name: 'x' },
      geometry: { type: 'MultiPolygon', coordinates: [[[[0, 0], [0, 1], [1, 1], [0, 0]], [[0.2, 0.2], [0.4, 0.2], [0.2, 0.4], [0.2, 0.2]]], [[[5, 5], [5, 6], [6, 6], [5, 5]]]] },
    }
    const l = ringsAsLines(mp)
    assert.equal(l.id, 7)
    assert.equal(l.geometry.type, 'MultiLineString')
    assert.equal(l.geometry.coordinates.length, 3) // exterior, hole, second polygon
    assert.equal(ringsAsLines(mp), l) // cached per feature
  })

  it('a unit crossing the globe horizon: the polygon stroke runs along the rim, its rings as lines do not', () => {
    const unit = square(70, -10, 40) // lon 70–110 straddles the horizon at lon 90
    const asPolygon = path(unit)!
    const asLines = path(ringsAsLines(unit))!
    // The closed polygon is clipped as an area and closed along the rim: a false border ~35 px long.
    assert.ok(rimLength(asPolygon) > 30, `polygon rim ${rimLength(asPolygon)}`)
    // The same rings as lines stop at the horizon.
    assert.equal(rimLength(asLines), 0)
    assert.ok(asLines.length > 0) // the visible edges still draw
  })
})
