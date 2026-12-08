// Regression cases for the classified-grid polygon factory (M8 WP-1). Each case checks cell ownership
// twice - the factory's planar scanline checker and, independently, d3-geo `geoContains` on every cell
// centre - plus per-class spherical area, and the shape counts that ownership and area alone would
// miss (an L-shape kept as two pieces passes both).

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { geoArea, geoContains } from 'd3-geo'
import type { Polygon, Position } from 'geojson'
import type { ClassGrid } from '../../scripts/sources/environment/adapters/classGrid'
import { latAt, lonAt } from '../../scripts/sources/environment/adapters/classGrid'
import { checkPartition, classGridToPolygons } from '../../scripts/sources/environment/adapters/classPolygons'
import type { ClassFeatures } from '../../scripts/sources/environment/adapters/classPolygons'

/** Grid from rows of digit codes, north row first. */
function gridOf(rows: string[], west = 0, north = 10, cellsPerDegree = 1): ClassGrid {
  const width = rows[0]!.length
  const codes = new Uint8Array(rows.length * width)
  rows.forEach((row, r) => {
    assert.equal(row.length, width)
    for (let c = 0; c < width; c++) codes[r * width + c] = Number(row[c])
  })
  return { width, height: rows.length, cellsPerDegree, west, north, codes }
}

function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomGrid(seed: number, width: number, height: number, codes: number[], west: number, north: number, cpd: number): ClassGrid {
  const rnd = mulberry32(seed)
  const out = new Uint8Array(width * height)
  for (let i = 0; i < out.length; i++) out[i] = codes[Math.floor(rnd() * codes.length)]!
  return { width, height, cellsPerDegree: cpd, west, north, codes: out }
}

/** Independent ownership check: each cell centre lies in exactly one polygon, of its own class. */
function assertGeoContains(grid: ClassGrid, fc: ClassFeatures): void {
  const polys = fc.features.flatMap((f) =>
    f.geometry.coordinates.map((coords) => {
      let x0 = Infinity
      let x1 = -Infinity
      let y0 = Infinity
      let y1 = -Infinity
      for (const [x, y] of coords[0]!) {
        x0 = Math.min(x0, x!)
        x1 = Math.max(x1, x!)
        y0 = Math.min(y0, y!)
        y1 = Math.max(y1, y!)
      }
      return { value: f.properties.value, poly: { type: 'Polygon', coordinates: coords } as Polygon, x0, x1, y0, y1 }
    }),
  )
  const failures: string[] = []
  for (let r = 0; r < grid.height; r++) {
    for (let c = 0; c < grid.width; c++) {
      const code = grid.codes[r * grid.width + c]!
      const p: [number, number] = [lonAt(grid, c + 0.5), latAt(grid, r + 0.5)]
      // The bbox prefilter is planar-safe: rings are lattice-bounded and cut at +-180, never wrapped.
      const hits = polys.filter((q) => p[0] > q.x0 && p[0] < q.x1 && p[1] > q.y0 && p[1] < q.y1 && geoContains(q.poly, p))
      const ok = code === 0 ? hits.length === 0 : hits.length === 1 && hits[0]!.value === code
      if (!ok) failures.push(`(${r}, ${c}) code ${code}: in [${hits.map((h) => h.value).join(', ')}]`)
    }
  }
  assert.deepEqual(failures, [])
}

/** Run the factory and both ownership checks; returns the output for case-specific assertions. */
function run(grid: ClassGrid) {
  const out = classGridToPolygons(grid)
  const report = checkPartition(grid, out.features)
  assert.deepEqual(report.errors, [])
  assert.ok(report.ok)
  assert.equal(report.ringDefects, 0)
  assert.equal(report.polygonsOverHemisphere, 0)
  assert.ok(report.maxAreaRelErr < 1e-9, `area rel err ${report.maxAreaRelErr}`)
  assert.equal(report.landCells, out.stats.landCells)
  assertGeoContains(grid, out.features)
  // Feature order is by code (the loader assigns ids by index), one feature per code present.
  const values = out.features.features.map((f) => f.properties.value)
  const present = [...new Set(grid.codes)].filter((k) => k !== 0).sort((a, b) => a - b)
  assert.deepEqual(values, present)
  return { ...out, report }
}

