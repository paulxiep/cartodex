// GeoTIFF -> ClassGrid decoder (build-time). Accepts exactly the encoding the pinned Koppen-Geiger
// asset uses and throws a specific error for anything else, so a changed release fails loudly
// instead of producing a shifted or mis-scaled map: one band, 8-bit unsigned, EPSG:4326 geographic,
// PixelIsArea, square pixels with an integer number of cells per degree, origin exactly
// (-180, 90), extent exactly the full sphere, nodata 0 (class 0 = no class). `geotiff` is a
// build-only dependency (LZW is not in zlib) and never reaches the browser.

import { fromArrayBuffer } from 'geotiff'
import type { ClassGrid } from './classGrid'

export async function decodeClassGeoTiff(bytes: Uint8Array): Promise<ClassGrid> {
  // Copy into a standalone ArrayBuffer: `bytes` may be a view into a larger pooled buffer.
  const ab = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(ab).set(bytes)
  const tiff = await fromArrayBuffer(ab)
  const image = await tiff.getImage()
  const fail = (why: string): never => { throw new Error(`class GeoTIFF: ${why}`) }

  const width = image.getWidth()
  const height = image.getHeight()
  if (image.getSamplesPerPixel() !== 1) fail(`expected 1 band, found ${image.getSamplesPerPixel()}`)
  if (image.getBitsPerSample(0) !== 8 || image.getSampleFormat(0) !== 1) {
    fail(`expected 8-bit unsigned samples, found ${image.getBitsPerSample(0)}-bit, sample format ${image.getSampleFormat(0)}`)
  }
  const keys = image.getGeoKeys()
  if (!keys) fail('no GeoKeys (not georeferenced)')
  if (keys!.GTModelTypeGeoKey !== 2 || keys!.GeographicTypeGeoKey !== 4326) {
    fail(`expected geographic EPSG:4326, found model type ${keys!.GTModelTypeGeoKey}, geographic type ${keys!.GeographicTypeGeoKey}`)
  }
  if (!image.pixelIsArea()) fail('expected PixelIsArea registration')
  if (image.getGDALNoData() !== 0) fail(`expected nodata 0, found ${image.getGDALNoData()}`)

  const [west, north] = image.getOrigin()
  if (west !== -180 || north !== 90) fail(`expected origin (-180, 90), found (${west}, ${north})`)
  const [rx, ry] = image.getResolution()
  if (rx === undefined || ry === undefined || rx <= 0 || ry >= 0 || Math.abs(rx) !== Math.abs(ry)) {
    fail(`expected square north-up pixels, found resolution (${rx}, ${ry})`)
  }
  const cellsPerDegree = Math.round(1 / rx!)
  if (cellsPerDegree < 1 || cellsPerDegree * rx! !== 1) fail(`expected an integer cells-per-degree, pixel size is ${rx} degrees`)
  if (width !== 360 * cellsPerDegree || height !== 180 * cellsPerDegree) {
    fail(`expected the full sphere (${360 * cellsPerDegree} x ${180 * cellsPerDegree} cells), found ${width} x ${height}`)
  }

  const raster = await image.readRasters({ interleave: true })
  if (!(raster instanceof Uint8Array) || raster.length !== width * height) {
    fail(`unexpected raster payload (${raster.constructor.name}, ${raster.length} samples)`)
  }
  return { width, height, cellsPerDegree, west: -180, north: 90, codes: new Uint8Array(raster) }
}
