// Historical polities over the fixture family (30 real Cliopatria rows: the Franks 462..509, a real
// gap 510..1278, the Polish duchies changing parent at 1305 with records crossing the 1293|1294
// chunk boundary, Bohemia and Poland 1294..1325): the pure resolver, unit-field values, the year
// axis, and the loading layer's cache over a stubbed fetch.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FeatureCollection } from 'geojson'
import { checkIndex, decodeChunk, resolveUnits } from '../../src/app/polities'
import type { DecodedChunk, PolityFeature } from '../../src/app/polities'
import { createPolitiesSource, CHUNK_CACHE_CAPACITY, FETCH_TIMEOUT_MS } from '../../src/app/polities-source'
import type { FetchLike } from '../../src/app/polities-source'
import { POLITIES_INDEX_FILE, chunkFor } from '../../src/app/polities-format'
import type { PolitiesChunk } from '../../src/app/polities-format'
import { unitFieldValues } from '../../src/app/unit-values'
import { changeIndex, formatYear, parseSignedYear, resolveYear, spanLabel, stepChange, yearControlView, yearFromInput } from '../../src/app/year-axis'

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'polities')
const read = (file: string): unknown => JSON.parse(readFileSync(resolve(DIR, file), 'utf8'))
const INDEX = checkIndex(read(POLITIES_INDEX_FILE))

function decoded(year: number): DecodedChunk {
  const ref = chunkFor(INDEX.chunks, year)!
  return decodeChunk(INDEX, ref, read(ref.file) as PolitiesChunk)
}
const at = (year: number): FeatureCollection => resolveUnits(decoded(year), year, 'control')
const names = (fc: FeatureCollection): string[] => fc.features.map((f) => String(f.id)).sort()
const unit = (fc: FeatureCollection, id: string): PolityFeature => fc.features.find((f) => f.id === id) as PolityFeature

