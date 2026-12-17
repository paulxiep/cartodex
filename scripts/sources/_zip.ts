// Build-only zip reader: just enough to pull one member out of a large remote archive with HTTP
// Range requests (End Of Central Directory from the tail, the central directory, then one member's
// local header and data). Handles stored and deflate members only; zip64, encryption and multi-disk
// archives are rejected with a clear error. A server that ignores Range (answers 200) is a hard
// failure so a 100+ MB archive is never downloaded by accident. Member pins (sizes, CRC-32, SHA-256)
// and their checks live here too, shared by every producer that reads a pinned archive member.
// Never shipped to the browser.

import { createHash } from 'node:crypto'
import { crc32, inflateRawSync } from 'node:zlib'
import { getBytes } from './_shared'

export interface ZipEntry {
  name: string
  /** 0 = stored, 8 = deflate */
  method: number
  compressedSize: number
  size: number
  crc32: number
  /** offset of the local file header from the start of the archive */
  localOffset: number
}

export interface RangeResult {
  bytes: Uint8Array
  /** full archive size when the server reported it */
  total?: number
}

/** A random-access byte source. `range` is an HTTP Range value: `bytes=a-b` or `bytes=-n`. */
export interface ZipSource {
  readRange(range: string): Promise<RangeResult>
  /** bytes transferred so far (for reporting) */
  bytesRead: number
}

/** How a remote archive is range-read. The defaults are one request per range with `getBytes`'s
 *  own attempts and timeout, which suits small members; a large member over a slow link sets
 *  `maxRangeBytes` so each closed range is fetched as consecutive sub-ranges, each its own request
 *  with its own timeout and retries (one long response that stalls then costs one sub-range). */
export interface UrlZipOptions {
  maxRangeBytes?: number
  timeoutMs?: number
  attempts?: number
  /** called after each sub-range with the bytes read so far of the current range */
  onProgress?: (done: number, total: number) => void
}

/** Range-read a remote archive. Fails if the server does not answer 206 to every request. */
export function urlZipSource(url: string, opts: UrlZipOptions = {}): ZipSource {
  const { maxRangeBytes, onProgress, ...fetchOpts } = opts
  const one = async (range: string): Promise<RangeResult> => {
    const r = await getBytes(url, { range, ...fetchOpts })
    if (r.status !== 206) {
      throw new Error(
        `zip: ${url} answered ${r.status} to "Range: ${range}" (need 206); refusing to download the whole archive`,
      )
    }
    src.bytesRead += r.bytes.length
    return r.total === undefined ? { bytes: r.bytes } : { bytes: r.bytes, total: r.total }
  }
  const src: ZipSource = {
    bytesRead: 0,
    async readRange(range) {
      const closed = /^bytes=(\d+)-(\d+)$/.exec(range)
      if (!maxRangeBytes || !closed) return one(range)
      const start = Number(closed[1])
      const end = Number(closed[2])
      if (end - start + 1 <= maxRangeBytes) return one(range)
      const out = new Uint8Array(end - start + 1)
      let total: number | undefined
      for (let s = start; s <= end; s += maxRangeBytes) {
        const e = Math.min(end, s + maxRangeBytes - 1)
        const part = await one(`bytes=${s}-${e}`)
        // getBytes has already verified the interval; a short body here is a server that cut the
        // resource short, which a closed range inside the archive must never see.
        if (part.bytes.length !== e - s + 1) throw new Error(`zip: ${url} sent ${part.bytes.length} bytes for bytes=${s}-${e}`)
        out.set(part.bytes, s - start)
        total = part.total
        onProgress?.(e - start + 1, out.length)
      }
      return total === undefined ? { bytes: out } : { bytes: out, total }
    },
  }
  return src
}

/** A ZipSource over bytes already in memory (an archive, or a member that is itself a zip). */
export function bytesZipSource(all: Uint8Array): ZipSource {
  const src: ZipSource = {
    bytesRead: 0,
    async readRange(range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (!m || (m[1] === '' && m[2] === '')) throw new Error(`zip: unsupported range "${range}"`)
      const start = m[1] === '' ? Math.max(0, all.length - Number(m[2])) : Number(m[1])
      const end = m[1] === '' ? all.length - 1 : Math.min(Number(m[2]), all.length - 1)
      const bytes = all.subarray(start, end + 1)
      src.bytesRead += bytes.length
      return { bytes, total: all.length }
    },
  }
  return src
}

