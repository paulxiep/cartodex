import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { geoArea } from 'd3-geo'
import type { Feature, Polygon } from 'geojson'
import { topology } from 'topojson-server'
import type { Topology } from 'topojson-specification'
import { featuresOf } from '../../src/engine/lib/geodata'

// Clockwise in lon/lat: the d3 winding for an exterior ring (encloses less than a hemisphere).
function square(x: number, y: number, size = 1): Feature<Polygon> {
  const ring = [[x, y], [x, y + size], [x + size, y + size], [x + size, y], [x, y]]
  return { type: 'Feature', id: `${x},${y}`, properties: { name: `sq${x}` }, geometry: { type: 'Polygon', coordinates: [ring] } }
}

function topo(objects: Record<string, Feature[]>): Topology {
  const fcs = Object.fromEntries(
    Object.entries(objects).map(([k, features]) => [k, { type: 'FeatureCollection' as const, features }]),
  )
  return topology(fcs) as Topology
}

const area = (f: Feature) => geoArea(f)

describe('featuresOf', () => {
  it('returns a FeatureCollection with the ids and properties of the source', () => {
    const a = square(0, 0), b = square(5, 5)
    const fc = featuresOf(topo({ countries: [a, b] }), 'countries')
    assert.equal(fc.type, 'FeatureCollection')
    assert.deepEqual(fc.features.map((f) => f.id), ['0,0', '5,5'])
    assert.deepEqual(fc.features.map((f) => f.properties), [{ name: 'sq0' }, { name: 'sq5' }])
  })

  it('throws on a missing object', () => {
    assert.throws(() => featuresOf(topo({ countries: [square(0, 0)] }), 'polities'), /geodata: no object "polities"/)
  })
})

describe('featuresOf on a single-feature object', () => {
  it('wraps a bare decoded Feature in a FeatureCollection', () => {
    const land = square(20, 20, 3)
    const t = topology({ land: land }) as Topology
    const fc = featuresOf(t, 'land')
    assert.equal(fc.type, 'FeatureCollection')
    assert.equal(fc.features.length, 1)
    assert.ok(Math.abs(area(fc.features[0]!) - area(land)) < 1e-12)
  })
})
