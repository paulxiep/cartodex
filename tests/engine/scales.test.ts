// Scale resolver tests (Node's built-in runner via tsx). The categorical branch is checked against
// a small fixture class table; the ordered kinds are pinned to the exact outputs the resolver
// produced before the categorical branch and `label` were added, so any drift in domain, breaks,
// clamp flags, or colour fails here.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolveColorScale } from '../../src/engine/lib/scales'
import type { OrderedScale, ResolvedScale } from '../../src/engine/lib/scales'
import { isNominalScale } from '../../src/engine/model'
import type { CategoricalClass, OrderedScaleSpec } from '../../src/engine/model'

// Declared deliberately out of code order: the legend follows the code book, not the codes.
const CLASSES: readonly CategoricalClass[] = [
  { value: 3, label: 'Desert', color: '#f5a500' },
  { value: 1, label: 'Rainforest', color: '#0000ff' },
  { value: 4, label: 'Steppe', color: '#ffdc64' },
  { value: 2, label: 'Monsoon', color: '#0078ff' },
]

function categorical(values: number[]) {
  const s = resolveColorScale(values, { type: 'categorical', classes: CLASSES })
  assert.equal(s.kind, 'categorical')
  if (s.kind !== 'categorical') throw new Error('unreachable')
  return s
}

describe('resolveColorScale: categorical', () => {
  it('looks up colour and label by class code', () => {
    const s = categorical([1, 2, 3, 4])
    assert.equal(s.color(1), '#0000ff')
    assert.equal(s.label(1), 'Rainforest')
    assert.equal(s.color(3), '#f5a500')
    assert.equal(s.label(3), 'Desert')
  })

  it('lists present classes in declared order, whatever the value order', () => {
    const s = categorical([2, 2, 1, 3, 1, NaN])
    assert.deepEqual(
      s.classes.map((c) => c.value),
      [3, 1, 2],
    )
    assert.deepEqual(s.classes[0], CLASSES[0])
  })

  it('resolves an undeclared code or a non-finite value to undefined colour and label', () => {
    const s = categorical([1, 9])
    assert.equal(s.color(9), undefined)
    assert.equal(s.label(9), undefined)
    assert.equal(s.color(NaN), undefined)
    assert.equal(s.label(Infinity), undefined)
    assert.deepEqual(
      s.classes.map((c) => c.value),
      [1],
    )
  })

  it('stays categorical with no classes on empty input', () => {
    const s = categorical([])
    assert.deepEqual(s.classes, [])
    assert.equal(s.color(1), '#0000ff') // the class table still answers lookups
  })
})

// ---- Ordered kinds: regression pins -------------------------------------------------------------

function ordered(values: number[], spec: OrderedScaleSpec): OrderedScale {
  const s: ResolvedScale = resolveColorScale(values, spec)
  if (s.kind === 'categorical' || s.kind === 'identity') throw new Error('expected an ordered scale')
  return s
}

/** The metadata fields (everything but the functions), for an exact deep comparison. */
function meta(s: OrderedScale) {
  const { color: _color, label: _label, ...rest } = s
  void _color
  void _label
  return rest
}

function assertColors(s: OrderedScale, expected: [number, string | undefined][]) {
  for (const [v, c] of expected) assert.equal(s.color(v), c, `color(${v})`)
}

const SEQ = [-50, ...Array.from({ length: 20 }, (_, i) => i + 1), 500]