// ── Member pins ─────────────────────────────────────────────────────────────────────────────
// A producer that reads a member out of a published archive pins it: the central directory's sizes
// and CRC-32 identify the member before any of its data is read, and the SHA-256 of the
// decompressed bytes is checked after, so a new upstream version or a changed member fails loudly
// instead of silently changing the map. `source` labels every error with the producer that pinned it.

export interface MemberPin {
  name: string
  compressedSize: number
  size: number
  /** CRC-32 from the zip central directory */
  crc32: number
  /** SHA-256 of the decompressed member */
  sha256: string
}

const hex8 = (n: number): string => n.toString(16).padStart(8, '0')

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** The central-directory entry the pin names, after checking its sizes and CRC-32 against the pin. */
export function pinnedEntry(source: string, entries: readonly ZipEntry[], pin: MemberPin): ZipEntry {
  const e = entries.find((x) => x.name === pin.name)
  if (!e) throw new Error(`${source}: member "${pin.name}" not found in the archive`)
  if (e.compressedSize !== pin.compressedSize || e.size !== pin.size) {
    throw new Error(`${source}: "${pin.name}" is ${e.compressedSize}/${e.size} bytes (compressed/uncompressed), pinned ${pin.compressedSize}/${pin.size}`)
  }
  if (e.crc32 !== pin.crc32) {
    throw new Error(`${source}: "${pin.name}" central-directory CRC-32 ${hex8(e.crc32)} differs from pinned ${hex8(pin.crc32)}`)
  }
  return e
}

/** Check the SHA-256 of a member's decompressed bytes against its pin. */
export function checkSha(source: string, bytes: Uint8Array, pin: MemberPin): void {
  const sha = sha256Hex(bytes)
  if (sha !== pin.sha256) throw new Error(`${source}: SHA-256 of "${pin.name}" is ${sha}, pinned ${pin.sha256}`)
}

/** Check a member's bytes obtained some other way (a local copy) against every pin that applies to
 *  decompressed bytes: size, CRC-32 and SHA-256. */
export function checkPinnedBytes(source: string, bytes: Uint8Array, pin: MemberPin): void {
  if (bytes.length !== pin.size) throw new Error(`${source}: "${pin.name}" is ${bytes.length} bytes, pinned ${pin.size}`)
  const crc = crc32(bytes)
  if (crc !== pin.crc32) throw new Error(`${source}: "${pin.name}" CRC-32 ${hex8(crc)} differs from pinned ${hex8(pin.crc32)}`)
  checkSha(source, bytes, pin)
}

/** Find, read (size and CRC-32 verified by `readZipEntry`) and SHA-check one pinned member. */
export async function readPinnedEntry(source: string, src: ZipSource, entries: readonly ZipEntry[], pin: MemberPin): Promise<Uint8Array> {
  const bytes = await readZipEntry(src, pinnedEntry(source, entries, pin))
  checkSha(source, bytes, pin)
  return bytes
}

const SIG_EOCD = 0x06054b50
const SIG_ZIP64_LOCATOR = 0x07064b50
const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50
const EOCD_MIN = 22
const MAX_TAIL = EOCD_MIN + 0xffff

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength)

async function exact(src: ZipSource, start: number, length: number, what: string): Promise<Uint8Array> {
  if (length === 0) return new Uint8Array(0)
  const { bytes } = await src.readRange(`bytes=${start}-${start + length - 1}`)
  if (bytes.length !== length) throw new Error(`zip: ${what}: wanted ${length} bytes at ${start}, got ${bytes.length}`)
  return bytes
}

