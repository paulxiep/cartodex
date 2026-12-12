import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATASETS } from '../../src/app/catalog'
import { GEOGRAPHIES } from '../../src/app/geographies'
import { regionLabels, regionStyle } from '../../src/app/labels'
import { checkIndex, compositeGroup, decodeChunk, resolveUnits } from '../../src/app/polities'
import { POLITIES_INDEX_FILE, chunkFor } from '../../src/app/polities-format'
import type { PolitiesChunk } from '../../src/app/polities-format'

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'polities')
const read = (file: string): unknown => JSON.parse(readFileSync(resolve(DIR, file), 'utf8'))

describe('region labels (app side)', () => {
  it('labels off: the region style is exactly the M8 one', () => {
    assert.deepEqual(regionStyle(false, DATASETS['gdp-per-capita']), { stroke: 'rgba(0,0,0,0.25)', strokeWidth: 0.4 })
    assert.deepEqual(regionStyle(false, DATASETS['polity-composite']), { stroke: 'rgba(0,0,0,0.25)', strokeWidth: 0.4 })
  })

  it('labels on: each unit by its tooltip name, a composite once by its own name', () => {
    assert.deepEqual(regionStyle(true, DATASETS['gdp-per-capita']).labels, { textField: 'name' })
    assert.deepEqual(regionLabels(DATASETS['polity']), { textField: 'name' })
    assert.deepEqual(regionLabels(undefined), { textField: 'name' }) // an area-only cartogram
    assert.deepEqual(regionLabels(DATASETS['polity-composite']), { textField: 'compositeGroup', groupField: 'compositeGroup' })
  })

  it('every label field a dataset names is one its geography offers', () => {
    for (const d of Object.values(DATASETS)) {
      if (d.source.mode !== 'unit' || !d.labelBy) continue
      assert.ok(GEOGRAPHIES[d.units].unitNames.includes(d.labelBy), d.id)
    }
  })

  it('composite members share one label text: the composite without its parentheses', () => {
    const index = checkIndex(read(POLITIES_INDEX_FILE))
    const ref = chunkFor(index.chunks, 1305)!
    const units = resolveUnits(decodeChunk(index, ref, read(ref.file) as PolitiesChunk), 1305, 'control')
    const group = (id: string) => units.features.find((f) => f.id === id)!.properties!['compositeGroup']
    assert.equal(group('Kingdom of Bohemia'), 'Holy Roman Empire')
    assert.equal(group('Duchy of Jawor'), 'Kingdom of Poland')
    assert.equal(group('Kingdom of Poland'), 'Kingdom of Poland') // one label over the kingdom and its duchies
    assert.equal(compositeGroup('Somewhere', undefined), 'Somewhere')
  })
})
