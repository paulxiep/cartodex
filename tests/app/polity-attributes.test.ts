// Step 5b: composite identity and source area, over the fixture family. The fixture's source rows
// (tests/fixtures/polities/source.geojson) are verbatim Cliopatria v0.2.2 rows, so the evidence
// below checks the shipped records against the source itself.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson'
import { bindable } from '../../src/app/binding-policy'
import { DATASETS, POLITY_PALETTE } from '../../src/app/catalog'
import { GEOGRAPHIES } from '../../src/app/geographies'
import { normalizeState, parseHash } from '../../src/app/hash'
import { checkIndex, compositeName, decodeChunk, resolveUnits } from '../../src/app/polities'
import type { PolityFeature } from '../../src/app/polities'
import { POLITIES_INDEX_FILE, chunkFor } from '../../src/app/polities-format'
import type { PolitiesChunk } from '../../src/app/polities-format'
import { scaleSpecFor } from '../../src/app/scale-policy'
import type { State } from '../../src/app/state'
import { unitFieldValues, unitsNamedBy } from '../../src/app/unit-values'
import { bubbleAnchor, bubbleUnits, cartogramUnits, interiorPoint, locateAnchor } from '../../src/app/unit-parts'
import { cartogramWeights } from '../../src/app/cartogram'
import { areaScales } from '../../src/engine/lib/cartogram'
import { readValue } from '../../src/engine/primitives/region'
import type { ResolvedLayer } from '../../src/engine/types'
import { geoArea, geoCentroid, geoContains, geoEqualEarth, geoPath } from 'd3-geo'
import { quantile } from 'd3-array'
import { CHANNELS } from '../../src/engine/channels'

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'polities')
const read = (file: string): unknown => JSON.parse(readFileSync(resolve(DIR, file), 'utf8'))
const INDEX = checkIndex(read(POLITIES_INDEX_FILE))
const SOURCE = read('source.geojson') as FeatureCollection<MultiPolygon, { Name: string; FromYear: number; Area: number; MemberOf: string }>

const at = (year: number): FeatureCollection => {
  const ref = chunkFor(INDEX.chunks, year)!
  return resolveUnits(decodeChunk(INDEX, ref, read(ref.file) as PolitiesChunk), year, 'control')
}
const unit = (fc: FeatureCollection, id: string): PolityFeature => fc.features.find((f) => f.id === id) as PolityFeature
const sourceRow = (name: string, from: number) => SOURCE.features.find((f) => f.properties.Name === name && f.properties.FromYear === from)!
const groupColor = (name: string): number => INDEX.groups.find(([g]) => g === name)![1]