describe('resolver', () => {
  it('reads both ends of a record inclusively', () => {
    assert.deepEqual(names(at(462)), ['Kingdom of the Franks'])
    assert.equal(unit(at(462), 'Kingdom of the Franks').properties.area, 28611.00685069894)
    assert.equal(unit(at(489), 'Kingdom of the Franks').properties.area, 28611.00685069894)
    assert.equal(unit(at(490), 'Kingdom of the Franks').properties.area, 28657.2575791158)
    assert.deepEqual(names(at(509)), ['Kingdom of the Franks'])
    assert.deepEqual(names(at(1325)), ['Kingdom of Bohemia', 'Kingdom of Poland'])
  })

  it('returns no units in a genuine gap, and resumes at its end', () => {
    for (const y of [510, 900, 1278]) assert.deepEqual(at(y).features, [], String(y))
    assert.deepEqual(names(at(1279)), ['Duchy of Głogów', 'Duchy of Jawor', 'Duchy of Legnica'])
  })

  it('follows a changing parent: the duchies move from (Duchies of Poland) to (Kingdom of Poland) at 1305', () => {
    const group = (y: number): string | undefined => {
      const g = unit(at(y), 'Duchy of Głogów').properties.group
      return g === undefined ? undefined : INDEX.groups[g]?.[0]
    }
    assert.equal(group(1304), '(Duchies of Poland)')
    assert.equal(group(1305), '(Kingdom of Poland)')
    assert.equal(unit(at(1304), 'Duchy of Głogów').properties.area, 2953.9345442615904)
    assert.equal(unit(at(1305), 'Duchy of Głogów').properties.area, 13253.078357852744)
  })

  it('resolves a record straddling two chunks to the same unit from either chunk', () => {
    const a = decodeChunk(INDEX, INDEX.chunks[0]!, read(INDEX.chunks[0]!.file) as PolitiesChunk)
    const b = decodeChunk(INDEX, INDEX.chunks[1]!, read(INDEX.chunks[1]!.file) as PolitiesChunk)
    assert.ok(a.to < 1300 && b.from > 1290) // 1279..1304 spans the 1293|1294 boundary
    for (const name of ['Duchy of Głogów', 'Duchy of Jawor', 'Duchy of Legnica']) {
      const fa = unit(resolveUnits(a, 1290, 'control'), name)
      const fb = unit(resolveUnits(b, 1300, 'control'), name)
      assert.deepEqual(fa.properties, fb.properties, name)
      assert.deepEqual(fa.geometry, fb.geometry, name)
    }
  })

  it('gives each unit a stable string id equal to its name, one feature per unit', () => {
    const c = decoded(1305)
    const early = resolveUnits(c, 1305, 'control')
    const late = resolveUnits(c, 1313, 'control')
    for (const f of early.features) {
      assert.equal(typeof f.id, 'string')
      assert.equal(f.id, f.properties!['name'])
    }
    // Within a resident chunk a scrub returns the very same feature objects.
    assert.equal(unit(early, 'Kingdom of Bohemia'), unit(late, 'Kingdom of Bohemia'))
    assert.equal(unit(at(1320), 'Kingdom of Bohemia').id, 'Kingdom of Bohemia')
    assert.equal(new Set(names(early)).size, early.features.length)
  })

  it('carries the unit colour from the index, including index 0', () => {
    const fc = at(1305)
    for (const f of fc.features) {
      const entry = INDEX.units.find(([n]) => n === f.id)!
      assert.equal((f as PolityFeature).properties.color, entry[1])
    }
    assert.equal(unit(fc, 'Duchy of Głogów').properties.color, 0)
  })

  it('treats year 0 as 1 BCE and steps straight to 1 CE', () => {
    const geometry = { type: 'MultiPolygon' as const, coordinates: [] }
    const f = (name: string, from: number, to: number): PolityFeature => ({
      type: 'Feature',
      id: name,
      geometry,
      properties: { name, color: 0, groupColor: 0, compositeName: name, compositeGroup: name, area: 1, from, to, basis: 'control' },
    })
    const chunk: DecodedChunk = { from: -10, to: 10, features: [f('bce', -10, 0), f('ce', 1, 10), f('only-zero-start', 0, 0)] }
    const ids = (y: number): string[] => names(resolveUnits(chunk, y, 'control'))
    assert.deepEqual(ids(-1), ['bce'])
    assert.deepEqual(ids(0), ids(-1))
    assert.deepEqual(ids(1), ['ce'])
  })

  it('keeps one record per unit and only the requested basis', () => {
    const geometry = { type: 'MultiPolygon' as const, coordinates: [] }
    const chunk: DecodedChunk = {
      from: 1,
      to: 9,
      features: [
        { type: 'Feature', id: 'a', geometry, properties: { name: 'a', color: 1, groupColor: 1, compositeName: 'a', compositeGroup: 'a', area: 1, from: 1, to: 9, basis: 'control' } },
        { type: 'Feature', id: 'a', geometry, properties: { name: 'a', color: 2, groupColor: 2, compositeName: 'a', compositeGroup: 'a', area: 2, from: 1, to: 9, basis: 'control' } },
        { type: 'Feature', id: 'b', geometry, properties: { name: 'b', color: 3, groupColor: 3, compositeName: 'b', compositeGroup: 'b', area: 3, from: 1, to: 9, basis: 'claim' } },
      ],
    }
    const fc = resolveUnits(chunk, 5, 'control')
    assert.deepEqual(names(fc), ['a'])
    assert.equal((fc.features[0] as PolityFeature).properties.color, 1)
  })

  it('rejects a chunk naming a unit the index lacks, and a malformed index', () => {
    const ref = INDEX.chunks[3]!
    const topo = read(ref.file) as PolitiesChunk
    const bad = structuredClone(topo)
    bad.objects.polities.geometries[0]!.id = INDEX.units.length
    assert.throws(() => decodeChunk(INDEX, ref, bad), /not in the index/)
    assert.throws(() => decodeChunk(INDEX, ref, { ...topo, objects: {} } as unknown as PolitiesChunk), /no "polities" object/)
    const raw = read(POLITIES_INDEX_FILE) as Record<string, unknown>
    assert.throws(() => checkIndex({ ...raw, format: 'cartodex-polities/0' }), /format/)
    assert.throws(() => checkIndex({ ...raw, palette: 13 }), /palette/)
    assert.throws(() => checkIndex({ ...raw, chunks: (raw['chunks'] as unknown[]).slice(1) }), /contiguous/)
    assert.throws(() => checkIndex({ ...raw, changes: [462, 462] }), /sorted/)
    assert.throws(() => checkIndex({ ...raw, bases: ['occupied'] }), /unknown basis/)
    assert.throws(() => checkIndex(null), /not an object/)
  })
})

