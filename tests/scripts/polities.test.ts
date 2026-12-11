// Historical-polities producer (no network): row classification and date-resolved membership, the
// skip-zero calendar, the world grid (winding, holes, degenerate rings, antimeridian), coexistence-
// filtered adjacency and colouring, chunk packing and continuity, determinism, and the committed
// fixture family (tests/fixtures/polities/, see polities-fixture.ts).

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MultiPolygon, Polygon, Position } from 'geojson'
import { feature, neighbors } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import { topology } from 'topojson-server'
import { auditRings, antimeridianSegments, ringArea } from '../../scripts/sources/_topology'
import { changePoints, outermostGroup, resolveRecords, rowKind } from '../../scripts/sources/history/adapters/records'
import type { CliopatriaFeature, CliopatriaProps } from '../../scripts/sources/history/adapters/records'
import { decode, newGridStats, snap, toGrid } from '../../scripts/sources/history/adapters/grid'
import { chunkTopology, decodeRecord, geometryKey, packSpans, ringKey, spansOf, verifyChunk } from '../../scripts/sources/history/adapters/chunks'
import type { GridRecord } from '../../scripts/sources/history/adapters/chunks'
import { adjacencyGraphs, coexistingNeighbours, collisions, colourGraph, compositeCollisions } from '../../scripts/sources/history/adapters/colours'
import { POLITIES_OBJECT, chunkFor, spanAt } from '../../src/app/polities-format'
import type { PolitiesChunk, PolitiesIndex } from '../../src/app/polities-format'
import { FIXTURE_DIR, fixtureFamily, fixtureFeatures } from './polities-fixture'

// ── helpers ─────────────────────────────────────────────────────────────────────────────────

const props = (p: Partial<CliopatriaProps> & Pick<CliopatriaProps, 'Name' | 'FromYear' | 'ToYear'>): CliopatriaProps => ({
  Area: 1,
  Type: 'POLITY',
  Wikipedia: '',
  Wikidata: '',
  SeshatID: '',
  Components: '',
  MemberOf: '',
  ...p,
})

/** A d3-clockwise square (exterior winding) with its lower-left corner at (x, y). */
const square = (x: number, y: number, s = 1): Position[] => [[x, y], [x, y + s], [x + s, y + s], [x + s, y], [x, y]]

const row = (p: Parameters<typeof props>[0], ring: Position[] = square(0, 0)): CliopatriaFeature => ({
  type: 'Feature',
  properties: props(p),
  geometry: { type: 'Polygon', coordinates: [ring] },
})

const fixtureRow = (name: string, from: number): CliopatriaProps => {
  const f = fixtureFeatures().find((x) => x.properties.Name === name && x.properties.FromYear === from)
  assert.ok(f, `fixture row ${name} ${from}`)
  return f.properties
}

// ── records and membership ──────────────────────────────────────────────────────────────────

