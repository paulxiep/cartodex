// Named (view × bindings × geography) combinations - the cells the gallery showcases. Each preset is
// just data; presetState is the one mapping from a preset to composer State, and the gallery
// deep-links into the composer via its hash (toHash). Curated to a spread that spans the four views,
// the major channels, distinct domains and the historical geography. Pure (registries only, no
// engine runtime, no import.meta), so the gallery stays engine-free and the Node tests reach it.

import type { ViewId } from '../engine'
import { VIEW_META } from '../engine/views/meta'
import { DATASETS } from './catalog'
import { DEFAULT_GEOGRAPHY, GEOGRAPHIES } from './geographies'
import type { GeographyId } from './geographies'
import { toHash, defaultMonth } from './state'
import type { Binding, State } from './state'
import { formatYear } from './year-axis'

export interface Preset {
  id: string
  label: string
  description: string
  view: ViewId
  bindings: Binding[]
  /** month (1-12) to open at, for a preset that binds a temporal layer (winds/currents/SST). */
  month?: number
  /** the geography the map is drawn on; absent is the default (modern countries). */
  geo?: GeographyId
  /** the year to open at, for a map whose active or outline geography resolves at a year. */
  year?: number
  /** a second geography drawn as a stroke-only reference outline; never equal to the geography. */
  outline?: GeographyId
  /** name the units on the region layer. */
  labels?: true
}

export const PRESETS: Preset[] = [
  {
    id: 'gdp-and-population',
    label: 'GDP + population (bivariate)',
    description: 'Choropleth GDP per capita with population as proportional bubbles: two datasets at once.',
    view: 'equirectangular',
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'gdp-per-capita' },
      { channel: 'bubble', dataset: 'population' },
    ],
  },
  {
    id: 'population-growth',
    label: 'Population growth',
    description: 'Yearly population growth on a diverging scale: countries gaining vs shrinking read as opposite colours around zero (World Bank).',
    view: 'orthographic',
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'pop-growth' },
    ],
  },
  {
    id: 'colored-cartogram',
    label: 'Colored cartogram',
    description: 'Countries scaled by population and colored by GDP per capita: area and colour composed.',
    view: 'equal-earth',
    bindings: [
      { channel: 'area', dataset: 'population' },
      { channel: 'choropleth', dataset: 'gdp-per-capita' },
    ],
  },
  {
    id: 'relief-bathymetry',
    label: 'Relief & bathymetry',
    description: 'Global hypsometric relief from ETOPO: land elevation and ocean bathymetry on one diverging sea/land scale (NOAA, public domain).',
    view: 'equirectangular',
    bindings: [
      { channel: 'surface', dataset: 'elevation' },
      { channel: 'base', dataset: 'land' },
    ],
  },
  {
    id: 'koppen-climate',
    label: 'Köppen climate zones',
    description:
      'The world in 28 Köppen-Geiger climate classes for 1991–2020, from rainforest to ice cap, on an equal-area map so zones compare by size (Beck et al. 2023, CC BY 4.0). The map preserves the source’s 0.5° cells, including coastal cells that extend over water and classified cells across the Caspian Sea.',
    view: 'equal-earth',
    bindings: [
      { channel: 'surface', dataset: 'koppen' },
      { channel: 'base', dataset: 'land' },
    ],
  },
  {
    id: 'sst-currents',
    label: 'SST & currents',
    description: 'Sea-surface temperature (NOAA OISST monthly climatology) as an ocean-heat surface, with geostrophic surface currents streaming over it: pick a month to see the season shift.',
    view: 'equirectangular',
    month: 7,
    bindings: [
      { channel: 'surface', dataset: 'sst' },
      { channel: 'field', dataset: 'currents' },
      { channel: 'base', dataset: 'land' },
    ],
  },
  {
    id: 'seaports-lanes',
    label: 'Seaports & shipping lanes',
    description: 'Seaports sized by real AIS vessel traffic (IMF PortWatch) over the real shipping-lane network.',
    view: 'equirectangular',
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'lane', dataset: 'shipping' },
      { channel: 'marker', dataset: 'ports' },
    ],
  },
  {
    id: 'polar-flights',
    label: 'Polar flight routes',
    description: 'Azimuthal-equidistant polar map with airports and great-circle flight arcs (OpenFlights).',
    view: 'azimuthal-equidistant',
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'marker', dataset: 'airports' },
      { channel: 'arc', dataset: 'flights' },
    ],
  },
  {
    id: 'ring-of-fire-globe',
    label: 'Ring of Fire (globe)',
    description: 'The seismic belt, volcanoes and plate boundaries on a spin-and-zoom globe.',
    view: 'orthographic',
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'lane', dataset: 'plate-boundaries' },
      { channel: 'marker', dataset: 'quakes-recent' },
      { channel: 'marker', dataset: 'volcanoes' },
    ],
  },
  {
    id: 'cities-rivers',
    label: 'Cities & rivers',
    description: 'The largest cities over the world river network: major rivers drawn wider (Natural Earth).',
    view: 'equirectangular',
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'lane', dataset: 'rivers' },
      { channel: 'marker', dataset: 'cities' },
    ],
  },
  // ── Historical polities (M9), in chronological order ──────────────────────────────────────
  {
    id: 'classical-empires-117',
    label: 'Classical empires, 117 CE',
    description:
      'The 36 polities of 117 CE coloured by area: the Roman Empire (5.3 million km²) and Han China (3.8 million km²) lead, with the Xianbei, Parthian and Kushan realms behind them. Borders are a reconstruction of who controlled the ground (Seshat Cliopatria v0.2.2, CC BY 4.0).',
    view: 'equal-earth',
    geo: 'polities',
    year: 117,
    labels: true,
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'polity-area' },
    ],
  },
  {
    id: 'mongol-peak-1279',
    label: 'The Mongol Empire, 1279',
    description:
      'The 121 polities of 1279 coloured by area, with the Mongol Empire at 27.4 million km² far ahead of the rest. Borders are a reconstruction of who controlled the ground (Seshat Cliopatria v0.2.2, CC BY 4.0).',
    view: 'equal-earth',
    geo: 'polities',
    year: 1279,
    labels: true,
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'polity-area' },
    ],
  },
  {
    id: 'world-1500',
    label: 'The world in 1500',
    description:
      'The 129 polities of 1500, coloured so that neighbours read apart and named where the name fits; zoom in for more names. Borders are a reconstruction of who controlled the ground (Seshat Cliopatria v0.2.2, CC BY 4.0).',
    view: 'equal-earth',
    geo: 'polities',
    year: 1500,
    labels: true,
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'polity' },
    ],
  },
  {
    id: 'empires-1900-globe',
    label: 'Empires of 1900 (globe)',
    description:
      'The world in 1900 on a globe, each territory coloured by the empire it belonged to: the British Empire’s lands on every continent share one colour and one label. Borders are a reconstruction of who controlled the ground (Seshat Cliopatria v0.2.2, CC BY 4.0).',
    view: 'orthographic',
    geo: 'polities',
    year: 1900,
    labels: true,
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'polity-composite' },
    ],
  },
  {
    id: 'frontiers-1914-gdp',
    label: '1914 borders over today’s GDP',
    description:
      'Today’s GDP per capita by country with the borders of 1914 drawn over it, so present wealth reads against the empires and colonies of that year. The 1914 borders are a reconstruction of who controlled the ground (World Bank; Seshat Cliopatria v0.2.2, CC BY 4.0).',
    view: 'equirectangular',
    outline: 'polities',
    year: 1914,
    bindings: [
      { channel: 'base', dataset: 'land' },
      { channel: 'choropleth', dataset: 'gdp-per-capita' },
    ],
  },
]

