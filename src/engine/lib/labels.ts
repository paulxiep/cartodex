// Region labels: where each unit's name goes on the map as drawn. Computed in SCREEN space on every
// paint, from the geometry as displayed: projected and clipped by the projection (a globe's horizon,
// the antimeridian), scaled by the cartogram transform when there is one, then clipped to the
// viewport. A unit cut by the horizon or the frame therefore labels what is visible, and labels follow
// the displayed cartogram. Pure apart from the d3 projection it streams through (Node-tested).
//
// Input: one region per painted feature, in the layer's paint order. Placement, deterministic for the
// same regions and view:
//   1. Units: regions sharing a key (the group field, else the feature id: a cartogram's per-part
//      features share their unit's id) form one unit. Each region's visible rings split into pieces
//      (an outer ring and the holes inside it); a unit's visible area is the sum of its pieces.
//   2. Rank: visible area, largest first; ties by key. Units under MIN_AREA px² are not candidates,
//      and only the first MAX_CANDIDATES are tried.
//   3. Positions in the unit's largest visible piece, on the part no later region covers, in order:
//      a verified interior point (lib/interior.ts, in the plane) recentred on its visible span; then
//      the midpoint of every visible span on fixed rows through the piece (LABEL_ROWS), widest first.
//   4. At each position, the font from its start (√ visible area, clamped to [MIN_FONT, MAX_FONT]) down
//      to MIN_FONT, the name on one line before two (broken at the space nearest its middle). The first
//      option that fits is taken; none fits: no label.
//   5. Fit, tested exactly on every line's box (its measured width and line height, plus the halo):
//      - inside the piece: the box centre is inside it (even-odd, so a hole counts as outside) and no
//        edge of any of its rings, holes included, touches the box;
//      - the unit is the topmost painted region there: for every region painted after the piece's own
//        (another unit's), no edge touches the box and the box centre is outside it, so no part of
//        the box is covered by it (a region wholly inside the box has its edges in the box);
//      - inside the frame, and clear (by LABEL_PAD) of every label already accepted.
//      Each box is first widened by EDGE_MARGIN, so a neighbour's stroke never reaches the text.

import { geoStream } from 'd3-geo'
import type { GeoProjection, GeoStream } from 'd3-geo'
import type { Feature } from 'geojson'
import { locateInterior, planarContains, spansAt } from './interior'
import type { Point2, Ring2 } from './interior'
import type { LabelStyle } from '../types'

export const MIN_AREA = 120 // px²: smaller units are not labelled
export const MAX_CANDIDATES = 400
export const MIN_FONT = 9
export const MAX_FONT = 15
export const FONT_PER_SQRT_AREA = 1 / 9 // px of font per px of sqrt(visible area)
export const CHAR_WIDTH = 0.56 // advance per character, in ems, of the stub measurer (Node tests)
export const LINE_HEIGHT = 1.15 // line spacing, in ems
export const STUB_LINE_BOX = 4 / 3 // the stub measurer's line box height (font ascent + descent), in ems
export const HALO = 2.6 // the halo's stroke width, px: half of it lies outside the glyphs
export const LABEL_PAD = 2 // px kept clear between labels
export const EDGE_MARGIN = 0.5 // px a line box keeps from any region edge (a region's stroke and the path's rounding)
export const LABEL_FONT_FAMILY = 'system-ui, sans-serif'

/** The rendered box of `text` at `size` px in the label font: its advance width and its line box
 *  height (the font's ascent + descent), both px, centred on the central baseline. */
export type TextMeasure = (text: string, size: number) => { width: number; height: number }

/** A deterministic stand-in for the browser's text metrics: a fixed advance per character. */
export const stubMeasure: TextMeasure = (text, size) => ({ width: text.length * CHAR_WIDTH * size, height: STUB_LINE_BOX * size })

/** The cartogram's scale about a screen centre, as the region primitive applies it. */
export interface ScreenTransform {
  cx: number
  cy: number
  k: number
}

/** One painted region (a feature): its unit's key and text, its visible screen rings (outer rings and
 *  holes in any order), and its place in the layer's paint order (a higher one is drawn on top). */
export interface LabelRegion {
  key: string
  text: string
  order: number
  rings: Ring2[]
}

export interface PlacedLabel {
  key: string
  text: string
  /** the text as drawn, one or two lines */
  lines: string[]
  /** centre of the label box */
  x: number
  y: number
  size: number
}