describe('resolveColorScale: ordered kinds unchanged', () => {
  it('sequential (robust linear, default ramp)', () => {
    const s = ordered(SEQ, { type: 'linear' })
    assert.deepEqual(meta(s), {
      kind: 'sequential',
      domain: [-28.580000000000002, 298.3999999999992],
      extent: [-50, 500],
      clampedLow: true,
      clampedHigh: true,
    })
    assertColors(s, [
      [-50, 'rgb(255, 255, 217)'],
      [1, 'rgb(241, 249, 191)'],
      [5, 'rgb(238, 249, 188)'],
      [10.5, 'rgb(235, 247, 185)'],
      [15, 'rgb(232, 246, 183)'],
      [20, 'rgb(228, 244, 181)'],
      [500, 'rgb(8, 29, 88)'],
      [NaN, undefined],
    ])
  })

  it('sequential (raw extent, custom stop-list ramp)', () => {
    const s = ordered(SEQ, { type: 'linear', robust: false, ramp: ['#000000', '#ffffff'] })
    assert.deepEqual(meta(s), {
      kind: 'sequential',
      domain: [-50, 500],
      extent: [-50, 500],
      clampedLow: false,
      clampedHigh: false,
    })
    assertColors(s, [
      [-50, 'rgb(0, 0, 0)'],
      [0, 'rgb(23, 23, 23)'],
      [225, 'rgb(128, 128, 128)'],
      [500, 'rgb(255, 255, 255)'],
    ])
  })

  it('log', () => {
    const s = ordered([0, -1, 1, 10, 100, 1000, 10000, NaN], { type: 'log', ramp: 'Viridis' })
    assert.deepEqual(meta(s), {
      kind: 'sequential',
      domain: [1, 10000],
      extent: [1, 10000],
      clampedLow: false,
      clampedHigh: false,
    })
    assertColors(s, [
      [0, undefined],
      [-1, undefined],
      [1, '#440154'],
      [10, '#3b518b'],
      [100, '#21908d'],
      [10000, '#fde725'],
      [1e6, '#fde725'],
      [NaN, undefined],
    ])
  })

  it('quantile', () => {
    const s = ordered(
      Array.from({ length: 20 }, (_, i) => i + 1),
      { type: 'quantile', ramp: 'Reds' },
    )
    assert.deepEqual(meta(s), {
      kind: 'quantile',
      domain: [1, 20],
      extent: [1, 20],
      breaks: [
        3.714285714285714, 6.428571428571428, 9.142857142857142, 11.857142857142856, 14.571428571428571,
        17.285714285714285,
      ],
      clampedLow: false,
      clampedHigh: false,
    })
    assertColors(s, [
      [1, 'rgb(255, 245, 240)'],
      [3, 'rgb(255, 245, 240)'],
      [7, 'rgb(252, 160, 130)'],
      [10, 'rgb(249, 105, 76)'],
      [14, 'rgb(226, 48, 40)'],
      [17, 'rgb(176, 18, 24)'],
      [20, 'rgb(103, 0, 13)'],
      [100, 'rgb(103, 0, 13)'],
      [NaN, undefined],
    ])
  })

  it('threshold (explicit breaks)', () => {
    const s = ordered([-5, 5, 50, 500], { type: 'threshold', thresholds: [0, 10, 100], ramp: 'YlGnBu' })
    assert.deepEqual(meta(s), {
      kind: 'threshold',
      domain: [0, 100],
      extent: [-5, 500],
      breaks: [0, 10, 100],
      clampedLow: true,
      clampedHigh: true,
    })
    assertColors(s, [
      [-5, 'rgb(255, 255, 217)'],
      [0, 'rgb(151, 215, 185)'],
      [5, 'rgb(151, 215, 185)'],
      [10, 'rgb(33, 127, 183)'],
      [50, 'rgb(33, 127, 183)'],
      [100, 'rgb(8, 29, 88)'],
      [500, 'rgb(8, 29, 88)'],
      [NaN, undefined],
    ])
  })

  it('diverging linear', () => {
    const s = ordered([-30, -10, 0, 5, 20, 100], {
      type: 'linear',
      robust: false,
      diverging: { pivot: 0, below: ['#08306b', '#f7f7f7'], above: ['#f7f7f7', '#67000d'] },
    })
    assert.deepEqual(meta(s), {
      kind: 'diverging',
      domain: [-100, 100],
      extent: [-30, 100],
      pivot: 0,
      clampedLow: false,
      clampedHigh: false,
    })
    assertColors(s, [
      [-100, 'rgb(8, 48, 107)'],
      [-30, 'rgb(175, 187, 205)'],
      [-10, 'rgb(223, 227, 233)'],
      [0, 'rgb(247, 247, 247)'],
      [5, 'rgb(240, 235, 235)'],
      [50, 'rgb(175, 124, 130)'],
      [100, 'rgb(103, 0, 13)'],
      [200, 'rgb(103, 0, 13)'],
      [NaN, undefined],
    ])
  })

  it('diverging threshold', () => {
    const s = ordered([-500, -50, -5, 5, 50, 500], {
      type: 'threshold',
      thresholds: [-100, -10, 0, 10, 100],
      diverging: { pivot: 0, below: 'Blues', above: 'Reds' },
    })
    assert.deepEqual(meta(s), {
      kind: 'threshold',
      domain: [-100, 100],
      extent: [-500, 500],
      pivot: 0,
      breaks: [-100, -10, 0, 10, 100],
      clampedLow: true,
      clampedHigh: true,
    })
    assertColors(s, [
      [-500, 'rgb(247, 251, 255)'],
      [-50, 'rgb(109, 174, 213)'],
      [-5, 'rgb(8, 48, 107)'],
      [0, 'rgb(255, 245, 240)'],
      [5, 'rgb(255, 245, 240)'],
      [50, 'rgb(249, 105, 76)'],
      [500, 'rgb(103, 0, 13)'],
      [NaN, undefined],
    ])
  })

  it('labels every ordered kind as a locale-formatted number', () => {
    const s = ordered(SEQ, { type: 'linear' })
    assert.equal(s.label(1234.5), (1234.5).toLocaleString())
    assert.equal(s.label(NaN), undefined)
    const empty = ordered([], { type: 'linear' })
    assert.equal(empty.label(7), (7).toLocaleString())
  })
})

describe('resolveColorScale: identity', () => {
  const PALETTE = ['#111111', '#222222', '#333333']
  function identity(values: number[], palette: readonly string[] = PALETTE) {
    const s = resolveColorScale(values, { type: 'identity', palette })
    assert.equal(s.kind, 'identity')
    return s
  }

  it('resolves index 0 and the last palette entry', () => {
    const s = identity([0, 2])
    assert.equal(s.color(0), '#111111')
    assert.equal(s.color(2), '#333333')
  })

  it('gives undefined for negative, fractional, non-finite and out-of-range indexes', () => {
    const s = identity([])
    for (const v of [-1, 0.5, NaN, Infinity, -Infinity, PALETTE.length]) assert.equal(s.color(v), undefined)
  })

  it('gives undefined for everything with an empty palette', () => {
    const s = identity([0, 1], [])
    for (const v of [0, 1, -1, NaN]) assert.equal(s.color(v), undefined)
  })

  it('stays kind identity with no values', () => {
    assert.equal(resolveColorScale([], { type: 'identity', palette: PALETTE }).kind, 'identity')
  })

  it('never labels', () => {
    const s = identity([0, 1])
    for (const v of [0, 1, 2, -1, NaN]) assert.equal(s.label(v), undefined)
  })

  it('is a nominal scale type', () => {
    assert.equal(isNominalScale('identity'), true)
  })
})
