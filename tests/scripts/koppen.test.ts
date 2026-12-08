// Koppen legend parser and class-GeoTIFF decoder guards (no network).

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseKoppenLegend } from '../../scripts/sources/environment/koppen'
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