describe('rows and membership', () => {
  it('classifies rows by Type and name form', () => {
    assert.equal(rowKind({ Name: 'Kingdom of Bohemia', Type: 'POLITY' }), 'leaf')
    assert.equal(rowKind({ Name: '(Holy Roman Empire)', Type: 'POLITY' }), 'composite')
    assert.equal(rowKind({ Name: '(Personal union of X with Y)', Type: 'RELATION' }), 'relation')
    assert.throws(() => rowKind({ Name: 'x', Type: 'EVENT' }), /unknown Type/)
  })

  it('resolves the outermost group by date when MemberOf lists the inner group first (Franks 462)', () => {
    const rows = fixtureFeatures().map((f) => f.properties)
    const at = (name: string, year: number) => rows.find((r) => r.Name === name && r.FromYear <= year && year <= r.ToYear)
    const franks = fixtureRow('Kingdom of the Franks', 462)
    assert.equal(franks.MemberOf, '(Kingdom of the Franks);(Merovingian Empire)')
    assert.equal(outermostGroup(franks, at), '(Merovingian Empire)')
    // Bohemia 1305 lists the outer group first; the rule does not depend on order
    assert.equal(outermostGroup(fixtureRow('Kingdom of Bohemia', 1305), at), '(Holy Roman Empire)')
  })

  it('follows a unit that changes parent (Duchy of Głogów 1279 -> 1305)', () => {
    const set = resolveRecords(fixtureFeatures())
    const glogow = set.records.filter((r) => r.name === 'Duchy of Głogów').map((r) => [r.from, r.to, r.group])
    assert.deepEqual(glogow, [[1279, 1304, '(Duchies of Poland)'], [1305, 1313, '(Kingdom of Poland)']])
  })

  it('keeps leaves only: composites and the relation are never records', () => {
    const set = resolveRecords(fixtureFeatures())
    assert.deepEqual(set.units, ['Duchy of Głogów', 'Duchy of Jawor', 'Duchy of Legnica', 'Kingdom of Bohemia', 'Kingdom of Poland', 'Kingdom of the Franks'])
    assert.deepEqual(set.groups, ['(Duchies of Poland)', '(Holy Roman Empire)', '(Kingdom of Poland)', '(Merovingian Empire)'])
    assert.deepEqual(set.stats, { rows: 30, leaves: 14, composites: 15, relations: 1, grouped: 14, innerFirst: 3 })
    // Bohemia 1305: every leaf with its source area, unrounded
    const y1305 = set.records.filter((r) => r.from <= 1305 && 1305 <= r.to).map((r) => [r.name, r.area, r.group])
    assert.deepEqual(y1305, [
      ['Duchy of Głogów', 13253.078357852744, '(Kingdom of Poland)'],
      ['Duchy of Jawor', 3584.5402151659036, '(Kingdom of Poland)'],
      ['Duchy of Legnica', 5150.421311904096, '(Kingdom of Poland)'],
      ['Kingdom of Bohemia', 155891.69495259706, '(Holy Roman Empire)'],
      ['Kingdom of Poland', 136140.01565984986, '(Kingdom of Poland)'],
    ])
  })

  it('refuses shapes the rules are not defined for', () => {
    const composite = (name: string, memberOf = '') => row({ Name: name, FromYear: 1, ToYear: 9, MemberOf: memberOf })
    // two unrelated parents
    assert.throws(() => resolveRecords([composite('(A)'), composite('(B)'), row({ Name: 'x', FromYear: 1, ToYear: 9, MemberOf: '(A);(B)' })]), /2 outermost groups/)
    // a parent that is not a composite
    assert.throws(() => resolveRecords([row({ Name: 'x', FromYear: 1, ToYear: 9, MemberOf: '(Nowhere)' })]), /not a composite polity/)
    // overlapping rows of one name
    assert.throws(() => resolveRecords([row({ Name: 'x', FromYear: 1, ToYear: 9 }), row({ Name: 'x', FromYear: 9, ToYear: 12 })]), /overlapping rows/)
    // bad years
    assert.throws(() => resolveRecords([row({ Name: 'x', FromYear: 5, ToYear: 1 })]), /FromYear <= ToYear/)
  })
})

describe('skip-zero calendar in the producer', () => {
  it('refuses a source in which 0 would be a change point', () => {
    assert.throws(() => resolveRecords([row({ Name: 'x', FromYear: 0, ToYear: 5 })]), /year 0 a change point/)
    assert.throws(() => resolveRecords([row({ Name: 'x', FromYear: -5, ToYear: -1 })]), /year 0 a change point/)
  })

  it('takes the year after an end at 0 to be 1, and keeps the published endpoints', () => {
    const set = resolveRecords([row({ Name: 'a', FromYear: -10, ToYear: 0 }), row({ Name: 'b', FromYear: 1, ToYear: 20 }), row({ Name: 'c', FromYear: 5, ToYear: 7 }, square(5, 5))])
    assert.deepEqual(set.changes, [-10, 1, 5, 8])
    assert.deepEqual(set.range, [-10, 20])
    assert.deepEqual(set.records.map((r) => [r.from, r.to]), [[-10, 0], [1, 20], [5, 7]])
    assert.deepEqual(changePoints([{ from: 1, to: 4 }], 4), [1])
  })
})

