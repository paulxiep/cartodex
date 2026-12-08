// Shared producer helpers: network fetch with retry, a quote-aware CSV parser, the ISO-3166
// alpha-3 -> numeric crosswalk that joins source rows to the world-atlas geometry ids, and the
// line quantize/decimate used by the `lines` producers (shipping lanes, plate boundaries). Each
// source builder (worldbank, openflights, lanes, plates, ...) imports from here and returns a
// normalized snapshot; scripts/build-data.ts orchestrates and writes.

import type { Position } from 'geojson'

const ISO_URL =
  'https://raw.githubusercontent.com/lukes/ISO-3166-Countries-with-Regional-Codes/master/all/all.json'

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// A real User-Agent matters: several source CDNs (notably api.worldbank.org) reject a
// fraction of header-less Node fetch requests with a 400/403 as suspected bot traffic.
const HEADERS = {
  'User-Agent': 'cartodex-databuild/0.0 (+https://github.com/paulxiep/cartodex)',
  Accept: 'application/json, text/csv, */*',
}

/** A short diagnostic from a failed response's body: reads at most `maxBytes`, then cancels the
 *  rest, so an error page (or a misbehaving server streaming an error body) is never buffered whole,
 *  once per retry. Whitespace-collapsed and cut to 120 characters. */
export async function errorSnippet(r: Response, maxBytes = 1024): Promise<string> {
  if (!r.body) return ''
  const reader = r.body.getReader()
  const chunks: Uint8Array[] = []
  let n = 0
  try {
    while (n < maxBytes) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      n += value.length
    }
  } catch {
    // a diagnostic is best-effort; the status code is the error
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  const bytes = new Uint8Array(Math.min(n, maxBytes))
  let p = 0
  for (const c of chunks) {
    const take = Math.min(c.length, bytes.length - p)
    bytes.set(c.subarray(0, take), p)
    p += take
    if (p === bytes.length) break
  }
  return new TextDecoder().decode(bytes).replace(/\s+/g, ' ').trim().slice(0, 120)
}

export async function getText(url: string, attempts = 3, timeoutMs = 30000): Promise<string> {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) })
      if (!r.ok) {
        // Include a snippet of the body: for a real client error the API says why (bad
        // indicator/parameter); a spurious edge/throttle 400 carries a generic message.
        const snip = await errorSnippet(r)
        throw new Error(`status ${r.status}${snip ? `: ${snip}` : ''}`)
      }
      return await r.text()
    } catch (e) {
      lastErr = e
      // Short backoff only: persistent upstream 502s are handled by the caller's retry
      // rounds, so there is no point burning 15s of sleep here per failing request.
      if (i < attempts - 1) await sleep(400 * (i + 1))
    }
  }
  throw new Error(`${(lastErr as Error).message} for ${url} (after ${attempts} attempts)`)
}

export async function getJson<T>(url: string, timeoutMs?: number): Promise<T> {
  return JSON.parse(await getText(url, 3, timeoutMs)) as T
}

/** Quote-aware CSV line parser (OpenFlights quotes text fields, uses \N for null). */
export function parseCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++ } else inQ = false
      } else cur += ch
    } else if (ch === '"') inQ = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

export const nullable = (s: string | undefined): string => (s == null || s === '\\N' ? '' : s)

/** ISO-3166 alpha-3 -> numeric (as string, e.g. "GBR" -> "826"), for joins to geometry. */
export async function loadA3ToNum(): Promise<Map<string, string>> {
  const iso = await getJson<Array<Record<string, string>>>(ISO_URL)
  const a3ToNum = new Map<string, string>()
  for (const c of iso) {
    const a3 = c['alpha-3']
    const num = c['country-code']
    if (a3 && num) a3ToNum.set(a3, num)
  }
  return a3ToNum
}

