// `region` primitive: per-region area features, optionally coloured and/or area-scaled.
//   choropleth binding -> fill each region by its value through the layer's colour scale.
//   area binding       -> scale each region in place around its centroid by a second
//                         value (a non-contiguous cartogram), on an equal-area base.
// Both compose on ONE path set, so a colored cartogram is just both bindings present. The
// primitive is ignorant of "cartogram mode": it only sees optional `values`+`scale` (fill)
// and optional `area` (transform); the app decides which bindings are present.

import type { Feature } from 'geojson'
import type { GeoPath } from 'd3-geo'
import type { LabelStyle, PrimitiveRenderer, ResolvedLayer, RenderContext, SvgGroup } from '../types'
import { resolveColorScale, valueOf } from '../lib/scales'
import type { ResolvedScale } from '../lib/scales'
import { showTooltip, hideTooltip } from '../lib/tooltip'
import { areaScales } from '../lib/cartogram'
import { select } from 'd3-selection'
import { HALO, LABEL_FONT_FAMILY, LINE_HEIGHT, labelRegions, placeLabels, projectFeature, stubMeasure, transformRings } from '../lib/labels'
import type { PlacedLabel, ScreenTransform, TextMeasure } from '../lib/labels'

const NO_DATA = '#222831'

/** A feature's tooltip value, tagged with the binding it came from. The source travels with the
 *  number until it is formatted: a colour value is the scale's to format (a class code reads as
 *  its class label), while an area value is always a magnitude, so an area of 7 must never be
 *  passed to a categorical scale's `label` and read as class 7. */
export interface TooltipValue {
  source: 'color' | 'area'
  value: number
}

/** Exported for tests: the area value shown is the dataset's (`area.values`), never its weight. */
export function readValue(layer: ResolvedLayer, f: Feature): TooltipValue | undefined {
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

// Cartogram transform per feature: scale in place around the (screen-space) centroid by the
// factor lib/cartogram.ts derives (p90 reference, clamped). Returns null for regions without an
// area value. The labels read the same transform, so they follow the displayed cartogram.
function areaTransform(
  layer: ResolvedLayer,
  path: GeoPath,
): ((f: Feature) => ScreenTransform | null) | null {
  const scaleOf = areaScales(layer.area)
  if (!scaleOf) return null
  return (f) => {
    const k = f.id == null ? undefined : scaleOf(f.id)
    if (k == null) return null
    const [cx, cy] = path.centroid(f)
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null
    return { cx, cy, k }
  }
}

// Label widths as the browser renders them: canvas text metrics in exactly the label font, cached
// per size and line (the same answer every paint).
let measureCtx: CanvasRenderingContext2D | null | undefined
const measured = new Map<string, { width: number; height: number }>()
const measureLabel: TextMeasure = (text, size) => {
  const key = `${size}|${text}`
  let m = measured.get(key)
  if (m === undefined) {
    if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d')
    if (measureCtx) {
      measureCtx.font = `${size}px ${LABEL_FONT_FAMILY}`
      const t = measureCtx.measureText(text)
      m = { width: t.width, height: t.fontBoundingBoxAscent + t.fontBoundingBoxDescent }
    } else m = stubMeasure(text, size)
    measured.set(key, m)
  }
  return m
}

const transformAttr = ({ cx, cy, k }: ScreenTransform): string => `translate(${cx},${cy}) scale(${k}) translate(${-cx},${-cy})`

// The layer's labels (style.labels): each unit's name placed in screen space on the geometry as drawn
// (lib/labels.ts), in the renderer's overlay above every layer (so an outline or bubbles drawn later
// do not paint over a name), never taking the pointer, so hover reaches the region beneath. A dark halo (the stroke, painted under the fill) keeps a name legible on any fill.
function drawLabels(
  group: SvgGroup,
  layer: ResolvedLayer,
  ctx: RenderContext,
  style: LabelStyle,
  projected: ReadonlyMap<Feature, [number, number][][]>,
  transform: ((f: Feature) => ScreenTransform | null) | null,
): void {
  // Every painted feature is a region, in paint order, so a label is placed only where its unit is
  // topmost (lib/labels.ts labelRegions).
  const regions = labelRegions(layer.features.features, style, (f) => transformRings(projected.get(f) ?? [], transform?.(f)))
  const placed = placeLabels(regions, ctx.width, ctx.height, measureLabel)
  const host = ctx.overlay ?? group
  host
    .append('g')
    .attr('class', 'region-labels')
    .attr('pointer-events', 'none')
    .selectAll<SVGTextElement, PlacedLabel>('text')
    .data(placed)
    .join('text')
    .attr('x', (d) => d.x)
    .attr('y', (d) => d.y)
    .attr('font-size', (d) => d.size)
    .attr('text-anchor', 'middle')
    .attr('dominant-baseline', 'central')
    .attr('font-family', LABEL_FONT_FAMILY)
    .attr('fill', 'rgba(250,248,242,0.95)')
    .attr('stroke', 'rgba(8,10,14,0.85)')
    .attr('stroke-width', HALO)
    .attr('stroke-linejoin', 'round')
    .attr('paint-order', 'stroke')
    .each(function (d) {
      // One tspan per line, the block centred on the label's y.
      const text = select(this)
      d.lines.forEach((line, i) => {
        text
          .append('tspan')
          .attr('x', d.x)
          .attr('dy', i === 0 ? `${(-(d.lines.length - 1) * LINE_HEIGHT) / 2}em` : `${LINE_HEIGHT}em`)
          .text(line)
      })
    })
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
    // With labels, one projection pass per feature gives both the path and the rings the labels are
    // placed on (the same `d` as path(f)); without, the path alone, exactly as before.
    const labels = layer.style.labels
    const projection = ctx.projector.projection
    const projected = new Map<Feature, [number, number][][]>()
    const d = labels && projection
      ? (f: Feature): string => {
          const out = projectFeature(projection, f)
          projected.set(f, out.rings)
          return out.d
        }
      : (f: Feature): string => path(f) ?? ''
    const sel = group
      .selectAll<SVGPathElement, Feature>('path')
      .data(layer.features.features)
      .join('path')
      .attr('d', d)
      .attr('fill', fill)
      .attr('stroke', layer.style.stroke ?? 'rgba(0,0,0,0.3)')
      .attr('stroke-width', layer.style.strokeWidth ?? 0.4)
      .on('pointermove', (e: PointerEvent, f) =>
        showTooltip(tooltipText(f, readValue(layer, f), scale), e.clientX, e.clientY),
      )
      .on('pointerleave', hideTooltip)
    if (transform) sel.attr('transform', (f) => {
      const t = transform(f)
      return t ? transformAttr(t) : null
    })
    if (labels && projection) drawLabels(group, layer, ctx, labels, projected, transform)
  },
  // The cartogram scales a region up to AREA_CLAMP times around its centroid, far past its own
  // bounds, so a layer with an area binding is drawn without culling.
  cullPadding: (layer) => (layer.area ? null : (layer.style.strokeWidth ?? 0.4)),
}
