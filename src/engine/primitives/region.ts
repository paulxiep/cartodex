// `region` primitive: per-region area features, optionally coloured and/or area-scaled.
//   choropleth binding -> fill each region by its value through the layer's colour scale.
//   area binding       -> scale each region in place around its centroid by a second
//                         value (a non-contiguous cartogram), on an equal-area base.
// Both compose on ONE path set, so a colored cartogram is just both bindings present. The
// primitive is ignorant of "cartogram mode": it only sees optional `values`+`scale` (fill)
// and optional `area` (transform); the app decides which bindings are present.

import { quantile } from 'd3-array'
import type { Feature } from 'geojson'
import type { GeoPath } from 'd3-geo'
import type { PrimitiveRenderer, ResolvedLayer, RenderContext, SvgGroup } from '../types'
import { resolveColorScale, valueOf } from '../lib/scales'
import type { ResolvedScale } from '../lib/scales'
import { showTooltip, hideTooltip } from '../lib/tooltip'

const NO_DATA = '#222831'

/** A feature's tooltip value, tagged with the binding it came from. The source travels with the
 *  number until it is formatted: a colour value is the scale's to format (a class code reads as
 *  its class label), while an area value is always a magnitude, so an area of 7 must never be
 *  passed to a categorical scale's `label` and read as class 7. */
interface TooltipValue {
  source: 'color' | 'area'
  value: number
}

function readValue(layer: ResolvedLayer, f: Feature): TooltipValue | undefined {
  const v = valueOf(layer, f)
  if (v != null) return { source: 'color', value: v }
  const a = layer.area && f.id != null ? layer.area.values.get(f.id) : undefined
  if (a != null) return { source: 'area', value: a }
  return undefined
}

/** Tooltip text: `name: <colour label>` (the name alone when the scale has no text for it),
 *  else `name: <area as a number>`, else the name alone. */
function tooltipText(feature: Feature, read: TooltipValue | undefined, scale: ResolvedScale | undefined): string {
  const name = (feature.properties?.['name'] as string | undefined) ?? String(feature.id ?? '')
  if (!read) return name
  const text =
    read.source === 'area'
      ? read.value.toLocaleString()
      : scale
        ? scale.label(read.value)
        : read.value.toLocaleString() // a value table with no scale spec reads as a plain number
  return text == null ? name : `${name}: ${text}`
}

// Fill colour per feature. With no colour binding (area-only cartogram) every region is a
// neutral no-data fill; otherwise the layer's resolved colour scale maps its value.
function fillFn(layer: ResolvedLayer, scale: ResolvedScale | undefined): (f: Feature) => string {
  if (!scale) return () => NO_DATA
  const { color } = scale
  return (f) => {
    const v = valueOf(layer, f)
    return v == null ? NO_DATA : (color(v) ?? NO_DATA)
  }
}

// Cartogram transform per feature: scale in place around the (screen-space) centroid so encoded
// area tracks value. Normalizing by the raw max makes a single extreme region (e.g. a dense
// city-state under population density) shrink everyone else to a dot, so instead the reference is
// a robust high quantile (p90) - typical regions land near 1x - and the scale is clamped so
// outliers cap out instead of dominating. Returns null for regions without an area value.
const AREA_CLAMP = 2.5

function areaTransform(
  layer: ResolvedLayer,
  path: GeoPath,
): ((f: Feature) => string | null) | null {
  const area = layer.area
  if (!area) return null
  const positives = [...area.values.values()].filter((v) => v > 0).sort((a, b) => a - b)
  const ref = quantile(positives, 0.9)
  if (!ref || !(ref > 0)) return null
  return (f) => {
    const v = f.id == null ? undefined : area.values.get(f.id)
    if (v == null) return null
    const k = Math.min(AREA_CLAMP, Math.sqrt(Math.max(v, 0) / ref))
    const [cx, cy] = path.centroid(f)
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null
    return `translate(${cx},${cy}) scale(${k}) translate(${-cx},${-cy})`
  }
}

export const regionRenderer: PrimitiveRenderer = {
  drawSVG(group: SvgGroup, layer: ResolvedLayer, ctx: RenderContext) {
    const path = ctx.projector.path
    if (!path) return
    // Resolve the colour scale once per draw; fill and tooltip both read it. No colour binding
    // (an area-only cartogram) means no scale.
    const scale = layer.values && layer.scale ? resolveColorScale(layer.values.values(), layer.scale) : undefined
    const fill = fillFn(layer, scale)
    const transform = areaTransform(layer, path)
    const sel = group
      .selectAll<SVGPathElement, Feature>('path')
      .data(layer.features.features)
      .join('path')
      .attr('d', (f) => path(f) ?? '')
      .attr('fill', fill)
      .attr('stroke', layer.style.stroke ?? 'rgba(0,0,0,0.3)')
      .attr('stroke-width', layer.style.strokeWidth ?? 0.4)
      .on('pointermove', (e: PointerEvent, f) =>
        showTooltip(tooltipText(f, readValue(layer, f), scale), e.clientX, e.clientY),
      )
      .on('pointerleave', hideTooltip)
    if (transform) sel.attr('transform', (f) => transform(f))
  },
  // The cartogram scales a region up to AREA_CLAMP times around its centroid, far past its own
  // bounds, so a layer with an area binding is drawn without culling.
  cullPadding: (layer) => (layer.area ? null : (layer.style.strokeWidth ?? 0.4)),
}