// ── Line geometry: quantize + decimate to the per-snapshot weight budget ────────────────────
// Shared by the `lines` producers (shipping lanes, plate boundaries): a 2 dp quantize (~1 km,
// fine at ocean scale) plus dropping near-duplicate vertices shrinks a dense source polyline
// without visibly changing an ocean-scale path.

/** Quantize a coordinate to 2 decimal places (~1 km). */
export const q2 = (n: number): number => Number(n.toFixed(2))

/** Quantize + decimate one polyline: drop a vertex closer than `minStepDeg` (Manhattan degrees)
 *  to the last kept one, always keeping the first and last vertex. */
export function simplify(coords: Position[], minStepDeg = 0.25): Position[] {
  const out: Position[] = []
  let last: Position | null = null
  for (let i = 0; i < coords.length; i++) {
    const p: Position = [q2(coords[i]![0]!), q2(coords[i]![1]!)]
    const isEnd = i === 0 || i === coords.length - 1
    if (isEnd || !last || Math.abs(p[0]! - last[0]!) + Math.abs(p[1]! - last[1]!) >= minStepDeg) {
      out.push(p)
      last = p
    }
  }
  return out
}

// ── Binary fetch (archive range reads) ──────────────────────────────────────────────────────

export interface BytesResult {
  bytes: Uint8Array
  status: number
  /** full resource size, from `Content-Range: bytes a-b/TOTAL` when the server sent one */
  total?: number
}

/** A single requested byte range: a closed interval (`bytes=a-b`) or the last n bytes (`bytes=-n`). */
type RequestedRange = { kind: 'closed'; start: number; end: number } | { kind: 'suffix'; length: number }

/** The interval a 206 response says it carries (`Content-Range: bytes a-b/total`, total may be `*`). */
interface ContentRange {
  start: number
  end: number
  total?: number
}

function parseRequestedRange(range: string): RequestedRange {
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
  if (m && m[1] !== '' && m[2] !== '' && Number(m[1]) <= Number(m[2])) {
    return { kind: 'closed', start: Number(m[1]), end: Number(m[2]) }
  }
  if (m && m[1] === '' && m[2] !== '' && Number(m[2]) > 0) return { kind: 'suffix', length: Number(m[2]) }
  throw new Error(`getBytes: unsupported Range "${range}" (one closed "bytes=a-b" or suffix "bytes=-n" range)`)
}

function parseContentRange(header: string | null): ContentRange | undefined {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec((header ?? '').trim())
  if (!m) return undefined
  const start = Number(m[1])
  const end = Number(m[2])
  if (end < start) return undefined
  return m[3] === '*' ? { start, end } : { start, end, total: Number(m[3]) }
}

/** Why a 206's interval is not the one requested, or undefined when it is. A closed request may be
 *  cut short only at the end of the resource; a suffix request must end at the resource's last byte
 *  and start `length` bytes before it (or at 0 for a shorter resource), so both need the total. */
function rangeMismatch(req: RequestedRange, got: ContentRange): string | undefined {
  const total = got.total
  if (req.kind === 'closed') {
    const end = total === undefined ? req.end : Math.min(req.end, total - 1)
    return got.start === req.start && got.end === end ? undefined : `bytes ${req.start}-${end}`
  }
  if (total === undefined) return `a suffix of ${req.length} bytes with a known total`
  const start = Math.max(0, total - req.length)
  return got.start === start && got.end === total - 1 ? undefined : `bytes ${start}-${total - 1}`
}

/** A response that cannot be the requested bytes. Not retried: the server answered, wrongly. */
class RangeResponseError extends Error {}

/** Read exactly `expected` body bytes into a preallocated buffer. The stream is cancelled on the
 *  first chunk that would overrun it, so a body longer than its declared interval (a chunked
 *  response carries no Content-Length to reject up front) is never buffered past one chunk. A body
 *  that ends short throws too. */
