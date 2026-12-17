// Identity colours (pure). Each unit gets one invariant palette index, chosen so that units that
// share a border WHILE BOTH EXIST get different indexes where the palette allows (G6):
//   - adjacency is a shared arc in one topology of every record (TopoJSON `neighbors` semantics:
//     upstream was traced from rasters, so neighbours share exact vertices);
//   - an edge needs the two records' inclusive intervals to overlap (records of different eras reuse
//     the same arcs), and the two units to differ;
//   - edges are unioned across time into one graph, so a colour holds for a unit's whole history.
// Composite groups are coloured on their own graph: in the composite view a grouped record draws its
// group's colour and an ungrouped one its unit colour, so a group avoids adjacent groups and the
// (already fixed) colours of adjacent ungrouped units.
// Colouring is greedy DSatur with deterministic tie-breaks (saturation, then degree, then the node's
// sorted index); when every colour is taken by a neighbour it takes the least-used one.

import type { GeometryCollection, GeometryObject, Topology } from 'topojson-specification'
import { polygonsOf } from '../../_topology'

/** What adjacency needs to know about a record. */
export interface Coexistence {
  unit: number
  group?: number
  from: number
  to: number
}

/** Unordered pair key; `a` and `b` are small non-negative integers. */
const pairKey = (a: number, b: number): number => (a < b ? a * 0x200000 + b : b * 0x200000 + a)
const unpair = (key: number): [number, number] => [Math.floor(key / 0x200000), key % 0x200000]

/**
 * Pairs of records that share at least one arc and coexist, by index into `records` (which matches
 * the geometries of the topology's object). Per arc, its records are swept in start order, so the
 * cost follows the coexisting pairs rather than every pair of records that ever used the arc.
 */
export function coexistingNeighbours(topo: Topology, object: string, records: readonly Coexistence[]): Array<[number, number]> {
  const geometries = (topo.objects[object] as GeometryCollection).geometries
  if (geometries.length !== records.length) throw new Error('adjacency: records and geometries differ in length')
  const users: number[][] = topo.arcs.map(() => [])
  geometries.forEach((g: GeometryObject, i) => {
    const seen = new Set<number>()
    for (const rings of polygonsOf(g)) for (const ring of rings) for (const signed of ring) {
      const arc = signed < 0 ? ~signed : signed
      if (seen.has(arc)) continue
      seen.add(arc)
      users[arc]!.push(i)
    }
  })
  const pairs = new Set<number>()
  for (const list of users) {
    if (list.length < 2) continue
    list.sort((a, b) => records[a]!.from - records[b]!.from || a - b)
    let active: number[] = []
    for (const r of list) {
      const from = records[r]!.from
      active = active.filter((q) => records[q]!.to >= from)
      for (const q of active) pairs.add(pairKey(q, r))
      active.push(r)
    }
  }
  return [...pairs].sort((a, b) => a - b).map(unpair)
}

/** Sorted, de-duplicated unordered edges between distinct nodes. */
export function edgesOf(pairs: Iterable<readonly [number, number]>): Array<[number, number]> {
  const set = new Set<number>()
  for (const [a, b] of pairs) if (a !== b) set.add(pairKey(a, b))
  return [...set].sort((x, y) => x - y).map(unpair)
}

/** The unit graph and the composite-view constraints from coexisting record pairs. */
export function adjacencyGraphs(records: readonly Coexistence[], recordPairs: ReadonlyArray<readonly [number, number]>): {
  units: Array<[number, number]>
  groups: Array<[number, number]>
  /** [group, unit]: a group borders an ungrouped record of the unit */
  groupUnit: Array<[number, number]>
  /** unit edges between two ungrouped records (both draw their unit colour in the composite view) */
  ungrouped: Array<[number, number]>
} {
  const units: Array<[number, number]> = []
  const groups: Array<[number, number]> = []
  const ungrouped: Array<[number, number]> = []
  const groupUnit = new Set<string>()
  for (const [i, j] of recordPairs) {
    const a = records[i]!
    const b = records[j]!
    if (a.unit === b.unit) continue
    units.push([a.unit, b.unit])
    if (a.group !== undefined && b.group !== undefined) groups.push([a.group, b.group])
    else if (a.group !== undefined) groupUnit.add(`${a.group},${b.unit}`)
    else if (b.group !== undefined) groupUnit.add(`${b.group},${a.unit}`)
    else ungrouped.push([a.unit, b.unit])
  }
  return {
    units: edgesOf(units),
    groups: edgesOf(groups),
    ungrouped: edgesOf(ungrouped),
    groupUnit: [...groupUnit].map((s) => s.split(',').map(Number) as [number, number]).sort((x, y) => x[0] - y[0] || x[1] - y[1]),
  }
}

/**
 * Greedy DSatur colouring of nodes 0..n-1 with `k` colours. `fixed[i]` lists colours node i must
 * also avoid (neighbours outside the graph whose colours are already set). Deterministic.
 */
export function colourGraph(n: number, edges: ReadonlyArray<readonly [number, number]>, k: number, fixed: ReadonlyArray<readonly number[]> = []): number[] {
  if (k < 1) throw new Error('colourGraph: need at least one colour')
  const adj: number[][] = Array.from({ length: n }, () => [])
  for (const [a, b] of edges) {
    adj[a]!.push(b)
    adj[b]!.push(a)
  }
  const colour = new Array<number>(n).fill(-1)
  // used[i][c]: neighbours of i (coloured, or fixed) holding colour c
  const used = Array.from({ length: n }, (_, i) => {
    const counts = new Array<number>(k).fill(0)
    for (const c of fixed[i] ?? []) if (c >= 0 && c < k) counts[c]!++
    return counts
  })
  const saturation = (i: number): number => used[i]!.reduce((s, c) => s + (c > 0 ? 1 : 0), 0)
  for (let step = 0; step < n; step++) {
    let pick = -1
    let pickSat = -1
    for (let i = 0; i < n; i++) {
      if (colour[i] !== -1) continue
      const sat = saturation(i)
      if (sat > pickSat || (sat === pickSat && adj[i]!.length > adj[pick]!.length)) {
        pick = i
        pickSat = sat
      }
    }
    const counts = used[pick]!
    let best = 0
    for (let c = 1; c < k; c++) if (counts[c]! < counts[best]!) best = c
    colour[pick] = best
    for (const nb of adj[pick]!) used[nb]![best]!++
  }
  return colour
}

/** Equal-colour neighbours in the composite view, where a grouped record draws its group's colour
 *  and an ungrouped one its unit's: group-group, group-unit and ungrouped unit-unit borders. */
export function compositeCollisions(
  graphs: Pick<ReturnType<typeof adjacencyGraphs>, 'groups' | 'groupUnit' | 'ungrouped'>,
  unitColour: (unit: number) => number,
  groupColour: (group: number) => number,
): number {
  return (
    collisions(graphs.groups, groupColour) +
    graphs.groupUnit.filter(([g, u]) => groupColour(g) === unitColour(u)).length +
    collisions(graphs.ungrouped, unitColour)
  )
}

/** Edges whose two ends share a colour. */
export const collisions = (edges: ReadonlyArray<readonly [number, number]>, colourOf: (node: number) => number): number =>
  edges.reduce((s, [a, b]) => s + (colourOf(a) === colourOf(b) ? 1 : 0), 0)
