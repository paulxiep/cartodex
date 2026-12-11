// Values read off a geography's resolved units: the `{ mode: 'unit', field }` source. Pure (no
// fetch, no import.meta), so the Node tests exercise the reader the layers use.

import { extent } from 'd3-array'
import type { FeatureCollection } from 'geojson'
import type { UnitField } from './geographies'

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
