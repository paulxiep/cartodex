// The non-contiguous cartogram's scale: each region is scaled in place by k = sqrt(input / ref), so
// its drawn area grows by input / ref. The input is the layer's `area.weights` when the app supplies
// them, else `area.values` (the M8 meaning: the value itself sizes the region). Normalising by the
// raw max makes a single extreme region (a dense city-state under population density) shrink every
// other to a dot, so the reference is a robust high quantile (p90), which puts typical regions near
// 1x, and k is clamped so outliers cap out instead of dominating.

import { quantile } from 'd3-array'
import type { ResolvedLayer } from '../types'

export const AREA_CLAMP = 2.5

type Id = string | number

/** Each region's scale factor by id (undefined for a region without an input), or null when the
 *  layer has no area binding or no positive input to normalise by. */
export function areaScales(area: ResolvedLayer['area']): ((id: Id) => number | undefined) | null {
  if (!area) return null
  const input = area.weights ?? area.values
  const positives = [...input.values()].filter((v) => v > 0).sort((a, b) => a - b)
  const ref = quantile(positives, 0.9)
  if (!ref || !(ref > 0)) return null
  return (id) => {
    const v = input.get(id)
    return v == null ? undefined : Math.min(AREA_CLAMP, Math.sqrt(Math.max(v, 0) / ref))
  }
}
