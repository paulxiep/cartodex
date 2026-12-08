// Koppen legend parser, legend-vs-class-table check, and class-GeoTIFF decoder guards (no network).

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { legendTableMismatches, parseKoppenLegend } from '../../scripts/sources/environment/koppen'
import type { KoppenLegendRow } from '../../scripts/sources/environment/koppen'
import { KOPPEN_CLASSES, KOPPEN_TABLE } from '../../src/app/koppen-classes'
import { decodeClassGeoTiff } from '../../scripts/sources/environment/adapters/classRaster'

// The real legend.txt layout: two prose lines, aligned rows, a trailing citation.
const LEGEND = `Legend linking the numeric values in the maps to the Köppen-Geiger classes.
The RGB colors used in Beck et al. (2023) are provided between brackets.

    1:  Af   Tropical, rainforest                  [0 0 255]
    4:  BWh  Arid, desert, hot                     [255 0 0]
   28:  Dfd  Cold, no dry season, very cold winter [0 70 95]
   29:  ET   Polar, tundra                         [178 178 178]

Please cite Beck et al. (2023) when using the maps in any publication:
   Beck, H. E., T. R. McVicar (2023).
`

describe('parseKoppenLegend', () => {
  it('parses code, symbol, description and rgb, ignoring prose', () => {
    const rows = parseKoppenLegend(LEGEND)
    assert.equal(rows.length, 4)
    assert.deepEqual(rows[0], { code: 1, symbol: 'Af', description: 'Tropical, rainforest', rgb: [0, 0, 255] })
    assert.deepEqual(rows[2], { code: 28, symbol: 'Dfd', description: 'Cold, no dry season, very cold winter', rgb: [0, 70, 95] })
    assert.deepEqual(rows[3]!.rgb, [178, 178, 178])
  })

  it('handles CRLF line endings', () => {
    assert.equal(parseKoppenLegend(LEGEND.replace(/\n/g, '\r\n')).length, 4)
  })
})

describe('decodeClassGeoTiff', () => {
  it('rejects bytes that are not a GeoTIFF', async () => {
    await assert.rejects(decodeClassGeoTiff(new Uint8Array(64)))
  })
})

// The table rendered back as legend rows: what the pinned legend.txt parses to when they agree.
const hexRgb = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number]
const asLegend = (): KoppenLegendRow[] =>
  KOPPEN_TABLE.map((c) => ({ code: c.value, symbol: c.symbol, description: c.description, rgb: hexRgb(c.color) }))

describe('Koppen class table', () => {
  it('defines codes 1..30 once each, with #rrggbb colours and symbol-led labels', () => {
    assert.deepEqual(KOPPEN_TABLE.map((c) => c.value), Array.from({ length: 30 }, (_, i) => i + 1))
    for (const c of KOPPEN_TABLE) assert.match(c.color, /^#[0-9a-f]{6}$/)
    assert.equal(KOPPEN_CLASSES.find((c) => c.value === 15)!.label, 'Cfb · Temperate, no dry season, warm summer')
  })

  it('agrees with the legend rows it was transcribed from', () => {
    const rows = parseKoppenLegend(LEGEND)
    for (const r of rows) {
      const t = KOPPEN_TABLE.find((c) => c.value === r.code)!
      assert.deepEqual([t.symbol, t.description, hexRgb(t.color)], [r.symbol, r.description, r.rgb])
    }
    assert.deepEqual(legendTableMismatches(asLegend(), KOPPEN_TABLE), [])
  })

  it('reports a changed colour, symbol, or missing class', () => {
    const rows = asLegend()
    rows[3] = { ...rows[3]!, rgb: [254, 0, 0] }
    rows[14] = { ...rows[14]!, symbol: 'Cfx' }
    const drift = legendTableMismatches(rows.slice(0, 29), KOPPEN_TABLE)
    assert.ok(drift.some((m) => m.includes('legend has 29 classes')))
    assert.ok(drift.some((m) => m.includes('class 4 color: legend "#fe0000", table "#ff0000"')))
    assert.ok(drift.some((m) => m.includes('class 15 symbol')))
    assert.ok(drift.some((m) => m.includes('class 30 (EF) missing')))
  })
})