describe('composite identity (G4), evidence from the fixture', () => {
  it('a dated parent change: the duchies move from one composite to another at 1305, and so does their colour', () => {
    const before = unit(at(1304), 'Duchy of Głogów').properties
    const after = unit(at(1305), 'Duchy of Głogów').properties
    assert.equal(sourceRow('Duchy of Głogów', 1279).properties.MemberOf, '(Duchies of Poland)')
    assert.equal(sourceRow('Duchy of Głogów', 1305).properties.MemberOf, '(Kingdom of Poland)')
    assert.equal(before.groupColor, groupColor('(Duchies of Poland)'))
    assert.equal(after.groupColor, groupColor('(Kingdom of Poland)'))
    assert.notEqual(before.groupColor, after.groupColor)
    assert.equal(before.compositeName, 'Duchies of Poland (Duchy of Głogów)')
    assert.equal(after.compositeName, 'Kingdom of Poland (Duchy of Głogów)')
  })

  it('multiple parents: the record resolves to the outermost composite at its start, as the producer chose', () => {
    // Bohemia 1305 lists two composites; the outer one is the Holy Roman Empire.
    assert.equal(sourceRow('Kingdom of Bohemia', 1305).properties.MemberOf, '(Holy Roman Empire);(Kingdom of Bohemia)')
    const bohemia = unit(at(1305), 'Kingdom of Bohemia').properties
    assert.equal(INDEX.groups[bohemia.group!]![0], '(Holy Roman Empire)')
    assert.equal(bohemia.groupColor, groupColor('(Holy Roman Empire)'))
    assert.equal(bohemia.compositeName, 'Holy Roman Empire (Kingdom of Bohemia)')
    // The Franks list the INNER composite first; the outermost (Merovingian Empire) still wins.
    assert.equal(sourceRow('Kingdom of the Franks', 462).properties.MemberOf, '(Kingdom of the Franks);(Merovingian Empire)')
    assert.equal(unit(at(470), 'Kingdom of the Franks').properties.compositeName, 'Merovingian Empire (Kingdom of the Franks)')
  })

  it('the app reads the shipped group as is and never re-resolves it', () => {
    const ref = chunkFor(INDEX.chunks, 1305)!
    const topo = structuredClone(read(ref.file) as PolitiesChunk)
    const bohemiaRecord = topo.objects.polities.geometries.find((g) => INDEX.units[g.id]![0] === 'Kingdom of Bohemia')!
    const poland = INDEX.groups.findIndex(([g]) => g === '(Kingdom of Poland)')
    bohemiaRecord.properties.g = poland // a different (wrong) group in the chunk...
    const u = unit(resolveUnits(decodeChunk(INDEX, ref, topo), 1305, 'control'), 'Kingdom of Bohemia').properties
    assert.equal(u.groupColor, groupColor('(Kingdom of Poland)')) // ...is what the app draws
    bohemiaRecord.properties.g = INDEX.groups.length // and one the index lacks fails the chunk
    assert.throws(() => decodeChunk(INDEX, ref, topo), /group .* is not in the index/)
  })

  it('a unit in no composite keeps its own colour, and a composite named for its unit reads as the unit', () => {
    const poland = unit(at(1305), 'Kingdom of Poland').properties
    assert.equal(poland.compositeName, 'Kingdom of Poland') // its group is (Kingdom of Poland)
    assert.equal(compositeName('Somewhere', undefined), 'Somewhere')
    assert.equal(compositeName('Somewhere', '(Big Empire)'), 'Big Empire (Somewhere)')
    assert.equal(compositeName('Somewhere', 'No Parens'), 'No Parens (Somewhere)')
    // Without a group a unit keeps its own colour and name (every fixture unit has a group, so drop one).
    const ref = chunkFor(INDEX.chunks, 1305)!
    const topo = structuredClone(read(ref.file) as PolitiesChunk)
    const rec = topo.objects.polities.geometries.find((g) => INDEX.units[g.id]![0] === 'Duchy of Jawor')!
    delete rec.properties.g
    const jawor = unit(resolveUnits(decodeChunk(INDEX, ref, topo), 1305, 'control'), 'Duchy of Jawor').properties
    assert.equal(jawor.group, undefined)
    assert.equal(jawor.groupColor, jawor.color)
    assert.equal(jawor.compositeName, 'Duchy of Jawor')
  })
})

describe('source area, evidence from the fixture', () => {
  it('a multipart unit carries the source km² for its record, exactly', () => {
    const bohemia = unit(at(1300), 'Kingdom of Bohemia')
    assert.equal(bohemia.geometry.type, 'MultiPolygon')
    assert.equal(bohemia.geometry.coordinates.length, 3) // three parts
    const src = sourceRow('Kingdom of Bohemia', 1294)
    assert.equal(src.geometry.coordinates.length, 3)
    assert.equal(bohemia.properties.area, src.properties.Area)
    assert.equal(unitFieldValues(at(1300), 'area').values.get('Kingdom of Bohemia'), 107383.66286275361)
    // dated: the next record carries its own figure
    assert.equal(unit(at(1305), 'Kingdom of Bohemia').properties.area, sourceRow('Kingdom of Bohemia', 1305).properties.Area)
  })
})

describe('tooltip names for the composite view', () => {
  it('renames units by a text field, keeping ids, geometry and object identity across calls', () => {
    const fc = at(1305)
    const named = unitsNamedBy(fc, 'compositeName')
    const b = named.features.find((f) => f.id === 'Kingdom of Bohemia')! as Feature
    assert.equal(b.properties!['name'], 'Holy Roman Empire (Kingdom of Bohemia)')
    assert.equal(b.geometry, unit(fc, 'Kingdom of Bohemia').geometry)
    assert.equal(unit(fc, 'Kingdom of Bohemia').properties.name, 'Kingdom of Bohemia') // the shared units are untouched
    assert.equal(unitsNamedBy(fc, 'compositeName').features.find((f) => f.id === 'Kingdom of Bohemia'), b) // same copy
    assert.equal(named.features.find((f) => f.id === 'Kingdom of Poland'), unit(fc, 'Kingdom of Poland')) // name unchanged: no copy
    assert.deepEqual(named.features.map((f) => f.id), fc.features.map((f) => f.id))
  })
})

