import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseHash, normalizeState } from '../../src/app/hash'
import { toHash, yearGeography } from '../../src/app/state'
import type { Binding, State } from '../../src/app/state'
import { PRESETS, presetHash } from '../../src/app/presets'

// The fallback every parse in this file uses: a fixed month, so month comparisons are deterministic.
const F: State = { view: 'equirectangular', geo: 'modern', bindings: [{ channel: 'base', dataset: 'land' }], month: 1 }

// Each preset's hash as shipped in M8 (053ca52). A modern map must emit exactly these.
const M8_HASHES: Record<string, string> = {
  'gdp-and-population': '#view=equirectangular&base=land&choropleth=gdp-per-capita&bubble=population',
  'population-growth': '#view=orthographic&base=land&choropleth=pop-growth',
  'colored-cartogram': '#view=equal-earth&area=population&choropleth=gdp-per-capita',
  'relief-bathymetry': '#view=equirectangular&surface=elevation&base=land',
  'koppen-climate': '#view=equal-earth&surface=koppen&base=land',
  'sst-currents': '#view=equirectangular&surface=sst&field=currents&base=land&month=7',
  'seaports-lanes': '#view=equirectangular&base=land&lane=shipping&marker=ports',
  'polar-flights': '#view=azimuthal-equidistant&base=land&marker=airports&arc=flights',
  'ring-of-fire-globe': '#view=orthographic&base=land&lane=plate-boundaries&marker=quakes-recent,volcanoes',
  'cities-rivers': '#view=equirectangular&base=land&lane=rivers&marker=cities',
}

const stateOf = (p: (typeof PRESETS)[number]): State => ({ view: p.view, geo: 'modern', bindings: p.bindings, month: p.month ?? 1 })

// Bindings as a set: the parser walks the channel registry while toHash keeps insertion order.
const bindingSet = (bs: Binding[]): string[] =>
  bs.map((b) => `${b.channel}|${b.dataset}|${b.scale ?? ''}`).sort()

const parse = (hash: string): State => parseHash(hash, F)

test('legacy snapshot: every preset emits exactly its M8 hash', () => {
  assert.deepEqual(PRESETS.map((p) => p.id).sort(), Object.keys(M8_HASHES).sort())
  for (const p of PRESETS) {
    assert.equal(presetHash(p), M8_HASHES[p.id], `presetHash ${p.id}`)
    assert.equal(toHash({ ...p, geo: 'modern', month: p.month ?? 1 }), M8_HASHES[p.id], `toHash ${p.id}`)
  }
})

test('canonical round trip: every preset parses back to the same normalized state', () => {
  for (const p of PRESETS) {
    const s = normalizeState(stateOf(p))
    const back = normalizeState(parse(toHash(s)))
    assert.equal(back.view, s.view, p.id)
    assert.equal(back.month, s.month, p.id)
    assert.equal(back.geo, s.geo, p.id)
    assert.equal(back.year, undefined, p.id)
    assert.equal(back.outline, undefined, p.id)
    assert.deepEqual(bindingSet(back.bindings), bindingSet(s.bindings), p.id)
    assert.notEqual(back, F, `${p.id} must not fall back`)
  }
})

test('empty, view-only and invalid-only modern links open the fallback', () => {
  for (const hash of ['', '#', '#view=orthographic', '#view=equal-earth&choropleth=nope', '#geo=modern&view=equal-earth']) {
    assert.equal(parse(hash), F, hash)
  }
})

test('an unknown geography parses as modern', () => {
  const s = parse('#view=equal-earth&geo=atlantis&choropleth=gdp-per-capita')
  assert.equal(s.geo, 'modern')
  assert.deepEqual(bindingSet(s.bindings), ['choropleth|gdp-per-capita|'])
})

test('a year is dropped and never re-emitted without a temporal geography', () => {
  for (const hash of ['#view=equal-earth&base=land&year=1500', '#view=equal-earth&base=land&year=', '#view=equal-earth&base=land&year=-44']) {
    const s = normalizeState(parse(hash))
    assert.equal(s.year, undefined, hash)
    assert.equal(toHash(s), '#view=equal-earth&base=land', hash)
  }
  // Even a state carrying a year does not emit it while no geography resolves at a year.
  assert.equal(toHash({ ...F, year: 1500 }), '#view=equirectangular&base=land')
})

test('an outline equal to the active geography is dropped', () => {
  const s = normalizeState(parse('#view=equal-earth&base=land&outline=modern'))
  assert.equal(s.outline, undefined)
  assert.equal(toHash(s), '#view=equal-earth&base=land')
  assert.equal(normalizeState({ ...F, outline: 'modern' }).outline, undefined)
})