/** One line, then two broken at the space nearest the middle (when there is a space). */
export function layoutsOf(text: string): string[][] {
  const out = [[text]]
  let best = -1
  for (let i = 0; i < text.length; i++) if (text[i] === ' ' && (best < 0 || Math.abs(i - text.length / 2) < Math.abs(best - text.length / 2))) best = i
  if (best > 0) out.push([text.slice(0, best), text.slice(best + 1)])
  return out
}

// Rows tried for a label after its anchor, as fractions of the piece's height.
const LABEL_ROWS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]

type Ring = [number, number][]

// d3's path string rounds every coordinate to 3 decimals (geoPath's default `digits`).
const round3 = (v: number): number => Math.round(v * 1000) / 1000

/**
 * One projection pass over a polygon feature giving both what d3's geoPath would draw (`d`, the same
 * string: M/L per ring, Z closing polygon rings, coordinates rounded to 3 decimals) and the projected
 * rings (resampled and clipped by the projection: horizon, antimeridian). The region primitive draws
 * the `d` and labels from the rings, so labels cost no second projection. Polygon and line geometry
 * only (a region's); `d` is '' when nothing is visible, as `path(f) ?? ''`.
 */
export function projectFeature(projection: GeoProjection, feature: Feature): { d: string; rings: Ring[] } {
  const rings: Ring[] = []
  let d = ''
  let ring: Ring | null = null
  let inPolygon = false
  let first = true
  const sink: GeoStream = {
    point(x, y) {
      d += `${first ? 'M' : 'L'}${round3(x)},${round3(y)}`
      first = false
      if (ring) ring.push([x, y])
    },
    lineStart() {
      first = true
      ring = inPolygon ? [] : null
    },
    lineEnd() {
      if (inPolygon) d += 'Z'
      if (ring && ring.length >= 3) rings.push(ring)
      ring = null
    },
    polygonStart() {
      inPolygon = true
    },
    polygonEnd() {
      inPolygon = false
    },
    sphere() {},
  }
  if (feature.geometry) geoStream(feature, projection.stream(sink))
  return { d, rings }
}

/** Rings scaled by a cartogram transform (about its centre), as the region draws them. */
export function transformRings(rings: readonly Ring[], t: ScreenTransform | null | undefined): Ring[] {
  return t ? rings.map((r) => r.map(([x, y]) => [t.cx + t.k * (x - t.cx), t.cy + t.k * (y - t.cy)] as [number, number])) : (rings as Ring[])
}

/** A feature's projected rings (see `projectFeature`), scaled by `transform` when given. */
export function projectedRings(projection: GeoProjection, feature: Feature, transform?: ScreenTransform): Ring[] {
  return transformRings(projectFeature(projection, feature).rings, transform)
}

/** A ring clipped to the rectangle [0,w]×[0,h] (Sutherland-Hodgman). Each ring clips on its own;
 *  read even-odd together, the clipped rings are the visible part of the polygon. */
export function clipRing(ring: readonly (readonly number[])[], w: number, h: number): Ring {
  // Wholly inside the frame (the common case): as is; wholly beyond one side: nothing.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of ring) {
    const x = p[0]!, y = p[1]!
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  if (x0 >= 0 && y0 >= 0 && x1 <= w && y1 <= h) return ring as Ring
  if (x1 < 0 || y1 < 0 || x0 > w || y0 > h) return []
  let pts: Ring = ring.map((p) => [p[0]!, p[1]!])
  const edges: [(p: Point2) => boolean, (a: Point2, b: Point2) => Point2][] = [
    [(p) => p[0] >= 0, (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= w, (a, b) => [w, a[1] + ((b[1] - a[1]) * (w - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= 0, (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0]],
    [(p) => p[1] <= h, (a, b) => [a[0] + ((b[0] - a[0]) * (h - a[1])) / (b[1] - a[1]), h]],
  ]
  for (const [inside, cross] of edges) {
    if (!pts.length) break
    const out: Ring = []
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]!
      const prev = pts[(i + pts.length - 1) % pts.length]!
      if (inside(cur)) {
        if (!inside(prev)) out.push(cross(prev, cur))
        out.push(cur)
      } else if (inside(prev)) out.push(cross(prev, cur))
    }
    pts = out
  }
  return pts
}

/** Signed shoelace area (implicitly closed). */
export function signedArea(ring: Ring2): number {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j]![0]! * ring[i]![1]! - ring[i]![0]! * ring[j]![1]!
  return a / 2
}

interface Piece {
  rings: Ring2[]
  area: number
  /** area centroid of the piece (outer ring minus holes) */
  centre: Point2
}

function ringCentroid(ring: Ring2): { area: number; x: number; y: number } {
  let a = 0
  let x = 0
  let y = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x0, y0] = ring[j] as [number, number]
    const [x1, y1] = ring[i] as [number, number]
    const c = x0 * y1 - x1 * y0
    a += c
    x += (x0 + x1) * c
    y += (y0 + y1) * c
  }
  return { area: a / 2, x, y }
}

