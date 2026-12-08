// Scalar contour registration tests (no network): band edges land exactly on known longitude and
// latitude crossings on a node-registered full-sphere axis (ETOPO-like) and on an offset-centre
// periodic axis (OISST-like), the periodic seam is padded so bands meet across +-180, winding stays
// valid on the sphere, and no-data at the seam stays no-data.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { geoArea, geoContains } from 'd3-geo'
import type { Feature, FeatureCollection, MultiPolygon, Position } from 'geojson'
import { padPeriodicSeam, scalarGridToBands } from '../../scripts/sources/environment/adapters/contourBands'
import type { ScalarGrid } from '../../scripts/sources/environment/adapters/erddapGrid'

const range = (a: number, b: number, step: number): number[] => {
  const out: number[] = []
  for (let v = a; v <= b + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6)
  return out
}

const makeGrid = (lons: number[], lats: number[], f: (lon: number, lat: number) => number): ScalarGrid => ({
  lons,
  lats,
  values: lats.map((lat) => lons.map((lon) => f(lon, lat))),
})

// Node-registered full sphere (ETOPO-like: samples on both +-180 and +-90).
const NODE_LONS = range(-180, 180, 10)
const NODE_LATS = range(-90, 90, 10)
// Offset cell centres, periodic in longitude (OISST-like: no sample on +-180 or the poles).
const CTR_LONS = range(-175, 175, 10)
const CTR_LATS = range(-85, 85, 10)

const band = (fc: FeatureCollection, value: number): Feature<MultiPolygon> => {
  const f = fc.features.find((x) => x.properties?.value === value)
  assert.ok(f, `band ${value} present`)
  return f as Feature<MultiPolygon>
}

const verts = (f: Feature<MultiPolygon>): Position[] => f.geometry.coordinates.flat(2)

const extent = (f: Feature<MultiPolygon>) => {
  const v = verts(f)
  const lons = v.map((p) => p[0]!)
  const lats = v.map((p) => p[1]!)
  return { minLon: Math.min(...lons), maxLon: Math.max(...lons), minLat: Math.min(...lats), maxLat: Math.max(...lats) }
}

const SPHERE = 4 * Math.PI
const rad = (d: number) => (d * Math.PI) / 180

describe('contour registration: node-registered full-sphere axis', () => {
  it('a field equal to longitude bands exactly on the crossing meridian, incl. near the edges', () => {
    const levels = [-175, 0, 45, 175]
    const { features } = scalarGridToBands(makeGrid(NODE_LONS, NODE_LATS, (lon) => lon), levels)
    for (const L of levels) {
      const b = band(features, L)
      assert.deepEqual(extent(b), { minLon: L, maxLon: 180, minLat: -90, maxLat: 90 }, `band ${L}`)
      // the crossing edge is a meridian at exactly L, sampled at every row
      const onEdge = new Set(verts(b).filter((p) => p[0] === L).map((p) => p[1]))
      assert.equal(onEdge.size, NODE_LATS.length, `band ${L} edge vertices on lon ${L}`)
      // lon >= L on the full sphere: an exact lune
      assert.ok(Math.abs(geoArea(b) - (SPHERE * (180 - L)) / 360) < 1e-9, `band ${L} area`)
      assert.ok(geoContains(b, [L + 2, 10]))
      assert.ok(geoContains(b, [L + 2, -60]))
      if (L - 2 > -180) assert.ok(!geoContains(b, [L - 2, 10]))
    }
  })

  it('a field equal to latitude bands exactly on the crossing parallel, incl. near the poles', () => {
    const levels = [-85, 0, 85]
    const { features } = scalarGridToBands(makeGrid(NODE_LONS, NODE_LATS, (_lon, lat) => lat), levels)
    for (const L of levels) {
      const b = band(features, L)
      assert.deepEqual(extent(b), { minLon: -180, maxLon: 180, minLat: L, maxLat: 90 }, `band ${L}`)
      const onEdge = new Set(verts(b).filter((p) => p[1] === L).map((p) => p[0]))
      assert.equal(onEdge.size, NODE_LONS.length, `band ${L} edge vertices on lat ${L}`)
      // lat >= L cap (edges between vertices are great-circle chords, so only approximately)
      const cap = 2 * Math.PI * (1 - Math.sin(rad(L)))
      assert.ok(Math.abs(geoArea(b) - cap) / cap < 0.02, `band ${L} area ${geoArea(b)} vs ${cap}`)
      assert.ok(geoContains(b, [30, L + 2]))
      assert.ok(!geoContains(b, [30, L - 2]))
    }
  })

  it('a grid that already contains +-180 is not padded', () => {
    const g = makeGrid(NODE_LONS, NODE_LATS, (lon) => lon)
    assert.equal(padPeriodicSeam(g), g)
  })

  it('the floor band of a field with no no-data covers the whole sphere', () => {
    const { features, floor } = scalarGridToBands(makeGrid(NODE_LONS, NODE_LATS, (lon) => lon), [0])
    const f = band(features, floor)
    assert.deepEqual(extent(f), { minLon: -180, maxLon: 180, minLat: -90, maxLat: 90 })
    assert.ok(Math.abs(geoArea(f) - SPHERE) < 1e-9)
  })
})

