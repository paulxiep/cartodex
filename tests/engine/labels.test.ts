import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { geoEqualEarth, geoOrthographic, geoPath } from 'd3-geo'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { feature } from 'topojson-client'
import type { Topology } from 'topojson-specification'
import type { Feature, FeatureCollection, MultiPolygon } from 'geojson'
import { EDGE_MARGIN, HALO, LINE_HEIGHT, MIN_AREA, boxClear, boxInside, clipRing, holeOwner, labelRegions, layoutsOf, lineBoxes, placeLabels, projectFeature, projectedRings, stubMeasure } from '../../src/engine/lib/labels'
import type { LabelRegion, PlacedLabel } from '../../src/engine/lib/labels'
import { planarContains } from '../../src/engine/lib/interior'

const box = (x0: number, y0: number, x1: number, y1: number): number[][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
let painted = 0
const region = (key: string, ...rings: number[][][]): LabelRegion => ({ key, text: key.toUpperCase(), order: painted++, rings })
type Box = [number, number, number, number]
const boxesOf = (p: PlacedLabel): Box[] => lineBoxes(p.lines, p.x, p.y, p.size, stubMeasure) as Box[]

describe('label placement (screen space)', () => {
  const W = 800
  const H = 400
  painted = 0
  const fixture: LabelRegion[] = [
    region('over', box(50, 30, 250, 70)), // inside "big" but painted first: covered by it
    region('b', box(400, 0, 600, 100)), // the same square as "a", painted under it
    region('big', box(0, 0, 300, 100)),
    region('a', box(400, 0, 600, 100)),
    region('tiny', box(700, 300, 708, 308)), // 64 px²: under MIN_AREA, not a candidate
  ]

  it('ranks by visible area, ties by key, and labels only where the unit is topmost', () => {
    assert.ok(64 < MIN_AREA)
    const placed = placeLabels(fixture, W, H)
    assert.deepEqual(placed.map((p) => p.key), ['big', 'a'])
    assert.deepEqual([placed[0]!.x, placed[0]!.y], [150, 50])
    assert.ok(placed[0]!.size >= 9 && placed[0]!.size <= 15)
  })

  it('is deterministic: paint order is the regions\' own order, not the input order', () => {
    const once = placeLabels(fixture, W, H)
    assert.deepEqual(placeLabels(fixture, W, H), once)
    assert.deepEqual(placeLabels([...fixture].reverse(), W, H), once)
  })

  it('a region painted later over the anchor moves the label to the visible part, or omits it', () => {
    painted = 0
    const u = region('u', box(0, 0, 300, 60))
    const r: LabelRegion = { key: 'r', text: '', order: painted++, rings: [box(90, 0, 210, 60)] } // unnamed, still covers
    const [p] = placeLabels([u, r], W, H)
    assert.ok(p && p.key === 'u')
    for (const b of boxesOf(p)) {
      assert.ok(boxInside(u.rings, b), 'inside u')
      assert.ok(boxClear(r.rings, b), 'clear of the later region')
    }
    assert.ok(p.x < 90 || p.x > 210)
    // Painted under the same region, but now u is covered everywhere: no label.
    const all: LabelRegion = { key: 'all', text: '', order: 5, rings: [box(-10, -10, 310, 70)] }
    assert.deepEqual(placeLabels([u, all], W, H), [])
  })

  it('a narrow diagonal unit: the box test rejects the centre the chord test passed, and finds a fit or none', () => {
    // A band 50 px wide (horizontally) running at 45°: the chords through its centre are both 50 px.
    const band = { key: 'band', text: 'BAND', order: 0, rings: [[[0, 0], [50, 0], [350, 300], [300, 300], [0, 0]]] }
    const start = 14 // round(√15000 / 9): the first size tried
    const chordFits = (size: number) => stubMeasure('BAND', size).width <= 50 && LINE_HEIGHT * size <= 50
    assert.ok(chordFits(start))
    const centre = lineBoxes(['BAND'], 175, 150, start, stubMeasure)[0] as Box
    assert.equal(boxInside(band.rings, centre), false) // its corners stick out of the band
    const placed = placeLabels([band], W, H)
    assert.equal(placed.length, 1)
    assert.ok(placed[0]!.size < start, 'a smaller size')
    for (const b of boxesOf(placed[0]!)) assert.ok(boxInside(band.rings, b))
  })

  it('a C shape: a point both chords pass is rejected by the box test; the label fits elsewhere', () => {
    // A 200 px square with the notch x > 40, 40 < y < 160 cut out of its right side.
    const C = { key: 'cee', text: 'Cee Land', order: 0, rings: [[[0, 0], [200, 0], [200, 40], [40, 40], [40, 160], [200, 160], [200, 200], [0, 200], [0, 0]]] }
    // At (35, 165) the horizontal chord (the bottom arm) and the vertical one (the spine) are both
    // 200 px, but the box reaches into the notch.
    const atCorner = lineBoxes(['Cee Land'], 35, 165, 12, stubMeasure)[0] as Box
    assert.ok(atCorner[2] > 40 && atCorner[1] < 160)
    assert.equal(boxInside(C.rings, atCorner), false)
    const placed = placeLabels([C], W, H)
    assert.equal(placed.length, 1)
    for (const b of boxesOf(placed[0]!)) assert.ok(boxInside(C.rings, b))
  })

  it('a line box is the measured width and line box plus the halo, kept EDGE_MARGIN from every edge', () => {
    const measure = () => ({ width: 100 - HALO, height: 20 - HALO }) // every line box exactly 100 × 20
    assert.deepEqual(lineBoxes(['x'], 50, 10, 12, measure), [[0, 0, 100, 20]])
    const exact = { key: 'e', text: 'x', order: 0, rings: [box(0, 0, 100, 20)] }
    assert.deepEqual(placeLabels([exact], W, H, measure), []) // no room for the margin (an edge touching counts)
    const roomy = { key: 'e', text: 'x', order: 0, rings: [box(0, 0, 101 + 2 * EDGE_MARGIN, 21 + 2 * EDGE_MARGIN)] }
    assert.equal(placeLabels([roomy], W, H, measure).length, 1)
  })

  it('a concave L: every line box lies inside the unit', () => {
    const L = { key: 'ell', text: 'Ell Shaped Land', order: 0, rings: [[[0, 0], [0, 200], [200, 200], [200, 170], [30, 170], [30, 0], [0, 0]]] }
    const placed = placeLabels([L], W, H)
    assert.equal(placed.length, 1)
    for (const b of boxesOf(placed[0]!)) assert.ok(boxInside(L.rings, b))
  })

  it('a holed unit: the label avoids the hole', () => {
    const frame = { key: 'frame', text: 'FRAME', order: 0, rings: [box(0, 0, 200, 200), box(40, 40, 160, 160).reverse()] }
    const [p] = placeLabels([frame], W, H)
    assert.ok(p)
    for (const b of boxesOf(p)) {
      assert.ok(boxInside(frame.rings, b))
      assert.ok(b[2] <= 40 || b[0] >= 160 || b[3] <= 40 || b[1] >= 160, 'outside the hole')
    }
  })

  it('a named feature with no id gets a label-only key; an unnamed one only covers', () => {
    const style = { textField: 'name' }
    const sq = (x: number): Feature => ({ type: 'Feature', properties: { name: 'Somaliland' }, geometry: { type: 'Polygon', coordinates: [box(x, 0, x + 200, 100)] } })
    const noName: Feature = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [box(500, 0, 700, 100)] } }
    const regions = labelRegions([sq(0), noName], style, (f) => (f.geometry as { coordinates: number[][][] }).coordinates)
    assert.deepEqual(regions.map((r) => [r.key, r.text, r.order]), [['name:Somaliland', 'Somaliland', 0], ['', '', 1]])
    assert.deepEqual(placeLabels(regions, W, H).map((p) => p.text), ['Somaliland'])
  })

  it('a name too long for its unit breaks onto two lines, or is dropped', () => {
    // The space nearest the middle (a tie goes to the first).
    assert.deepEqual(layoutsOf('Kingdom of Poland'), [['Kingdom of Poland'], ['Kingdom', 'of Poland']])
    const [two] = placeLabels([{ key: 'k', text: 'Kingdom of Poland', order: 0, rings: [box(0, 0, 60, 60)] }], W, H)
    assert.deepEqual(two!.lines, ['Kingdom', 'of Poland'])
    assert.deepEqual(placeLabels([{ key: 'k', text: 'Unbreakablename', order: 0, rings: [box(0, 0, 40, 40)] }], W, H), [])
  })

  it('labels the visible part of a unit cut by the frame', () => {
    const [p] = placeLabels([{ key: 'edge', text: 'EDGE', order: 0, rings: [box(-500, 100, 100, 200)] }], W, H)
    assert.ok(p && p.x > 0 && p.x < 100 && p.y > 100 && p.y < 200)
    assert.deepEqual(clipRing(box(-500, 100, 100, 200), W, H).every(([x]) => x! >= 0), true)
  })

  it('a clipped multipart unit on a globe anchors on its visible part', () => {
    // Centred on 0,0: one part on the far side (hidden) and one straddling the horizon (30° to 100° E).
    const projection = geoOrthographic().scale(200).translate([400, 200]).clipAngle(90).precision(0.1)
    const sq = (x: number, y: number, d: number) => [[[x, y], [x, y + d], [x + d, y + d], [x + d, y], [x, y]]]
    const f: Feature<MultiPolygon> = {
      type: 'Feature',
      id: 'empire',
      properties: { name: 'Empire' },
      geometry: { type: 'MultiPolygon', coordinates: [sq(170, -10, 20), sq(30, -20, 70)] },
    }
    const rings = projectedRings(projection, f)
    assert.ok(rings.length >= 1)
    const [p] = placeLabels([{ key: 'empire', text: 'Empire', order: 0, rings }], W, H)
    assert.ok(p, 'a label')
    assert.ok(planarContains(rings, [p.x, p.y]), 'on the visible geometry')
    const [lon] = projection.invert!([p.x, p.y])!
    assert.ok(lon > 30 && lon < 90, `on the near part, at lon ${lon}`)
  })

  it('follows the cartogram: a scaled unit is labelled at the scaled position', () => {
    const projection = geoOrthographic().scale(200).translate([400, 200]).clipAngle(90)
    const f: Feature = { type: 'Feature', id: 'u', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-20, -10], [-20, 10], [10, 10], [10, -10], [-20, -10]]] } }
    const t = { cx: 380, cy: 210, k: 1.6 }
    const [plain] = placeLabels([{ key: 'u', text: 'U', order: 0, rings: projectedRings(projection, f) }], W, H)
    const [scaled] = placeLabels([{ key: 'u', text: 'U', order: 0, rings: projectedRings(projection, f, t) }], W, H)
    assert.ok(plain && scaled)
    assert.ok(Math.abs(scaled.x - (t.cx + t.k * (plain.x - t.cx))) < 1e-6)
    assert.ok(Math.abs(scaled.y - (t.cy + t.k * (plain.y - t.cy))) < 1e-6)
  })
})

