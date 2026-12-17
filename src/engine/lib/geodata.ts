// Geometry loading helpers. Geometry (country/land shapes) is open-licensed, fetched then decoded
// from TopoJSON to GeoJSON, and cached by URL so multiple layers/views share one fetch. This is
// generic geometry, not a topic dataset, so it belongs in the engine. Each loader takes a URL: the
// app passes self-hosted multi-resolution tiers (WP-2 lazy geometry), while the built-in default
// below keeps the engine usable standalone.
//
// loadFeatures decodes any named object (so a dataset can ship its own shapes, e.g. historical
// polities); loadCountries is loadFeatures for the `countries` object. A seamless land fill needs
// no merged geometry: the base primitive's `dissolve` style draws country shapes as one path.

import { feature, mesh } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import type { Feature, FeatureCollection, MultiLineString } from 'geojson'

/** Engine standalone default: world-atlas 50m (Natural Earth derived), keyed by ISO 3166-1 numeric.
 *  The app overrides this with same-origin tier URLs; a package consumer that passes no URL still
 *  gets working geometry from the CDN. */
const WORLD_50M = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json'

const cache = new Map<string, Promise<Topology>>()
// Decoded geometry, shared by every layer drawn from the same object (land, borders, choropleth,
// cartogram, bubbles), so one apply decodes a tier once and the cull's per-feature bounds cache is
// shared too. Consumers must not mutate the features.
const featureCache = new Map<string, Promise<FeatureCollection>>()

// A failed fetch or decode is evicted, so the next load retries instead of replaying the failure for
// the session (an app can request new geometry URLs mid-session, e.g. finer tiers on zoom).
function memo<T>(store: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let pending = store.get(key)
  if (!pending) {
    pending = load()
    pending.catch(() => store.delete(key))
    store.set(key, pending)
  }
  return pending
}

function loadTopology(url: string): Promise<Topology> {
  return memo(cache, url, () =>
    fetch(url).then((r) => {
      if (!r.ok) throw new Error(`geodata: ${r.status} fetching ${url}`)
      return r.json() as Promise<Topology>
    }),
  )
}

/** Decode one named object as a FeatureCollection. Throws if the topology lacks it, so a wrong
 *  object name fails loudly instead of rendering an empty layer. */
export function featuresOf(topo: Topology, objectName: string): FeatureCollection {
  const object = topo.objects[objectName]
  if (!object) throw new Error(`geodata: no object "${objectName}" in topology`)
  const decoded = feature(topo, object) as unknown as Feature | FeatureCollection
  // topojson-client returns a bare Feature for a non-collection object; callers get one shape.
  return decoded.type === 'FeatureCollection' ? decoded : { type: 'FeatureCollection', features: [decoded] }
}

/** Features of `objectName` from the TopoJSON at `url`; each feature `id` is whatever the source set.
 *  Decoded once per URL and object, and shared: callers must not mutate the result. */
export function loadFeatures(url: string, objectName: string): Promise<FeatureCollection> {
  return memo(featureCache, `${objectName}\n${url}`, async () => featuresOf(await loadTopology(url), objectName))
}

/** Countries as a FeatureCollection; each feature `id` is the ISO numeric code. */
export function loadCountries(url = WORLD_50M): Promise<FeatureCollection> {
  return loadFeatures(url, 'countries')
}

/** Country borders as a single MultiLineString feature (shared-edge mesh). */
export async function loadBorders(url = WORLD_50M): Promise<Feature<MultiLineString>> {
  const topo = await loadTopology(url)
  const countries = topo.objects['countries'] as GeometryCollection
  const geometry = mesh(topo, countries, (a, b) => a !== b)
  return { type: 'Feature', geometry, properties: {} }
}

/** Land outline (the topology's `land` object), useful as a globe/base fill. */
export function loadLand(url = WORLD_50M): Promise<FeatureCollection> {
  return loadFeatures(url, 'land')
}
