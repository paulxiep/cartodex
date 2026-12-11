// The colour legend: for each active colour channel, a compact swatch strip with domain
// endpoints so a reader can map colour back to value. It resolves each entry through the
// engine's `resolveColorScale` - the SAME resolver the primitives fill with - and samples the
// returned `color` for its swatches, so the legend can never drift from the map. Sequential and
// diverging scales render as a sampled gradient; quantile and threshold render as discrete bands;
// categorical renders a class list (chip + label per present class).
// Endpoints show `≤`/`≥` when the domain is clamped, and a centre tick at the pivot when diverging.

import { resolveColorScale } from '../engine'
import type { CategoricalScale, OrderedScale, ResolvedScale } from '../engine'
import type { LegendEntry } from './layers'

type Kind = ResolvedScale['kind']
/** The resolved-scale member a kind belongs to, read off the union itself: `OrderedScale` for the
 *  four ordered kinds, `CategoricalScale` for `categorical`, and whatever a future kind's own member
 *  is. Never "everything except categorical", so a new kind cannot leak into the numeric helpers. */
type ScaleOf<K extends Kind, S extends ResolvedScale = ResolvedScale> = S extends { kind: infer SK } ? (K extends SK ? S : never) : never
/** What a kind draws under its title, or null when it has nothing to show (an empty class list). */
type Body<K extends Kind> = (rs: ScaleOf<K>) => HTMLElement[] | null

const RAMP_SAMPLES = 24

/** Compact number format: magnitudes get k/M/B, mid values round to integers, small keep decimals. */
function fmt(v: number): string {
  if (!Number.isFinite(v)) return ''
  const a = Math.abs(v)
  if (a === 0) return '0'
  if (a >= 10000) return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v)
  if (a >= 100) return Math.round(v).toLocaleString()
  if (a >= 1) return String(Math.round(v * 10) / 10)
  return String(Math.round(v * 100) / 100)
}

/** A continuous gradient sampled from the resolved colour function across the shown domain. */
function gradientStrip(rs: OrderedScale): HTMLElement {
  const [lo, hi] = rs.domain
  const stops = Array.from({ length: RAMP_SAMPLES }, (_, i) => {
    const t = i / (RAMP_SAMPLES - 1)
    return rs.color(lo + (hi - lo) * t) ?? 'transparent'
  })
  const strip = document.createElement('div')
  strip.className = 'legend-strip'
  strip.style.background = `linear-gradient(to right, ${stops.join(',')})`
  return strip
}

/** A discrete band strip: one cell per bucket, coloured by sampling the scale inside each band. */
function bandStrip(rs: OrderedScale): HTMLElement {
  const b = rs.breaks ?? []
  const strip = document.createElement('div')
  strip.className = 'legend-strip legend-bands'
  // n breaks make n+1 bands; sample each band's midpoint (open ends extrapolated by one gap) so
  // the cell colour equals the bucket colour the renderer uses.
  const reps: number[] = []
  for (let i = 0; i <= b.length; i++) {
    const lo = i === 0 ? 2 * b[0]! - (b[1] ?? b[0]! + 1) : b[i - 1]!
    const hi = i === b.length ? 2 * b[b.length - 1]! - (b[b.length - 2] ?? b[b.length - 1]! - 1) : b[i]!
    reps.push((lo + hi) / 2)
  }
  for (const v of reps) {
    const cell = document.createElement('div')
    cell.className = 'legend-cell'
    cell.style.background = rs.color(v) ?? 'transparent'
    strip.appendChild(cell)
  }
  return strip
}

/** The numeric endpoints row (clamp marks, optional pivot tick) shared by every ordered kind. */
function scaleRow(rs: OrderedScale): HTMLElement {
  const scale = document.createElement('div')
  scale.className = 'legend-scale'
  const low = document.createElement('span')
  low.textContent = (rs.clampedLow ? '≤ ' : '') + fmt(rs.domain[0])
  scale.appendChild(low)
  if (rs.pivot != null) {
    const mid = document.createElement('span')
    mid.className = 'legend-pivot'
    mid.textContent = fmt(rs.pivot)
    scale.appendChild(mid)
  }
  const high = document.createElement('span')
  high.textContent = (rs.clampedHigh ? '≥ ' : '') + fmt(rs.domain[1])
  scale.appendChild(high)
  return scale
}

/** A class list: one row per present class, its chip sampled from the resolved colour function
 *  (so it is the map's colour by construction) beside the declared label. */
function classList(rs: CategoricalScale): HTMLElement[] | null {
  if (rs.classes.length === 0) return null
  const list = document.createElement('div')
  list.className = 'legend-classes'
  for (const cls of rs.classes) {
    const row = document.createElement('div')
    row.className = 'legend-class'
    const chip = document.createElement('span')
    chip.className = 'legend-chip'
    chip.style.background = rs.color(cls.value) ?? 'transparent'
    const label = document.createElement('span')
    label.className = 'legend-class-label'
    label.textContent = cls.label
    row.append(chip, label)
    list.appendChild(row)
  }
  return [list]
}

// One renderer per resolved-scale kind, exhaustive by construction: a new kind without an entry
// fails to compile. `null` states "no legend" for a kind explicitly.
const RENDERERS: { [K in Kind]: Body<K> | null } = {
  sequential: (rs) => [gradientStrip(rs), scaleRow(rs)],
  diverging: (rs) => [gradientStrip(rs), scaleRow(rs)],
  quantile: (rs) => [bandStrip(rs), scaleRow(rs)],
  threshold: (rs) => [bandStrip(rs), scaleRow(rs)],
  categorical: classList,
  identity: null,
}

/** The entry's element, or null when its kind has no legend or nothing to list. */
function entryEl(entry: LegendEntry): HTMLElement | null {
  const rs = resolveColorScale(entry.values, entry.scale)
  // The table is exhaustive per kind; indexing it by the runtime kind loses the correlation, so
  // widen the one lookup.
  const render = RENDERERS[rs.kind] as Body<Kind> | null
  const body = render?.(rs) ?? null
  if (!body) return null

  const el = document.createElement('div')
  el.className = 'legend-entry'
  const title = document.createElement('div')
  title.className = 'legend-title'
  title.textContent = entry.label
  el.append(title, ...body)
  return el
}

/** Render (or clear) the legend for the active colour channels. Hidden when none actually rendered. */
export function renderLegend(container: HTMLElement, entries: LegendEntry[]): void {
  const els = entries.map(entryEl).filter((el): el is HTMLElement => el != null)
  container.replaceChildren(...els)
  container.hidden = els.length === 0
}
