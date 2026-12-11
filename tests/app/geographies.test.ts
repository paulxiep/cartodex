import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_GEOGRAPHY, GEOGRAPHIES, GEOGRAPHY_LIST, LAND_SOURCES, isGeographyId } from '../../src/app/geographies'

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

test('isGeographyId accepts registered ids only', () => {
  assert.equal(isGeographyId('modern'), true)
  for (const raw of ['', 'atlantis', 'constructor', '__proto__', 'Modern']) assert.equal(isGeographyId(raw), false, raw)
})
