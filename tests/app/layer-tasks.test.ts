import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FeatureCollection } from 'geojson'
import { OUTLINE_STYLE, baseTasks, outlineTask, settleTasks, sharedUnits } from '../../src/app/layer-tasks'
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

test('drawn: the geographies whose units a task drew', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const units = (load: () => Promise<FeatureCollection>): GeometrySource => ({ credit: UNITS, load, geo: 'polities' })
  const drawnBy = async (u: GeometrySource): Promise<string[]> =>
    [...(await settleTasks(baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: u }))).drawn]
  assert.deepEqual(await drawnBy(units(() => Promise.resolve(fc()))), ['polities'])
  assert.deepEqual(await drawnBy(units(() => Promise.resolve(empty()))), [])
  assert.deepEqual(await drawnBy(units(() => Promise.reject(new Error('down')))), [])
  const choropleth = await settleTasks([{ ...drawing('region', 0, [UNITS]), draws: 'modern' }])
  assert.deepEqual([...choropleth.drawn], ['modern'])
})

const OUTLINE = 'credit: outline geography'

test('outline: stroke-only casing and core, keyed outline, credited only when it drew', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const ok1 = await settleTasks([
    ...baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: { ...ok(UNITS), geo: 'modern' } }),
    outlineTask({ order: 1, units: { credit: OUTLINE, load: () => Promise.resolve(fc()), geo: 'polities' } }),
  ])
  assert.deepEqual(ok1.layers.map((l) => l.id), ['base-land', 'base-borders', 'outline-casing', 'outline'])
  for (const l of ok1.layers.slice(2)) {
    assert.equal(l.primitive, 'base')
    assert.equal(l.style.fill, 'none')
  }
  assert.deepEqual(ok1.layers[3]!.style, OUTLINE_STYLE.core)
  assert.notEqual(OUTLINE_STYLE.core.stroke, ok1.layers[1]!.style.stroke) // distinct from the base borders
  // Outlines stroke rings as lines and pass the pointer through; land and borders keep hit testing
  // (the land fill masks a surface's hover beneath it).
  for (const l of ok1.layers.slice(2)) {
    assert.equal(l.style.rings, 'lines')
    assert.equal(l.style.passThrough, true)
  }
  for (const l of ok1.layers.slice(0, 2)) assert.equal(l.style.passThrough, undefined)
  assert.deepEqual(ok1.credits, [LAND, UNITS, OUTLINE])
  assert.deepEqual([...ok1.drawn].sort(), ['modern', 'polities'])

  // A failed outline flags only itself; land and borders still draw and are credited.
  const failed = await settleTasks([
    ...baseTasks({ bordersOnly: false, order: 0, land: ok(LAND), units: { ...ok(UNITS), geo: 'modern' } }),
    outlineTask({ order: 1, units: { credit: OUTLINE, load: () => Promise.reject(new Error('chunk 503')), geo: 'polities' } }),
  ])
  assert.deepEqual([...failed.failed], ['outline'])
  assert.deepEqual(failed.layers.map((l) => l.id), ['base-land', 'base-borders'])
  assert.deepEqual(failed.credits, [LAND, UNITS])
  assert.deepEqual([...failed.drawn], ['modern'])

  // No units at the year: nothing drawn, nothing credited, nothing failed.
  const gap = await settleTasks([outlineTask({ order: 0, units: { credit: OUTLINE, load: () => Promise.resolve(empty()), geo: 'polities' } })])
  assert.deepEqual([gap.layers, gap.credits, [...gap.failed], [...gap.drawn]], [[], [], [], []])
})

test('outline with the base off: the outline still draws on its own', async () => {
  const r = await settleTasks([outlineTask({ order: 0, units: { credit: OUTLINE, load: () => Promise.resolve(fc()), geo: 'modern' } })])
  assert.deepEqual(r.layers.map((l) => l.id), ['outline-casing', 'outline'])
  assert.deepEqual(r.credits, [OUTLINE])
})