function polysOf(fc: ClassFeatures, value: number): Position[][][] {
  const f = fc.features.find((x) => x.properties.value === value)
  assert.ok(f, `no feature for class ${value}`)
  return f.geometry.coordinates
}

const key = (p: Position): string => `${p[0]},${p[1]}`
const ringKeys = (ring: Position[]): string[] => ring.slice(0, -1).map(key).sort()

describe('classGridToPolygons: regression cases', () => {
  it('dissolves an uneven-row L-shape into one polygon with one ring', () => {
    const grid = gridOf(['5555', '5115', '5155', '5555'])
    const { features, stats } = run(grid)
    const l = polysOf(features, 1)
    assert.equal(l.length, 1)
    assert.equal(l[0]!.length, 1)
    // 6 corners + the east-west node (2, 9) on the two-cell top edge, + closing position.
    assert.equal(l[0]![0]!.length, 8)
    // The background is one polygon whose hole is the same vertex set, traced the other way.
    const bg = polysOf(features, 5)
    assert.equal(bg.length, 1)
    assert.equal(bg[0]!.length, 2)
    assert.deepEqual(ringKeys(bg[0]![1]!), ringKeys(l[0]![0]!))
    assert.deepEqual(stats, { classes: 2, polygons: 2, rings: 3, holes: 1, vertices: 8 + 8 + 11, landCells: 16, pinches: 0 })
  })

  it('separates a 2x2 checkerboard into single-cell rings, no figure-eight', () => {
    const { features, stats } = run(gridOf(['12', '21']))
    for (const v of [1, 2]) {
      const polys = polysOf(features, v)
      assert.equal(polys.length, 2)
      for (const p of polys) {
        assert.equal(p.length, 1)
        assert.equal(p[0]!.length, 5)
      }
    }
    assert.equal(stats.pinches, 0)
  })

  it('partitions a larger checkerboard inside a border', () => {
    const rows = ['33333333']
    for (let r = 0; r < 6; r++) rows.push('3' + Array.from({ length: 6 }, (_, c) => ((r + c) % 2 ? '2' : '1')).join('') + '3')
    rows.push('33333333')
    const { features, stats } = run(gridOf(rows))
    assert.equal(polysOf(features, 1).length, 18)
    assert.equal(polysOf(features, 2).length, 18)
    for (const p of [...polysOf(features, 1), ...polysOf(features, 2)]) assert.equal(p[0]!.length, 5)
    const border = polysOf(features, 3)
    assert.equal(border.length, 1)
    assert.equal(border[0]!.length, 2) // one exterior, one stepped hole
    assert.equal(stats.pinches, 0)
  })

  it('nests a hole: a ring of class A around one cell of class B', () => {
    const { features, report } = run(gridOf(['111', '121', '111']))
    const a = polysOf(features, 1)
    assert.equal(a.length, 1)
    assert.equal(a[0]!.length, 2)
    const b = polysOf(features, 2)
    assert.equal(b.length, 1)
    assert.deepEqual(ringKeys(a[0]![1]!), ringKeys(b[0]![0]!))
    const byClass = new Map(report.classes.map((c) => [c.value, c]))
    assert.equal(byClass.get(1)!.cells, 8)
    assert.equal(byClass.get(2)!.cells, 1)
  })

  it('splits a ring that pinches at a saddle into an exterior and a touching hole', () => {
    // The gap (2, 2) inside the C of class 1 touches the outside (3, 3) only at one corner.
    const { features, stats } = run(gridOf(['00000', '01110', '01210', '01100', '00000']))
    const c = polysOf(features, 1)
    assert.equal(c.length, 1)
    assert.equal(c[0]!.length, 2)
    assert.equal(stats.pinches, 1)
    assert.deepEqual(ringKeys(c[0]![1]!), ringKeys(polysOf(features, 2)[0]![0]!))
  })

  it('leaves no gap at three- and four-class junctions', () => {
    run(gridOf(['12', '34']))
    run(gridOf(['12', '33']))
    const { features } = run(gridOf(['1122', '1133']))
    // Node (2, 9) is a junction on class 1's straight east edge: both sides must carry it.
    for (const v of [1, 2, 3]) assert.ok(polysOf(features, v)[0]![0]!.some((p) => key(p) === '2,9'), `class ${v} lacks (2, 9)`)
  })

  it('cuts at the antimeridian and edges the south pole on a global grid', () => {
    // 4-degree cells: 90 x 45 over the whole sphere.
    const width = 90
    const height = 45
    const codes = new Uint8Array(width * height)
    const set = (r: number, c: number, v: number): void => void (codes[r * width + c] = v)
    for (let r = 10; r <= 12; r++) set(r, 0, 1) // class 1 at -180 ...
    for (let r = 10; r <= 11; r++) set(r, width - 1, 1) // ... and at +180: two cut pieces
    for (let r = 12; r <= 14; r++) set(r, width - 1, 2)
    for (let c = 0; c < width; c++) set(height - 1, c, 3) // the full bottom row
    for (let c = 0; c < 6; c++) set(height - 2, c, 3)
    for (let c = 0; c < 3; c++) set(0, c, 4) // touching the north pole too
    const grid: ClassGrid = { width, height, cellsPerDegree: 0.25, west: -180, north: 90, codes }
    const { features, report } = run(grid)

    const one = polysOf(features, 1)
    assert.equal(one.length, 2)
    const west = one.find((p) => p[0]!.some((q) => q[0] === -180))!
    const east = one.find((p) => p[0]!.some((q) => q[0] === 180))!
    assert.ok(west && east && west !== east)
    // The -180 side carries the node where class 1 meets class 2 across the cut (lat 42).
    assert.ok(west[0]!.some((p) => key(p) === '-180,42'))
    assert.ok(east[0]!.some((p) => key(p) === '180,42'))

    const floor = polysOf(features, 3)
    assert.equal(floor.length, 1)
    const ring = floor[0]![0]!
    assert.ok(ring.some((p) => p[0] === -180 && p[1] === -90))
    assert.ok(ring.some((p) => p[0] === 180 && p[1] === -90))
    // Along the pole the nodes are one point on the sphere: only the two cut corners remain there
    // (the closing position repeats the start, so count distinct ones).
    assert.deepEqual([...new Set(ring.filter((p) => p[1] === -90).map(key))].sort(), ['-180,-90', '180,-90'])
    const north = polysOf(features, 4)[0]![0]!
    assert.deepEqual([...new Set(north.filter((p) => p[1] === 90).map(key))].sort(), ['-168,90', '-180,90'])
    for (const f of features.features) {
      for (const p of f.geometry.coordinates) assert.ok(geoArea({ type: 'Polygon', coordinates: p }) < 2 * Math.PI)
    }
    // Sanity on the cap: the bottom rows of class 3 against the exact parallel-bounded area.
    const c3 = report.classes.find((c) => c.value === 3)!
    assert.ok(Math.abs(c3.area - c3.parallelArea) / c3.parallelArea < 1e-3)
  })

  it('passes the checker on seeded random grids', () => {
    for (const seed of [1, 2, 3]) run(randomGrid(seed, 40, 20, [0, 0, 1, 2, 3, 4, 5], -20, 10, 1))
    for (const seed of [4, 5]) run(randomGrid(seed, 40, 20, [0, 1], -20, 10, 1)) // many holes and pinches
    run(randomGrid(6, 90, 45, [0, 1, 2, 3, 4], -180, 90, 0.25)) // whole sphere
  })
})

describe('checkPartition: detects defects', () => {
  const grid = gridOf(['5555', '5115', '5155', '5555'])

  it('flags a reversed exterior', () => {
    const { features } = classGridToPolygons(grid)
    const ring = features.features[0]!.geometry.coordinates[0]![0]!
    ring.reverse()
    const r = checkPartition(grid, features)
    assert.equal(r.ok, false)
    assert.ok(r.ringDefects > 0)
    assert.ok(r.polygonsOverHemisphere > 0)
  })

  it('flags a dropped class as uncovered and short of area', () => {
    const { features } = classGridToPolygons(grid)
    features.features.splice(0, 1)
    const r = checkPartition(grid, features)
    assert.equal(r.ok, false)
    assert.equal(r.uncovered, 3)
  })

  it('flags a class shifted by one cell', () => {
    const { features } = classGridToPolygons(grid)
    for (const p of features.features[0]!.geometry.coordinates[0]![0]!) p[0] = p[0]! + 1
    const r = checkPartition(grid, features)
    assert.equal(r.ok, false)
    assert.ok(r.overlapped > 0 && r.uncovered > 0)
  })
})
