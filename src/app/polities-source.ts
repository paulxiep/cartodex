// Historical polities, the loading half: the manifest and a bounded cache of decoded chunks, over an
// injected fetch and base URL (so the Node tests drive it with a stub; geography-providers.ts binds
// the browser's fetch and DATA_BASE). Chunk and index fetches deliberately bypass the engine's
// topology cache, which keeps every topology it has fetched for the session: a scrub across 5,400
// years would retain all eleven chunks there. Here the raw JSON is dropped once decoded and only the
// decoded features are retained, for at most CHUNK_CACHE_CAPACITY chunks (plus any still in flight,
// at most one per chunk of the family).
//
//   - Coalescing: concurrent requests for the index or for one chunk share one fetch. A chunk in
//     flight is kept apart from the cache and never evicted, so returning to it joins its fetch.
//   - LRU: only settled, decoded chunks count toward the bound. Recency is by REQUEST, so a stale
//     load that settles late (a scrub moved on) cannot push out the chunk being shown.
//   - Timeout: a fetch that has not completed (body included) after FETCH_TIMEOUT_MS is aborted, so
//     a hung request fails, is dropped, and the next request retries it.
//   - Failure: a failed fetch or decode is dropped, so the next apply retries it.
//   - A warm scrub (the index and the year's chunk resident) makes no request at all.

import type { FeatureCollection } from 'geojson'
import type { Basis } from './geographies'
import { checkIndex, decodeChunk, resolveUnits } from './polities'
import type { DecodedChunk } from './polities'
import { POLITIES_INDEX_FILE, chunkFor } from './polities-format'
import type { PolitiesChunk, PolitiesIndex } from './polities-format'
import { resolveYear } from './year-axis'

/**
 * Decoded chunks retained at once. WP-0 measured about 20 MB retained per worst-case decoded chunk
 * (the release's chunks are 0.44 to 0.92 MB raw), so three hold at most ~60 MB. Three covers the
 * shown chunk plus one neighbour on each side: stepping or scrubbing back and forth across a chunk
 * boundary, in either direction, revisits only resident chunks.
 */
export const CHUNK_CACHE_CAPACITY = 3

/** How long one index or chunk fetch may take, body included, before it is aborted. Generous: the
 *  largest chunk is under 1 MB raw (about 0.2 MB compressed), so 30 s only trips on a stalled link. */
export const FETCH_TIMEOUT_MS = 30_000

/** The slice of `fetch` this module uses. */
export type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

export interface PolitiesSourceOptions {
  /** URL prefix the index and chunk file names resolve against (ends with `/`). */
  baseUrl: string
  fetch: FetchLike
  /** decoded chunks retained; defaults to CHUNK_CACHE_CAPACITY. */
  capacity?: number
  /** per-fetch timeout; defaults to FETCH_TIMEOUT_MS. */
  timeoutMs?: number
}

export interface PolitiesSource {
  /** The manifest; fetched once, re-fetched after a failure. */
  index(): Promise<PolitiesIndex>
  /** The units at `year` on `basis` (absent year → the last; out of range → clamped; 0 → 1 BCE). */
  unitsAt(year: number | undefined, basis: Basis): Promise<FeatureCollection>
  /** File names of the decoded chunks held, least recently requested first. */
  resident(): string[]
  /** File names of the chunks being fetched. */
  loading(): string[]
}

export function createPolitiesSource(opts: PolitiesSourceOptions): PolitiesSource {
  const capacity = opts.capacity ?? CHUNK_CACHE_CAPACITY
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS
  if (!(capacity >= 1)) throw new Error('polities: chunk cache capacity must be at least 1')
  let indexPending: Promise<PolitiesIndex> | null = null
  // A request clock: each chunk request stamps its file, and eviction drops the oldest stamp.
  let clock = 0
  const lastUse = new Map<string, number>()
  const resident = new Map<string, DecodedChunk>()
  const inflight = new Map<string, Promise<DecodedChunk>>()

  // The signal aborts the request itself; the race also settles a fetch that ignores its signal.
  function getJson(file: string): Promise<unknown> {
    const url = `${opts.baseUrl}${file}`
    const signal = AbortSignal.timeout(timeoutMs)
    const timedOut = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error(`polities: no response for ${url} within ${timeoutMs} ms`)), { once: true }),
    )
    const load = (async () => {
      const r = await opts.fetch(url, { signal })
      if (!r.ok) throw new Error(`polities: ${r.status} fetching ${url}`)
      return (await r.json()) as unknown
    })()
    // Whichever loses is still observed, so neither leaves an unhandled rejection.
    load.catch(() => {})
    timedOut.catch(() => {})
    return Promise.race([load, timedOut])
  }

  function index(): Promise<PolitiesIndex> {
    if (!indexPending) {
      const pending = getJson(POLITIES_INDEX_FILE).then(checkIndex)
      // Drop only this attempt: a retry may already have replaced it.
      pending.catch(() => {
        if (indexPending === pending) indexPending = null
      })
      indexPending = pending
    }
    return indexPending
  }

  // Keep at most `capacity` decoded chunks: drop the least recently requested.
  function trim(): void {
    while (resident.size > capacity) {
      let oldest: string | undefined
      for (const file of resident.keys()) if (oldest === undefined || lastUse.get(file)! < lastUse.get(oldest)!) oldest = file
      resident.delete(oldest!)
    }
  }

  function chunk(idx: PolitiesIndex, year: number): Promise<DecodedChunk> {
    const ref = chunkFor(idx.chunks, year)
    if (!ref) return Promise.reject(new Error(`polities: no chunk serves ${year}`))
    const file = ref.file
    lastUse.set(file, ++clock)
    const held = resident.get(file)
    if (held) return Promise.resolve(held)
    let pending = inflight.get(file)
    if (!pending) {
      pending = getJson(file).then((topo) => decodeChunk(idx, ref, topo as PolitiesChunk))
      inflight.set(file, pending)
      pending.then(
        (decoded) => {
          inflight.delete(file)
          resident.set(file, decoded)
          trim()
        },
        () => inflight.delete(file),
      )
    }
    return pending
  }

  async function unitsAt(year: number | undefined, basis: Basis): Promise<FeatureCollection> {
    const idx = await index()
    // A basis the manifest does not serve is a failed load, not an empty map: no record would match
    // it, and a map with no polities and no error reads as "nobody was here".
    if (!idx.bases.includes(basis)) throw new Error(`polities: the index serves ${idx.bases.join(', ')} borders, not ${basis}`)
    const y = resolveYear(idx, year)
    return resolveUnits(await chunk(idx, y), y, basis)
  }

  const byUse = (files: Iterable<string>): string[] => [...files].sort((a, b) => lastUse.get(a)! - lastUse.get(b)!)
  return { index, unitsAt, resident: () => byUse(resident.keys()), loading: () => [...inflight.keys()] }
}
