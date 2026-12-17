// A verified interior point of a polygon, shared by the app's bubble anchors (lon/lat rings, tested on
// the sphere) and the engine's label anchors (screen rings, tested in the plane). The candidates are
// generated in the rings' own plane; the caller's `contains` decides, and no candidate is returned
// unless it accepts it. Stages, first accepted wins:
//   1. `centre`  : the caller's centre (a centroid), when it lies inside.
//   2. `scan`    : the widest inside span along the centre's row, then along fixed rows across the
//                  ring's extent; each span's midpoint, widest first.
//   3. `edge`    : a step inward from each edge's midpoint, longest edge first, across the edge (both
//                  sides), halving the step until accepted. Next to a proper edge one side is interior,
//                  so a polygon with any interior is found here at the latest.
// Nothing accepted (a degenerate ring, no interior) gives undefined: the caller omits the mark rather
// than place it outside. Deterministic: the same rings and options give the same point.

export type Point2 = [number, number]
export type Ring2 = readonly (readonly number[])[]

export type InteriorStage = 'centre' | 'scan' | 'edge'

export interface InteriorOptions {
  /** whether a point lies inside the polygon (holes excluded): the only judge of a candidate. */
  contains: (p: Point2) => boolean
  /** the first candidate (a centroid); omitted, the scan starts at the middle row. */
  centre?: Point2
  /** a point a fraction `t` along the edge a→b, default straight; the sphere passes its great-circle
   *  interpolation, so an edge's midpoint is on the edge as drawn. */
  along?: (a: Point2, b: Point2, t: number) => Point2
}

/** The inside spans of the rings along the row at `y`, widest first: every ring (holes included)
 *  crossed with the row and the sorted crossings paired even-odd, so a span never lies in a hole. An
 *  edge counts when one end is at or below `y` and the other above (half-open), so a vertex on the row
 *  is crossed once. */
export function spansAt(rings: readonly Ring2[], y: number): Point2[] {
  const xs: number[] = []
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const p = ring[j]!, q = ring[i]!
      const x1 = p[0]!, y1 = p[1]!, x2 = q[0]!, y2 = q[1]!
      if (y1 <= y !== y2 <= y) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1))
    }
  }
  xs.sort((a, b) => a - b)
  const spans: Point2[] = []
  for (let i = 0; i + 1 < xs.length; i += 2) spans.push([xs[i]!, xs[i + 1]!])
  return spans.sort((a, b) => b[1] - b[0] - (a[1] - a[0]) || a[0] - b[0])
}

/** Even-odd point in polygon over every ring (holes included), in the rings' plane. */
export function planarContains(rings: readonly Ring2[], [x, y]: Point2): boolean {
  let inside = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const p = ring[j]!, q = ring[i]!
      const x1 = p[0]!, y1 = p[1]!, x2 = q[0]!, y2 = q[1]!
      if (y1 <= y !== y2 <= y && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1)) inside = !inside
    }
  }
  return inside
}

// Rows tried after the centre's, as fractions of the rings' vertical extent: the middle, then fixed
// offsets either side of it.
const SCAN_FRACTIONS = [0.5, 0.25, 0.75, 0.375, 0.625, 0.125, 0.875, 0.0625, 0.9375]
// Edge steps: from half the edge's length, halved this many times (to ~1e-9 of the edge).
const EDGE_HALVINGS = 30

const straight = (a: Point2, b: Point2, t: number): Point2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/** A verified interior point and the stage that found it, or undefined when none is accepted. */
export function locateInterior(rings: readonly Ring2[], options: InteriorOptions): { point: Point2; stage: InteriorStage } | undefined {
  const { contains, centre } = options
  const along = options.along ?? straight
  const ok = (p: Point2): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]) && contains(p)
  if (centre && ok(centre)) return { point: centre, stage: 'centre' }

  let s = Infinity
  let n = -Infinity
  for (const ring of rings) for (const p of ring) [s, n] = [Math.min(s, p[1]!), Math.max(n, p[1]!)]
  if (!(n >= s)) return undefined
  const rows = [...(centre && Number.isFinite(centre[1]) ? [centre[1]] : []), ...SCAN_FRACTIONS.map((t) => s + t * (n - s))]
  for (const y of rows) {
    for (const [a, b] of spansAt(rings, y)) {
      const p: Point2 = [(a + b) / 2, y]
      if (ok(p)) return { point: p, stage: 'scan' }
    }
  }

  // Every edge, longest first (ties by ring, then by position: deterministic).
  const edges: { a: Point2; b: Point2; len: number; order: number }[] = []
  let order = 0
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i - 1] as Point2
      const b = ring[i] as Point2
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len > 0) edges.push({ a, b, len, order: order++ })
    }
  }
  edges.sort((e, f) => f.len - e.len || e.order - f.order)
  for (const { a, b, len } of edges) {
    const m = along(a, b, 0.5)
    // Across the edge as drawn: perpendicular to its direction at the midpoint.
    const [p0, p1] = [along(a, b, 0.49), along(a, b, 0.51)]
    const dx = p1[0] - p0[0]
    const dy = p1[1] - p0[1]
    const dl = Math.hypot(dx, dy)
    if (!(dl > 0)) continue
    const [nx, ny] = [-dy / dl, dx / dl]
    for (let k = 0, d = len / 2; k <= EDGE_HALVINGS; k++, d /= 2) {
      for (const side of [1, -1]) {
        const p: Point2 = [m[0] + side * nx * d, m[1] + side * ny * d]
        if (ok(p)) return { point: p, stage: 'edge' }
      }
    }
  }
  return undefined
}

/** A verified interior point, or undefined (see `locateInterior`). */
export function interiorPoint(rings: readonly Ring2[], options: InteriorOptions): Point2 | undefined {
  return locateInterior(rings, options)?.point
}