/** List the archive's entries (central directory only; no member data is read). */
export async function listZipEntries(src: ZipSource): Promise<ZipEntry[]> {
  const tail = await src.readRange(`bytes=-${MAX_TAIL}`)
  const total = tail.total
  if (total === undefined) throw new Error('zip: server sent no Content-Range total')
  const t = tail.bytes
  const tv = view(t)
  const tailStart = total - t.length
  // Scan backward for the EOCD signature, accepting a candidate only if it is self-consistent:
  //   - its comment runs exactly to the archive end (offset + 22 + comment length = end), and
  //   - the central directory it describes ends exactly where it begins (cdOffset + cdSize = its
  //     own offset; true of every archive this reader supports: no prefix, no zip64 records).
  // A comment may contain the signature, even a whole fake EOCD ending at EOF; such a candidate
  // fails the second test and the scan continues to the real record.
  let e = -1
  let candidates = 0
  for (let i = t.length - EOCD_MIN; i >= 0; i--) {
    if (tv.getUint32(i, true) !== SIG_EOCD) continue
    candidates++
    if (i + EOCD_MIN + tv.getUint16(i + 20, true) !== t.length) continue
    if (i >= 20 && tv.getUint32(i - 20, true) === SIG_ZIP64_LOCATOR) throw new Error('zip: zip64 archives are not supported')
    if (tv.getUint32(i + 16, true) + tv.getUint32(i + 12, true) !== tailStart + i) continue
    e = i
    break
  }
  if (e < 0) {
    throw new Error(candidates
      ? `zip: end of central directory not found (${candidates} signature(s), none consistent: the comment length must reach the archive end and the central directory must end at the record)`
      : 'zip: end of central directory not found')
  }
  const disk = tv.getUint16(e + 4, true)
  const cdDisk = tv.getUint16(e + 6, true)
  const count = tv.getUint16(e + 10, true)
  const cdSize = tv.getUint32(e + 12, true)
  const cdOffset = tv.getUint32(e + 16, true)
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('zip: zip64 archives are not supported (EOCD fields saturated)')
  }
  if (disk !== 0 || cdDisk !== 0) throw new Error('zip: multi-disk archives are not supported')
  if (cdOffset + cdSize > total) throw new Error('zip: central directory lies outside the archive')

  const cd = cdOffset >= tailStart
    ? t.subarray(cdOffset - tailStart, cdOffset - tailStart + cdSize)
    : await exact(src, cdOffset, cdSize, 'central directory')
  const cv = view(cd)
  const dec = new TextDecoder()
  const out: ZipEntry[] = []
  let p = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.length || cv.getUint32(p, true) !== SIG_CENTRAL) throw new Error(`zip: bad central directory entry ${n}`)
    const flags = cv.getUint16(p + 8, true)
    const method = cv.getUint16(p + 10, true)
    const crc = cv.getUint32(p + 16, true)
    const csize = cv.getUint32(p + 20, true)
    const size = cv.getUint32(p + 24, true)
    const nameLen = cv.getUint16(p + 28, true)
    const extraLen = cv.getUint16(p + 30, true)
    const commentLen = cv.getUint16(p + 32, true)
    const localOffset = cv.getUint32(p + 42, true)
    const name = dec.decode(cd.subarray(p + 46, p + 46 + nameLen))
    if (csize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error(`zip: zip64 entry "${name}" is not supported`)
    }
    if (flags & 1) throw new Error(`zip: encrypted entry "${name}" is not supported`)
    out.push({ name, method, compressedSize: csize, size, crc32: crc, localOffset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** Read, decompress and verify (size and CRC-32) one member. */
export async function readZipEntry(src: ZipSource, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Error(`zip: "${entry.name}" uses compression method ${entry.method}; only stored (0) and deflate (8) are supported`)
  }
  const head = await exact(src, entry.localOffset, 30, `local header of "${entry.name}"`)
  const hv = view(head)
  if (hv.getUint32(0, true) !== SIG_LOCAL) throw new Error(`zip: bad local header for "${entry.name}"`)
  const dataStart = entry.localOffset + 30 + hv.getUint16(26, true) + hv.getUint16(28, true)
  const raw = await exact(src, dataStart, entry.compressedSize, `data of "${entry.name}"`)
  const data = entry.method === 0 ? raw : new Uint8Array(inflateRawSync(raw))
  if (data.length !== entry.size) {
    throw new Error(`zip: "${entry.name}" is ${data.length} bytes after decompression, expected ${entry.size}`)
  }
  const crc = crc32(data)
  if (crc !== entry.crc32) {
    throw new Error(`zip: CRC-32 mismatch for "${entry.name}": got ${crc.toString(16)}, expected ${entry.crc32.toString(16)}`)
  }
  return data
}