describe('unit-field values', () => {
  it('keys values by unit id, keeping colour index 0', () => {
    const fc = at(1305)
    const colors = unitFieldValues(fc, 'color')
    assert.equal(colors.values.get('Duchy of Głogów'), 0)
    assert.equal(colors.values.get('Kingdom of Bohemia'), 1)
    assert.equal(colors.values.size, 5)
    assert.deepEqual([...colors.values.keys()].sort(), names(fc)) // the ids the region layer joins on
    const areas = unitFieldValues(fc, 'area')
    assert.equal(areas.values.get('Kingdom of Bohemia'), 155891.69495259706)
    assert.deepEqual(areas.domain, [3584.5402151659036, 155891.69495259706])
  })

  it('skips missing and non-finite fields and id-less units; an empty set has a unit domain', () => {
    const fc: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', id: 'zero', geometry: null as never, properties: { area: 0 } },
        { type: 'Feature', id: 'missing', geometry: null as never, properties: {} },
        { type: 'Feature', id: 'nan', geometry: null as never, properties: { area: Number.NaN } },
        { type: 'Feature', id: 'inf', geometry: null as never, properties: { area: Number.POSITIVE_INFINITY } },
        { type: 'Feature', id: 'text', geometry: null as never, properties: { area: '5' } },
        { type: 'Feature', geometry: null as never, properties: { area: 9 } },
        { type: 'Feature', id: 'none', geometry: null as never, properties: null },
      ],
    }
    const v = unitFieldValues(fc, 'area')
    assert.deepEqual([...v.values], [['zero', 0]])
    assert.deepEqual(unitFieldValues({ type: 'FeatureCollection', features: [] }, 'area').domain, [0, 1])
  })
})

