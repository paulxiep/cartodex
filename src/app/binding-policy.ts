// Binding policy: whether a dataset may be placed in a channel on a geography. Pure (types plus the
// engine's dependency-free vocabulary and the pure registries), so the hash parser, the state
// normalizer, the composer's option list and the Node tests share ONE rule.
//   - The dataset's kind is the kind the channel binds (a structural channel binds none).
//   - A region dataset joins to one geography's unit ids, so it binds only on that geography.
//   - Nominal values are class codes, not magnitudes: only a colour channel can encode them.

import { CHANNELS } from '../engine/channels'
import { isNominalScale } from '../engine/model'
import type { Channel, ChannelId } from '../engine/model'
import { DATASETS } from './catalog'
import type { Dataset } from './catalog'
import type { GeographyId } from './geographies'

// Region rows that name no geography predate geographies: they are keyed by ISO numeric countries.
const LEGACY_UNITS: GeographyId = 'modern'

export function bindable(channel: Channel, ds: Dataset, geo: GeographyId): boolean {
  if (channel.datasetKind === undefined || channel.datasetKind !== ds.kind) return false
  if (ds.kind === 'region' && (ds.units ?? LEGACY_UNITS) !== geo) return false
  if (channel.encodes !== 'color' && ds.defaultScale !== undefined && isNominalScale(ds.defaultScale)) return false
  return true
}

/**
 * `items` with the usable ones first, each side keeping its given order (a stable partition). The
 * composer lists a channel's dataset groups this way: the groups holding a dataset the requested
 * geography can bind come first, and the rest stay listed, greyed out, below them. So switching to
 * historical polities brings their datasets to the top of the colour picker, and switching back
 * restores the catalog order.
 */
export function usableFirst<T>(items: readonly T[], usable: (item: T) => boolean): T[] {
  return [...items.filter(usable), ...items.filter((item) => !usable(item))]
}

/** Whether a selection may be accepted into the REQUESTED map on `geo`: the dataset exists and
 *  `bindable` holds there. The composer asks this of every selection before adding it (and greys
 *  out the options it rejects), using the geography just requested, not the one last drawn, so a map
 *  never lands with a binding its own hash would drop. The structural base binds no dataset and is
 *  always accepted. */
export function acceptsBinding(channel: ChannelId, datasetId: string, geo: GeographyId): boolean {
  if (CHANNELS[channel].capacity === 'structural') return true
  const ds = DATASETS[datasetId]
  return ds !== undefined && bindable(CHANNELS[channel], ds, geo)
}
