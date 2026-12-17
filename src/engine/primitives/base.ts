// `base` primitive: land / borders / reference outlines. Area (or mesh-line) features rendered as plain SVG paths, one
// per feature, or all in one path with `style.dissolve` (a seamless fill; see LayerStyle). No value
// mapping. The viewport cull runs per feature before this, so a dissolved path holds only the
// features in view. `style.rings: 'lines'` strokes polygon rings as open lines (a reference outline:
// no false edge where a ring is cut at the horizon); `style.passThrough` keeps the paths from taking
// the pointer (an outline over a hoverable layer). Land and borders set neither, so the land fill
// still masks what lies beneath it.

import type { Feature } from 'geojson'
import type { PrimitiveRenderer } from '../types'
import { ringsAsLines } from '../lib/rings'

export const baseRenderer: PrimitiveRenderer = {
  drawSVG(group, layer, ctx) {
    const path = ctx.projector.path
    if (!path) return
    const s = layer.style
    const asLines = s.rings === 'lines'
    const features: Feature[] = asLines ? layer.features.features.map(ringsAsLines) : layer.features.features
    // One datum per path element: each feature, or the whole culled set when dissolved.
    const data: Feature[][] = s.dissolve ? [features] : features.map((f) => [f])
    group
      .selectAll<SVGPathElement, Feature[]>('path')
      .data(data)
      .join('path')
      .attr('d', (fs) => fs.map((f) => path(f) ?? '').join(''))
      .attr('fill', asLines ? 'none' : (s.fill ?? 'none'))
      .attr('stroke', s.stroke ?? '#3a3f47')
      .attr('stroke-width', s.strokeWidth ?? 0.5)
      .attr('opacity', s.opacity ?? 1)
      .attr('pointer-events', s.passThrough ? 'none' : null)
  },
  cullPadding: (layer) => layer.style.strokeWidth ?? 0.5,
}
