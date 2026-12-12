// Values read off a geography's resolved units: the `{ mode: 'unit', field }` source. Pure (no
// fetch, no import.meta), so the Node tests exercise the reader the layers use.

import { extent } from 'd3-array'
import type { Feature, FeatureCollection } from 'geojson'
import type { UnitField, UnitNameField } from './geographies'

export interface UnitValues {
  /** keyed by the unit's feature id: the same ids the region layer joins on */
  values: Map<string | number, number>
  domain: [number, number]
}

/** One value per unit carrying a finite number in `field`, keyed by its id. Zero is a value (a
 *  palette index 0, an area of 0); a missing or non-finite field, or a unit without an id, is
 *  skipped, so it reads as no data. */
export function unitFieldValues(units: FeatureCollection, field: UnitField): UnitValues {
  const values = new Map<string | number, number>()
  for (const f of units.features) {
    const v: unknown = f.properties?.[field]
    if (f.id != null && typeof v === 'number' && Number.isFinite(v)) values.set(f.id, v)
  }
  const [lo, hi] = extent(values.values())
  return { values, domain: [lo ?? 0, hi ?? 1] }
}

// Renamed copies, one per source feature and field, so a scrub within a resident chunk returns the
// same objects (the renderer's per-feature caches stay warm) and they are dropped with the chunk.
const renamed = new Map<UnitNameField, WeakMap<Feature, Feature>>()

/** The units with each one's tooltip `name` taken from `field` (a unit's name within its composite);
 *  ids, geometry and every other property are unchanged, so values still join by id. A unit without
 *  that text, or whose text is its name already, is returned as is. */
export function unitsNamedBy(units: FeatureCollection, field: UnitNameField): FeatureCollection {
  let cache = renamed.get(field)
  if (!cache) renamed.set(field, (cache = new WeakMap()))
  const features = units.features.map((f) => {
    const text: unknown = f.properties?.[field]
    if (typeof text !== 'string' || text === f.properties?.['name']) return f
    let copy = cache.get(f)
    if (!copy) cache.set(f, (copy = { ...f, properties: { ...f.properties, name: text } }))
    return copy
  })
  return { ...units, features }
}
