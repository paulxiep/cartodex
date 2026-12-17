// The composer's edits of the requested state, and its invariant: the map that lands is exactly
// the map its emitted hash reproduces, including edits made while a temporal geography's index is
// still loading.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acceptsBinding } from '../../src/app/binding-policy'
import { normalizeState, parseHash } from '../../src/app/hash'
import { DATASETS } from '../../src/app/catalog'
import { landedState, withBase, withGeography, withLabels, withMulti, withOutline, withSingle } from '../../src/app/state-edits'
import { toHash, yearGeography } from '../../src/app/state'
import type { State } from '../../src/app/state'
import type { YearAxis } from '../../src/app/year-axis'

const F: State = { view: 'equirectangular', geo: 'modern', bindings: [{ channel: 'base', dataset: 'land' }], month: 1 }
const AXIS: YearAxis = { range: [-3400, 2024], changes: [-3400, -1, 1, 1305, 2014] }

// What a reopened hash draws, compared as a map: bindings as a set (the parser walks the channel
// registry, the state keeps insertion order); the month only when a monthly layer is bound.
function sameMap(a: State, b: State): void {
  const set = (s: State): string[] => s.bindings.map((x) => `${x.channel}|${x.dataset}|${x.scale ?? ''}`).sort()
  assert.equal(a.view, b.view)
  assert.equal(a.geo, b.geo)
  assert.equal(a.year, b.year)
  assert.equal(a.outline, b.outline)
  assert.equal(a.labels, b.labels)
  assert.deepEqual(set(a), set(b))
  if (a.bindings.some((x) => DATASETS[x.dataset]?.temporal)) assert.equal(a.month, b.month)
}
const reopened = (landed: State): State => normalizeState(parseHash(toHash(landed), F))

const deferred = <T>(): { promise: Promise<T>; resolve: (v: T) => void } => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

test('selecting modern data while the historical index loads is refused, and the landed map round-trips', async () => {
  // A GDP map on modern countries; the user switches to polities.
  let requested: State = { ...F, bindings: [...F.bindings, { channel: 'choropleth', dataset: 'gdp-per-capita' }] }
  requested = withGeography(requested, 'polities')
  assert.deepEqual(requested.bindings, [{ channel: 'base', dataset: 'land' }])
  // The apply for that request waits on the index (delayed)...
  const index = deferred<YearAxis>()
  const apply = (async (target: State) => landedState(target, await index.promise))(requested)
  // ...and meanwhile the user picks GDP again: refused, because the REQUESTED geography is polities.
  const refused = withSingle(requested, 'choropleth', 'gdp-per-capita')
  assert.equal(refused, requested)
  // The polity colouring is accepted; that newer request is the one that lands.
  requested = withSingle(refused, 'choropleth', 'polity')
  index.resolve(AXIS)
  await apply // the superseded apply
  const landed = landedState(requested, await index.promise)
  assert.equal(landed.year, 2024)
  sameMap(landed, reopened(landed))
  assert.equal(toHash(landed), '#view=equirectangular&base=land&choropleth=polity&geo=polities&year=2024')
})

test('every edit keeps the requested state eligible, so each landed map reopens as itself', () => {
  const steps: Array<(s: State) => State> = [
    (s) => withSingle(s, 'choropleth', 'gdp-per-capita'),
    (s) => withSingle(s, 'bubble', 'population'),
    (s) => withMulti(s, 'marker', 'ports', true), // a taxonomy cascade
    (s) => withGeography(s, 'polities'),
    (s) => withSingle(s, 'choropleth', 'gdp-per-capita'), // refused
    (s) => withSingle(s, 'bubble', 'polity'), // refused: nominal on a size channel
    (s) => withSingle(s, 'area', 'population'), // refused: modern units
    (s) => withSingle(s, 'choropleth', 'polity'),
    (s) => withMulti(s, 'marker', 'gdp-per-capita', true), // refused: wrong kind
    (s) => withBase(s, false),
    (s) => withGeography(s, 'modern'),
    (s) => withBase(s, true),
    (s) => withMulti(s, 'marker', 'ports-tanker', false),
  ]
  let s = F
  for (const [i, step] of steps.entries()) {
    s = step(s)
    for (const b of s.bindings) assert.ok(acceptsBinding(b.channel, b.dataset, s.geo), `step ${i}: ${b.channel}=${b.dataset} on ${s.geo}`)
    const landed = landedState(s, s.geo === 'polities' ? AXIS : undefined)
    sameMap(landed, reopened(landed))
  }
})