// Box containment with a rounding tolerance: clipped rings meet on the frame edges, where an
// interpolated crossing can differ from the edge by a rounding error.
const BOX_EPS = 1e-6
const boxWithin = (inner: Box, outer: Box): boolean =>
  inner[0] >= outer[0] - BOX_EPS && inner[1] >= outer[1] - BOX_EPS && inner[2] <= outer[2] + BOX_EPS && inner[3] <= outer[3] + BOX_EPS

/** Which outer ring a hole belongs to (an index into `outers`, smallest first).
 *
 *  Only an outer that CAN contain the hole is a candidate: its box holds the hole's box and its area
 *  exceeds the hole's. An island inside a lake is smaller than the lake, so it never takes the lake's
 *  hole, even when the lake's interior point falls on the island (Lake Baikal: the lake went to an
 *  island and the Russian label sat on the water).
 *
 *  Among candidates, the smallest containing a point strictly inside the hole. A hole VERTEX will not
 *  do, because viewport clipping puts hole and outer vertices on the same frame edge, where
 *  containment fails. Failing that, the smallest candidate; with no candidate, the smallest outer
 *  larger than the hole, then the largest outer. A hole is never dropped, since a dropped hole reads
 *  as fill (a label over an enclave). */
export function holeOwner(hole: Ring2, outers: readonly Ring2[]): number {
  if (!outers.length) return -1
  const holeArea = Math.abs(signedArea(hole))
  const hb = boundsOf([hole])
  const bigger = outers.map((o, i) => ({ o, i })).filter(({ o }) => Math.abs(signedArea(o)) > holeArea)
  const candidates = bigger.filter(({ o }) => boxWithin(hb, boundsOf([o])))
  const p = locateInterior([hole], { contains: (q) => planarContains([hole], q) })?.point
  if (p) {
    const hit = candidates.find(({ o }) => planarContains([o], p))
    if (hit) return hit.i
  }
  return (candidates[0] ?? bigger[0])?.i ?? outers.length - 1
}

/** Group visible rings into pieces: the outer rings carry the sign of the largest ring; each hole
 *  (opposite sign) joins the smallest outer ring that contains it (`holeOwner`). */
export function piecesOf(rings: readonly Ring2[]): Piece[] {
  const sized = rings.map((r) => ({ r, a: signedArea(r) })).filter((x) => Math.abs(x.a) > 1e-9)
  if (!sized.length) return []
  const sign = Math.sign(sized.reduce((m, x) => (Math.abs(x.a) > Math.abs(m.a) ? x : m)).a)
  const outers = sized.filter((x) => Math.sign(x.a) === sign).sort((p, q) => Math.abs(p.a) - Math.abs(q.a))
  const outerRings = outers.map((o) => o.r)
  const holes: Ring2[][] = outers.map(() => [])
  for (const h of sized.filter((x) => Math.sign(x.a) !== sign)) holes[holeOwner(h.r, outerRings)]!.push(h.r)
  return outers.map((o, i) => {
    const rs = [o.r, ...holes[i]!]
    let area = 0
    let x = 0
    let y = 0
    for (const r of rs) {
      const c = ringCentroid(r)
      area += c.area
      x += c.x
      y += c.y
    }
    return { rings: rs, area: Math.abs(area), centre: [x / (6 * area), y / (6 * area)] as Point2 }
  })
}

type Box = [number, number, number, number] // x0, y0, x1, y1

type BBoxed = { rings: Ring2[]; box: Box }

