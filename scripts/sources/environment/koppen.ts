// Koppen-Geiger climate classification input (M8, source half): Beck et al. 2023, Scientific Data,
// Figshare article 21789074 version 2 (DOI 10.6084/m9.figshare.21789074.v2), CC BY 4.0 per the
// versioned DataCite record. The release is one 130 MB zip; the `1991_2020` 0.5 degree GeoTIFF and
// `legend.txt` are range-read out of it (about 85 KB transferred). Every pin below is checked on
// each fetch, so a new Figshare version or a changed member fails loudly instead of silently
// changing the map. The builder that turns the grid into a snapshot is a separate step.

import { createHash } from 'node:crypto'
import { listZipEntries, readZipEntry, urlZipSource } from '../_zip'
import type { ZipEntry } from '../_zip'
import type { ClassGrid } from './adapters/classGrid'
import { decodeClassGeoTiff } from './adapters/classRaster'

export interface KoppenMemberPin {
  name: string
  compressedSize: number
  size: number
  /** CRC-32 from the zip central directory */
  crc32: number
  /** SHA-256 of the decompressed member */
  sha256: string
}

export const KOPPEN_ARCHIVE_URL = 'https://ndownloader.figshare.com/files/61012822'
export const KOPPEN_ARCHIVE_BYTES = 130_618_411

export const KOPPEN_TIF_PIN: KoppenMemberPin = {
  name: '1991_2020/koppen_geiger_0p5.tif',
  compressedSize: 19_734,
  size: 21_538,
  crc32: 0x19eee693,
  sha256: 'd48c432dd4556963b25bda2405885d70eae899096c62e46b5e3ce8833e09c6f0',
}

export const KOPPEN_LEGEND_PIN: KoppenMemberPin = {
  name: 'legend.txt',
  compressedSize: 870,
  size: 2_410,
  crc32: 0x5af8b89c,
  sha256: '2ede2ad270a036cc11c31705a2c1dbf0314a8cf011fc972cd4a9665e3339e5e5',
}

export interface KoppenLegendRow {
  code: number
  symbol: string
  description: string
  rgb: [number, number, number]
}

/** Parse `legend.txt` rows: `   1:  Af   Tropical, rainforest      [0 0 255]`. Prose lines are ignored. */
export function parseKoppenLegend(text: string): KoppenLegendRow[] {
  const rows: KoppenLegendRow[] = []
  const re = /^\s*(\d+):\s+(\S+)\s+(.+?)\s+\[(\d+)\s+(\d+)\s+(\d+)\]\s*$/
  for (const line of text.split(/\r?\n/)) {
    const m = re.exec(line)
    if (!m) continue
    rows.push({
      code: Number(m[1]),
      symbol: m[2]!,
      description: m[3]!,
      rgb: [Number(m[4]), Number(m[5]), Number(m[6])],
    })
  }
  return rows
}

const hex = (n: number): string => n.toString(16).padStart(8, '0')

function pinnedEntry(entries: ZipEntry[], pin: KoppenMemberPin): ZipEntry {
  const e = entries.find((x) => x.name === pin.name)
  if (!e) throw new Error(`koppen: member "${pin.name}" not found in the archive`)
  if (e.compressedSize !== pin.compressedSize || e.size !== pin.size) {
    throw new Error(`koppen: "${pin.name}" is ${e.compressedSize}/${e.size} bytes (compressed/uncompressed), pinned ${pin.compressedSize}/${pin.size}`)
  }
  if (e.crc32 !== pin.crc32) {
    throw new Error(`koppen: "${pin.name}" central-directory CRC-32 ${hex(e.crc32)} differs from pinned ${hex(pin.crc32)}`)
  }
  return e
}

function checkSha(name: string, bytes: Uint8Array, pin: KoppenMemberPin): void {
  const sha = createHash('sha256').update(bytes).digest('hex')
  if (sha !== pin.sha256) throw new Error(`koppen: SHA-256 of "${name}" is ${sha}, pinned ${pin.sha256}`)
}

/** Range-read the pinned members, verify every pin, and decode the raster. */
export async function fetchKoppenInputs(): Promise<{ grid: ClassGrid; legend: string }> {
  const src = urlZipSource(KOPPEN_ARCHIVE_URL)
  const tail = await src.readRange('bytes=-1')
  if (tail.total !== KOPPEN_ARCHIVE_BYTES) {
    throw new Error(`koppen: archive is ${tail.total} bytes, pinned ${KOPPEN_ARCHIVE_BYTES} (new Figshare version?)`)
  }
  const entries = await listZipEntries(src)
  const tifEntry = pinnedEntry(entries, KOPPEN_TIF_PIN)
  const legendEntry = pinnedEntry(entries, KOPPEN_LEGEND_PIN)
  const tif = await readZipEntry(src, tifEntry) // size + CRC-32 verified inside
  const legendBytes = await readZipEntry(src, legendEntry)
  checkSha(KOPPEN_TIF_PIN.name, tif, KOPPEN_TIF_PIN)
  checkSha(KOPPEN_LEGEND_PIN.name, legendBytes, KOPPEN_LEGEND_PIN)
  const grid = await decodeClassGeoTiff(tif)
  return { grid, legend: new TextDecoder().decode(legendBytes) }
}
