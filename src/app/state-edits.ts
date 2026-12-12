// The composer's state edits, as pure functions of the REQUESTED state: what a click on the
// geography picker, a channel's select or checkbox, or the base toggle does to the map being asked
// for. Every selection goes through the binding policy against the requested geography, so a
// rejected selection is never added; and `landedState` is the one place the year resolves. Together
// they hold the composer's invariant: the map that lands is exactly the map its emitted hash
// reproduces. Pure (no DOM), so the Node tests drive the same edits the composer makes.

import type { ChannelId } from '../engine/model'
import { acceptsBinding } from './binding-policy'
import type { GeographyId } from './geographies'
import { normalizeState, taxonomyFor } from './hash'
import type { Binding, State } from './state'
import { applySelection } from './taxonomy'
import { resolveYear } from './year-axis'
import type { YearAxis } from './year-axis'

const othersOf = (s: State, channel: ChannelId): Binding[] => s.bindings.filter((b) => b.channel !== channel)

/** Switch geography: keeps the base toggle and every binding the new geography can bind (the rest
 *  drop), and the requested year. An outline of the geography switched to is cleared (it would
 *  duplicate the active units). */
export function withGeography(s: State, geo: GeographyId): State {
  return geo === s.geo ? s : normalizeState({ ...s, geo })
}

/** Set (or clear, with undefined) the reference outline. An outline of the active geography is
 *  refused: the state is returned unchanged. The requested year is kept, so an outline that resolves
 *  at a year opens at it (or, with none, at its axis's last year). */
export function withOutline(s: State, outline: GeographyId | undefined): State {
  if (outline === s.outline || outline === s.geo) return s
  const next: State = { ...s }
  if (outline === undefined) delete next.outline
  else next.outline = outline
  return next
}

/** Turn the unit labels on or off (they draw on the region layer, so with no choropleth or area
 *  binding they are kept but draw nothing). */
export function withLabels(s: State, on: boolean): State {
  if (on === (s.labels === true)) return s
  const next: State = { ...s }
  if (on) next.labels = true
  else delete next.labels
  return next
}

/** Turn the structural base on (first in insertion order, as before) or off. */
export function withBase(s: State, on: boolean): State {
  const others = othersOf(s, 'base')
  return { ...s, bindings: on ? [{ channel: 'base', dataset: 'land' }, ...others] : others }
}

/** Put one dataset (or none) in a single-occupancy channel. A dataset the requested geography
 *  cannot bind is refused: the state is returned unchanged. */
export function withSingle(s: State, channel: ChannelId, dataset: string | null): State {
  if (dataset && !acceptsBinding(channel, dataset, s.geo)) return s
  const bindings = othersOf(s, channel)
  if (dataset) bindings.push({ channel, dataset })
  return { ...s, bindings }
}

/** Toggle a dataset in a multi-occupancy channel, cascading through the channel's taxonomy (lanes,
 *  seaports). Turning on a dataset the requested geography cannot bind is refused, and anything the
 *  cascade would add that it cannot bind is left out. */
export function withMulti(s: State, channel: ChannelId, dataset: string, on: boolean): State {
  if (on && !acceptsBinding(channel, dataset, s.geo)) return s
  const current = s.bindings.filter((b) => b.channel === channel).map((b) => b.dataset)
  const sel = [...applySelection(taxonomyFor(channel), current, dataset, on)].filter((d) => acceptsBinding(channel, d, s.geo))
  return { ...s, bindings: [...othersOf(s, channel), ...sel.map((d) => ({ channel, dataset: d }))] }
}

/** The state an apply lands: the requested one with its year resolved on the temporal geography's
 *  axis (absent → last, clamped, 0 → 1 BCE). Without an axis (none, or it failed) the requested year
 *  is kept as asked, so a retry still asks for it. */
export function landedState(target: State, axis: YearAxis | undefined): State {
  if (!axis) return target
  const year = resolveYear(axis, target.year)
  return year === target.year ? target : { ...target, year }
}