describe('contour registration: offset-centre periodic axis', () => {
  it('pads exact +-180 columns with the linear interpolation across the seam', () => {
    // OISST after scalarGridTo180: -179.875..179.125 at 1 deg
    const lons = range(-179.875, 179.125, 1)
    const g = padPeriodicSeam(makeGrid(lons, [0, 1], (lon) => lon))
    assert.equal(g.lons.length, lons.length + 2)
    assert.equal(g.lons[0], -180)
    assert.equal(g.lons[g.lons.length - 1], 180)
    // +180 sits 0.875 of the way from 179.125 to 180.125 (== -179.875)
    const expected = 179.125 + 0.875 * (-179.875 - 179.125)
    for (const row of g.values) {
      assert.equal(row[0], expected)
      assert.equal(row[row.length - 1], expected)
      assert.deepEqual(row.slice(1, -1), lons)
    }
  })

  it('a regional grid is not padded', () => {
    const g = makeGrid(range(-20, 40, 1), [0, 1], (lon) => lon)
    assert.equal(padPeriodicSeam(g), g)
  })

  it('interior longitude crossings are exact, and bands reaching the seam meet at +-180', () => {
    // |lon| is periodic and linear between samples away from 0; pad value at the seam is 175.
    const levels = [45, 90, 172]
    const { features } = scalarGridToBands(makeGrid(CTR_LONS, CTR_LATS, (lon) => Math.abs(lon)), levels)
    for (const L of levels) {
      const b = band(features, L)
      const v = verts(b)
      const east = v.filter((p) => p[0]! > 0).map((p) => p[0]!)
      const west = v.filter((p) => p[0]! < 0).map((p) => p[0]!)
      assert.equal(Math.min(...east), L, `band ${L} east edge`)
      assert.equal(Math.max(...west), -L, `band ${L} west edge`)
      const e = extent(b)
      assert.deepEqual(e, { minLon: -180, maxLon: 180, minLat: -85, maxLat: 85 }, `band ${L}`)
      // cut at the antimeridian: identical latitudes on both sides of the seam, nothing beyond it
      const at = (lon: number) => [...new Set(v.filter((p) => p[0] === lon).map((p) => p[1]))].sort((a, b) => a! - b!)
      assert.deepEqual(at(-180), at(180), `band ${L} seam latitudes`)
      assert.equal(at(180).length, CTR_LATS.length)
      // two strips meeting across the seam: 2 * (180 - L) degrees of longitude within +-85
      const expected = (SPHERE * Math.sin(rad(85)) * (2 * (180 - L))) / 360
      assert.ok(Math.abs(geoArea(b) - expected) / expected < 0.01, `band ${L} area`)
      assert.ok(geoContains(b, [179.9, 0]))
      assert.ok(geoContains(b, [-179.9, 0]))
      assert.ok(geoContains(b, [L + 1, 30]))
      assert.ok(!geoContains(b, [L - 1, 30]))
      assert.ok(!geoContains(b, [0, 0]))
    }
  })

  it('interior latitude crossings are exact, and coverage stops at the outermost rows', () => {
    const levels = [-80, 0, 80]
    const { features } = scalarGridToBands(makeGrid(CTR_LONS, CTR_LATS, (_lon, lat) => lat), levels)
    for (const L of levels) {
      const b = band(features, L)
      assert.deepEqual(extent(b), { minLon: -180, maxLon: 180, minLat: L, maxLat: 85 }, `band ${L}`)
      assert.ok(geoContains(b, [100, L + 2]))
      assert.ok(!geoContains(b, [100, L - 2]))
      assert.ok(!geoContains(b, [100, 88]), 'polar cap beyond the last row stays unfilled')
    }
  })

  it('the floor band reaches exactly -180 and +180 and covers the sphere within the latitude bound', () => {
    const { features, floor } = scalarGridToBands(makeGrid(CTR_LONS, CTR_LATS, (lon, lat) => Math.cos(rad(lon)) + lat / 100), [0.5])
    const f = band(features, floor)
    assert.deepEqual(extent(f), { minLon: -180, maxLon: 180, minLat: -85, maxLat: 85 })
    const expected = SPHERE * Math.sin(rad(85))
    assert.ok(Math.abs(geoArea(f) - expected) / expected < 0.01, `floor area ${geoArea(f)} vs ${expected}`)
    for (const p of [[0, 0], [179.99, 40], [-179.99, -40], [90, 84]] as [number, number][]) assert.ok(geoContains(f, p))
    assert.ok(!geoContains(f, [0, 89]))
    // a band that is under half the sphere never flips to its complement
    for (const b of features.features) {
      if (b === f) continue
      assert.ok(geoArea(b) < 2 * Math.PI, `band ${b.properties?.value} area ${geoArea(b)}`)
    }
  })

  it('a periodic axis with exactly one antimeridian endpoint gets the other as a copy of that column', () => {
    // -180..170 (west endpoint only) and -170..180 (east endpoint only), step 10: both periodic.
    for (const [lons, has] of [[range(-180, 170, 10), -180], [range(-170, 180, 10), 180]] as const) {
      const g = makeGrid([...lons], CTR_LATS, (lon, lat) => Math.cos(rad(lon)) + lat / 1000)
      const padded = padPeriodicSeam(g)
      assert.equal(padded.lons.length, lons.length + 1, `axis ending at ${has} gains one column`)
      assert.equal(padded.lons[0], -180)
      assert.equal(padded.lons[padded.lons.length - 1], 180)
      for (const row of padded.values) assert.equal(row[0], row[row.length - 1], 'the two seam columns are the same meridian')
      // |lon| banded at 172 reaches the seam on both sides with identical latitudes: no 10-degree gap
      const { features } = scalarGridToBands(makeGrid([...lons], CTR_LATS, (lon) => Math.abs(lon)), [172])
      const v = verts(band(features, 172))
      const at = (lon: number) => [...new Set(v.filter((p) => p[0] === lon).map((p) => p[1]))].sort((a, b) => a! - b!)
      assert.ok(at(180).length > 0 && at(-180).length > 0, `axis ending at ${has}: band reaches both +-180`)
      assert.deepEqual(at(-180), at(180), `axis ending at ${has}: seam latitudes match`)
      assert.ok(geoContains(band(features, 172), [has === 180 ? -179.5 : 179.5, 0]), `axis ending at ${has}: no gap at the far side`)
    }
  })

  it('a no-data column next to the seam keeps the padded columns NaN, so no band crosses there', () => {
    for (const nanLon of [175, -175]) {
      const g = makeGrid(CTR_LONS, CTR_LATS, (lon) => (lon === nanLon ? NaN : Math.abs(lon)))
      const padded = padPeriodicSeam(g)
      for (const row of padded.values) {
        assert.ok(Number.isNaN(row[0]))
        assert.ok(Number.isNaN(row[row.length - 1]))
      }
      const { features, floor } = scalarGridToBands(g, [90])
      for (const b of features.features as Feature<MultiPolygon>[]) {
        for (const p of verts(b)) assert.ok(Math.abs(p[0]!) < 180, `vertex ${p[0]} reaches the seam (NaN at ${nanLon})`)
      }
      // floor: the whole +-85 cover minus a no-data strip of between one and two columns (10-20 deg)
      // around the seam; it stays the intended (large) region, not its complement
      const cover = SPHERE * Math.sin(rad(85))
      const f = geoArea(band(features, floor))
      assert.ok(f > (cover * 340) / 360 && f < (cover * 350) / 360, `floor area ${f}`)
      assert.ok(!geoContains(band(features, floor), [180, 0]))
      assert.ok(geoContains(band(features, floor), [0, 0]))
      // |lon| >= 90 minus the same strip: under half the sphere
      const b90 = geoArea(band(features, 90))
      assert.ok(b90 < 2 * Math.PI && b90 > (cover * 160) / 360, `band 90 area ${b90}`)
    }
  })
})
