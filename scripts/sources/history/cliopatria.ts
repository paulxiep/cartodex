// Historical polities (M9, WP-2): Seshat Cliopatria v0.2.2 (Zenodo record 24518977, CC BY 4.0), a
// dataset of polity borders from 3400 BCE to 2024 CE as dated rows. The release is one ~300 MB
// repository archive; the producer needs only its ~47 MB `cliopatria.geojson.zip` member, which in
// turn holds `cliopatria.geojson`. Both are pinned (sizes, CRC-32, SHA-256), so a new release or a
// changed member fails loudly instead of silently changing the map (G8).
//
// Input, in order:
//   1. a local copy of the member at CLIOPATRIA_LOCAL (env CLIOPATRIA_MEMBER overrides the path),
//      verified against the member pins. The path is gitignored (`*.local`). Seed it by hand with the
//      member bytes (e.g. extracted from the archive) when the Zenodo link is slow;
//   2. otherwise a pinned range read of the member out of the archive on Zenodo, in 2 MiB requests
//      with a long timeout (a single 47 MB response stalled in WP-0, and the link ran at ~25 KB/s),
//      saved to the local path once verified, so it is fetched at most once.
//
// `buildPolities` is the thin builder: pinned input -> features -> the pure family assembly
// (adapters/family.ts). build-data stages, validates and writes the result.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { POLITY_PALETTE_SIZE } from '../../../src/app/polities-format'
import type { PolitiesSource } from '../../../src/app/polities-format'
import type { Basis } from '../../../src/app/geographies'
import { bytesZipSource, checkPinnedBytes, listZipEntries, readPinnedEntry, sha256Hex, urlZipSource } from '../_zip'
import type { MemberPin } from '../_zip'
import { politiesFamily } from './adapters/family'
import type { FamilyOptions, PolitiesFamily } from './adapters/family'
import type { CliopatriaFeature } from './adapters/records'

export const CLIOPATRIA_ARCHIVE_URL =
  'https://zenodo.org/api/records/24518977/files/Seshat-Global-History-Databank/cliopatria-v0.2.2.zip/content'
export const CLIOPATRIA_ARCHIVE_BYTES = 299_979_890

/** The data member of the repository archive. */
export const CLIOPATRIA_MEMBER_PIN: MemberPin = {
  name: 'Seshat-Global-History-Databank-cliopatria-04b4e06/cliopatria.geojson.zip',
  compressedSize: 47_144_946,
  size: 47_151_553,
  crc32: 0xf3242156,
  sha256: '20d8e38baf8ea958d149883bc9b8e10f72c703bfdc79cb655b4fe16534c2f003',
}

/** The GeoJSON inside the member. */
export const CLIOPATRIA_GEOJSON_PIN: MemberPin = {
  name: 'cliopatria.geojson',
  compressedSize: 47_151_419,
  size: 177_317_136,
  crc32: 0x00905b75,
  sha256: 'b099e8dd5efb1e7572b3ad59f5b69e2229fcd1688a46aaaefcb45cd99eb6d8d9',
}

export const CLIOPATRIA_SOURCE: PolitiesSource = {
  name: 'Seshat Global History Databank: Cliopatria',
  version: 'v0.2.2',
  doi: '10.5281/zenodo.24518977',
  license: 'CC BY 4.0',
  sha256: CLIOPATRIA_GEOJSON_PIN.sha256,
}

/** What a family must be to count as THIS producer's release (not merely well-formed): built from
 *  the pinned source, above the floors, every member under the ceiling. build-data skips a rebuild
 *  only for a family that passes it, and the seed preflight refuses anything else. */
export interface PolitiesRelease {
  source: PolitiesSource
  /** the family is refused below these counts (v0.2.2: 1,551 units, 11,504 records) */
  floors: { units: number; records: number }
  /** raw bytes per chunk (WP-0: 900 KiB) */
  ceiling: number
  /** the identity palette size the colours were assigned for (the contract's) */
  palette: number
  /** the first and last year the release serves, inclusive (v0.2.2: 3400 BCE to 2024); gallery
   *  presets are tested to open at a year inside it */
  range: readonly [first: number, last: number]
  /** the one border basis every record asserts; the index must serve exactly this basis, because
   *  the app asks for its geography's basis and draws nothing it is not served */
  basis: Basis
}