describe('one projection pass for the path and the label rings', () => {
  it('draws exactly the d3 path string (flat and a clipped globe)', () => {
    const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'polities')
    const index = JSON.parse(readFileSync(resolve(dir, 'polities-index.json'), 'utf8')) as { chunks: { file: string }[] }
    const topo = JSON.parse(readFileSync(resolve(dir, index.chunks[0]!.file), 'utf8')) as Topology
    const fc = feature(topo, topo.objects['polities']!) as unknown as FeatureCollection
    assert.ok(fc.features.length > 5)
    for (const projection of [
      geoEqualEarth().fitSize([800, 400], { type: 'Sphere' }),
      geoOrthographic().scale(300).translate([400, 200]).rotate([-60, -40]).clipAngle(90),
    ]) {
      const path = geoPath(projection)
      for (const f of fc.features) assert.equal(projectFeature(projection, f).d, path(f) ?? '')
    }
  })
})

describe('holes cut by the viewport', () => {
  // An enclave (Hyderabad in the Republic of India, 1947) whose hole is cut by the same frame edge as
  // its outer ring: after clipping, hole vertices lie ON the outer boundary, where a vertex
  // containment test fails, and the hole used to be dropped (so the label covered the enclave).
  const W = 600
  const H = 300
  // Cut by the right edge: ray casting counts a point on a left edge as inside but not one on a
  // right or bottom edge, so this is where the vertex test misjudges.
  const outer = box(200, 0, 700, 300)
  const hole = box(350, 50, 650, 250).reverse()

  it('keeps a clipped hole whose vertices sit on the outer ring', () => {
    const o = clipRing(outer, W, H)
    let h = clipRing(hole, W, H)
    // Start the hole at a vertex on the frame edge x = W, the case a vertex test misjudges.
    const k = h.findIndex((p) => p[0] === W)
    assert.ok(k >= 0)
    h = [...h.slice(k), ...h.slice(0, k)]
    assert.equal(planarContains([o], h[0] as [number, number]), false) // the old test: hole dropped
    assert.equal(holeOwner(h, [o]), 0)
  })

  it('never drops a hole: when no candidate contains its interior point, the smallest candidate by box takes it', () => {
    // A C whose box holds the hole but whose ring does not: the hole sits in the C's notch, so the
    // interior-point test finds no outer and the box fallback must decide.
    const c = [[0, 0], [100, 0], [100, 30], [30, 30], [30, 70], [100, 70], [100, 100], [0, 100], [0, 0]]
    const inNotch = box(50, 40, 90, 60).reverse()
    assert.equal(planarContains([c], [70, 50]), false) // the point test fails for the C
    const far = box(500, 0, 700, 200) // larger, but its box does not hold the hole
    assert.equal(holeOwner(inNotch, [c, far]), 0)
    // With no outer whose box holds it, the smallest outer larger than the hole; never dropped.
    assert.equal(holeOwner(inNotch, [box(200, 0, 260, 10), far]), 1)
  })

  it('an island inside a lake never takes the lake: an outer smaller than the hole cannot hold it', () => {
    // Russia's mainland ring with Lake Baikal as a hole, and an island in the lake. The lake's
    // interior point (its centre) falls on the island, and the island is the smallest outer.
    const mainland = box(0, 0, 300, 300)
    const lake = box(100, 100, 200, 200).reverse()
    const island = box(140, 140, 160, 160)
    assert.equal(planarContains([island], [150, 150]), true)
    assert.equal(holeOwner(lake, [island, mainland]), 1)
  })

  it('a label never sits on a lake whose interior point falls on an island', () => {
    painted = 0
    const russia = region('russia', box(0, 0, 300, 300), box(100, 100, 200, 200).reverse(), box(140, 140, 160, 160))
    const placed = placeLabels([russia], W, H)
    const lake: Box = [100, 100, 200, 200]
    const isle: Box = [140, 140, 160, 160]
    const within = (b: Box, o: Box): boolean => b[0] >= o[0] && b[1] >= o[1] && b[2] <= o[2] && b[3] <= o[3]
    for (const p of placed) {
      for (const b of boxesOf(p)) {
        const onLake = b[0] < lake[2] && lake[0] < b[2] && b[1] < lake[3] && lake[1] < b[3]
        assert.ok(!onLake || within(b, isle), `russia label box ${b.map((v) => v.toFixed(1)).join(',')} is on the lake`)
      }
    }
  })

  it('a label never covers an enclave whose hole the frame cuts', () => {
    painted = 0
    // The hole ring starts outside the frame after an inside vertex, so its clipped ring starts with
    // the crossing ON the right edge (the reviewer's case): the vertex test drops it.
    const k = hole.findIndex((p) => p[0] === 650 && p[1] === 250)
    const open = hole.slice(0, -1)
    const startOutside = [...open.slice(k), ...open.slice(0, k), open[k]!]
    assert.equal(clipRing(startOutside, W, H)[0]![0], W)
    const enclave = region('hyderabad', hole.slice().reverse()) // painted first: only the hole protects it
    const india = region('india', outer, startOutside)
    const placed = placeLabels([enclave, india], W, H).filter((p) => p.key === 'india')
    const holeBox: Box = [350, 50, 600, 250]
    for (const p of placed) {
      for (const b of boxesOf(p)) {
        const overlaps = b[0] < holeBox[2] && holeBox[0] < b[2] && b[1] < holeBox[3] && holeBox[1] < b[3]
        assert.equal(overlaps, false, `india label box ${b.map((v) => v.toFixed(1)).join(',')} is over the enclave`)
      }
    }
  })
})