// ── the world grid ──────────────────────────────────────────────────────────────────────────

describe('world grid', () => {
  const ccw = (r: Position[]): Position[] => [...r].reverse()

  it('rewinds exteriors and holes to d3 convention as read after snapping', () => {
    const stats = newGridStats()
    const out = toGrid({ type: 'Polygon', coordinates: [ccw(square(10, 10, 4)), square(11, 11, 1)] }, stats)
    assert.equal(out.length, 1)
    const [ext, hole] = out[0]!.map((r) => ringArea(r.map(decode)))
    assert.ok(ext! < 2 * Math.PI, 'exterior encloses less than a hemisphere')
    assert.ok(hole! > 2 * Math.PI, 'hole read alone encloses more than a hemisphere')
    assert.deepEqual([stats.exteriorsReversed, stats.holesReversed], [1, 1])
  })

  it('drops rings that snapping leaves without area, and the polygon with its exterior', () => {
    const stats = newGridStats()
    const tiny = square(20, 20, 1e-6) // well under one grid step (0.0036 degrees)
    const out = toGrid({ type: 'MultiPolygon', coordinates: [[square(0, 0)], [tiny, square(20, 20, 1e-7)], [square(5, 5, 2), tiny]] }, stats)
    assert.equal(out.length, 2)
    assert.equal(out[1]!.length, 1, 'the degenerate hole is gone')
    assert.deepEqual([stats.polygonsDropped, stats.ringsDropped], [1, 2])
  })

  it('snaps shared borders identically, so neighbours still share arcs', () => {
    const a = toGrid({ type: 'Polygon', coordinates: [square(0, 0)] })
    const b = toGrid({ type: 'Polygon', coordinates: [square(1, 0)] })
    const t = topology({ o: { type: 'GeometryCollection', geometries: [a, b].map((p) => ({ type: 'MultiPolygon', coordinates: p })) } } as never) as unknown as Topology
    assert.deepEqual(neighbors((t.objects['o'] as GeometryCollection).geometries), [[1], [0]])
  })

  it('rejects an unsplit antimeridian crossing', () => {
    const crossing: Position[] = [[179, 0], [179, 1], [-179, 1], [-179, 0], [179, 0]]
    assert.equal(antimeridianSegments(crossing), 2)
    assert.throws(() => toGrid({ type: 'Polygon', coordinates: [crossing] }, newGridStats(), 'x'), /x: a ring crosses the antimeridian/)
    // touching +/-180 from both sides is the normal, cut form
    const west: Position[] = [[179, 0], [179, 1], [180, 1], [180, 0], [179, 0]]
    assert.equal(antimeridianSegments(west), 0)
    assert.doesNotThrow(() => toGrid({ type: 'Polygon', coordinates: [west] }))
  })

  it('snap and decode round-trip the grid exactly', () => {
    for (const p of [[-180, -90], [180, 90], [12.3456, -45.6789], [-0.0001, 0.0001]] as Position[]) {
      const q = snap(p)
      assert.deepEqual(snap(decode(q)), q)
    }
  })
})

describe('ring audit after quantization', () => {
  const chunkOf = (polygons: Polygon['coordinates'][]): Topology =>
    chunkTopology(polygons.map((coordinates, i) => ({ unit: i, props: { f: 1, t: 1, a: 1 }, polygons: [coordinates.map((r) => r.map(snap))] }))) as never

  it('passes a correctly wound chunk and counts each fault', () => {
    const good = chunkOf([[square(0, 0, 2), [...square(0.5, 0.5, 0.5)].reverse()]])
    assert.deepEqual(
      { ...auditRings(good, POLITIES_OBJECT) },
      { geometries: 1, empty: 0, polygons: 1, holes: 1, exteriorsReversed: 0, holesReversed: 0, degenerate: 0, antimeridian: 0 },
    )
    const bad = chunkOf([[[...square(0, 0, 2)].reverse(), square(0.5, 0.5, 0.5)]])
    const audit = auditRings(bad, POLITIES_OBJECT)
    assert.deepEqual([audit.exteriorsReversed, audit.holesReversed], [1, 1])
  })
})

