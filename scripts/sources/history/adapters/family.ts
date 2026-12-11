// Source features -> the complete polities family (pure: same features in any order, same bytes):
// records (records.ts) -> world grid (grid.ts) -> identity colours (colours.ts) -> packed, verified
// chunks (chunks.ts) -> the index. Nothing here touches the network or the disk; the builder
// (cliopatria.ts) supplies the features and build-data writes the staged family.

import {
  POLITIES_CALENDAR,
  POLITIES_FORMAT,
  POLITIES_INDEX_FILE,
  POLITIES_OBJECT,
} from '../../../../src/app/polities-format'
import type { PolitiesChunkRef, PolitiesIndex, PolitiesSource, PolityRecordProps } from '../../../../src/app/polities-format'
import type { Basis } from '../../../../src/app/geographies'
import { auditRings, formatAudit } from '../../_topology'
import { fingerprintedName } from '../../../data-family'
import type { StagedFamily } from '../../../data-family'
import { chunkTopology, geometryKey, meets, packSpans, serialize, spansOf, verifyChunk } from './chunks'
import type { GridRecord, Span } from './chunks'
import { adjacencyGraphs, coexistingNeighbours, collisions, colourGraph, compositeCollisions } from './colours'
import type { Coexistence } from './colours'
import { newGridStats, toGrid } from './grid'
import type { GridStats } from './grid'
import { resolveRecords } from './records'
import type { CliopatriaFeature, RecordSet } from './records'

export const CHUNK_PREFIX = 'polities'

export interface FamilyOptions {
  source: PolitiesSource
  /** the basis every record asserts */
  basis: Basis
  palette: number
  /** packing target, raw bytes per chunk */
  target: number
  /** hard ceiling, raw bytes per chunk */
  ceiling: number
  /** the family is refused below these counts (a degraded source) */
  floors: { units: number; records: number }
  /** palette sizes to report collision counts for (measurement only) */
  comparePalettes?: readonly number[]
}

export interface ChunkStats {
  from: number
  to: number
  file: string
  bytes: number
  records: number
}

export interface FamilyStats {
  records: RecordSet['stats']
  units: number
  groups: number
  changes: number
  grid: GridStats
  adjacency: { recordPairs: number; unitEdges: number; groupEdges: number; groupUnitEdges: number; ungroupedEdges: number }
  /** equal-colour adjacent pairs at the chosen palette (and at each compared size) */
  collisions: Array<{ palette: number; units: number; composite: number }>
  chunks: ChunkStats[]
  /** chunk record copies / records */
  duplication: number
  /** records present in more than one chunk, each copy verified identical to its reference */
  continuing: number
  audit: string
}

export interface PolitiesFamily {
  index: PolitiesIndex
  staged: StagedFamily
  stats: FamilyStats
}

function recordProps(r: RecordSet['records'][number], group: number | undefined): PolityRecordProps {
  return {
    f: r.from,
    t: r.to,
    a: r.area,
    ...(group === undefined ? {} : { g: group }),
    ...(r.wikipedia ? { w: r.wikipedia } : {}),
    ...(r.wikidata ? { q: r.wikidata } : {}),
    ...(r.seshat ? { s: r.seshat } : {}),
  }
}

/** Unit and group colours at one palette size, with their collision counts. */
function colourAll(set: RecordSet, graphs: ReturnType<typeof adjacencyGraphs>, palette: number) {
  const units = colourGraph(set.units.length, graphs.units, palette)
  const fixed: number[][] = set.groups.map(() => [])
  for (const [g, u] of graphs.groupUnit) fixed[g]!.push(units[u]!)
  const groups = colourGraph(set.groups.length, graphs.groups, palette, fixed)
  return {
    units,
    groups,
    unitCollisions: collisions(graphs.units, (u) => units[u]!),
    compositeCollisions: compositeCollisions(graphs, (u) => units[u]!, (g) => groups[g]!),
  }
}

