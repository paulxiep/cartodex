// What a region dataset's value means when it drives the area (cartogram) channel. The engine scales
// each region's drawn area by its input over a p90 reference (engine lib/cartogram.ts). For most
// datasets the input is the value itself (`magnitude`: population sizes a country). A value that is
// itself an area would then count the region's geographic area twice (a region already drawn twice
// as large, scaled by twice the value, covers four times as much), so a `density` dataset hands the
// engine weights instead: value over the region's own drawn area, which makes the drawn area track
// the value on an equal-area view. The tooltip still shows the value. Pure, so the Node tests run it.

import { geoArea } from 'd3-geo'
import type { FeatureCollection } from 'geojson'

/** `magnitude`: the value sizes the region (M8). `density`: the value is an area (km²); the region
 *  is drawn with that area, relative to the others. */
export type CartogramMode = 'magnitude' | 'density'

/** Mean Earth radius, km (IUGG), to turn steradians into km². */
const EARTH_RADIUS_KM = 6371.0088

type Id = string | number

const WEIGHTS: Record<CartogramMode, (units: FeatureCollection, values: ReadonlyMap<Id, number>) => Map<Id, number> | undefined> = {
  magnitude: () => undefined,
  density: (units, values) => {
    const weights = new Map<Id, number>()
    for (const f of units.features) {
      const v = f.id == null ? undefined : values.get(f.id)
      // The whole unit, every part: one factor per unit, applied about each part's own centre.
      const km2 = f.geometry ? geoArea(f) * EARTH_RADIUS_KM ** 2 : 0
      if (v != null && km2 > 0) weights.set(f.id!, v / km2)
    }
    return weights
  },
}

/** The engine's scale input for an area binding under `mode`, from the whole (unsplit) units:
 *  undefined when the values themselves are the input. */
export function cartogramWeights(mode: CartogramMode, units: FeatureCollection, values: ReadonlyMap<Id, number>): Map<Id, number> | undefined {
  return WEIGHTS[mode](units, values)
}