describe('the two new rows', () => {
  const composite = DATASETS['polity-composite']!
  const area = DATASETS['polity-area']!
  const REGION = [CHANNELS.choropleth, CHANNELS.area, CHANNELS.bubble]

  it('composite: identity colour over the group colour, named by composite, choropleth only', () => {
    assert.deepEqual(scaleSpecFor(composite, 'linear', 'log'), { type: 'identity', palette: POLITY_PALETTE })
    assert.deepEqual(composite.source, { mode: 'unit', field: 'groupColor' })
    assert.equal(composite.source.mode === 'unit' && composite.unitName, 'compositeName')
    assert.deepEqual(REGION.map((ch) => bindable(ch, composite, 'polities')), [true, false, false])
    assert.deepEqual(REGION.map((ch) => bindable(ch, composite, 'modern')), [false, false, false])
  })

  it('area: quantile colour like land area, every region channel on polities, none on modern', () => {
    assert.equal((scaleSpecFor(area, 'linear') as { type: string }).type, 'quantile')
    assert.deepEqual(REGION.map((ch) => bindable(ch, area, 'polities')), [true, true, true])
    assert.deepEqual(REGION.map((ch) => bindable(ch, area, 'modern')), [false, false, false])
    assert.ok(area.note?.includes('not the area of the polygon as drawn'))
  })

  it('every unit name a dataset shows is one its geography offers', () => {
    for (const d of Object.values(DATASETS)) {
      if (d.source.mode !== 'unit' || !d.unitName) continue
      assert.ok(GEOGRAPHIES[d.units].unitNames.includes(d.unitName), d.id)
    }
  })

  it('a hash with identity datasets on size channels drops them; polity-area binds them all', () => {
    const F: State = { view: 'equirectangular', geo: 'modern', bindings: [], month: 1 }
    const bits = (s: State): string[] => s.bindings.map((b) => `${b.channel}=${b.dataset}${b.scale ? ':' + b.scale : ''}`).sort()
    const dropped = normalizeState(parseHash('#view=equal-earth&geo=polities&base=land&choropleth=polity&bubble=polity-composite&area=polity&year=1500', F))
    assert.deepEqual(bits(dropped), ['base=land', 'choropleth=polity'])
    const sized = normalizeState(parseHash('#view=equal-earth&geo=polities&choropleth=polity-area:log&bubble=polity-area&area=polity-area&year=1500', F))
    assert.deepEqual(bits(sized), ['area=polity-area', 'bubble=polity-area', 'choropleth=polity-area:log'])
    const modern = normalizeState(parseHash('#view=equal-earth&base=land&choropleth=polity-area&bubble=polity-area', F))
    assert.deepEqual(bits(modern), ['base=land'])
  })
})

