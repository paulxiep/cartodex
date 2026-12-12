// Scale policy: which colour scale a dataset draws with, and what a binding may override. Pure
// (types plus the engine's dependency-free vocabulary), so the hash parser, the layer resolver and
// the Node tests share ONE rule.
//   - A nominal dataset's scale (categorical class codes, identity palette indexes) is a property of
//     its data: no override applies, so `polity:linear` parses to `polity`.
//   - An ordered dataset accepts an override only if it names a known ordered scale type.

import { isNominalScale } from '../engine/model'
import type { OrderedScaleType, ScaleSpec } from '../engine/model'
import type { Dataset } from './catalog'

// Keyed by the union so adding an OrderedScaleType without listing it here fails to compile.
const ORDERED_TYPES: Record<OrderedScaleType, true> = { linear: true, log: true, quantile: true, threshold: true, sqrt: true }

function isOrderedType(raw: string): raw is OrderedScaleType {
  return Object.hasOwn(ORDERED_TYPES, raw)
}

/** The override a binding may carry for this dataset: `raw` only when it is a known ordered scale
 *  type AND the dataset's own scale is ordered; anything else (unknown, nominal, or on a
 *  categorical dataset) is no override. */
export function scaleOverrideFor(ds: Dataset, raw: string | undefined): OrderedScaleType | undefined {
  if (raw === undefined || (ds.defaultScale !== undefined && isNominalScale(ds.defaultScale))) return undefined
  return isOrderedType(raw) ? raw : undefined
}

/** The scale spec a dataset draws with in a channel. Nominal datasets (categorical, identity) use
 *  their class table or palette and ignore `override`; ordered ones resolve override, then the
 *  dataset default, then the channel default, carrying the dataset's ramp, pinned breaks and
 *  diverging split. */
export function scaleSpecFor(ds: Dataset, channelDefault: OrderedScaleType, override?: string): ScaleSpec {
  // One branch per nominal type. Exhaustive by compilation: a nominal type left unhandled here
  // reaches the ordered spec below, whose `type` then fails to type-check.
  if (ds.defaultScale === 'categorical') return { type: 'categorical', classes: ds.classes }
  if (ds.defaultScale === 'identity') return { type: 'identity', palette: ds.palette }
  const type = scaleOverrideFor(ds, override) ?? ds.defaultScale ?? channelDefault
  // A dataset may pin explicit threshold breaks (hypsometric levels) and a diverging ramp
  // (sea/land relief); both flow into the scale so bands align to levels and colour to sea level.
  return { type, ramp: ds.defaultRamp, thresholds: ds.defaultThresholds, diverging: ds.defaultDiverging }
}
