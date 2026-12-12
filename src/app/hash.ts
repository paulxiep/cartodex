// Hash policy: parse a URL hash into composer State and keep a State consistent. The inverse of
// state.ts's toHash. Pure and Node-importable: views and channels come from the engine's
// dependency-free registries (views/meta, channels), never the `../engine` barrel (d3/DOM), so the
// Node tests exercise the same parser the composer runs.
//
// Parse order follows dependency: the geography first (it decides which region datasets bind), then
// the reference outline, then the year (it applies only when either geography resolves at a year),
// then the month, then the bindings. Anything unknown or ineligible is dropped, never guessed.

import { CHANNELS, CHANNEL_LIST } from '../engine/channels'
import type { ChannelId } from '../engine/model'
import { VIEW_META } from '../engine/views/meta'
import type { ViewId } from '../engine/types'
import { bindable } from './binding-policy'
import { DATASETS, LANE_TAXONOMY, PORT_TAXONOMY } from './catalog'
import { DEFAULT_GEOGRAPHY, isGeographyId } from './geographies'
import { canonicalYear } from './polities-format'
import { parseSignedYear } from './year-axis'
import type { GeographyId } from './geographies'
import { scaleOverrideFor } from './scale-policy'
import { yearActive } from './state'
import type { Binding, State } from './state'
import { normalizeSelection } from './taxonomy'
import type { Taxonomy } from './taxonomy'

// Channels whose multi-select is a hierarchy. The taxonomy processor (taxonomy.ts) does the work;
// this supplies the right taxonomy per channel (empty → flat multi-select).
const CHANNEL_TAXONOMY: Partial<Record<ChannelId, Taxonomy>> = { lane: LANE_TAXONOMY, marker: PORT_TAXONOMY }
export const taxonomyFor = (channel: ChannelId): Taxonomy => CHANNEL_TAXONOMY[channel] ?? {}

function isViewId(raw: string | null): raw is ViewId {
  return raw != null && Object.hasOwn(VIEW_META, raw)
}

/**
 * The `year=` parameter: a strictly written signed integer (`parseSignedYear`). An absent, empty or
 * malformed parameter is no year, which the year axis later reads as its last year. Year 0 reads as
 * 1 BCE (-1).
 */
export function parseYear(raw: string | null): number | undefined {
  const year = raw == null ? undefined : parseSignedYear(raw)
  return year === undefined ? undefined : canonicalYear(year)
}

/**
 * Parse a URL hash into State, validated against the view and channel registries, the geography
 * registry and the dataset catalog. A legacy link that yields no binding on the default geography
 * (empty, view-only, or only stale datasets) opens `fallback`, as before geographies existed; a link
 * naming another geography or an outline keeps that context even with every binding rejected.
 *
 * `basis=` is reserved for geographies that offer more than one basis; none does yet, so it is not
 * read and every geography draws its default basis.
 */
export function parseHash(hash: string, fallback: State): State {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const viewRaw = params.get('view')
  const view = isViewId(viewRaw) ? viewRaw : fallback.view

  const geoRaw = params.get('geo')
  const geo: GeographyId = geoRaw != null && isGeographyId(geoRaw) ? geoRaw : DEFAULT_GEOGRAPHY
  // A reference outline: another registered geography, drawn stroke-only over the map. One equal to
  // the active geography, or unknown, is dropped.
  const outlineRaw = params.get('outline')
  const outline = outlineRaw != null && isGeographyId(outlineRaw) && outlineRaw !== geo ? outlineRaw : undefined
  const year = yearActive({ geo, outline }) ? parseYear(params.get('year')) : undefined
  // Labels: `labels=1` turns them on; any other value, or none, is off.
  const labels = params.get('labels') === '1'

  const monthRaw = Number(params.get('month'))
  const month = Number.isInteger(monthRaw) && monthRaw >= 1 && monthRaw <= 12 ? monthRaw : fallback.month

  const bindings: Binding[] = []
  for (const channel of CHANNEL_LIST) {
    const raw = params.get(channel.id)
    if (raw == null) continue
    if (channel.id === 'base') {
      bindings.push({ channel: 'base', dataset: 'land' })
      continue
    }
    const items = raw.split(',').filter(Boolean)
    const chosen = channel.capacity === 'single' ? items.slice(0, 1) : items
    for (const item of chosen) {
      const [dataset, suffix] = item.split(':')
      const ds = dataset ? DATASETS[dataset] : undefined
      if (!ds || !bindable(channel, ds, geo)) continue
      const scale = scaleOverrideFor(ds, suffix)
      bindings.push({ channel: channel.id, dataset: ds.id, ...(scale ? { scale } : {}) })
    }
  }

  if (!bindings.length && geo === DEFAULT_GEOGRAPHY && outline === undefined && !labels) return fallback
  return {
    view,
    geo,
    bindings,
    month,
    ...(year !== undefined ? { year } : {}),
    ...(outline !== undefined ? { outline } : {}),
    ...(labels ? { labels: true as const } : {}),
  }
}

/**
 * Make a State consistent: expand and promote each taxonomy channel's selection (a deep link with
 * only a parent expands to its subtree), drop bindings the active geography cannot bind (a region
 * dataset keyed to another geography, a nominal dataset on a size channel), and clear an outline
 * that duplicates the active geography. The structural base binding is always kept. View
 * compatibility is NOT applied here: an area binding survives a temporary switch to a view that
 * cannot draw it, and `compatible` keeps deciding what renders.
 */
export function normalizeState(s: State): State {
  let bindings = s.bindings
  for (const channel of Object.keys(CHANNEL_TAXONOMY) as ChannelId[]) {
    const ids = bindings.filter((b) => b.channel === channel).map((b) => b.dataset)
    if (!ids.length) continue
    const norm = [...normalizeSelection(taxonomyFor(channel), ids)]
    bindings = [...bindings.filter((b) => b.channel !== channel), ...norm.map((dataset) => ({ channel, dataset }))]
  }
  bindings = bindings.filter((b) => {
    if (b.channel === 'base') return true
    const ds = DATASETS[b.dataset]
    return ds !== undefined && bindable(CHANNELS[b.channel], ds, s.geo)
  })
  const { outline, ...rest } = s
  return { ...rest, bindings, ...(outline !== undefined && outline !== s.geo ? { outline } : {}) }
}
