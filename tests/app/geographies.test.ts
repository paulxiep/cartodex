import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_GEOGRAPHY, GEOGRAPHIES, GEOGRAPHY_LIST, LAND_SOURCES, isGeographyId } from '../../src/app/geographies'
import { DATASET_LIST, POLITY_PALETTE } from '../../src/app/catalog'
import { POLITY_PALETTE_SIZE } from '../../src/app/polities-format'

test('every geography row is self-consistent', () => {
  for (const g of GEOGRAPHY_LIST) {
    assert.equal(GEOGRAPHIES[g.id], g, g.id)
    assert.ok(g.bases.includes(g.defaultBasis), `${g.id}: default basis offered`)
    assert.ok(g.attribution.trim().length > 0, `${g.id}: attribution`)
    assert.ok(g.provider.trim().length > 0 && g.license.trim().length > 0, `${g.id}: ledger fields`)
    const land = LAND_SOURCES[g.land]
    assert.equal(land.id, g.land, `${g.id}: land source registered`)
    assert.ok(land.attribution.trim().length > 0, `${g.id}: land attribution`)
  }
})

test('the modern row keeps the M8 basemap credit', () => {
  assert.equal(DEFAULT_GEOGRAPHY, 'modern')
  assert.equal(GEOGRAPHIES.modern.attribution, 'Basemap: Natural Earth (public domain)')
  // land and units share one credit string, so a modern map shows it once
  assert.equal(LAND_SOURCES['natural-earth'].attribution, GEOGRAPHIES.modern.attribution)
  assert.equal(GEOGRAPHIES.modern.temporal, undefined)
  assert.deepEqual(GEOGRAPHIES.modern.bases, ['control'])
})

test('the polities row: temporal, untiered, control only, crediting the release and its changes', () => {
  const p = GEOGRAPHIES.polities
  assert.equal(p.temporal, 'year')
  assert.equal(p.tiered, false)
  assert.equal(p.land, 'natural-earth')
  assert.equal(LAND_SOURCES[p.land].tiered, true) // so land re-tiers on zoom while the units stay
  assert.deepEqual(p.bases, ['control'])
  assert.equal(p.license, 'CC BY 4.0')
  // The in-app credit names the source, release and licence and says it is modified; the ledger's
  // `changes` says how.
  for (const part of ['Seshat Global History Databank', 'Cliopatria v0.2.2', 'CC BY 4.0', 'modified']) {
    assert.ok(p.attribution.includes(part), part)
  }
  for (const part of ['leaf polities only', '1e5', 'rewound']) assert.ok(p.changes?.includes(part), part)
})

test('every unit-field dataset names a field its geography offers', () => {
  const unitRows = DATASET_LIST.filter((d) => d.source.mode === 'unit')
  assert.ok(unitRows.length > 0)
  for (const d of unitRows) {
    if (d.source.mode !== 'unit') continue
    assert.equal(d.kind, 'region', d.id)
    assert.ok(d.units !== undefined && GEOGRAPHIES[d.units].unitFields.includes(d.source.field), d.id)
  }
})

test('the polity palette has the producer\'s size, distinct colours', () => {
  assert.equal(POLITY_PALETTE.length, POLITY_PALETTE_SIZE)
  assert.equal(new Set(POLITY_PALETTE.map((c) => c.toLowerCase())).size, POLITY_PALETTE.length)
  for (const c of POLITY_PALETTE) assert.match(c, /^#[0-9a-f]{6}$/)
})

test('isGeographyId accepts registered ids only', () => {
  assert.equal(isGeographyId('modern'), true)
  assert.equal(isGeographyId('polities'), true)
  for (const raw of ['', 'atlantis', 'constructor', '__proto__', 'Modern']) assert.equal(isGeographyId(raw), false, raw)
})