describe('size channels on scattered multipart units', () => {
  // A homeland and a larger overseas holding a hemisphere away: the whole centroid is at sea.
  const sq = (x: number, y: number, d: number) => [[[x, y], [x, y + d], [x + d, y + d], [x + d, y], [x, y]]]
  const empire: Feature<MultiPolygon> = {
    type: 'Feature',
    id: 'empire',
    properties: { name: 'empire', area: 5 },
    geometry: { type: 'MultiPolygon', coordinates: [sq(0, 50, 4), sq(-60, -10, 8)] },
  }
  const fc: FeatureCollection = { type: 'FeatureCollection', features: [empire] }

  it('a bubble sits at a point on the largest part, where the whole centroid falls outside the unit', () => {
    assert.equal(geoContains(empire, geoCentroid(empire)), false)
    const [placed] = bubbleUnits(fc, 'scattered').features
    assert.equal(placed!.geometry.type, 'Point') // the engine's geoCentroid of a Point is the point
    const at = (placed!.geometry as Point).coordinates as [number, number]
    assert.ok(geoContains({ type: 'Polygon', coordinates: sq(-60, -10, 8) }, at))
    const c = geoCentroid(placed!) // through 3D and back: equal to ~1e-12 degrees
    assert.ok(Math.abs(c[0] - at[0]) < 1e-9 && Math.abs(c[1] - at[1]) < 1e-9)
    assert.equal(placed!.id, 'empire')
    assert.equal(placed!.properties, empire.properties)
    assert.equal(bubbleUnits(fc, 'scattered').features[0], placed) // one copy per feature
  })

  // A U: its centroid lies in the gap between the arms.
  const U: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [0, 10], [2, 10], [2, 2], [8, 2], [8, 10], [10, 10], [10, 0], [0, 0]]] }
  // A square frame: its centroid lies in the hole.
  const hole = [[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]]
  const frame: Polygon = { type: 'Polygon', coordinates: [sq(0, 0, 10)[0]!, hole] }

  it('a concave part whose centroid is outside gets a point inside it', () => {
    assert.equal(geoContains(U, geoCentroid(U)), false)
    const p = interiorPoint(U) as [number, number]
    assert.ok(geoContains(U, p))
  })

  it('a holed part whose centroid is in the hole gets a point inside it and outside the hole', () => {
    assert.equal(geoContains(frame, geoCentroid(frame)), false)
    const p = interiorPoint(frame) as [number, number]
    assert.ok(geoContains(frame, p))
    assert.equal(geoContains({ type: 'Polygon', coordinates: [[...hole].reverse()] }, p), false)
  })

  it('the anchor is stable for a feature, and a single-part unit is anchored too', () => {
    assert.deepEqual(interiorPoint(U), interiorPoint(U))
    const single: Feature = { type: 'Feature', id: 'u', properties: { name: 'u' }, geometry: U }
    const one = { type: 'FeatureCollection' as const, features: [single] }
    const placed = bubbleUnits(one, 'scattered').features[0]!
    assert.deepEqual((placed.geometry as Point).coordinates, bubbleAnchor(single))
    assert.ok(geoContains(U, (placed.geometry as Point).coordinates as [number, number]))
    assert.equal(bubbleUnits(one, 'scattered').features[0], placed)
  })

  it('a cartogram gets one feature per part, each joining by the unit id', () => {
    const parts = cartogramUnits(fc, 'scattered').features
    assert.deepEqual(parts.map((f) => [f.id, f.geometry.type]), [['empire', 'Polygon'], ['empire', 'Polygon']])
    assert.deepEqual(parts.map((f) => (f.geometry as Polygon).coordinates), [sq(0, 50, 4), sq(-60, -10, 8)])
    assert.equal(cartogramUnits(fc, 'scattered').features[0], parts[0]) // same objects on a re-resolve
  })

  it('whole leaves the units alone; a cartogram never copies a single-part unit', () => {
    assert.equal(bubbleUnits(fc, 'whole'), fc)
    assert.equal(cartogramUnits(fc, 'whole'), fc)
    const units = at(1305)
    const single = units.features.find((f) => (f.geometry as MultiPolygon).coordinates.length === 1)!
    assert.equal(cartogramUnits(units, 'scattered').features.find((f) => f.id === single.id), single)
    // Bohemia's 1294..1304 record has three parts: three features
    assert.equal(cartogramUnits(at(1300), 'scattered').features.filter((f) => f.id === 'Kingdom of Bohemia').length, 3)
  })

  it('polities are scattered; modern countries stay whole (their maps are unchanged)', () => {
    assert.equal(GEOGRAPHIES.polities.unitParts, 'scattered')
    assert.equal(GEOGRAPHIES.modern.unitParts, 'whole')
  })
})

describe('the source-area cartogram (density)', () => {
  const units = at(1305)
  const values = unitFieldValues(units, 'area').values
  const weights = cartogramWeights('density', units, values)!
  const area = { values, domain: [0, 1] as [number, number], weights }

  it('drawn areas keep the ratio of the source km² (Equal Earth, within 0.5%)', () => {
    const scaleOf = areaScales(area)!
    const path = geoPath(geoEqualEarth())
    // Drawn as the layer draws them: one feature per part, each scaled by its unit's factor.
    const drawn = (id: string): number =>
      cartogramUnits(units, 'scattered')
        .features.filter((f) => f.id === id)
        .reduce((sum, f) => sum + path.area(f) * scaleOf(id)! ** 2, 0)
    for (const [a, b] of [['Kingdom of Poland', 'Kingdom of Bohemia'], ['Duchy of Głogów', 'Kingdom of Poland']] as const) {
      const want = values.get(a)! / values.get(b)!
      const got = drawn(a) / drawn(b)
      assert.ok(Math.abs(got / want - 1) < 0.005, `${a}/${b}: drawn ${got}, source ${want}`)
      // Scaling by the value itself (M8) would square the ratio of the drawn areas instead.
      assert.ok(Math.abs(drawn(a) / drawn(b) - want) < Math.abs(want ** 2 - want))
    }
  })

  it('the tooltip shows the km², not the weight', () => {
    const layer = { id: 'r', primitive: 'region', features: units, style: {}, area } as unknown as ResolvedLayer
    const bohemia = unit(units, 'Kingdom of Bohemia')
    assert.deepEqual(readValue(layer, bohemia), { source: 'area', value: 155891.69495259706 })
    assert.notEqual(weights.get('Kingdom of Bohemia'), 155891.69495259706)
  })

  it('magnitude datasets keep the M8 meaning: no weights, the values size the regions', () => {
    assert.equal(cartogramWeights('magnitude', units, values), undefined)
    assert.equal(DATASETS['polity-area']!.cartogram, 'density')
    assert.equal(DATASETS['population']!.cartogram, undefined)
    const plain = areaScales({ values, domain: [0, 1] })!
    const sorted = [...values.values()].sort((a, b) => a - b)
    assert.equal(plain('Kingdom of Bohemia'), Math.min(2.5, Math.sqrt(155891.69495259706 / quantile(sorted, 0.9)!)))
  })
})

