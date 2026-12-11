// Grid records -> interval chunks (pure). A chunk serves a contiguous span of years and holds every
// record whose inclusive interval meets that span, so a record crossing a boundary is in both chunks.
// Each chunk is its own topology (re-derived per chunk, so arcs are cut only at that chunk's
// junctions) on the fixed world grid (grid.ts), which is why a continuing record decodes to the same
// integers in every chunk; `verifyChunk` proves it against the record's reference geometry.
// Spans are packed greedily: consecutive state spans join a chunk while its serialized size stays
// within the packing target.

import type { GeometryCollection, Topology } from 'topojson-specification'
import { topology } from 'topojson-server'
import { POLITIES_OBJECT } from '../../../../src/app/polities-format'
import type { PolitiesChunk, PolityRecordGeometry, PolityRecordProps } from '../../../../src/app/polities-format'
import { WORLD_BBOX, WORLD_TRANSFORM } from './grid'
import type { GridPolygons, GridRing } from './grid'

/** A record ready for chunking: its unit index, its shipped properties and its grid geometry. */
export interface GridRecord {
  unit: number
  props: PolityRecordProps
  polygons: GridPolygons
}

export interface Span {
  from: number
  to: number
}

/** Inclusive state spans between consecutive change points; the last runs to `last`. */
export function spansOf(changes: readonly number[], last: number): Span[] {
  return changes.map((from, i) => ({ from, to: i + 1 < changes.length ? changes[i + 1]! - 1 : last }))
}

export const meets = (r: { props: Pick<PolityRecordProps, 'f' | 't'> }, span: Span): boolean => r.props.f <= span.to && r.props.t >= span.from

const deltaEncode = (arc: number[][]): number[][] => {
  let x = 0
  let y = 0
  return arc.map(([px, py]) => {
    const d = [px! - x, py! - y]
    x = px!
    y = py!
    return d
  })
}

/** One chunk topology from grid records (already in the order they should ship). */
export function chunkTopology(records: readonly GridRecord[]): PolitiesChunk {
  const collection = {
    type: 'FeatureCollection' as const,
    features: records.map((r) => ({
      type: 'Feature' as const,
      id: r.unit,
      properties: r.props,
      geometry: { type: 'MultiPolygon' as const, coordinates: r.polygons },
    })),
  }
  // @types skew: topojson-server types topology() loosely. Integer input, no quantization argument:
  // the arcs come back in grid integers, which are delta-encoded below under the world transform.
  const topo = topology({ [POLITIES_OBJECT]: collection } as never) as unknown as Topology
  const geometries = (topo.objects[POLITIES_OBJECT] as GeometryCollection).geometries.map((g, i): PolityRecordGeometry => {
    if (g.type !== 'MultiPolygon') throw new Error(`chunk: record ${i} came back as ${g.type}`)
    return { type: 'MultiPolygon', arcs: g.arcs, id: records[i]!.unit, properties: records[i]!.props }
  })
  return {
    type: 'Topology',
    bbox: [...WORLD_BBOX],
    transform: { scale: [...WORLD_TRANSFORM.scale], translate: [...WORLD_TRANSFORM.translate] },
    objects: { [POLITIES_OBJECT]: { type: 'GeometryCollection', geometries } },
    arcs: (topo.arcs as number[][][]).map(deltaEncode),
  }
}

export const serialize = (chunk: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(chunk))

/**
 * Pack consecutive spans into chunks greedily: a chunk grows while `size` of its span stays within
 * `target` (galloping, then stepping by one), assuming size grows with the span, which holds because
 * a longer span holds a superset of records. A single span over the target is still one chunk; the
 * caller's ceiling check decides whether that is acceptable.
 */
export function packSpans(spans: readonly Span[], size: (span: Span) => number, target: number): Span[] {
  const out: Span[] = []
  let k = 0
  while (k < spans.length) {
    let j = k
    let step = 1
    while (j + 1 < spans.length) {
      const next = Math.min(spans.length - 1, j + step)
      if (size({ from: spans[k]!.from, to: spans[next]!.to }) > target) {
        if (step === 1) break
        step = 1
        continue
      }
      j = next
      step *= 2
    }
    out.push({ from: spans[k]!.from, to: spans[j]!.to })
    k = j + 1
  }
  return out
}

// ── Verification ────────────────────────────────────────────────────────────────────────────

/** A record's rings decoded from a chunk back to grid integers (exterior first), stitched from
 *  its arcs as topojson-client does. */
export function decodeRecord(chunk: Pick<PolitiesChunk, 'arcs'>, geometry: Pick<PolityRecordGeometry, 'arcs'>): GridPolygons {
  const absolute = (i: number): GridRing => {
    let x = 0
    let y = 0
    return chunk.arcs[i]!.map(([dx, dy]) => [(x += dx!), (y += dy!)] as [number, number])
  }
  return geometry.arcs.map((rings) =>
    rings.map((ring) => {
      const points: GridRing = []
      for (const signed of ring) {
        const arc = absolute(signed < 0 ? ~signed : signed)
        if (signed < 0) arc.reverse()
        points.push(...(points.length ? arc.slice(1) : arc))
      }
      return points
    }),
  )
}

/** A ring as a string that ignores where the closed ring starts: of the rotations of its open form
 *  that start at its least position (x, then y), the least as a string. Every rotation of one closed
 *  path has the same candidates, so two rings tracing the same path compare equal. */
export function ringKey(ring: GridRing): string {
  const open = ring.slice(0, -1)
  let min = open[0]
  for (const p of open) if (p[0] < min![0] || (p[0] === min![0] && p[1] < min![1])) min = p
  let best: string | undefined
  open.forEach((p, i) => {
    if (p[0] !== min![0] || p[1] !== min![1]) return
    const key = [...open.slice(i), ...open.slice(0, i)].map((q) => `${q[0]},${q[1]}`).join(';')
    if (best === undefined || key < best) best = key
  })
  return best ?? ''
}

export const geometryKey = (polygons: GridPolygons): string => polygons.map((rings) => rings.map(ringKey).join('|')).join('#')

/**
 * Everything that must hold for a chunk serving `span`: it holds exactly the expected records, in
 * order, each with its properties and its reference geometry (ring starts may differ, the closed
 * paths may not). Returns the problems found; empty when the chunk is right.
 */
export function verifyChunk(chunk: PolitiesChunk, expected: readonly GridRecord[], referenceKey: (r: GridRecord) => string): string[] {
  const problems: string[] = []
  const geometries = chunk.objects[POLITIES_OBJECT].geometries
  if (geometries.length !== expected.length) problems.push(`holds ${geometries.length} records, expected ${expected.length}`)
  geometries.forEach((g, i) => {
    const want = expected[i]
    if (!want) return
    const label = `record ${g.id}@${g.properties.f}`
    if (g.id !== want.unit || JSON.stringify(g.properties) !== JSON.stringify(want.props)) problems.push(`${label}: identity or properties differ from the reference`)
    else if (geometryKey(decodeRecord(chunk, g)) !== referenceKey(want)) problems.push(`${label}: geometry differs from the reference`)
  })
  return problems
}
