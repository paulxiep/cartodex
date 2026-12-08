// Classified cell grid -> one MultiPolygon per class, as an EXACT partition of the cell lattice
// (build-time). This is the categorical sibling of `contourBands.ts`: it emits geometry that is valid
// on the sphere, in the same antimeridian-cut form, so every view renders it without a fix-up.
//
// Why not contour each class's binary mask: independent per-class marching squares leaves an
// uncovered gap wherever three or more classes (or a checkerboard pair) meet in a 2x2 block, and a
// merge of per-row rectangles keeps internal seams unless both sides carry the same vertices. So this
// factory traces each class's EXPOSED CELL EDGES directly on the lattice and links them into rings:
//
// - Tracing. A cell edge is exposed for class k when the cell on one side is k and the cell (or the
//   grid outside) on the other side is not. Each exposed edge is directed so its own cell lies on the
//   RIGHT: exteriors come out clockwise in lon/lat with north up, holes anticlockwise - the winding
//   d3-geo fills as interior. A boundary between two classes is the same lattice segment traced once
//   from each side, so it is shared exactly; there is nothing to snap or merge.
// - Saddles. At a node whose four cells are a checkerboard (k on one diagonal, not-k on the other),
//   the trace always TURNS RIGHT, i.e. hugs the cell it is walking around. A class is therefore
//   4-connected: diagonal neighbours never join at a corner, so a checkerboard gives separate
//   single-cell rings, never a figure-eight. A ring can still visit a saddle twice (a ring of cells
//   whose inner gap touches the outside at one corner); such a ring is split there into simple rings,
//   giving an exterior and a hole that touch at one vertex (valid simple-feature geometry).
// - Holes. Polygons are the 4-connected components of each class. Every ring is attributed to the
//   component of the cell on its right, so each hole lands in its own exterior by construction; the
//   clockwise ring of a component is its exterior and the anticlockwise rings are its holes.
// - Vertices (a rule on the grid alone, never on the class being traced, so the two sides of a shared
//   edge always emit the same vertices): every ring corner; EVERY lattice node along an east-west run
//   (except on a pole row, where all nodes are one point and only corners are kept)
//   (d3-geo draws an edge as a great-circle arc, which bows off the parallel; between adjacent nodes
//   one cell apart the bow is under (sin 2*lat / 16) * dLon^2, at most ~30 m for 0.5 degree cells, vs
//   ~120 m keeping every 2nd node, ~0.5 km every 4th, ~2 km every 8th); and, along a north-south run,
//   only the nodes where the boundary meets another boundary (meridians are great circles, so dropped
//   collinear nodes change nothing). The junction test reads the four cells around the node, wrapping
//   columns across the antimeridian when the grid spans 360 degrees, so both sides of the cut agree.
// - Antimeridian and poles. Column 0 and column width-1 are grid edges, not wrapped: a class touching
//   them gets an edge exactly on -180 / +180 (the cut form contourBands emits), and a class touching
//   the first or last row gets an edge along that latitude (e.g. along -90, like contourBands' floor).
// - Coordinates. Every vertex is `lonAt` / `latAt` of an integer lattice index (classGrid.ts): nothing
//   accumulates and nothing is rounded. At 0.5 degrees every coordinate is an exact multiple of 0.5
//   (exactly representable), so it serializes as e.g. -179.5.
//
// `checkPartition` is the independent check used by the regression tests and the real-data gate.

import { geoArea } from 'd3-geo'
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson'
import { type ClassGrid, latAt, lonAt } from './classGrid'

export type ClassFeatures = FeatureCollection<MultiPolygon, { value: number }>

export interface ClassPolygonStats {
  /** features emitted (distinct non-zero codes present) */
  classes: number
  polygons: number
  /** all rings, exteriors and holes */
  rings: number
  holes: number
  /** emitted positions, closing positions included (what gets serialized) */
  vertices: number
  /** cells with a non-zero code */
  landCells: number
  /** extra rings produced by splitting a ring at a node it visited twice */
  pinches: number
}

