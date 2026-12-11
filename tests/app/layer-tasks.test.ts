import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FeatureCollection } from 'geojson'
import { baseTasks, settleTasks, sharedUnits } from '../../src/app/layer-tasks'
import type { GeometrySource, Task } from '../../src/app/layer-tasks'

// One feature: geometry sources the base draws are non-empty (an empty unit set draws no borders).
const fc = (): FeatureCollection => ({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', id: 'u', geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} }],
})
const empty = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] })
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

test('no units at the year (a real gap): land draws, no borders, no units credit, nothing failed', async () => {
  const r = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: { credit: UNITS, load: () => Promise.resolve(empty()) } }))
  assert.deepEqual(r.layers.map((l) => l.id), ['base-land'])
  assert.deepEqual(r.credits, [LAND])
  assert.equal(r.failed.size, 0)
})

test('shared units: one request for every dependant of a build', async () => {
  let loads = 0
  const units = sharedUnits(() => (loads++, Promise.resolve(fc())))
  const r = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: { credit: UNITS, load: units } }))
  await units()
  await units()
  assert.equal(loads, 1)
  assert.deepEqual(r.credits, [LAND, UNITS])
})

test('blocked units (the year axis failed): nothing is requested, dependants fail, land still draws', async (t) => {
  t.mock.method(console, 'warn', () => {})
  let loads = 0
  const units = sharedUnits(() => (loads++, Promise.resolve(fc())), new Error('year axis of polities unavailable'))
  const r = await settleTasks([
    ...baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: { credit: UNITS, load: units } }),
    { keys: ['choropleth:polity'], credits: [UNITS], order: 1, run: async () => (await units(), []) },
    drawing('marker', 2, ['credit: markers']),
  ])
  assert.equal(loads, 0)
  assert.deepEqual(r.layers.map((l) => l.id), ['base-land', 'marker'])
  assert.deepEqual(r.credits, [LAND, 'credit: markers'])
  assert.deepEqual([...r.failed].sort(), ['base', 'choropleth:polity'])
  await assert.rejects(units(), /year axis/)
})

test('unitsDrawn: true only when a task drawing the units drew', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const drawn = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: ok(UNITS) }))
  assert.equal(drawn.unitsDrawn, true)
  const gap = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: { credit: UNITS, load: () => Promise.resolve(empty()) } }))
  assert.equal(gap.unitsDrawn, false)
  const failed = await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: failing(UNITS) }))
  assert.equal(failed.unitsDrawn, false)
  const choropleth = await settleTasks([{ ...drawing('region', 0, [UNITS]), units: true }])
  assert.equal(choropleth.unitsDrawn, true)
})