test('an explicit geo=modern parses and re-emits without geo=', () => {
  const s = normalizeState(parse('#view=equal-earth&geo=modern&base=land&choropleth=pop-growth'))
  assert.equal(s.geo, 'modern')
  assert.equal(toHash(s), '#view=equal-earth&base=land&choropleth=pop-growth')
})

test('scale suffixes: a categorical dataset drops its override, an ordered one keeps it', () => {
  const koppen = parse('#view=equal-earth&surface=koppen:linear&base=land')
  const surface = koppen.bindings.find((b) => b.channel === 'surface')
  assert.deepEqual(surface, { channel: 'surface', dataset: 'koppen' })

  const hash = '#view=equal-earth&base=land&choropleth=gdp-per-capita:quantile'
  const gdp = normalizeState(parse(hash))
  assert.deepEqual(gdp.bindings.find((b) => b.channel === 'choropleth'), { channel: 'choropleth', dataset: 'gdp-per-capita', scale: 'quantile' })
  assert.equal(toHash(gdp), hash)
})

test('an area binding survives a view that cannot draw it', () => {
  const s = parse('#view=equirectangular&area=population&choropleth=gdp-per-capita')
  assert.ok(s.bindings.some((b) => b.channel === 'area' && b.dataset === 'population'))
  const n = normalizeState(s)
  assert.ok(n.bindings.some((b) => b.channel === 'area' && b.dataset === 'population'))
})

test('a dataset of the wrong kind for its channel is rejected', () => {
  const s = parse('#view=equal-earth&base=land&choropleth=airports&marker=gdp-per-capita')
  assert.deepEqual(bindingSet(s.bindings), ['base|land|'])
})

test('normalizeState keeps the base and drops bindings the geography cannot bind', () => {
  const s = normalizeState({
    ...F,
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'bubble', dataset: 'koppen' }, // wrong kind
      { channel: 'choropleth', dataset: 'missing' }, // unknown
      { channel: 'choropleth', dataset: 'pop-growth' },
    ],
  })
  assert.deepEqual(bindingSet(s.bindings), ['base|land|', 'choropleth|pop-growth|'])
})

// ── Historical geography (M9 step 4) ──────────────────────────────────────────────────────────

test('a view-only or invalid-only modern link (including a polity binding) opens the fallback', () => {
  for (const hash of ['#view=equal-earth', '#view=equal-earth&choropleth=polity', '#view=orthographic&area=polity&year=1305']) {
    assert.equal(parse(hash), F, hash)
  }
})

test('an empty historical composition keeps its context and emits geo=, with no year until one resolves', () => {
  const s = normalizeState(parse('#view=equal-earth&geo=polities'))
  assert.notEqual(s, F)
  assert.equal(s.geo, 'polities')
  assert.deepEqual(s.bindings, [])
  assert.equal(s.year, undefined)
  assert.equal(toHash(s), '#view=equal-earth&geo=polities')
  // once the axis resolves the year, the hash pins it
  assert.equal(toHash({ ...s, year: 2024 }), '#view=equal-earth&geo=polities&year=2024')
})

test('a historical context survives every binding being rejected', () => {
  const s = normalizeState(parse('#view=equal-earth&geo=polities&choropleth=gdp-per-capita&bubble=population&area=nope'))
  assert.equal(s.geo, 'polities')
  assert.deepEqual(s.bindings, [])
})

test('an ISO dataset is rejected on polities and a polity dataset on modern; nominal stays off size channels', () => {
  const hist = normalizeState(parse('#view=equal-earth&geo=polities&base=land&choropleth=gdp-per-capita&bubble=polity&area=polity&marker=airports'))
  assert.deepEqual(bindingSet(hist.bindings), ['base|land|', 'marker|airports|'])
  const modern = parse('#view=equal-earth&base=land&choropleth=polity')
  assert.deepEqual(bindingSet(modern.bindings), ['base|land|'])
})

test('a polity map round-trips, and an override suffix on the identity dataset is dropped', () => {
  const s = normalizeState(parse('#view=equal-earth&base=land&choropleth=polity:linear&geo=polities&year=1305'))
  assert.deepEqual(bindingSet(s.bindings), ['base|land|', 'choropleth|polity|'])
  assert.equal(s.year, 1305)
  const hash = '#view=equal-earth&base=land&choropleth=polity&geo=polities&year=1305'
  assert.equal(toHash(s), hash)
  assert.deepEqual(normalizeState(parse(hash)), s)
})

test('an unknown geography is modern, so polity bindings and the year are dropped', () => {
  const s = normalizeState(parse('#view=equal-earth&geo=atlantis&base=land&choropleth=polity&year=1305'))
  assert.equal(s.geo, 'modern')
  assert.equal(s.year, undefined)
  assert.equal(toHash(s), '#view=equal-earth&base=land')
})