function boundsOf(rings: readonly Ring2[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const r of rings) {
    for (const p of r) {
      const x = p[0]!, y = p[1]!
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return [x0, y0, x1, y1]
}

const meets = (a: Box, b: Box): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

/** Whether the segment a→b touches the closed box: an end inside, or the box's corners on both sides
 *  of the segment's line where their bounds meet. */
export function segmentTouchesBox(ax: number, ay: number, bx: number, by: number, box: Box): boolean {
  const x0 = box[0], y0 = box[1], x1 = box[2], y1 = box[3]
  if ((ax > bx ? ax : bx) < x0 || (ax < bx ? ax : bx) > x1 || (ay > by ? ay : by) < y0 || (ay < by ? ay : by) > y1) return false
  if ((ax >= x0 && ax <= x1 && ay >= y0 && ay <= y1) || (bx >= x0 && bx <= x1 && by >= y0 && by <= y1)) return true
  // The box's corners on both sides of the segment's line (or one on it).
  const dx = bx - ax, dy = by - ay
  const s0 = dx * (y0 - ay) - dy * (x0 - ax)
  const s1 = dx * (y0 - ay) - dy * (x1 - ax)
  const s2 = dx * (y1 - ay) - dy * (x1 - ax)
  const s3 = dx * (y1 - ay) - dy * (x0 - ax)
  return !((s0 > 0 && s1 > 0 && s2 > 0 && s3 > 0) || (s0 < 0 && s1 < 0 && s2 < 0 && s3 < 0))
}

/** A polygon's edges bucketed on a grid over its bounds, so a box tests only the edges in the cells
 *  it meets (exactly the same answer as testing every edge). */
export class EdgeIndex {
  private readonly box: Box
  private readonly n: number
  private readonly cells: number[][]
  private readonly seg: Float64Array
  private readonly seen: Uint32Array
  private stamp = 0
  constructor(readonly rings: readonly Ring2[]) {
    this.box = boundsOf(rings)
    let count = 0
    for (const r of rings) count += r.length
    const seg = (this.seg = new Float64Array(4 * count))
    let k = 0
    for (const r of rings) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        seg[k++] = r[j]![0]!
        seg[k++] = r[j]![1]!
        seg[k++] = r[i]![0]!
        seg[k++] = r[i]![1]!
      }
    }
    this.seen = new Uint32Array(count)
    const n = (this.n = Math.max(1, Math.min(64, Math.round(Math.sqrt(count) / 2))))
    this.cells = Array.from({ length: n * n }, () => [])
    for (let e = 0; e < count; e++) {
      const ax = seg[4 * e]!, ay = seg[4 * e + 1]!, bx = seg[4 * e + 2]!, by = seg[4 * e + 3]!
      const c0 = this.col(ax < bx ? ax : bx), c1 = this.col(ax > bx ? ax : bx)
      const r0 = this.row(ay < by ? ay : by), r1 = this.row(ay > by ? ay : by)
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.cells[r * n + c]!.push(e)
    }
  }
  private cell(v: number): number {
    return v < 0 ? 0 : v >= this.n ? this.n - 1 : Math.floor(v)
  }
  private col(x: number): number {
    return this.cell(((x - this.box[0]) * this.n) / (this.box[2] - this.box[0] || 1))
  }
  private row(y: number): number {
    return this.cell(((y - this.box[1]) * this.n) / (this.box[3] - this.box[1] || 1))
  }
  /** Whether any edge touches the closed box. */
  touches(b: Box): boolean {
    if (!meets(this.box, b)) return false
    const stamp = ++this.stamp
    const c0 = this.col(b[0]), c1 = this.col(b[2]), r0 = this.row(b[1]), r1 = this.row(b[3])
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = this.cells[r * this.n + c]!
        for (let q = 0; q < cell.length; q++) {
          const e = cell[q]!
          if (this.seen[e] === stamp) continue
          this.seen[e] = stamp
          if (segmentTouchesBox(this.seg[4 * e]!, this.seg[4 * e + 1]!, this.seg[4 * e + 2]!, this.seg[4 * e + 3]!, b)) return true
        }
      }
    }
    return false
  }
}

function edgesTouch(rings: readonly Ring2[] | EdgeIndex, box: Box): boolean {
  if (rings instanceof EdgeIndex) return rings.touches(box)
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if (segmentTouchesBox(r[j]![0]!, r[j]![1]!, r[i]![0]!, r[i]![1]!, box)) return true
    }
  }
  return false
}

const centreOf = (b: Box): Point2 => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]