export function politiesFamily(features: readonly CliopatriaFeature[], opts: FamilyOptions): PolitiesFamily {
  if (opts.target > opts.ceiling) throw new Error(`polities: packing target ${opts.target} exceeds the ceiling ${opts.ceiling}`)
  const set = resolveRecords(features)
  if (set.units.length < opts.floors.units || set.records.length < opts.floors.records) {
    throw new Error(`polities: ${set.units.length} units / ${set.records.length} records, below the floors ${opts.floors.units} / ${opts.floors.records}`)
  }
  const unitIndex = new Map(set.units.map((n, i) => [n, i]))
  const groupIndex = new Map(set.groups.map((n, i) => [n, i]))

  // Snap every record once; from here on the grid integers are the geometry.
  const grid = newGridStats()
  const records: GridRecord[] = set.records.map((r) => {
    const polygons = toGrid(r.geometry, grid, `polities: "${r.name}" ${r.from}`)
    if (polygons.length === 0) throw new Error(`polities: "${r.name}" ${r.from}..${r.to} has no area left on the grid`)
    const group = r.group === undefined ? undefined : groupIndex.get(r.group)
    return { unit: unitIndex.get(r.name)!, props: recordProps(r, group), polygons }
  })

  // Adjacency on one topology of every record, filtered to coexisting pairs (G6).
  const coex: Coexistence[] = records.map((r) => ({ unit: r.unit, from: r.props.f, to: r.props.t, ...(r.props.g === undefined ? {} : { group: r.props.g }) }))
  const all = chunkTopology(records)
  const recordPairs = coexistingNeighbours(all as never, POLITIES_OBJECT, coex)
  const graphs = adjacencyGraphs(coex, recordPairs)
  const chosen = colourAll(set, graphs, opts.palette)
  const compared = (opts.comparePalettes ?? []).filter((k) => k !== opts.palette).map((k) => colourAll(set, graphs, k))
  const collisionRows = [opts.palette, ...(opts.comparePalettes ?? []).filter((k) => k !== opts.palette)]
    .map((palette, i) => {
      const c = i === 0 ? chosen : compared[i - 1]!
      return { palette, units: c.unitCollisions, composite: c.compositeCollisions }
    })
    .sort((a, b) => a.palette - b.palette)

  // Pack the state spans into chunks under the target, then build, measure and verify each chunk.
  const inSpan = (span: Span): GridRecord[] => records.filter((r) => meets(r, span))
  const sizes = new Map<string, number>()
  const sizeOf = (span: Span): number => {
    const key = `${span.from}|${span.to}`
    let n = sizes.get(key)
    if (n === undefined) {
      n = serialize(chunkTopology(inSpan(span))).length
      sizes.set(key, n)
    }
    return n
  }
  const packed = packSpans(spansOf(set.changes, set.range[1]), sizeOf, opts.target)

  const referenceKeys = new Map<GridRecord, string>()
  const referenceKey = (r: GridRecord): string => {
    let k = referenceKeys.get(r)
    if (k === undefined) {
      k = geometryKey(r.polygons)
      referenceKeys.set(r, k)
    }
    return k
  }
  const copies = new Map<GridRecord, number>()
  const members: StagedFamily['members'][number][] = []
  const refs: PolitiesChunkRef[] = []
  const chunkStats: ChunkStats[] = []
  const audits = { exteriorsReversed: 0, holesReversed: 0, degenerate: 0, empty: 0, antimeridian: 0, polygons: 0, holes: 0, geometries: 0 }
  for (const span of packed) {
    const expected = inSpan(span)
    const chunk = chunkTopology(expected)
    const bytes = serialize(chunk)
    const where = `polities: chunk ${span.from}..${span.to}`
    if (bytes.length > opts.ceiling) throw new Error(`${where} is ${bytes.length} bytes, over the ${opts.ceiling}-byte ceiling`)
    const problems = verifyChunk(chunk, expected, referenceKey)
    if (problems.length) throw new Error(`${where}: ${problems.slice(0, 5).join('; ')}`)
    const audit = auditRings(chunk as never, POLITIES_OBJECT)
    if (audit.exteriorsReversed || audit.holesReversed || audit.degenerate || audit.empty || audit.antimeridian) {
      throw new Error(`${where} rings after quantization: ${formatAudit(audit)}`)
    }
    for (const k of Object.keys(audits) as Array<keyof typeof audits>) audits[k] += audit[k]
    for (const r of expected) copies.set(r, (copies.get(r) ?? 0) + 1)
    const file = fingerprintedName(CHUNK_PREFIX, bytes)
    members.push({ file, bytes })
    refs.push({ from: span.from, to: span.to, file, bytes: bytes.length })
    chunkStats.push({ from: span.from, to: span.to, file, bytes: bytes.length, records: expected.length })
  }

  const index: PolitiesIndex = {
    format: POLITIES_FORMAT,
    source: opts.source,
    calendar: POLITIES_CALENDAR,
    range: set.range,
    bases: [opts.basis],
    palette: opts.palette,
    units: set.units.map((name, i) => [name, chosen.units[i]!] as const),
    groups: set.groups.map((name, i) => [name, chosen.groups[i]!] as const),
    changes: set.changes,
    chunks: refs,
  }
  const totalCopies = [...copies.values()].reduce((s, n) => s + n, 0)
  return {
    index,
    staged: { index: { file: POLITIES_INDEX_FILE, bytes: serialize(index) }, members },
    stats: {
      records: set.stats,
      units: set.units.length,
      groups: set.groups.length,
      changes: set.changes.length,
      grid,
      adjacency: { recordPairs: recordPairs.length, unitEdges: graphs.units.length, groupEdges: graphs.groups.length, groupUnitEdges: graphs.groupUnit.length, ungroupedEdges: graphs.ungrouped.length },
      collisions: collisionRows,
      chunks: chunkStats,
      duplication: totalCopies / records.length,
      continuing: [...copies.values()].filter((n) => n > 1).length,
      audit: formatAudit(audits),
    },
  }
}
