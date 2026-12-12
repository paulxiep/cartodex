// Composer state and its URL-hash encoding. State is the active view, the geography the map is drawn
// on, and a set of channel bindings; `toHash` encodes it as
// `#view=<id>&<channel>=<dataset>[:<scale>][,<dataset2>…][&month=<m>][&geo=<id>][&outline=<id>][&year=<y>][&labels=1]`
// so any map is shareable/deep-linkable. This module is deliberately engine/d3-free (it imports only
// the pure registries), so the gallery - which reaches it via presets → presetHash → toHash - stays
// engine-free. The inverse, parseHash, lives in hash.ts (also pure, so the Node tests reach it).
import type { ChannelId, OrderedScaleType, ViewId } from '../engine'
import { DATASETS } from './catalog'
import { DEFAULT_GEOGRAPHY, GEOGRAPHIES } from './geographies'
import type { GeographyId } from './geographies'

/** A dataset placed in a display channel, with an optional colour-scale override. The structural
 *  `base` channel binds no dataset; its binding carries the literal `land`. */
export interface Binding {
  channel: ChannelId
  dataset: string
  scale?: OrderedScaleType
}

export interface State {
  view: ViewId
  /** the geography region datasets join to and whose borders the base draws. */
  geo: GeographyId
  bindings: Binding[]
  /** active month (1-12) for temporal datasets (winds/currents/SST); ignored by the rest. */
  month: number
  /** requested year, for a geography (active or outline) that resolves at a year; absent until one
   *  is requested or resolved. */
  year?: number
  /** a second geography drawn as a stroke-only reference outline; never equal to `geo`. */
  outline?: GeographyId
  /** name the units on the region layer (choropleth or cartogram); absent is off. */
  labels?: true
}

/** Default month when neither the hash nor a preset pins one: the current calendar month, so a
 *  temporal map opens seasonally relevant. */
export const defaultMonth = (): number => new Date().getMonth() + 1

/** The geography whose year axis the map follows: the active geography when it resolves at a year,
 *  else the outline when that does; undefined when neither does. */
export function yearGeography(s: Pick<State, 'geo' | 'outline'>): GeographyId | undefined {
  if (GEOGRAPHIES[s.geo].temporal === 'year') return s.geo
  return s.outline !== undefined && GEOGRAPHIES[s.outline].temporal === 'year' ? s.outline : undefined
}

/** Whether the map has a year axis: the active or the outline geography resolves at a year. The one
 *  predicate for the hash (parse and encode) and the year control. */
export function yearActive(s: Pick<State, 'geo' | 'outline'>): boolean {
  return yearGeography(s) !== undefined
}

// Parameter order: view, the bindings in insertion order, month; then the geography context, each
// part only when it departs from the default (geo), is set (outline) or applies (year). A modern map
// therefore emits exactly its pre-geography hash.
export function toHash(state: State): string {
  const parts = [`view=${state.view}`]
  const byChannel = new Map<ChannelId, Binding[]>()
  for (const b of state.bindings) {
    const list = byChannel.get(b.channel) ?? (byChannel.set(b.channel, []), byChannel.get(b.channel)!)
    list.push(b)
  }
  for (const [channel, list] of byChannel) {
    const value =
      channel === 'base'
        ? 'land'
        : list.map((b) => (b.scale ? `${b.dataset}:${b.scale}` : b.dataset)).join(',')
    parts.push(`${channel}=${value}`)
  }
  // Encode the month only when a temporal layer is bound, so non-temporal maps keep clean, stable hashes.
  if (state.bindings.some((b) => DATASETS[b.dataset]?.temporal)) parts.push(`month=${state.month}`)
  if (state.geo !== DEFAULT_GEOGRAPHY) parts.push(`geo=${state.geo}`)
  if (state.outline !== undefined) parts.push(`outline=${state.outline}`)
  if (state.year !== undefined && yearActive(state)) parts.push(`year=${state.year}`)
  if (state.labels) parts.push('labels=1')
  return `#${parts.join('&')}`
}
