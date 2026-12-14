import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acceptsBinding, bindable, usableFirst } from '../../src/app/binding-policy'
import { DATASETS, DATASET_LIST, DOMAIN_ORDER } from '../../src/app/catalog'
import type { Dataset } from '../../src/app/catalog'
import type { GeographyId } from '../../src/app/geographies'
import { CHANNELS } from '../../src/engine/channels'

const base = {
  label: 'x',
  domain: 'demographics',
  source: { mode: 'baked', snapshot: 'x.json' },
  provider: 'p',
  license: 'l',
  attribution: 'a',
} as const

// Another geography's unit namespace.
const OTHER: GeographyId = 'polities'

const ordered: Dataset = { ...base, id: 'ordered', kind: 'region', defaultScale: 'log' }
const plain: Dataset = { ...base, id: 'plain', kind: 'region' }
const explicitModern: Dataset = { ...base, id: 'explicit', kind: 'region', units: 'modern' }
const otherUnits: Dataset = { ...base, id: 'other', kind: 'region', units: OTHER }
const nominal: Dataset = {
  ...base,
  id: 'nominal',
  kind: 'region',
  defaultScale: 'categorical',
  classes: [{ value: 1, label: 'One', color: '#111111' }],
}
const point: Dataset = { ...base, id: 'point', kind: 'point' }
const surface: Dataset = { ...base, id: 'surface', kind: 'surface', defaultScale: 'categorical', classes: [] }

const REGION_CHANNELS = [CHANNELS.choropleth, CHANNELS.area, CHANNELS.bubble]

test('the dataset kind must be the kind the channel binds', () => {
  assert.equal(bindable(CHANNELS.marker, point, 'modern'), true)
  assert.equal(bindable(CHANNELS.marker, ordered, 'modern'), false)
  for (const ch of REGION_CHANNELS) assert.equal(bindable(ch, point, 'modern'), false, ch.id)
  assert.equal(bindable(CHANNELS.surface, ordered, 'modern'), false)
})

test('a region dataset binds only on its own geography', () => {
  for (const ch of REGION_CHANNELS) {
    assert.equal(bindable(ch, otherUnits, 'modern'), false, `${ch.id}: other units on modern`)
    assert.equal(bindable(ch, otherUnits, OTHER), true, `${ch.id}: other units on other`)
    assert.equal(bindable(ch, plain, OTHER), false, `${ch.id}: modern units on other`)
    assert.equal(bindable(ch, explicitModern, 'modern'), true, `${ch.id}: explicit modern`)
  }
})

test('a region dataset with no units is keyed to modern', () => {
  for (const ch of REGION_CHANNELS) assert.equal(bindable(ch, plain, 'modern'), true, ch.id)
})

test('a nominal dataset binds colour channels only', () => {
  assert.equal(bindable(CHANNELS.choropleth, nominal, 'modern'), true)
  assert.equal(bindable(CHANNELS.area, nominal, 'modern'), false)
  assert.equal(bindable(CHANNELS.bubble, nominal, 'modern'), false)
  assert.equal(bindable(CHANNELS.surface, surface, 'modern'), true)
})

test('an ordered region dataset binds every region channel', () => {
  for (const ch of REGION_CHANNELS) assert.equal(bindable(ch, ordered, 'modern'), true, ch.id)
})

test('the structural base channel binds no dataset', () => {
  for (const ds of [ordered, plain, nominal, point, surface]) assert.equal(bindable(CHANNELS.base, ds, 'modern'), false, ds.id)
})

test('the real polity row: choropleth on polities only, never a size channel', () => {
  const polity = DATASETS['polity']!
  const gdp = DATASETS['gdp-per-capita']!
  assert.equal(bindable(CHANNELS.choropleth, polity, 'polities'), true)
  assert.equal(bindable(CHANNELS.area, polity, 'polities'), false)
  assert.equal(bindable(CHANNELS.bubble, polity, 'polities'), false)
  for (const ch of REGION_CHANNELS) {
    assert.equal(bindable(ch, polity, 'modern'), false, `${ch.id}: polity on modern`)
    assert.equal(bindable(ch, gdp, 'polities'), false, `${ch.id}: ISO data on polities`)
  }
})

// The order the composer lists a region channel's dataset groups in: by domain, as the catalog has
// them, with the groups the geography can bind first.
const regionGroups = (channel: 'choropleth' | 'area' | 'bubble', geo: GeographyId): string[] => {
  const groups = DOMAIN_ORDER.map((domain) => ({ domain, datasets: DATASET_LIST.filter((d) => d.kind === 'region' && d.domain === domain) })).filter((g) => g.datasets.length > 0)
  return usableFirst(groups, (g) => g.datasets.some((d) => acceptsBinding(channel, d.id, geo))).map((g) => g.domain)
}

test('usableFirst is a stable partition', () => {
  assert.deepEqual(usableFirst([1, 2, 3, 4, 5], (n) => n % 2 === 0), [2, 4, 1, 3, 5])
  assert.deepEqual(usableFirst(['a', 'b'], () => true), ['a', 'b'])
  assert.deepEqual(usableFirst(['a', 'b'], () => false), ['a', 'b'])
})

test('a region channel lists the active geography’s dataset groups first', () => {
  const catalogOrder = regionGroups('choropleth', 'modern')
  // Modern: the catalog's own order (history, the polity datasets, is last and unusable).
  assert.equal(catalogOrder.at(-1), 'history')
  assert.deepEqual(catalogOrder, DOMAIN_ORDER.filter((d) => catalogOrder.includes(d)))
  // Polities: history moves to the top; the modern groups follow in the same order as before.
  for (const channel of ['choropleth', 'area', 'bubble'] as const) {
    assert.deepEqual(regionGroups(channel, 'polities'), ['history', ...catalogOrder.filter((d) => d !== 'history')], channel)
    assert.deepEqual(regionGroups(channel, 'modern'), catalogOrder, channel)
  }
})