test('a refused edit returns the very same state (nothing is requested)', () => {
  const hist = withGeography(F, 'polities')
  assert.equal(withSingle(hist, 'choropleth', 'gdp-per-capita'), hist)
  assert.equal(withSingle(hist, 'choropleth', 'no-such-dataset'), hist)
  assert.equal(withMulti(hist, 'marker', 'gdp-per-capita', true), hist)
  assert.equal(withGeography(hist, 'polities'), hist)
  assert.notEqual(withSingle(hist, 'choropleth', null), hist)
})

test('the landed year resolves on the axis; without one the requested year is kept', () => {
  const s: State = { ...withGeography(F, 'polities'), year: 99999 }
  assert.equal(landedState(s, AXIS).year, 2024)
  assert.equal(landedState({ ...s, year: 0 }, AXIS).year, -1)
  assert.equal(landedState(s, undefined), s)
  const same: State = { ...s, year: 1305 }
  assert.equal(landedState(same, AXIS), same)
})

test('outline edits: refused on the active geography, cleared by a switch onto it', () => {
  const withPolities = withOutline(F, 'polities')
  assert.equal(withPolities.outline, 'polities')
  assert.equal(withOutline(F, 'modern'), F) // the active geography: refused
  assert.equal(withOutline(withPolities, 'polities'), withPolities) // unchanged: same state
  assert.equal('outline' in withOutline(withPolities, undefined), false)
  const switched = withGeography(withPolities, 'polities') // the outline would duplicate the units
  assert.deepEqual([switched.geo, switched.outline], ['polities', undefined])
  const back = withOutline(switched, 'modern')
  assert.deepEqual([back.geo, back.outline], ['polities', 'modern'])
})

test('every outline combination lands as the map its hash reopens', () => {
  const bindingSets: State['bindings'][] = [
    [],
    [{ channel: 'base', dataset: 'land' }],
    [{ channel: 'choropleth', dataset: 'gdp-per-capita' }],
    [{ channel: 'choropleth', dataset: 'polity' }, { channel: 'marker', dataset: 'airports' }],
    [{ channel: 'surface', dataset: 'elevation' }, { channel: 'base', dataset: 'land' }],
  ]
  for (const geo of ['modern', 'polities'] as const) {
    for (const outline of [undefined, 'modern', 'polities'] as const) {
      for (const bindings of bindingSets) {
        let s: State = withGeography({ ...F, bindings: [] }, geo)
        for (const b of bindings) s = b.channel === 'base' ? withBase(s, true) : b.channel === 'marker' ? withMulti(s, 'marker', b.dataset, true) : withSingle(s, b.channel, b.dataset)
        s = withOutline(s, outline)
        if (geo === 'modern' && s.outline === undefined && s.bindings.length === 0) continue // M8's legacy fallback
        const landed = landedState(s, yearGeography(s) ? AXIS : undefined)
        sameMap(landed, reopened(landed))
      }
    }
  }
})

test('labels: one toggle on either geography, kept across a geography switch, and the landed map round-trips', () => {
  let s = withLabels(F, true)
  assert.equal(s.labels, true)
  assert.equal(withLabels(s, true), s) // no change, same state
  // On a modern map with no binding to name (the base only): kept, and the hash reopens it.
  assert.equal(toHash(s), '#view=equirectangular&base=land&labels=1')
  sameMap(s, reopened(s))
  // A labelled polity map, at a resolved year.
  s = withSingle(withGeography(s, 'polities'), 'choropleth', 'polity-composite')
  const landed = landedState(s, AXIS)
  assert.equal(toHash(landed), '#view=equirectangular&base=land&choropleth=polity-composite&geo=polities&year=2024&labels=1')
  sameMap(landed, reopened(landed))
  // Off: the parameter goes, and the state has no labels key.
  const off = withLabels(landed, false)
  assert.equal('labels' in off, false)
  assert.equal(toHash(off), '#view=equirectangular&base=land&choropleth=polity-composite&geo=polities&year=2024')
  sameMap(off, reopened(off))
  // Only `labels=1` turns them on.
  assert.equal(parseHash('#view=equal-earth&choropleth=gdp-per-capita&labels=yes', F).labels, undefined)
  // A labels-only link is not a legacy empty link: it keeps the toggle.
  assert.equal(parseHash('#view=equal-earth&labels=1', F).labels, true)
})