// Directions in clockwise order, so a right turn is +1.
const E = 0
const S = 1
const W = 2
const N = 3
const DR: readonly number[] = [0, 1, 0, -1]
const DC: readonly number[] = [1, 0, -1, 0]
// For an edge leaving node (r, c) in direction d: the cell on its right (the traced class) and on its
// left, as row / col offsets from the node.
const RR: readonly number[] = [0, 0, -1, -1]
const RC: readonly number[] = [0, -1, -1, 0]
const LR: readonly number[] = [-1, 0, 0, -1]
const LC: readonly number[] = [0, 0, -1, -1]
// Turn preference at a node: right, straight, left. Only a saddle offers a choice (right or left).
const TURNS = [1, 0, 3] as const

function assertGrid(grid: ClassGrid): void {
  const { width: w, height: h, cellsPerDegree: cpd, codes } = grid
  if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) throw new Error(`bad grid size ${w}x${h}`)
  if (!(cpd > 0)) throw new Error(`bad cellsPerDegree ${cpd}`)
  if (codes.length !== w * h) throw new Error(`codes length ${codes.length} != ${w}x${h}`)
}

function spans360(grid: ClassGrid): boolean {
  return Math.abs(grid.width / grid.cellsPerDegree - 360) < 1e-9
}

/**
 * Polygonise a classified grid as an exact partition of its cells: one MultiPolygon feature per class
 * code present (code 0 emits nothing), sorted by code, `properties.value` = the code.
 */
