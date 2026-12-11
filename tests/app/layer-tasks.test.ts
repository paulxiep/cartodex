import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FeatureCollection } from 'geojson'
import { baseTasks, settleTasks } from '../../src/app/layer-tasks'
import type { GeometrySource, Task } from '../../src/app/layer-tasks'

const fc = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] })
const ok = (credit: string): GeometrySource => ({ credit, load: () => Promise.resolve(fc()) })
const failing = (credit: string): GeometrySource => ({ credit, load: () => Promise.reject(new Error(`${credit} down`)) })

const LAND = 'credit: land source'
const UNITS = 'credit: geography units'

// A task that draws one layer and earns `credits`.
const drawing = (id: string, order: number, credits: string[]): Task => ({
  keys: [id],
  credits,
  order,
  run: () => Promise.resolve([{ id, primitive: 'surface', features: fc(), style: {} }]),
})

test('land fails: the borders still draw, credited by the units only', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const r = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: failing(LAND), units: ok(UNITS) }))
  assert.deepEqual(r.layers.map((l) => l.id), ['base-borders'])
  assert.deepEqual(r.credits, [UNITS])
  assert.deepEqual([...r.failed], ['base'])
})

test('units fail: the land still draws, credited by the land source only', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const r = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: failing(UNITS) }))
  assert.deepEqual(r.layers.map((l) => l.id), ['base-land'])
  assert.deepEqual(r.credits, [LAND])
  assert.deepEqual([...r.failed], ['base'])
})

test('both succeed: land then borders, both credited', async () => {
  const r = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: ok(UNITS) }))
  assert.deepEqual(r.layers.map((l) => l.id), ['base-land', 'base-borders'])
  assert.deepEqual(r.layers[0]!.style, { fill: '#2b3644', stroke: 'none', dissolve: true })
  assert.deepEqual(r.layers[1]!.style, { fill: 'none', stroke: 'rgba(165,185,210,0.5)', strokeWidth: 0.5 })
  assert.deepEqual(r.credits, [LAND, UNITS])
  assert.equal(r.failed.size, 0)
})

test('borders-only: no land is loaded, drawn or credited', async () => {
  let landLoads = 0
  const land: GeometrySource = { credit: LAND, load: () => (landLoads++, Promise.resolve(fc())) }
  const r = await settleTasks(baseTasks({ bordersOnly: true, order: 0, land, units: ok(UNITS) }))
  assert.equal(landLoads, 0)
  assert.deepEqual(r.layers.map((l) => l.id), ['base-borders'])
  assert.deepEqual(r.layers[0]!.style, { fill: 'none', stroke: 'rgba(15,22,32,0.6)', strokeWidth: 0.5 })
  assert.deepEqual(r.credits, [UNITS])
})

test('credits follow binding order, not draw order, and are deduplicated', async () => {
  // The surface draws first and is bound first; the base is bound second.
  const surfaceFirst = await settleTasks([
    drawing('surface', 0, ['credit: surface']),
    ...baseTasks({ bordersOnly: false, order: 1, land: ok(LAND), units: ok(UNITS) }),
  ])
  assert.deepEqual(surfaceFirst.credits, ['credit: surface', LAND, UNITS])

  // Bound the other way round: the surface still draws first, but the base is credited first.
  const baseFirst = await settleTasks([
    drawing('surface', 1, ['credit: surface']),
    ...baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: ok(LAND) }),
  ])
  assert.deepEqual(baseFirst.layers.map((l) => l.id), ['surface', 'base-land', 'base-borders'])
  assert.deepEqual(baseFirst.credits, [LAND, 'credit: surface'])
})

test('a task that fails or draws nothing earns no credit', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const r = await settleTasks([
    { keys: ['a'], credits: ['credit: a'], order: 0, run: () => Promise.reject(new Error('down')) },
    { keys: ['b'], credits: ['credit: b'], order: 1, run: () => Promise.resolve([]) },
    drawing('c', 2, ['credit: c']),
  ])
  assert.deepEqual(r.credits, ['credit: c'])
  assert.deepEqual([...r.failed], ['a'])
})