// ── adjacency and colours ───────────────────────────────────────────────────────────────────

describe('coexistence-filtered adjacency', () => {
  // Four records on two squares sharing an edge: unit 0 (west, 1300..1310) and unit 1 (east,
  // 1305..1320) coexist; unit 2 (east, 1400..1410) reuses unit 1's arcs but never meets unit 0;
  // unit 0's later record (west, 1311..1399) meets unit 1 but not unit 2.
  const west = [square(0, 0).map(snap)]
  const east = [square(1, 0).map(snap)]
  const records: GridRecord[] = [
    { unit: 0, props: { f: 1300, t: 1310, a: 1 }, polygons: [west] },
    { unit: 0, props: { f: 1311, t: 1399, a: 1 }, polygons: [west] },
    { unit: 1, props: { f: 1305, t: 1320, a: 1 }, polygons: [east] },
    { unit: 2, props: { f: 1400, t: 1410, a: 1 }, polygons: [east] },
  ]
  const coex = records.map((r) => ({ unit: r.unit, from: r.props.f, to: r.props.t }))
  const topo = chunkTopology(records) as unknown as Topology

  it('keeps shared-arc pairs that coexist and are distinct units', () => {
    // topojson's neighbors sees every shared arc, across eras and within a unit
    const all = neighbors((topo.objects[POLITIES_OBJECT] as GeometryCollection).geometries)
    assert.deepEqual(all, [[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]])
    const pairs = coexistingNeighbours(topo, POLITIES_OBJECT, coex)
    assert.deepEqual(pairs, [[0, 2], [1, 2]])
    assert.deepEqual(adjacencyGraphs(coex, pairs).units, [[0, 1]])
  })

  it('builds the composite view: group-group edges and group borders with ungrouped units', () => {
    const grouped = coex.map((c, i) => (i === 2 ? { ...c, group: 0 } : i === 0 ? { ...c, group: 1 } : c))
    const g = adjacencyGraphs(grouped, coexistingNeighbours(topo, POLITIES_OBJECT, grouped))
    assert.deepEqual(g.groups, [[0, 1]])
    assert.deepEqual(g.groupUnit, [[0, 0]]) // group 0 (east) borders unit 0's ungrouped later record
  })

  it('counts composite-view clashes between two ungrouped units too', () => {
    const g = adjacencyGraphs(coex, coexistingNeighbours(topo, POLITIES_OBJECT, coex)) // nobody grouped
    assert.deepEqual([g.groups, g.groupUnit, g.ungrouped], [[], [], [[0, 1]]])
    assert.equal(compositeCollisions(g, () => 3, () => 0), 1, 'two ungrouped neighbours drawing one colour')
    assert.equal(compositeCollisions(g, (u) => u, () => 0), 0)
    // mixed: group-group, group-unit and unit-unit clashes all count
    const graphs = { groups: [[0, 1]] as Array<[number, number]>, groupUnit: [[0, 5]] as Array<[number, number]>, ungrouped: [[5, 6]] as Array<[number, number]> }
    assert.equal(compositeCollisions(graphs, () => 1, () => 1), 3)
  })
})

describe('colouring', () => {
  it('colours properly when the palette allows, deterministically', () => {
    const edges: Array<[number, number]> = [[0, 1], [1, 2], [2, 0], [2, 3], [3, 4]]
    const c = colourGraph(5, edges, 3)
    assert.equal(collisions(edges, (n) => c[n]!), 0)
    assert.deepEqual(colourGraph(5, edges, 3), c)
  })

  it('falls back to the least-used colour when the palette is too small', () => {
    const k4: Array<[number, number]> = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]
    const c = colourGraph(4, k4, 3)
    assert.equal(collisions(k4, (n) => c[n]!), 1)
  })

  it('honours fixed neighbour colours', () => {
    const c = colourGraph(1, [], 3, [[0, 1]])
    assert.deepEqual(c, [2])
  })
})