export function classGridToPolygons(grid: ClassGrid): { features: ClassFeatures; stats: ClassPolygonStats } {
  assertGrid(grid)
  const { width: w, height: h, codes } = grid
  const nw = w + 1
  const wrap = spans360(grid)

  // Code of a cell, -1 outside the grid (distinct from every class, including 0).
  const at = (r: number, c: number): number => (r < 0 || r >= h || c < 0 || c >= w ? -1 : codes[r * w + c]!)
  // As `at`, but columns wrap across the antimeridian on a 360-degree grid (vertex rule only).
  const atWrap = (r: number, c: number): number => {
    if (wrap) c = c < 0 ? c + w : c >= w ? c - w : c
    return at(r, c)
  }
  const exposed = (r: number, c: number, d: number, k: number): boolean =>
    at(r + RR[d]!, c + RC[d]!) === k && at(r + LR[d]!, c + LC[d]!) !== k

  // 4-connected components per class: one polygon each.
  const label = new Int32Array(w * h).fill(-1)
  const labelCode: number[] = []
  let landCells = 0
  const stack: number[] = []
  for (let i = 0; i < w * h; i++) {
    const k = codes[i]!
    if (k === 0) continue
    landCells++
    if (label[i] !== -1) continue
    const id = labelCode.length
    labelCode.push(k)
    label[i] = id
    stack.push(i)
    while (stack.length) {
      const j = stack.pop()!
      const r = (j / w) | 0
      const c = j - r * w
      const nbrs = [r > 0 ? j - w : -1, r < h - 1 ? j + w : -1, c > 0 ? j - 1 : -1, c < w - 1 ? j + 1 : -1]
      for (const n of nbrs) {
        if (n >= 0 && label[n] === -1 && codes[n] === k) {
          label[n] = id
          stack.push(n)
        }
      }
    }
  }

  const exteriors: (Position[] | undefined)[] = new Array(labelCode.length)
  const holes: Position[][][] = labelCode.map(() => [])
  let pinches = 0

  const nodePos = (node: number): Position => {
    const r = (node / nw) | 0
    return [lonAt(grid, node - r * nw), latAt(grid, r)]
  }
  const dirOf = (a: number, b: number): number => {
    const dd = b - a
    return dd === 1 ? E : dd === -1 ? W : dd === nw ? S : N
  }
  // A north-south pass-through node is kept only where another boundary meets it.
  const meridianJunction = (node: number): boolean => {
    const r = (node / nw) | 0
    const c = node - r * nw
    return !(atWrap(r - 1, c - 1) === atWrap(r, c - 1) && atWrap(r - 1, c) === atWrap(r, c))
  }

  // A node on a grid edge that IS a pole (latitude +-90): every node of that row is the same point on
  // the sphere, so an east-west run there carries no bow to follow and keeps only its corners. The
  // edge has no second side, so dropping nodes there cannot break the shared-vertex rule.
  const poleRows = new Set([0, h].filter((r) => Math.abs(latAt(grid, r)) === 90))
  const onPole = (node: number): boolean => poleRows.has((node / nw) | 0)

  // Doubled planar signed area in (x = col, y = -row): negative = clockwise with north up.
  const signedArea2 = (loop: number[]): number => {
    let s = 0
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]!
      const b = loop[(i + 1) % loop.length]!
      const ra = (a / nw) | 0
      const rb = (b / nw) | 0
      s += (b - rb * nw) * ra - (a - ra * nw) * rb
    }
    return s
  }

  const emit = (loop: number[]): Position[] => {
    const n = loop.length
    const din = (i: number): number => dirOf(loop[(i - 1 + n) % n]!, loop[i]!)
    const dout = (i: number): number => dirOf(loop[i]!, loop[(i + 1) % n]!)
    let start = 0
    while (din(start) === dout(start)) start++ // a closed rectilinear loop always has a corner
    const ring: Position[] = []
    for (let j = 0; j < n; j++) {
      const i = (start + j) % n
      const a = din(i)
      // corners always; on an east-west run every node except on a pole row; on a north-south run
      // only where another boundary meets it
      const keep = a !== dout(i) || (a === E || a === W ? !onPole(loop[i]!) : meridianJunction(loop[i]!))
      if (keep) ring.push(nodePos(loop[i]!))
    }
    ring.push([ring[0]![0]!, ring[0]![1]!])
    return ring
  }

  // Split a traced cycle at any node it visits twice (only possible at a saddle) into simple loops.
  const splitLoops = (nodes: number[]): number[][] => {
    const out: number[][] = []
    const st: number[] = []
    const pos = new Map<number, number>()
    for (let i = 0; i <= nodes.length; i++) {
      const v = nodes[i % nodes.length]!
      const p = pos.get(v)
      if (p === undefined) {
        pos.set(v, st.length)
        st.push(v)
        continue
      }
      const loop = st.splice(p + 1)
      for (const u of loop) pos.delete(u)
      loop.unshift(v)
      out.push(loop)
    }
    return out
  }

  // Every ring has at least one eastbound edge (a cell's exposed north edge): start traces there.
  const startedE = new Uint8Array((h + 1) * nw)
  const maxSteps = 4 * (h + 1) * nw
  for (let r0 = 0; r0 < h; r0++) {
    for (let c0 = 0; c0 < w; c0++) {
      const k = codes[r0 * w + c0]!
      if (k === 0 || startedE[r0 * nw + c0] || !exposed(r0, c0, E, k)) continue
      const nodes: number[] = []
      let r = r0
      let c = c0
      let d: number = E
      for (let step = 0; ; step++) {
        if (step > maxSteps) throw new Error('ring trace did not close')
        nodes.push(r * nw + c)
        if (d === E) startedE[r * nw + c] = 1
        r += DR[d]!
        c += DC[d]!
        let nd = -1
        for (const t of TURNS) {
          const cand = (d + t) & 3
          if (exposed(r, c, cand, k)) {
            nd = cand
            break
          }
        }
        if (nd < 0) throw new Error(`open boundary at node (${r}, ${c})`)
        d = nd
        if (r === r0 && c === c0 && d === E) break
        if (d === E && startedE[r * nw + c]) throw new Error(`ring re-entered at node (${r}, ${c})`)
      }

      const loops = splitLoops(nodes)
      pinches += loops.length - 1
      for (const loop of loops) {
        const a = loop[0]!
        const ar = (a / nw) | 0
        const d0 = dirOf(a, loop[1]!)
        const id = label[(ar + RR[d0]!) * w + (a - ar * nw) + RC[d0]!]!
        const ring = emit(loop)
        if (signedArea2(loop) < 0) {
          if (exteriors[id]) throw new Error(`component ${id} has two exterior rings`)
          exteriors[id] = ring
        } else {
          holes[id]!.push(ring)
        }
      }
    }
  }

  const byCode = new Map<number, Position[][][]>()
  let rings = 0
  let holeCount = 0
  let vertices = 0
  for (let id = 0; id < labelCode.length; id++) {
    const ext = exteriors[id]
    if (!ext) throw new Error(`component ${id} has no exterior ring`)
    const poly = [ext, ...holes[id]!]
    rings += poly.length
    holeCount += poly.length - 1
    for (const ring of poly) vertices += ring.length
    const k = labelCode[id]!
    const list = byCode.get(k)
    if (list) list.push(poly)
    else byCode.set(k, [poly])
  }

  const features: Feature<MultiPolygon, { value: number }>[] = [...byCode.keys()]
    .sort((a, b) => a - b)
    .map((k) => ({ type: 'Feature', properties: { value: k }, geometry: { type: 'MultiPolygon', coordinates: byCode.get(k)! } }))

  return {
    features: { type: 'FeatureCollection', features },
    stats: { classes: features.length, polygons: labelCode.length, rings, holes: holeCount, vertices, landCells, pinches },
  }
}