describe('year axis', () => {
  const axis = { range: [-10, 20] as const, changes: [-10, -3, 1, 5, 8] }

  it('resolves a requested year: absent → last, clamped, 0 → 1 BCE', () => {
    assert.equal(resolveYear(axis, undefined), 20)
    assert.equal(resolveYear(axis, Number.NaN), 20)
    assert.equal(resolveYear(axis, 99), 20)
    assert.equal(resolveYear(axis, -99), -10)
    assert.equal(resolveYear(axis, Number.MAX_SAFE_INTEGER), 20)
    assert.equal(resolveYear(axis, -Number.MAX_SAFE_INTEGER), -10)
    assert.equal(resolveYear(axis, 0), -1)
    assert.equal(resolveYear(axis, 4), 4)
    assert.equal(resolveYear(INDEX, undefined), 1325)
  })

  it('formats years and spans, skipping year 0', () => {
    assert.equal(formatYear(-44), '44 BCE')
    assert.equal(formatYear(0), '1 BCE')
    assert.equal(formatYear(1), '1 CE')
    assert.equal(spanLabel(axis, -2), '3 BCE – 1 BCE') // the change at 1 follows 1 BCE directly
    assert.equal(spanLabel(axis, 0), '3 BCE – 1 BCE')
    assert.equal(spanLabel(axis, 1), '1 CE – 4 CE')
    assert.equal(spanLabel(axis, 20), '8 CE – 20 CE')
    assert.equal(spanLabel(axis, 21), '')
    assert.equal(spanLabel({ range: [1, 3], changes: [1, 2, 3] }, 2), '2 CE')
  })

  it('the year box crosses the skipped year 0 in either direction and clamps what is typed', () => {
    const box = { range: [-500, 500] as const, changes: [-500] }
    assert.equal(yearFromInput('0', -1, box), 1) // spinner / ArrowUp from 1 BCE
    assert.equal(yearFromInput('0', 1, box), -1) // spinner / ArrowDown from 1 CE
    assert.equal(yearFromInput('-0', -1, box), 1)
    assert.equal(yearFromInput('0', 250, box), -1) // typed 0 elsewhere reads as 1 BCE
    assert.equal(yearFromInput('0', undefined, box), -1)
    assert.equal(yearFromInput('-2', -1, box), -2)
    assert.equal(yearFromInput(' 42 ', 1, box), 42)
    assert.equal(yearFromInput('9999', 1, box), 500)
    assert.equal(yearFromInput('-99999999999999999999', 1, box), -500)
    for (const raw of ['', 'abc', '1.5', '1e3', '+5', '-']) assert.equal(yearFromInput(raw, 1, box), undefined, raw)
    assert.equal(parseSignedYear('0'), 0)
  })

  it('the control view never writes the year box while it has focus', () => {
    const v = yearControlView(axis, 3, false)
    assert.equal(v.inputValue, '3')
    assert.equal(v.sliderValue, '2')
    assert.equal(v.span, '1 CE – 4 CE')
    assert.deepEqual([v.prevDisabled, v.nextDisabled], [false, false])
    const typing = yearControlView(axis, 3, true)
    assert.equal(typing.inputValue, undefined)
    assert.deepEqual({ ...typing, inputValue: '3' }, v) // everything else still follows the drawn year
    assert.deepEqual([yearControlView(axis, -10, false).prevDisabled, yearControlView(axis, 20, false).nextDisabled], [true, true])
  })

  it('steps between change points and places the slider', () => {
    assert.equal(stepChange(axis, -10, -1), undefined)
    assert.equal(stepChange(axis, -10, 1), -3)
    assert.equal(stepChange(axis, 0, 1), 1) // from 1 BCE
    assert.equal(stepChange(axis, 3, -1), 1) // inside a state: back to its start
    assert.equal(stepChange(axis, 1, -1), -3)
    assert.equal(stepChange(axis, 8, 1), undefined)
    assert.equal(changeIndex(axis, -10), 0)
    assert.equal(changeIndex(axis, 0), 1)
    assert.equal(changeIndex(axis, 7), 3)
    assert.equal(changeIndex(axis, 20), 4)
    assert.equal(changeIndex(axis, -99), 0)
  })
})

// ── Loading layer ──────────────────────────────────────────────────────────────────────────────

const BASE = 'https://data.test/'

interface Stub {
  fetch: FetchLike
  /** file names requested, in order */
  requests: string[]
  /** a file answered from the next request on with this status (0 = serve normally) */
  failNext: Map<string, number>
  /** files whose responses wait for `release(file)` */
  hold: Set<string>
  release: (file: string) => void
  /** files whose requests never answer (and ignore their abort signal) */
  hang: Set<string>
  /** the signal each request was given, in request order */
  signals: AbortSignal[]
}

function stub(): Stub {
  const requests: string[] = []
  const failNext = new Map<string, number>()
  const hold = new Set<string>()
  const waiting = new Map<string, Array<() => void>>()
  const hang = new Set<string>()
  const signals: AbortSignal[] = []
  const fetch: FetchLike = async (url, init) => {
    assert.ok(url.startsWith(BASE), url)
    const file = url.slice(BASE.length)
    requests.push(file)
    signals.push(init.signal)
    if (hang.has(file)) await new Promise<never>(() => {})
    if (hold.has(file)) await new Promise<void>((r) => waiting.set(file, [...(waiting.get(file) ?? []), r]))
    const status = failNext.get(file)
    if (status) {
      failNext.delete(file)
      return { ok: false, status, json: () => Promise.reject(new Error('no body')) }
    }
    return { ok: true, status: 200, json: () => Promise.resolve(read(file)) }
  }
  const release = (file: string): void => {
    hold.delete(file)
    for (const r of waiting.get(file) ?? []) r()
    waiting.delete(file)
  }
  return { fetch, requests, failNext, hold, release, hang, signals }
}