export const POLITIES_RELEASE: PolitiesRelease = {
  source: CLIOPATRIA_SOURCE,
  floors: { units: 1_500, records: 11_000 },
  ceiling: 921_600,
  palette: POLITY_PALETTE_SIZE,
  range: [-3400, 2024],
  basis: 'control', // Cliopatria draws who controlled the ground; it has no de jure concept
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
/** Where the verified member is kept between builds (gitignored). */
export const CLIOPATRIA_LOCAL = resolve(ROOT, 'inputs.local', 'cliopatria-v0.2.2', 'cliopatria.geojson.zip')

const SOURCE = 'cliopatria'

/** The member bytes from the local copy if present (verified), else from Zenodo (verified, then
 *  saved locally). */
export async function loadCliopatriaMember(localPath = process.env['CLIOPATRIA_MEMBER'] ?? CLIOPATRIA_LOCAL): Promise<Uint8Array> {
  if (existsSync(localPath)) {
    const bytes = new Uint8Array(readFileSync(localPath))
    checkPinnedBytes(SOURCE, bytes, CLIOPATRIA_MEMBER_PIN)
    console.log(`  polities: member from ${localPath} (pins verified)`)
    return bytes
  }
  console.log(`  polities: no local member at ${localPath}; range-reading it from Zenodo (${(CLIOPATRIA_MEMBER_PIN.compressedSize / 1e6).toFixed(1)} MB)`)
  let reported = 0
  const src = urlZipSource(CLIOPATRIA_ARCHIVE_URL, {
    maxRangeBytes: 2 * 1024 * 1024,
    timeoutMs: 180_000,
    attempts: 5,
    onProgress: (done, total) => {
      if (done - reported >= 8 * 1024 * 1024 || done === total) {
        reported = done
        console.log(`    ${(done / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`)
      }
    },
  })
  const tail = await src.readRange('bytes=-1')
  if (tail.total !== CLIOPATRIA_ARCHIVE_BYTES) {
    throw new Error(`${SOURCE}: archive is ${tail.total} bytes, pinned ${CLIOPATRIA_ARCHIVE_BYTES} (new Zenodo version?)`)
  }
  const bytes = await readPinnedEntry(SOURCE, src, await listZipEntries(src), CLIOPATRIA_MEMBER_PIN)
  mkdirSync(dirname(localPath), { recursive: true })
  const tmp = `${localPath}.tmp-${process.pid}`
  writeFileSync(tmp, bytes)
  renameSync(tmp, localPath)
  console.log(`  polities: member verified and saved to ${localPath}`)
  return bytes
}

/** The pinned GeoJSON's features from the member's bytes. */
export async function readCliopatriaFeatures(member: Uint8Array): Promise<CliopatriaFeature[]> {
  const src = bytesZipSource(member)
  const bytes = await readPinnedEntry(SOURCE, src, await listZipEntries(src), CLIOPATRIA_GEOJSON_PIN)
  if (sha256Hex(bytes) !== CLIOPATRIA_SOURCE.sha256) throw new Error(`${SOURCE}: source digest and GeoJSON pin disagree`)
  const fc = JSON.parse(new TextDecoder().decode(bytes)) as { type?: string; features?: CliopatriaFeature[] }
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Error(`${SOURCE}: ${CLIOPATRIA_GEOJSON_PIN.name} is not a FeatureCollection`)
  return fc.features
}

export type PolitiesBuildOptions = Pick<FamilyOptions, 'ceiling' | 'floors' | 'comparePalettes'> & { target?: number }

/**
 * Load the pinned source and assemble the polities family (not yet written).
 *
 * The packing target defaults to the ceiling itself. Every build repacks from scratch and checks
 * each chunk against the ceiling, so headroom below it protects nothing; what the target changes is
 * where the remainder lands. Greedy packing runs forward in time, so the last chunk (the one the
 * default year, the final year, loads first) is the remainder: at the ceiling it is the smallest of
 * the family. Measured on v0.2.2: 900 KiB and 860 KiB both give 11 chunks, with a last chunk of
 * 440 KB and 759 KB; 800 KiB gives 12.
 */
export async function buildPolities(opts: PolitiesBuildOptions): Promise<PolitiesFamily> {
  const features = await readCliopatriaFeatures(await loadCliopatriaMember())
  return politiesFamily(features, {
    source: CLIOPATRIA_SOURCE,
    basis: POLITIES_RELEASE.basis,
    palette: POLITIES_RELEASE.palette,
    target: opts.target ?? opts.ceiling,
    ceiling: opts.ceiling,
    floors: opts.floors,
    ...(opts.comparePalettes ? { comparePalettes: opts.comparePalettes } : {}),
  })
}