// ---------------------------------------------------------------------------------------------------
// Partition checker
// ---------------------------------------------------------------------------------------------------

export interface ClassAreaCheck {
  value: number
  cells: number
  /** summed geoArea of the class's polygons, steradians */
  area: number
  /** summed geoArea of the class's cells, each a 4-vertex polygon (great-circle east-west edges) */
  cellArea: number
  /** summed exact cell area bounded by parallels, dLon * (sin north - sin south) */
  parallelArea: number
  /** |area - cellArea| / cellArea */
  relErr: number
}

export interface PartitionReport {
  ok: boolean
  /** the first messages (capped), for diagnosis */
  errors: string[]
  features: number
  polygons: number
  rings: number
  /** rings that are unclosed, under 4 positions, off the lattice, have a non-axis or zero-length edge,
   *  revisit a vertex, or wind the wrong way (exterior must be clockwise, holes anticlockwise) */
  ringDefects: number
  /** polygons with geoArea >= 2*pi (an inverted ring makes d3-geo fill the complement) */
  polygonsOverHemisphere: number
  maxPolygonArea: number
  classes: ClassAreaCheck[]
  maxAreaRelErr: number
  /** max |area - parallelArea| / parallelArea: the great-circle bow of east-west edges (reported) */
  maxParallelRelDev: number
  cells: number
  landCells: number
  /** class cells covered by no polygon */
  uncovered: number
  /** cells covered by exactly one polygon of another class */
  wrongClass: number
  /** cells covered by more than one polygon */
  overlapped: number
  /** code-0 cells covered by some polygon */
  spill: number
}

export interface CheckOptions {
  /** relative tolerance on per-class area against the summed cell areas. Default 1e-9. */
  areaTolerance?: number
}

/**
 * Check that `features` is an exact partition of the grid's classified cells. Ownership is a planar
 * even-odd scanline rasterisation of every polygon back onto the cell lattice (exact, because every
 * edge must lie on a lattice line; anything else is a ring defect): each class cell must be covered by
 * exactly one polygon, of its own class, and each code-0 cell by none. O(edges log edges + cells).
 */