const fileOf = (year: number): string => chunkFor(INDEX.chunks, year)!.file
const chunkRequests = (s: Stub): string[] => s.requests.filter((f) => f !== POLITIES_INDEX_FILE)
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('polities source', () => {
  it('bounds the decoded cache to a small default', () => {
    assert.equal(CHUNK_CACHE_CAPACITY, 3)
    assert.throws(() => createPolitiesSource({ baseUrl: BASE, fetch: stub().fetch, capacity: 0 }), /capacity/)
  })

  it('coalesces concurrent loads of the index and of one chunk', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    const [a, b, c] = await Promise.all([src.unitsAt(1305, 'control'), src.unitsAt(1306, 'control'), src.index()])
    assert.deepEqual(s.requests, [POLITIES_INDEX_FILE, fileOf(1305)])
    assert.deepEqual(names(a), names(b))
    assert.equal(c.range[1], 1325)
  })

  it('rejects a basis the index does not serve, without fetching a chunk', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    await assert.rejects(src.unitsAt(1305, 'sovereign'), /serves control borders, not sovereign/)
    assert.deepEqual(chunkRequests(s), [])
  })

  it('makes zero requests on a warm scrub within a resident chunk', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    await src.unitsAt(1305, 'control')
    const before = s.requests.length
    for (let y = 1305; y <= 1313; y++) await src.unitsAt(y, 'control')
    assert.equal(s.requests.length, before)
  })

  it('resolves an absent year to the last, clamps out-of-range years, reads 0 as 1 BCE', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    assert.deepEqual(names(await src.unitsAt(undefined, 'control')), ['Kingdom of Bohemia', 'Kingdom of Poland'])
    assert.deepEqual(names(await src.unitsAt(99999, 'control')), ['Kingdom of Bohemia', 'Kingdom of Poland'])
    assert.deepEqual(names(await src.unitsAt(-5000, 'control')), ['Kingdom of the Franks'])
    assert.deepEqual(names(await src.unitsAt(0, 'control')), ['Kingdom of the Franks']) // below the range: clamped to 462
  })

  it('evicts the least recently used chunk past its capacity; revisiting a resident chunk is free', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch, capacity: 2 })
    await src.unitsAt(462, 'control') // A
    await src.unitsAt(1300, 'control') // B
    await src.unitsAt(462, 'control') // A again: resident, now most recent
    await src.unitsAt(1305, 'control') // C evicts B
    assert.deepEqual(src.resident(), [fileOf(462), fileOf(1305)])
    assert.deepEqual(chunkRequests(s), [fileOf(462), fileOf(1300), fileOf(1305)])
    await src.unitsAt(1300, 'control') // B again: refetched, evicts A
    assert.deepEqual(chunkRequests(s), [fileOf(462), fileOf(1300), fileOf(1305), fileOf(1300)])
    assert.deepEqual(src.resident(), [fileOf(1305), fileOf(1300)])
  })

  it('a failed chunk is evicted and the next request refetches it', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    s.failNext.set(fileOf(1305), 503)
    await assert.rejects(src.unitsAt(1305, 'control'), /503/)
    assert.deepEqual(src.resident(), [])
    assert.deepEqual(names(await src.unitsAt(1305, 'control')).length, 5)
    assert.deepEqual(chunkRequests(s), [fileOf(1305), fileOf(1305)])
    assert.equal(s.requests.filter((f) => f === POLITIES_INDEX_FILE).length, 1) // the index stayed
  })

  it('a failed index fails every load until a retry fetches it again', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    s.failNext.set(POLITIES_INDEX_FILE, 404)
    await assert.rejects(src.unitsAt(1305, 'control'), /404/)
    assert.deepEqual(chunkRequests(s), []) // no chunk is guessed without the index
    assert.equal((await src.index()).range[0], 462)
    assert.equal(s.requests.filter((f) => f === POLITIES_INDEX_FILE).length, 2)
  })

  it('a chunk that fails to decode is evicted like a failed fetch', async () => {
    const s = stub()
    let corrupt = true
    const fetch: FetchLike = async (url, init) => {
      const r = await s.fetch(url, init)
      if (!corrupt || url.endsWith(POLITIES_INDEX_FILE)) return r
      corrupt = false
      return { ok: true, status: 200, json: () => Promise.resolve({ type: 'Topology', objects: {}, arcs: [] }) }
    }
    const src = createPolitiesSource({ baseUrl: BASE, fetch })
    await assert.rejects(src.unitsAt(1305, 'control'), /no "polities" object/)
    assert.deepEqual(src.resident(), [])
    assert.equal((await src.unitsAt(1305, 'control')).features.length, 5)
  })

  it('never evicts a chunk in flight: a scrub over every chunk and back makes one request per chunk', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch, capacity: 1 })
    await src.index()
    const years = [462, 1300, 1305, 1320] // the fixture's four chunks
    for (const y of years) s.hold.add(fileOf(y))
    const scrub = [...years, 462].map((y) => src.unitsAt(y, 'control')) // and back to the first
    await tick()
    assert.deepEqual(src.loading().sort(), years.map(fileOf).sort())
    for (const y of years) s.release(fileOf(y))
    const results = await Promise.all(scrub)
    assert.deepEqual(chunkRequests(s), years.map(fileOf))
    assert.equal(results[0]!.features[0], results[4]!.features[0]) // the return joined the first fetch
    // Recency is by request: 462 was asked for last, so it is the one kept, whatever settled last.
    assert.deepEqual(src.resident(), [fileOf(462)])
    assert.deepEqual(src.loading(), [])
  })

  it('a stale load settling late does not push out the chunk being shown', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch, capacity: 1 })
    await src.index()
    s.hold.add(fileOf(462))
    const stale = src.unitsAt(462, 'control') // the scrub passes through, then moves on
    await src.unitsAt(1305, 'control') // shown
    s.release(fileOf(462))
    await stale
    assert.deepEqual(src.resident(), [fileOf(1305)])
    const before = s.requests.length
    await src.unitsAt(1310, 'control')
    assert.equal(s.requests.length, before)
  })

  it('a failed chunk in flight fails every request that joined it, then a retry refetches', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    await src.index()
    const a = fileOf(462)
    s.hold.add(a)
    s.failNext.set(a, 500)
    const first = src.unitsAt(462, 'control')
    const joined = src.unitsAt(470, 'control')
    await tick()
    s.release(a)
    await assert.rejects(first, /500/)
    await assert.rejects(joined, /500/)
    assert.deepEqual(names(await src.unitsAt(462, 'control')), ['Kingdom of the Franks'])
    assert.deepEqual(chunkRequests(s), [a, a])
  })

  it('a hung fetch times out, is dropped, and a retry refetches', async () => {
    assert.equal(FETCH_TIMEOUT_MS, 30_000)
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch, timeoutMs: 30 })
    await src.index()
    const a = fileOf(1305)
    s.hang.add(a)
    await assert.rejects(src.unitsAt(1305, 'control'), /no response .* within 30 ms/)
    assert.equal(s.signals.at(-1)!.aborted, true) // the request itself was aborted
    assert.deepEqual(src.loading(), [])
    assert.deepEqual(src.resident(), [])
    s.hang.delete(a)
    assert.equal((await src.unitsAt(1305, 'control')).features.length, 5)
    assert.deepEqual(chunkRequests(s), [a, a])
  })

  it('a hung index times out and the next request fetches it again', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch, timeoutMs: 30 })
    s.hang.add(POLITIES_INDEX_FILE)
    await assert.rejects(src.index(), /no response/)
    s.hang.delete(POLITIES_INDEX_FILE)
    assert.equal((await src.index()).range[1], 1325)
    assert.equal(s.requests.length, 2)
  })

  it('serves A→B→A with delayed responses from one fetch per chunk', async () => {
    const s = stub()
    const src = createPolitiesSource({ baseUrl: BASE, fetch: s.fetch })
    await src.index()
    s.hold.add(fileOf(1305))
    s.hold.add(fileOf(1320))
    const a1 = src.unitsAt(1305, 'control')
    const b = src.unitsAt(1320, 'control')
    const a2 = src.unitsAt(1306, 'control')
    await tick()
    s.release(fileOf(1320))
    s.release(fileOf(1305))
    const [ra1, rb, ra2] = await Promise.all([a1, b, a2])
    assert.deepEqual(chunkRequests(s), [fileOf(1305), fileOf(1320)])
    assert.equal(ra1.features[0], ra2.features[0])
    assert.deepEqual(names(rb), ['Kingdom of Bohemia', 'Kingdom of Poland'])
  })
})