describe('bubble anchors are always verified (thin, sliver, degenerate, random)', () => {
  const G = 360 / 1e5 // the producer's grid
  const snap = (v: number) => Math.round(v / G) * G
  const reversed = (p: Polygon): Polygon => ({ type: 'Polygon', coordinates: p.coordinates.map((r) => [...r].reverse()) })
  const s = snap(55.4)
  const n = snap(55.43)
  const t = 2 * G
  // The reviewer's thin case near 55.4° N: a 20° bar 0.03° tall with four vertices (its long edges are
  // great circles, which d3 draws bowed north to 55.84° N, so its centroid at 55.82° N is inside),
  // and a thin chevron whose centroid lies in its notch (the old unchecked fall-through: 55.54° N).
  const bar: Polygon = { type: 'Polygon', coordinates: [[[10, s], [10, n], [30, n], [30, s], [10, s]]] }
  const chevron: Polygon = {
    type: 'Polygon',
    coordinates: [([[10, n], [20, s], [30, n], [30 - t, n], [20, s + t], [10 + t, n], [10, n]] as number[][]).map(([x, y]) => [snap(x!), snap(y!)]).reverse()],
  }

  for (const [name, p] of [['thin bar', bar], ['thin chevron', chevron]] as const) {
    it(`${name}: inside as drawn, either winding`, () => {
      for (const q of [p, reversed(p)]) {
        const at = interiorPoint(q) as [number, number]
        assert.ok(geoContains(p, at), `${name}: ${at}`)
      }
    })
  }

  it('the chevron, whose centroid is outside, is found by the scan (not the centroid)', () => {
    assert.equal(geoContains(chevron, geoCentroid(chevron)), false)
    assert.equal(locateAnchor(chevron)!.stage, 'scan')
  })

  it('a one-cell-wide diagonal sliver gets a point inside it', () => {
    const sliver: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [snap(10), snap(10)], [snap(10) + G, snap(10)], [G, 0], [0, 0]]] }
    for (const q of [sliver, reversed(sliver)]) {
      const at = interiorPoint(q) as [number, number]
      assert.ok(geoContains(geoArea(sliver) > 2 * Math.PI ? reversed(sliver) : sliver, at))
    }
  })

  it('a degenerate ring gives no anchor, and the unit gets no bubble', () => {
    // On one great circle (a meridian): no interior on the sphere. (Lon/lat-collinear points off a great
    // circle do enclose a sliver on the sphere, which d3 draws.)
    const flat: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [0, 1], [0, 2], [0, 0]]] }
    assert.equal(interiorPoint(flat), undefined)
    const f: Feature = { type: 'Feature', id: 'flat', properties: { name: 'flat' }, geometry: flat }
    assert.equal(bubbleAnchor(f), undefined)
    assert.deepEqual(bubbleUnits({ type: 'FeatureCollection', features: [f] }, 'scattered').features, [])
  })

  it('random grid polygons (seeded): every anchor is inside, either winding', () => {
    let seed = 0x5eed
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
    for (let i = 0; i < 300; i++) {
      const [cx, cy] = [snap(rnd() * 340 - 170), snap(rnd() * 140 - 70)]
      const k = 3 + Math.floor(rnd() * 25)
      const thin = rnd() < 0.3
      const ring: number[][] = []
      for (let j = 0; j < k; j++) {
        const a = (2 * Math.PI * (j + rnd() * 0.8)) / k
        const r = (thin ? 0.02 + rnd() * 0.05 : 0.05 + rnd() * 3) * (thin && j % 2 ? 40 : 1)
        const p = [snap(cx + r * Math.cos(a)), snap(cy + r * Math.sin(a))]
        if (!ring.length || p[0] !== ring.at(-1)![0] || p[1] !== ring.at(-1)![1]) ring.push(p)
      }
      ring.reverse() // clockwise in lon/lat: d3's winding
      ring.push(ring[0]!)
      const p: Polygon = { type: 'Polygon', coordinates: [ring] }
      if (ring.length < 4 || geoArea(p) > 2 * Math.PI) continue
      for (const q of [p, reversed(p)]) {
        const at = interiorPoint(q)
        assert.ok(at, `polygon ${i} has an anchor`)
        assert.ok(geoContains(p, at as [number, number]), `polygon ${i}: ${at}`)
      }
    }
  })
})
