// The gallery presets as data: each is a valid, reproducible map. A preset's bindings are bindable on
// its geography, its year is present exactly when the map has a year axis and lies in the years the
// release serves, and the map a card opens (its hash, parsed and normalized) is the map the preset
// describes. Every preset's emitted hash is pinned here.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHANNELS } from '../../src/engine/channels'
import { bindable } from '../../src/app/binding-policy'
import { DATASETS } from '../../src/app/catalog'
import { normalizeState, parseHash } from '../../src/app/hash'
import { canonicalYear } from '../../src/app/polities-format'
import { PRESETS, presetHash, presetState, presetTags } from '../../src/app/presets'
import type { Preset } from '../../src/app/presets'
import { landedState } from '../../src/app/state-edits'
import { toHash, yearActive, yearGeography } from '../../src/app/state'
import type { Binding, State } from '../../src/app/state'
import type { GeographyId } from '../../src/app/geographies'
import { POLITIES_RELEASE } from '../../scripts/sources/history/cliopatria'

const F: State = { view: 'equirectangular', geo: 'modern', bindings: [{ channel: 'base', dataset: 'land' }], month: 1 }

const bindingSet = (bs: Binding[]): string[] => bs.map((b) => `${b.channel}|${b.dataset}|${b.scale ?? ''}`).sort()

const preset = (id: string): Preset => {
  const p = PRESETS.find((x) => x.id === id)
  assert.ok(p, `preset ${id}`)
  return p
}

// Every preset's hash, as emitted. The first ten are the hashes shipped in M8 (053ca52), before
// geographies existed: a modern map must still emit exactly these. The last five are the historical
// presets added in M9.
const PRESET_HASHES: Record<string, string> = {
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
  'classical-empires-117': '#view=equal-earth&base=land&choropleth=polity-area&geo=polities&year=117&labels=1',
  'mongol-peak-1279': '#view=equal-earth&base=land&choropleth=polity-area&geo=polities&year=1279&labels=1',
  'world-1500': '#view=equal-earth&base=land&choropleth=polity&geo=polities&year=1500&labels=1',
  'empires-1900-globe': '#view=orthographic&base=land&choropleth=polity-composite&geo=polities&year=1900&labels=1',
  'frontiers-1914-gdp': '#view=equirectangular&base=land&choropleth=gdp-per-capita&outline=polities&year=1914',
}

// The years each temporal geography's release serves: the axis a preset's year resolves on.
const SERVED_YEARS: Partial<Record<GeographyId, readonly [number, number]>> = { polities: POLITIES_RELEASE.range }

test('preset ids are unique', () => {
  const ids = PRESETS.map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length)
})

test('snapshot: every preset is pinned and emits exactly its hash', () => {
  assert.deepEqual(PRESETS.map((p) => p.id).sort(), Object.keys(PRESET_HASHES).sort())
  for (const p of PRESETS) {
    assert.equal(presetHash(p), PRESET_HASHES[p.id], `presetHash ${p.id}`)
    assert.equal(toHash(presetState(p, 1)), PRESET_HASHES[p.id], `toHash ${p.id}`)
  }
})

test('every binding is bindable on the preset’s geography', () => {
  for (const p of PRESETS) {
    const { geo } = presetState(p)
    for (const b of p.bindings) {
      if (b.channel === 'base') continue
      const ds = DATASETS[b.dataset]
      assert.ok(ds, `${p.id}: unknown dataset ${b.dataset}`)
      assert.ok(bindable(CHANNELS[b.channel], ds, geo), `${p.id}: ${b.channel}=${b.dataset} on ${geo}`)
    }
  }
})

test('a year is present exactly when the map has a year axis, and is canonical', () => {
  for (const p of PRESETS) {
    const s = presetState(p)
    assert.equal(s.year !== undefined, yearActive(s), p.id)
    if (s.year !== undefined) assert.equal(s.year, canonicalYear(s.year), p.id)
  }
})

test('an outline differs from the geography', () => {
  for (const p of PRESETS) {
    const s = presetState(p)
    if (s.outline !== undefined) assert.notEqual(s.outline, s.geo, p.id)
  }
})

test('the hash a card links to parses back to the map the preset describes', () => {
  for (const p of PRESETS) {
    const { bindings: opened, ...openedRest } = normalizeState(parseHash(presetHash(p), F))
    const { bindings: described, ...describedRest } = normalizeState(presetState(p, F.month))
    assert.deepEqual(openedRest, describedRest, p.id)
    assert.deepEqual(bindingSet(opened), bindingSet(described), p.id)
  }
})

test('a preset year lands as written: it lies in the years its geography’s release serves', () => {
  for (const p of PRESETS) {
    const s = presetState(p, F.month)
    const geo = yearGeography(s)
    if (geo === undefined) continue
    const range = SERVED_YEARS[geo]
    assert.ok(range, `${p.id}: no served range declared for ${geo}`)
    // The composer lands the requested year resolved on the axis; a year in range is kept as is.
    assert.equal(landedState(s, { range, changes: [range[0]] }), s, p.id)
  }
})

test('a preset’s own month wins over the default month', () => {
  assert.equal(presetState(preset('sst-currents'), 1).month, 7)
  assert.equal(presetState(preset('gdp-and-population'), 3).month, 3)
})

test('card tags: view and layers always; a geography context only off the plain modern map', () => {
  assert.deepEqual(presetTags(preset('gdp-and-population')), [
    { kind: 'view', text: 'Equirectangular' },
    { kind: 'layers', text: 'Base · GDP per capita (US$) · Population' },
  ])
  assert.deepEqual(presetTags(preset('classical-empires-117')), [
    { kind: 'view', text: 'Equal Earth' },
    { kind: 'layers', text: 'Base · Polity area (km², source)' },
    { kind: 'context', text: 'Historical polities · 117 CE' },
  ])
  assert.deepEqual(presetTags(preset('frontiers-1914-gdp')), [
    { kind: 'view', text: 'Equirectangular' },
    { kind: 'layers', text: 'Base · GDP per capita (US$)' },
    { kind: 'context', text: 'Outline: Historical polities · 1914 CE' },
  ])
})