/** The box lies inside the polygon: its centre inside (even-odd) and no ring edge touches it. */
export function boxInside(rings: readonly Ring2[], box: Box, index?: EdgeIndex): boolean {
  return !edgesTouch(index ?? rings, box) && planarContains(rings, centreOf(box))
}

/** No part of the box is covered by the polygon: no ring edge touches it and its centre is outside. */
export function boxClear(rings: readonly Ring2[], box: Box, index?: EdgeIndex): boolean {
  return !edgesTouch(index ?? rings, box) && !planarContains(rings, centreOf(box))
}

/** The parts of a row's inside spans not covered by any of `covers` (their own inside spans on the
 *  row), widest first, ties left first. */
export function visibleSpans(spans: readonly Point2[], covers: readonly BBoxed[], y: number): Point2[] {
  let out: Point2[] = [...spans]
  for (const c of covers) {
    if (y < c.box[1] || y > c.box[3]) continue
    for (const [ca, cb] of spansAt(c.rings, y)) {
      const next: Point2[] = []
      for (const s of out) {
        const a = s[0], b = s[1]
        if (cb <= a || ca >= b) next.push(s)
        else {
          if (ca > a) next.push([a, ca])
          if (cb < b) next.push([cb, b])
        }
      }
      out = next
    }
  }
  return out.sort((p, q) => q[1] - q[0] - (p[1] - p[0]) || p[0] - q[0])
}

interface Option {
  x: number
  y: number
  size: number
  lines: string[]
  boxes: Box[]
}

/** Each line's box for a block of `lines` centred at (x, y), lines LINE_HEIGHT apart: its measured
 *  width and line box, plus the halo (half its stroke on every side). */
export function lineBoxes(lines: readonly string[], x: number, y: number, size: number, measure: TextMeasure): Box[] {
  return lines.map((line, i) => {
    const cy = y + (i - (lines.length - 1) / 2) * LINE_HEIGHT * size
    const m = measure(line, size)
    const hw = m.width / 2 + HALO / 2
    const hh = m.height / 2 + HALO / 2
    return [x - hw, cy - hh, x + hw, cy + hh] as Box
  })
}