export function checkPartition(grid: ClassGrid, features: ClassFeatures, opts: CheckOptions = {}): PartitionReport {
  assertGrid(grid)
  const tol = opts.areaTolerance ?? 1e-9
  const { width: w, height: h, cellsPerDegree: cpd, codes } = grid
  const nw = w + 1
  const errors: string[] = []
  const err = (m: string): void => {
    if (errors.length < 50) errors.push(m)
  }

  const toLattice = (p: Position): [number, number] | undefined => {
    const x = (p[0]! - grid.west) * cpd
    const y = (grid.north - p[1]!) * cpd
    const c = Math.round(x)
    const r = Math.round(y)
    if (Math.abs(x - c) > 1e-6 || Math.abs(y - r) > 1e-6 || c < 0 || c > w || r < 0 || r > h) return undefined
    // Must be exactly the coordinate the lattice produces, not merely near it.
    if (lonAt(grid, c) !== p[0] || latAt(grid, r) !== p[1]) return undefined
    return [c, r]
  }

  const count = new Uint8Array(w * h)
  const owner = new Int32Array(w * h).fill(-1)
  let polygons = 0
  let rings = 0
  let ringDefects = 0
  let polygonsOverHemisphere = 0
  let maxPolygonArea = 0
  const areaByCode = new Map<number, number>()

  let prevValue = 0
  features.features.forEach((f, fi) => {
    const k = f.properties?.value
    if (!(typeof k === 'number' && Number.isInteger(k) && k > 0)) err(`feature ${fi}: value ${String(k)} is not a positive integer code`)
    else if (k <= prevValue) err(`feature ${fi}: value ${k} not strictly ascending`)
    if (typeof k === 'number') prevValue = k
    if (f.geometry?.type !== 'MultiPolygon') {
      err(`feature ${fi}: geometry is not a MultiPolygon`)
      return
    }
    const code = typeof k === 'number' ? k : -1
    f.geometry.coordinates.forEach((poly, pi) => {
      polygons++
      const where = `class ${code} polygon ${pi}`
      const xs: number[] = []
      poly.forEach((ring, ri) => {
        rings++
        const bad = (m: string): void => {
          ringDefects++
          err(`${where} ring ${ri}: ${m}`)
        }
        if (ring.length < 4) return bad(`${ring.length} positions`)
        const first = ring[0]!
        const last = ring[ring.length - 1]!
        if (first[0] !== last[0] || first[1] !== last[1]) return bad('not closed')
        const pts: [number, number][] = []
        for (let i = 0; i < ring.length - 1; i++) {
          const q = toLattice(ring[i]!)
          if (!q) return bad(`vertex ${i} (${ring[i]!.join(', ')}) is not a lattice node`)
          pts.push(q)
        }
        const seen = new Set<number>()
        let area2 = 0
        for (let i = 0; i < pts.length; i++) {
          const [ca, ra] = pts[i]!
          const [cb, rb] = pts[(i + 1) % pts.length]!
          const key = ra * nw + ca
          if (seen.has(key)) return bad(`revisits vertex ${i} (${ring[i]!.join(', ')})`)
          seen.add(key)
          if (ca === cb && ra === rb) return bad(`zero-length edge at vertex ${i}`)
          if (ca !== cb && ra !== rb) return bad(`non-axis edge at vertex ${i}`)
          area2 += cb * ra - ca * rb
          if (ca === cb) for (let rr = Math.min(ra, rb); rr < Math.max(ra, rb); rr++) xs.push(rr * nw + ca)
        }
        if (ri === 0 ? area2 >= 0 : area2 <= 0) bad(ri === 0 ? 'exterior is not clockwise' : 'hole is not anticlockwise')
      })

      const a = geoArea({ type: 'Polygon', coordinates: poly } satisfies Polygon)
      maxPolygonArea = Math.max(maxPolygonArea, a)
      if (a >= 2 * Math.PI) {
        polygonsOverHemisphere++
        err(`${where}: geoArea ${a} >= 2pi (inverted winding)`)
      }
      areaByCode.set(code, (areaByCode.get(code) ?? 0) + a)

      // Even-odd fill of this polygon, row by row, between sorted crossings of the row's cell centres.
      const sorted = Float64Array.from(xs).sort()
      if (sorted.length % 2) err(`${where}: odd number of crossings`)
      for (let i = 0; i + 1 < sorted.length; i += 2) {
        const p = sorted[i]!
        const q = sorted[i + 1]!
        const r = Math.floor(p / nw)
        if (Math.floor(q / nw) !== r) {
          err(`${where}: unpaired crossing in row ${r}`)
          break
        }
        for (let c = p - r * nw; c < q - r * nw; c++) {
          const j = r * w + c
          if (count[j]! < 255) count[j] = count[j]! + 1
          owner[j] = code
        }
      }
    })
  })

  // Per-class reference areas: cells of a row are congruent, so one geoArea per row suffices.
  const dLon = ((1 / cpd) * Math.PI) / 180
  const rowCell = new Float64Array(h)
  const rowPar = new Float64Array(h)
  for (let r = 0; r < h; r++) {
    const x0 = lonAt(grid, 0)
    const x1 = lonAt(grid, 1)
    const yN = latAt(grid, r)
    const yS = latAt(grid, r + 1)
    rowCell[r] = geoArea({ type: 'Polygon', coordinates: [[[x0, yN], [x1, yN], [x1, yS], [x0, yS], [x0, yN]]] })
    rowPar[r] = dLon * (Math.sin((yN * Math.PI) / 180) - Math.sin((yS * Math.PI) / 180))
  }

  const cellsByCode = new Map<number, { cells: number; cellArea: number; parallelArea: number }>()
  let uncovered = 0
  let wrongClass = 0
  let overlapped = 0
  let spill = 0
  let landCells = 0
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const j = r * w + c
      const k = codes[j]!
      const n = count[j]!
      if (k !== 0) {
        landCells++
        const e = cellsByCode.get(k) ?? { cells: 0, cellArea: 0, parallelArea: 0 }
        e.cells++
        e.cellArea += rowCell[r]!
        e.parallelArea += rowPar[r]!
        cellsByCode.set(k, e)
      }
      const at = `cell (${r}, ${c}) code ${k}`
      if (n > 1) {
        overlapped++
        err(`${at}: covered ${n} times`)
      } else if (k === 0) {
        if (n === 1) {
          spill++
          err(`${at}: covered by class ${owner[j]}`)
        }
      } else if (n === 0) {
        uncovered++
        err(`${at}: uncovered`)
      } else if (owner[j] !== k) {
        wrongClass++
        err(`${at}: covered by class ${owner[j]}`)
      }
    }
  }

  const classes: ClassAreaCheck[] = []
  let maxAreaRelErr = 0
  let maxParallelRelDev = 0
  for (const value of [...new Set([...areaByCode.keys(), ...cellsByCode.keys()])].sort((a, b) => a - b)) {
    const e = cellsByCode.get(value) ?? { cells: 0, cellArea: 0, parallelArea: 0 }
    const area = areaByCode.get(value) ?? 0
    const relErr = e.cellArea > 0 ? Math.abs(area - e.cellArea) / e.cellArea : area > 0 ? Infinity : 0
    const parDev = e.parallelArea > 0 ? Math.abs(area - e.parallelArea) / e.parallelArea : 0
    maxAreaRelErr = Math.max(maxAreaRelErr, relErr)
    maxParallelRelDev = Math.max(maxParallelRelDev, parDev)
    if (!(relErr <= tol)) err(`class ${value}: area ${area} vs cells ${e.cellArea} (rel ${relErr})`)
    classes.push({ value, cells: e.cells, area, cellArea: e.cellArea, parallelArea: e.parallelArea, relErr })
  }

  return {
    ok: errors.length === 0,
    errors,
    features: features.features.length,
    polygons,
    rings,
    ringDefects,
    polygonsOverHemisphere,
    maxPolygonArea,
    classes,
    maxAreaRelErr,
    maxParallelRelDev,
    cells: w * h,
    landCells,
    uncovered,
    wrongClass,
    overlapped,
    spill,
  }
}