test('year parsing: strict signed integers; absent, empty and malformed stay absent; 0 reads as 1 BCE', () => {
  const yearOf = (raw: string): number | undefined => parse(`#view=equal-earth&geo=polities&year=${raw}`).year
  assert.equal(parse('#view=equal-earth&geo=polities').year, undefined)
  for (const raw of ['', 'abc', '1.5', '1e3', '+5', '%2B5', ' 5', '5 ', '0x10', '--5', '-', '1,000', '١٣٠٥']) {
    assert.equal(yearOf(raw), undefined, JSON.stringify(raw))
  }
  assert.equal(yearOf('1305'), 1305)
  assert.equal(yearOf('-3400'), -3400)
  assert.equal(yearOf('0'), -1)
  assert.equal(yearOf('-0'), -1)
  assert.equal(yearOf('00'), -1)
  assert.equal(yearOf('007'), 7)
  // too large to hold exactly: kept at the safe limit of its sign, so the axis clamps it to that end
  assert.equal(yearOf('99999999999999999999'), Number.MAX_SAFE_INTEGER)
  assert.equal(yearOf('-99999999999999999999'), -Number.MAX_SAFE_INTEGER)
  assert.equal(yearOf('9'.repeat(400)), Number.MAX_SAFE_INTEGER)
})

test('a geography switch keeps the base and eligible bindings and drops what the new units cannot bind', () => {
  const modern: State = {
    ...F,
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'gdp-per-capita' },
      { channel: 'bubble', dataset: 'population' },
      { channel: 'marker', dataset: 'airports' },
      { channel: 'surface', dataset: 'sst' },
    ],
  }
  const hist = normalizeState({ ...modern, geo: 'polities' })
  assert.deepEqual(bindingSet(hist.bindings), ['base|land|', 'marker|airports|', 'surface|sst|'])
  const withPolity = { ...hist, bindings: [...hist.bindings, { channel: 'choropleth' as const, dataset: 'polity' }], year: 1500 }
  const back = normalizeState({ ...withPolity, geo: 'modern' })
  assert.deepEqual(bindingSet(back.bindings), ['base|land|', 'marker|airports|', 'surface|sst|'])
  // the year is kept in state but only emitted while a geography resolves at a year
  assert.equal(back.year, 1500)
  assert.equal(toHash(back), '#view=equirectangular&base=land&surface=sst&marker=airports&month=1')
})

test('a base-only polity link parses to the base on polities', () => {
  const s = normalizeState(parse('#view=orthographic&base=land&geo=polities&year=-500'))
  assert.deepEqual(bindingSet(s.bindings), ['base|land|'])
  assert.equal(toHash(s), '#view=orthographic&base=land&geo=polities&year=-500')
})

test('a historical outline on a modern map is a context of its own: no fallback, a year axis, emitted after geo', () => {
  const s = normalizeState(parse('#outline=polities'))
  assert.notEqual(s, F)
  assert.deepEqual([s.geo, s.outline, s.bindings], ['modern', 'polities', []])
  assert.equal(yearGeography(s), 'polities')
  assert.equal(toHash(s), '#view=equirectangular&outline=polities') // no year until the axis resolves
  assert.equal(toHash({ ...s, year: 2024 }), '#view=equirectangular&outline=polities&year=2024')

  const gdp = '#view=equal-earth&base=land&choropleth=gdp-per-capita&outline=polities&year=1500'
  const g = normalizeState(parse(gdp))
  assert.deepEqual([g.geo, g.outline, g.year], ['modern', 'polities', 1500])
  assert.equal(toHash(g), gdp)
})

test('a modern outline on a historical map: geo, then outline, then year', () => {
  const hash = '#view=equal-earth&base=land&choropleth=polity&geo=polities&outline=modern&year=1305'
  const s = normalizeState(parse(hash))
  assert.deepEqual([s.geo, s.outline, s.year], ['polities', 'modern', 1305])
  assert.equal(yearGeography(s), 'polities')
  assert.equal(toHash(s), hash)
})

test('an outline that is unknown or equals the active geography is dropped', () => {
  assert.equal(parse('#outline=modern'), F) // modern on modern: nothing left, so the legacy fallback
  assert.equal(parse('#view=equal-earth&outline=atlantis'), F)
  const s = normalizeState(parse('#view=equal-earth&geo=polities&outline=polities&year=5'))
  assert.equal(s.outline, undefined)
  assert.equal(toHash(s), '#view=equal-earth&geo=polities&year=5')
})