// ── chunks ──────────────────────────────────────────────────────────────────────────────────

describe('chunks', () => {
  it('packs consecutive spans greedily under the target', () => {
    const spans = spansOf([1, 5, 9, 20], 30)
    assert.deepEqual(spans, [{ from: 1, to: 4 }, { from: 5, to: 8 }, { from: 9, to: 19 }, { from: 20, to: 30 }])
    const size = (s: { from: number; to: number }) => s.to - s.from + 1
    assert.deepEqual(packSpans(spans, size, 10), [{ from: 1, to: 8 }, { from: 9, to: 19 }, { from: 20, to: 30 }])
    assert.deepEqual(packSpans(spans, size, 100), [{ from: 1, to: 30 }])
  })

  it('compares rings independent of their start', () => {
    const r: Array<[number, number]> = [[0, 0], [0, 1], [1, 1], [0, 0]]
    const rotated: Array<[number, number]> = [[1, 1], [0, 0], [0, 1], [1, 1]]
    assert.equal(ringKey(r), ringKey(rotated))
    assert.notEqual(ringKey(r), ringKey([[0, 0], [1, 1], [0, 1], [0, 0]]))
  })

  it('verifyChunk catches a tampered geometry', () => {
    const fam = fixtureFamily()
    const member = fam.staged.members[0]!
    const chunk = JSON.parse(new TextDecoder().decode(member.bytes)) as PolitiesChunk
    const records = chunk.objects[POLITIES_OBJECT].geometries.map((g): GridRecord => ({ unit: g.id, props: g.properties, polygons: decodeRecord(chunk, g) }))
    assert.deepEqual(verifyChunk(chunk, records, (r) => geometryKey(r.polygons)), [])
    chunk.arcs[0]![1]![0]! += 1
    assert.ok(verifyChunk(chunk, records, (r) => geometryKey(r.polygons)).some((p) => /geometry differs/.test(p)))
  })
})

// ── the fixture family ──────────────────────────────────────────────────────────────────────

