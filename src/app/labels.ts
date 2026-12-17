// The app's side of region labels: which unit text a region layer labels by. The engine places and
// draws them (engine lib/labels.ts); the composer's `labels` toggle turns them on for the region
// layer (choropleth and/or cartogram). Pure, so the Node tests read it.

import type { LabelStyle, LayerStyle } from '../engine/types'
import type { Dataset } from './catalog'

/** Labels for a region layer coloured by `colour` (if any): the dataset's `labelBy` field, one label
 *  per distinct value (a composite once over all its members); otherwise each unit by the name its
 *  tooltip shows. */
export function regionLabels(colour: Dataset | undefined): LabelStyle {
  const by = colour?.source.mode === 'unit' ? colour.labelBy : undefined
  return by ? { textField: by, groupField: by } : { textField: 'name' }
}

/** The region layer's style: the M8 stroke, plus labels only when they are on (off, the style is
 *  exactly the M8 one, so a map without labels draws as before). */
export function regionStyle(labels: boolean, colour: Dataset | undefined): LayerStyle {
  return { stroke: 'rgba(0,0,0,0.25)', strokeWidth: 0.4, ...(labels ? { labels: regionLabels(colour) } : {}) }
}
