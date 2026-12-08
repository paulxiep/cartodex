// Zip reader tests against a tiny in-memory archive (no network): stored and deflate members, a
// CRC mismatch, zip64 and unsupported-method rejection, and EOCD location with a comment.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateRawSync } from 'node:zlib'
import { listZipEntries, readZipEntry } from '../../scripts/sources/_zip'
import type { ZipSource } from '../../scripts/sources/_zip'

interface Member { name: string; data: Uint8Array; method: 0 | 8; crc?: number; zip64?: boolean }

function buildZip(members: Member[], opts: { zip64Locator?: boolean; comment?: Uint8Array; commentLength?: number } = {}): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const push = (b: Uint8Array) => { chunks.push(b); offset += b.length }
  for (const m of members) {
    const name = enc.encode(m.name)
    const body = m.method === 8 ? new Uint8Array(deflateRawSync(m.data)) : m.data
    const crc = m.crc ?? crc32(m.data)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true)
    lh.setUint16(4, 20, true)
    lh.setUint16(8, m.method, true)
    lh.setUint32(14, crc, true)
    lh.setUint32(18, body.length, true)
    lh.setUint32(22, m.data.length, true)
    lh.setUint16(26, name.length, true)
    const localOffset = offset
    push(new Uint8Array(lh.buffer)); push(name); push(body)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true)
    ch.setUint16(4, 20, true); ch.setUint16(6, 20, true)
    ch.setUint16(10, m.method, true)
    ch.setUint32(16, crc, true)
    ch.setUint32(20, m.zip64 ? 0xffffffff : body.length, true)
    ch.setUint32(24, m.data.length, true)
    ch.setUint16(28, name.length, true)
    ch.setUint32(42, localOffset, true)
    central.push(new Uint8Array(ch.buffer), name)
  }
  const cdOffset = offset
  for (const c of central) push(c)
  const cdSize = offset - cdOffset
  if (opts.zip64Locator) {
    const loc = new DataView(new ArrayBuffer(20))
    loc.setUint32(0, 0x07064b50, true)
    push(new Uint8Array(loc.buffer))
  }
  const eocd = new DataView(new ArrayBuffer(22))
  eocd.setUint32(0, 0x06054b50, true)
  eocd.setUint16(8, members.length, true); eocd.setUint16(10, members.length, true)
  eocd.setUint32(12, cdSize, true); eocd.setUint32(16, cdOffset, true)
  eocd.setUint16(20, opts.commentLength ?? opts.comment?.length ?? 0, true)
  push(new Uint8Array(eocd.buffer))
  if (opts.comment) push(opts.comment)
  const out = new Uint8Array(offset)
  let p = 0
  for (const c of chunks) { out.set(c, p); p += c.length }
  return out
}

function memorySource(buf: Uint8Array): ZipSource {
  const src: ZipSource = {
    bytesRead: 0,
    async readRange(range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range)!
      const start = m[1] === '' ? Math.max(0, buf.length - Number(m[2])) : Number(m[1])
      const end = m[1] === '' ? buf.length : Math.min(buf.length, Number(m[2]) + 1)
      const bytes = buf.slice(start, end)
      src.bytesRead += bytes.length
      return { bytes, total: buf.length }
    },
  }
  return src
}

const text = (s: string) => new TextEncoder().encode(s)
const A = text('hello hello hello hello zip'.repeat(20))
const B = text('stored member')

describe('zip reader', () => {
  it('lists and reads stored and deflate members', async () => {
    const src = memorySource(buildZip([
      { name: 'a/deflated.txt', data: A, method: 8 },
      { name: 'stored.txt', data: B, method: 0 },
    ]))
    const entries = await listZipEntries(src)
    assert.deepEqual(entries.map((e) => e.name), ['a/deflated.txt', 'stored.txt'])
    assert.deepEqual(await readZipEntry(src, entries[0]!), A)
    assert.deepEqual(await readZipEntry(src, entries[1]!), B)
  })

  it('rejects a CRC-32 mismatch', async () => {
    const src = memorySource(buildZip([{ name: 'bad.txt', data: B, method: 8, crc: 123 }]))
    const [e] = await listZipEntries(src)
    await assert.rejects(readZipEntry(src, e!), /CRC-32 mismatch/)
  })

  it('rejects a size mismatch', async () => {
    const src = memorySource(buildZip([{ name: 'x.txt', data: B, method: 0 }]))
    const [e] = await listZipEntries(src)
    await assert.rejects(readZipEntry(src, { ...e!, size: e!.size + 1 }), /expected/)
  })

  it('rejects zip64 (locator and saturated entry sizes)', async () => {
    await assert.rejects(
      listZipEntries(memorySource(buildZip([{ name: 'a', data: B, method: 0 }], { zip64Locator: true }))),
      /zip64/,
    )
    await assert.rejects(
      listZipEntries(memorySource(buildZip([{ name: 'a', data: B, method: 0, zip64: true }]))),
      /zip64/,
    )
  })

  it('rejects an unsupported compression method', async () => {
    const src = memorySource(buildZip([{ name: 'a', data: B, method: 0 }]))
    const [e] = await listZipEntries(src)
    await assert.rejects(readZipEntry(src, { ...e!, method: 12 }), /method 12/)
  })

  it('finds the EOCD past a comment that contains the EOCD signature', async () => {
    // A comment holding a fake EOCD (signature + zeros) would be found first by a plain backward scan.
    const fake = new Uint8Array(30)
    new DataView(fake.buffer).setUint32(4, 0x06054b50, true)
    const src = memorySource(buildZip([{ name: 'stored.txt', data: B, method: 0 }], { comment: fake }))
    const entries = await listZipEntries(src)
    assert.deepEqual(entries.map((e) => e.name), ['stored.txt'])
    assert.deepEqual(await readZipEntry(src, entries[0]!), B)
  })

  it('skips a whole fake EOCD that ends exactly at EOF inside the comment', async () => {
    // Signature + 18 zero bytes as the entire 22-byte comment: the fake record's own comment length
    // (0) reaches EOF, so only its central directory (offset 0, size 0, not ending at the record)
    // gives it away. A comment-length check alone accepts it and lists no entries.
    const fake = new Uint8Array(22)
    new DataView(fake.buffer).setUint32(0, 0x06054b50, true)
    const src = memorySource(buildZip([{ name: 'stored.txt', data: B, method: 0 }], { comment: fake }))
    const entries = await listZipEntries(src)
    assert.deepEqual(entries.map((e) => e.name), ['stored.txt'])
    assert.deepEqual(await readZipEntry(src, entries[0]!), B)
  })

  it('reads an empty archive (a lone EOCD with an empty central directory)', async () => {
    assert.deepEqual(await listZipEntries(memorySource(buildZip([]))), [])
  })

  it('rejects an EOCD whose comment length does not reach the archive end', async () => {
    const zip = buildZip([{ name: 'a', data: B, method: 0 }], { comment: text('note'), commentLength: 9 })
    await assert.rejects(listZipEntries(memorySource(zip)), /none consistent/)
    const padded = new Uint8Array([...buildZip([{ name: 'a', data: B, method: 0 }]), 0, 0, 0])
    await assert.rejects(listZipEntries(memorySource(padded)), /comment length/)
  })

  it('rejects a buffer that is not a zip', async () => {
    await assert.rejects(listZipEntries(memorySource(text('not a zip file at all, no EOCD here'))), /end of central directory/)
  })
})