/** Place labels for the painted `regions` in a `width`×`height` frame (rules in the header). */
export function placeLabels(regions: readonly LabelRegion[], width: number, height: number, measure: TextMeasure = stubMeasure): PlacedLabel[] {
  // Every region's visible rings and net visible area (outer rings minus holes), and its full rings
  // and bounds for the paint-order test. Pieces are split out only for the units actually tried.
  const painted = regions.map((r) => {
    const visible = r.rings.map((ring) => clipRing(ring, width, height)).filter((ring) => ring.length >= 3)
    return { region: r, visible, area: Math.abs(visible.reduce((sum, ring) => sum + signedArea(ring), 0)), cover: { rings: r.rings, box: boundsOf(r.rings) } as BBoxed }
  })
  type Painted = (typeof painted)[number]
  const units = new Map<string, { key: string; text: string; area: number; regions: Painted[] }>()
  for (const p of [...painted].sort((a, b) => a.region.order - b.region.order)) {
    const u = units.get(p.region.key) ?? units.set(p.region.key, { key: p.region.key, text: p.region.text, area: 0, regions: [] }).get(p.region.key)!
    u.regions.push(p)
    u.area += p.area
  }
  const candidates = [...units.values()]
    .filter((u) => u.area >= MIN_AREA && u.text)
    .sort((a, b) => b.area - a.area || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, MAX_CANDIDATES)

  const accepted: Box[] = []
  const placed: PlacedLabel[] = []
  const indexes = new Map<BBoxed, EdgeIndex>() // a covering region's edges, indexed once per call
  const coverIndex = (c: BBoxed): EdgeIndex => indexes.get(c) ?? indexes.set(c, new EdgeIndex(c.rings)).get(c)!
  for (const u of candidates) {
    // The largest piece (the earliest painted on a tie).
    let piece: Piece | undefined
    let order = 0
    for (const p of u.regions) for (const q of piecesOf(p.visible)) if (!piece || q.area > piece.area) [piece, order] = [q, p.region.order]
    if (!piece) continue
    const rings = piece.rings
    const pieceBox = boundsOf(rings)
    const layouts = layoutsOf(u.text)
    // A cheap bound first: no layout fits the piece's bounding box even at the smallest font.
    const fitsBounds = (lines: string[]): boolean => {
      const b = lineBoxes(lines, 0, 0, MIN_FONT, measure)
      return Math.max(...b.map((x) => x[2] - x[0])) <= pieceBox[2] - pieceBox[0] && b.at(-1)![3] - b[0]![1] <= pieceBox[3] - pieceBox[1]
    }
    if (!layouts.some(fitsBounds)) continue
    const found = locateInterior(rings, { contains: (p) => planarContains(rings, p), centre: piece.centre })
    if (!found) continue
    const anchor = found.point
    // The regions that may cover this piece: painted after it, another unit's, bounds meeting.
    const covers = painted.filter((p) => p.region.order > order && p.region.key !== u.key && meets(p.cover.box, pieceBox)).map((p) => p.cover)
    // Positions on the visible part, generated as needed: the anchor recentred on its visible span,
    // then every visible span's midpoint on the fixed rows (widest first).
    const visible = (y: number): Point2[] => visibleSpans(spansAt(rings, y), covers, y)
    const positions = function* (): Generator<Point2> {
      const span = visible(anchor[1]).find(([a, b]) => a <= anchor[0] && anchor[0] <= b)
      if (span) yield [(span[0] + span[1]) / 2, anchor[1]]
      for (const f of LABEL_ROWS) {
        const y = pieceBox[1] + f * (pieceBox[3] - pieceBox[1])
        for (const [a, b] of visible(y)) yield [(a + b) / 2, y]
      }
    }
    const start = Math.min(MAX_FONT, Math.max(MIN_FONT, Math.round(Math.sqrt(u.area) * FONT_PER_SQRT_AREA)))
    const pieceIndex = new EdgeIndex(rings)
    // One line's box, widened by EDGE_MARGIN: in the frame, clear of accepted labels, inside the
    // piece, and not covered by any later region.
    const lineFits = (line: Box): boolean => {
      const b: Box = [line[0] - EDGE_MARGIN, line[1] - EDGE_MARGIN, line[2] + EDGE_MARGIN, line[3] + EDGE_MARGIN]
      return (
        b[0] >= 0 && b[1] >= 0 && b[2] <= width && b[3] <= height &&
        !accepted.some((a) => meets([a[0] - LABEL_PAD, a[1] - LABEL_PAD, a[2] + LABEL_PAD, a[3] + LABEL_PAD], b)) &&
        boxInside(rings, b, pieceIndex) &&
        covers.every((c) => !meets(c.box, b) || boxClear(c.rings, b, coverIndex(c)))
      )
    }
    // Every (size, layout) in search order, its line boxes measured once about the origin.
    const shapes: { size: number; lines: string[]; boxes: Box[] }[] = []
    for (let size = start; size >= MIN_FONT; size--) for (const lines of layouts) shapes.push({ size, lines, boxes: lineBoxes(lines, 0, 0, size, measure) })
    let chosen: Option | undefined
    search: for (const [x, y] of positions()) {
      for (const { size, lines, boxes: rel } of shapes) {
        const boxes = rel.map((b): Box => [b[0] + x, b[1] + y, b[2] + x, b[3] + y])
        if (boxes.every(lineFits)) {
          chosen = { x, y, size, lines, boxes }
          break search
        }
      }
    }
    if (!chosen) continue
    accepted.push(...chosen.boxes)
    placed.push({ key: u.key, text: u.text, lines: chosen.lines, x: chosen.x, y: chosen.y, size: chosen.size })
  }
  return placed
}

/**
 * The label regions of a region layer's features, in paint order (the data order): each feature's
 * key (the group field, else its id, else `name:<text>` for a named feature with no id, such as a
 * Natural Earth territory without an ISO code: a label-only key, so values and tooltips still join on
 * the id), its text, and its visible rings. A feature with neither a key nor a name is still a
 * region (it covers what it is drawn over) but is never labelled.
 */
export function labelRegions(features: readonly Feature[], style: LabelStyle, ringsOf: (f: Feature) => Ring2[]): LabelRegion[] {
  return features.map((f, order) => {
    const raw = f.properties?.[style.textField]
    const text = typeof raw === 'string' ? raw : ''
    const group = style.groupField ? f.properties?.[style.groupField] : undefined
    const key = String(group ?? f.id ?? (text ? `name:${text}` : ''))
    return { key, text: key ? text : '', order, rings: ringsOf(f) }
  })
}
