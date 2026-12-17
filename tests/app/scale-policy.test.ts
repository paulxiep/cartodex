import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scaleOverrideFor, scaleSpecFor } from '../../src/app/scale-policy'
import { DATASETS, POLITY_PALETTE } from '../../src/app/catalog'
import type { Dataset } from '../../src/app/catalog'
import type { CategoricalClass } from '../../src/engine/model'

const base = {
  label: 'x',
  domain: 'environment',
  source: { mode: 'baked', snapshot: 'x.json' },
  provider: 'p',
  license: 'l',
  attribution: 'a',
} as const

const CLASSES: readonly CategoricalClass[] = [
  { value: 1, label: 'One', color: '#111111' },
  { value: 7, label: 'Seven', color: '#777777' },
]

const categorical: Dataset = { ...base, id: 'koppen-like', kind: 'surface', defaultScale: 'categorical', classes: CLASSES }
const logged: Dataset = { ...base, id: 'gdp-like', kind: 'region', defaultScale: 'log', defaultRamp: 'YlGnBu' }
const plain: Dataset = { ...base, id: 'plain', kind: 'region' }
const banded: Dataset = {
  ...base,
  id: 'relief-like',
  kind: 'surface',
  defaultScale: 'threshold',
  defaultThresholds: [0, 10],
  defaultDiverging: { below: 'Blues', above: 'Greens' },
}

const ORDERED = ['linear', 'log', 'quantile', 'threshold', 'sqrt']

test('categorical dataset ignores every override, ordered or not', () => {
  for (const raw of [...ORDERED, 'categorical', 'banana', '', undefined]) {
    assert.equal(scaleOverrideFor(categorical, raw), undefined, String(raw))
    assert.deepEqual(scaleSpecFor(categorical, 'linear', raw), { type: 'categorical', classes: CLASSES }, String(raw))
  }
})

test('ordered dataset: categorical and unknown suffixes are dropped', () => {
  for (const raw of ['categorical', 'banana', '', 'constructor', '__proto__', undefined]) {
    assert.equal(scaleOverrideFor(logged, raw), undefined, String(raw))
    assert.equal((scaleSpecFor(logged, 'linear', raw) as { type: string }).type, 'log', String(raw))
  }
})

test('ordered dataset: a valid ordered override is kept', () => {
  for (const raw of ORDERED) assert.equal(scaleOverrideFor(logged, raw), raw)
  assert.equal((scaleSpecFor(logged, 'linear', 'quantile') as { type: string }).type, 'quantile')
})

test('ordered datasets produce today\'s spec', () => {
  assert.deepEqual(scaleSpecFor(logged, 'linear'), { type: 'log', ramp: 'YlGnBu', thresholds: undefined, diverging: undefined })
  assert.deepEqual(scaleSpecFor(banded, 'linear'), {
    type: 'threshold',
    ramp: undefined,
    thresholds: [0, 10],
    diverging: { below: 'Blues', above: 'Greens' },
  })
  // no dataset default: the channel default applies; an override still wins over both
  assert.equal((scaleSpecFor(plain, 'sqrt') as { type: string }).type, 'sqrt')
  assert.equal((scaleSpecFor(plain, 'sqrt', 'linear') as { type: string }).type, 'linear')
})

test('identity dataset (the real polity row) ignores every override and draws its palette', () => {
  const polity = DATASETS['polity']!
  for (const raw of [...ORDERED, 'identity', 'categorical', 'banana', '', undefined]) {
    assert.equal(scaleOverrideFor(polity, raw), undefined, String(raw))
    assert.deepEqual(scaleSpecFor(polity, 'linear', raw), { type: 'identity', palette: POLITY_PALETTE }, String(raw))
  }
})