describe('fixture family', () => {
  const fam = fixtureFamily()
  const index = fam.index
  const chunkBytes = (file: string): Uint8Array => fam.staged.members.find((m) => m.file === file)!.bytes
  const chunkJson = (file: string): PolitiesChunk => JSON.parse(new TextDecoder().decode(chunkBytes(file))) as PolitiesChunk

  it('matches the committed files byte for byte (UPDATE_FIXTURES=1 regenerates them)', () => {
    const files = [fam.staged.index, ...fam.staged.members]
    if (process.env['UPDATE_FIXTURES'] === '1') for (const f of files) writeFileSync(join(FIXTURE_DIR, f.file), f.bytes)
    for (const f of files) {
      assert.ok(existsSync(join(FIXTURE_DIR, f.file)), `${f.file} committed`)
      assert.deepEqual(new Uint8Array(readFileSync(join(FIXTURE_DIR, f.file))), f.bytes, f.file)
    }
  })

  it('is deterministic: reordered rows give identical bytes', () => {
    const rows = fixtureFeatures()
    const shuffled = rows.map((r, i) => [(i * 7919) % rows.length, r] as const).sort((a, b) => a[0] - b[0]).map(([, r]) => r)
    assert.notDeepEqual(shuffled.map((r) => r.properties.Name), rows.map((r) => r.properties.Name))
    const again = fixtureFamily(shuffled)
    assert.deepEqual(again.staged.index.bytes, fam.staged.index.bytes)
    assert.deepEqual(again.staged.members.map((m) => [m.file, m.bytes]), fam.staged.members.map((m) => [m.file, m.bytes]))
  })

  it('has the chunk layout the fixture is built for', () => {
    assert.deepEqual(index.range, [462, 1325])
    assert.deepEqual(index.changes, [462, 490, 500, 510, 1279, 1294, 1305, 1314])
    assert.deepEqual(index.chunks.map((c) => [c.from, c.to]), [[462, 1293], [1294, 1304], [1305, 1313], [1314, 1325]])
    assert.equal(fam.stats.continuing, 3)
  })

  it('maps every year in range to exactly one chunk, and nothing outside it', () => {
    for (let y = index.range[0]; y <= index.range[1]; y++) {
      const c = chunkFor(index.chunks, y)
      assert.ok(c && c.from <= y && y <= c.to, `year ${y}`)
      assert.equal(index.chunks.filter((x) => x.from <= y && y <= x.to).length, 1)
    }
    assert.equal(chunkFor(index.chunks, index.range[0] - 1), undefined)
    assert.equal(chunkFor(index.chunks, index.range[1] + 1), undefined)
    assert.deepEqual(spanAt(index, 700), [510, 1278]) // the real gap is a span with no records
    assert.deepEqual(spanAt(index, 1305), [1305, 1313])
  })

  it('carries a continuing record identically on both sides of a boundary', () => {
    const [a, b] = index.chunks
    const unit = index.units.findIndex(([n]) => n === 'Duchy of Głogów')
    const glogow = (file: string) => {
      const chunk = chunkJson(file)
      const g = chunk.objects[POLITIES_OBJECT].geometries.find((x) => x.id === unit && x.properties.f === 1279)!
      assert.ok(g, `Głogów 1279 in ${file}`)
      const coords = (feature(chunk as never, g as never) as unknown as { geometry: MultiPolygon }).geometry.coordinates
      return { props: g.properties, key: geometryKey(coords.map((rings) => rings.map((r) => r.map(snap)))) }
    }
    const left = glogow(a!.file)
    const right = glogow(b!.file)
    assert.deepEqual(left.props, right.props)
    assert.equal(left.key, right.key)
  })

  it('resolves Bohemia 1305 with groups, areas and dated ids on the records', () => {
    const c = chunkFor(index.chunks, 1305)!
    const chunk = chunkJson(c.file)
    const active = chunk.objects[POLITIES_OBJECT].geometries.filter((g) => g.properties.f <= 1305 && 1305 <= g.properties.t)
    const view = active.map((g) => ({ unit: index.units[g.id]![0], group: g.properties.g === undefined ? undefined : index.groups[g.properties.g]![0], ...g.properties, f: undefined, t: undefined, g: undefined }))
    assert.deepEqual(JSON.parse(JSON.stringify(view)), [
      { unit: 'Duchy of Głogów', group: '(Kingdom of Poland)', a: 13253.078357852744, w: 'Duchy of Głogów', q: 'Q684501', s: 'pl_piast_dyn_2' },
      { unit: 'Duchy of Jawor', group: '(Kingdom of Poland)', a: 3584.5402151659036, w: 'Duchy of Jawor', q: 'Q561204', s: 'pl_piast_dyn_2' },
      { unit: 'Duchy of Legnica', group: '(Kingdom of Poland)', a: 5150.421311904096, w: 'Duchy of Legnica', q: 'Q570740', s: 'pl_piast_dyn_2' },
      { unit: 'Kingdom of Bohemia', group: '(Holy Roman Empire)', a: 155891.69495259706, w: 'Kingdom of Bohemia', q: 'Q42585', s: 'cz_bohemian_k_1' },
      { unit: 'Kingdom of Poland', group: '(Kingdom of Poland)', a: 136140.01565984986, w: 'Kingdom of Poland', q: 'Q8890160', s: 'pl_piast_dyn_2' },
    ])
    // colours are within the palette, and no coexisting neighbours share one in either view
    assert.ok([...index.units, ...index.groups].every(([, c]) => c >= 0 && c < index.palette))
    assert.deepEqual(fam.stats.collisions, [{ palette: index.palette, units: 0, composite: 0 }])
    assert.ok(fam.stats.adjacency.unitEdges > 0)
  })

  it('records the source and contract fields in the index', () => {
    const i: PolitiesIndex = index
    assert.equal(i.format, 'cartodex-polities/1')
    assert.deepEqual(i.bases, ['control'])
    assert.deepEqual(i.calendar, { kind: 'signed-year', bce: 'negative', zero: 'skip', inclusive: true })
    assert.equal(i.source.version, 'v0.2.2')
  })
})