async function readExactly(r: Response, expected: number, what: string): Promise<Uint8Array> {
  const out = new Uint8Array(expected)
  if (!r.body) {
    if (expected === 0) return out
    throw new RangeResponseError(`${what} has no body`)
  }
  const reader = r.body.getReader()
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (n + value.length > expected) {
      await reader.cancel().catch(() => undefined)
      throw new RangeResponseError(`${what} sent more than ${expected} bytes; cancelled the body at ${n + value.length}`)
    }
    out.set(value, n)
    n += value.length
  }
  if (n !== expected) throw new RangeResponseError(`${what} sent ${n} of ${expected} bytes`)
  return out
}

/** GET a URL as bytes with the same headers and retry/backoff as `getText`.
 *
 *  With `range` (one closed `bytes=a-b` or suffix `bytes=-n` range) the response must be exactly
 *  that interval, checked BEFORE the body is read, so a misbehaving server can never make the caller
 *  buffer more than it asked for:
 *    - 200 (Range ignored): the body is cancelled unread and an empty `bytes` is returned with
 *      status 200, so the caller can fail loudly instead of downloading the whole resource.
 *    - 206 whose `Content-Range` is missing or names a different interval, or whose
 *      `Content-Length` disagrees with it: the body is cancelled unread and the call throws.
 *    - 206 whose body runs past the interval (a chunked response has no Content-Length to check up
 *      front): the stream is cancelled at the first chunk that overruns it, and the call throws.
 *    - 206 whose body ends short of the interval: throws.
 *  An error status reads only a bounded diagnostic from the body (`errorSnippet`) before retrying. */
export async function getBytes(
  url: string,
  opts: { range?: string; attempts?: number; timeoutMs?: number } = {},
): Promise<BytesResult> {
  const { range, attempts = 3, timeoutMs = 30000 } = opts
  const requested = range === undefined ? undefined : parseRequestedRange(range)
  // A range is an interval of the stored bytes: ask for them unencoded, or a gzip/br response's
  // Content-Range and Content-Length would describe encoded bytes the fetch then decodes.
  const headers: Record<string, string> = range ? { ...HEADERS, Range: range, 'Accept-Encoding': 'identity' } : { ...HEADERS }
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
      if (!r.ok) {
        const snip = await errorSnippet(r)
        throw new Error(`status ${r.status}${snip ? `: ${snip}` : ''}`)
      }
      if (requested && r.status !== 206) {
        await r.body?.cancel().catch(() => undefined)
        return { bytes: new Uint8Array(0), status: r.status }
      }
      const got = parseContentRange(r.headers.get('content-range'))
      if (requested) {
        const refuse = async (why: string): Promise<never> => {
          await r.body?.cancel().catch(() => undefined)
          throw new RangeResponseError(`206 for "Range: ${range}" ${why}; refusing to read the body`)
        }
        if (!got) await refuse(`has no usable Content-Range (got "${r.headers.get('content-range') ?? ''}")`)
        const want = rangeMismatch(requested, got!)
        if (want) await refuse(`carries bytes ${got!.start}-${got!.end}, expected ${want}`)
        const length = r.headers.get('content-length')
        if (length !== null && Number(length) !== got!.end - got!.start + 1) {
          await refuse(`declares Content-Length ${length} for a ${got!.end - got!.start + 1}-byte interval`)
        }
      }
      const bytes = requested
        ? await readExactly(r, got!.end - got!.start + 1, `206 for "Range: ${range}" (interval ${got!.start}-${got!.end})`)
        : new Uint8Array(await r.arrayBuffer())
      return { bytes, status: r.status, ...(got?.total !== undefined ? { total: got.total } : {}) }
    } catch (e) {
      if (e instanceof RangeResponseError) throw new Error(`${e.message} for ${url}`, { cause: e })
      lastErr = e
      if (i < attempts - 1) await sleep(400 * (i + 1))
    }
  }
  throw new Error(`${(lastErr as Error).message} for ${url} (after ${attempts} attempts)`)
}