/** The composer State a preset opens: its own fields, the default geography when it names none,
 *  and `month` when it pins no month of its own. */
export function presetState(p: Preset, month: number = defaultMonth()): State {
  return {
    view: p.view,
    geo: p.geo ?? DEFAULT_GEOGRAPHY,
    bindings: p.bindings,
    month: p.month ?? month,
    ...(p.year !== undefined ? { year: p.year } : {}),
    ...(p.outline !== undefined ? { outline: p.outline } : {}),
    ...(p.labels ? { labels: true as const } : {}),
  }
}

export function presetHash(p: Preset): string {
  return toHash(presetState(p))
}

/** A gallery card tag: `view` (the projection), `layers` (what is bound), `context` (the geography
 *  and year, when the map is not a plain modern one). */
export interface PresetTag {
  kind: 'view' | 'layers' | 'context'
  text: string
}

/** The geography context a card states, or undefined for a plain modern map:
 *  `Historical polities · 117 CE`, `Outline: Historical polities · 1914 CE`. */
function contextTag(p: Preset): string | undefined {
  const year = p.year !== undefined ? ` · ${formatYear(p.year)}` : ''
  const geo = p.geo ?? DEFAULT_GEOGRAPHY
  if (geo !== DEFAULT_GEOGRAPHY) return `${GEOGRAPHIES[geo].label}${year}`
  if (p.outline !== undefined) return `Outline: ${GEOGRAPHIES[p.outline].label}${year}`
  return undefined
}

/** A card's tags, in display order. */
export function presetTags(p: Preset): PresetTag[] {
  const layers = p.bindings
    .map((b) => (b.channel === 'base' ? 'Base' : DATASETS[b.dataset]?.label ?? b.dataset))
    .join(' · ')
  const context = contextTag(p)
  return [
    { kind: 'view', text: VIEW_META[p.view] },
    { kind: 'layers', text: layers },
    ...(context !== undefined ? [{ kind: 'context' as const, text: context }] : []),
  ]
}
