// The polities contract's pure helpers: the skip-zero calendar (G3), the year -> chunk lookup and
// state spans, and the record-field names.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  POLITY_VALUE_FIELDS,
  RECORD_FIELDS,
  canonicalYear,
  chunkFor,
  nextYear,
  prevYear,
  recordActive,
  spanAt,
} from '../../src/app/polities-format'

describe('skip-zero calendar', () => {
  it('canonicalizes year 0 to 1 BCE and leaves every other year alone', () => {
    assert.equal(canonicalYear(0), -1)
    assert.equal(canonicalYear(-0), -1)
    for (const y of [-3400, -1, 1, 2024]) assert.equal(canonicalYear(y), y)
  })

  it('steps directly between 1 BCE and 1 CE', () => {
    assert.equal(nextYear(-1), 1)
    assert.equal(nextYear(0), 1)
    assert.equal(prevYear(1), -1)
    assert.equal(prevYear(0), -2)
    assert.equal(nextYear(-2), -1)
    assert.equal(prevYear(2), 1)
  })

  it('reads a record ending at 0 as active at 1 BCE and requested year 0, not at 1 CE', () => {
    const r = { f: -10, t: 0 }
    assert.ok(recordActive(r, -1))
    assert.ok(recordActive(r, 0))
    assert.ok(!recordActive(r, 1))
    assert.ok(recordActive({ f: 1, t: 5 }, 1))
    assert.ok(!recordActive({ f: 1, t: 5 }, 0))
  })
})

describe('year lookup', () => {
  const chunks = [
    { from: -100, to: -1, file: 'a' },
    { from: 0, to: 50, file: 'b' },
    { from: 51, to: 51, file: 'c' },
  ]

  it('finds the one chunk serving a year, canonicalizing 0', () => {
    assert.equal(chunkFor(chunks, -100)?.file, 'a')
    assert.equal(chunkFor(chunks, -1)?.file, 'a')
    assert.equal(chunkFor(chunks, 0)?.file, 'a') // 0 reads as -1
    assert.equal(chunkFor(chunks, 1)?.file, 'b')
    assert.equal(chunkFor(chunks, 51)?.file, 'c')
    assert.equal(chunkFor(chunks, 52), undefined)
    assert.equal(chunkFor(chunks, -101), undefined)
    assert.equal(chunkFor([], 1), undefined)
  })

  it('gives the state span of a year, ending before the next change', () => {
    const index = { range: [-10, 20] as const, changes: [-10, 1, 5, 8] }
    assert.deepEqual(spanAt(index, -10), [-10, -1]) // the change at 1 follows 1 BCE directly
    assert.deepEqual(spanAt(index, 0), [-10, -1])
    assert.deepEqual(spanAt(index, 1), [1, 4])
    assert.deepEqual(spanAt(index, 8), [8, 20])
    assert.deepEqual(spanAt(index, 20), [8, 20])
    assert.equal(spanAt(index, 21), undefined)
    assert.equal(spanAt(index, -11), undefined)
  })
})

describe('record fields', () => {
  it('names every record key once', () => {
    const keys = Object.values(RECORD_FIELDS)
    assert.equal(new Set(keys).size, keys.length)
    assert.equal(POLITY_VALUE_FIELDS.area, 'a')
  })
})
