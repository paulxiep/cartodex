// The Koppen-Geiger code book: the one class table shared by the producer (which checks the pinned
// `legend.txt` against it, so a changed legend fails the build instead of silently relabelling the
// map) and the catalog (which hands it to the categorical scale for fill, legend, and tooltip).
// Codes, symbols, descriptions, and colours are exactly Beck et al. (2023)'s legend; the colours are
// the RGB triplets that legend publishes for its own maps, so the layer reads like the source figure.
//
// Pure data (no DOM / d3), so the Node producer can import it.

import type { CategoricalClass } from '../engine/model'

export interface KoppenClass {
  /** raster code, 1..30 (0 is ocean / no class and is not a class) */
  value: number
  /** Koppen symbol, e.g. "Cfb" */
  symbol: string
  /** the legend's description, e.g. "Temperate, no dry season, warm summer" */
  description: string
  /** `#rrggbb` from the legend's RGB triplet */
  color: string
}

export const KOPPEN_TABLE: readonly KoppenClass[] = [
  { value: 1, symbol: 'Af', description: 'Tropical, rainforest', color: '#0000ff' },
  { value: 2, symbol: 'Am', description: 'Tropical, monsoon', color: '#0078ff' },
  { value: 3, symbol: 'Aw', description: 'Tropical, savannah', color: '#46aafa' },
  { value: 4, symbol: 'BWh', description: 'Arid, desert, hot', color: '#ff0000' },
  { value: 5, symbol: 'BWk', description: 'Arid, desert, cold', color: '#ff9696' },
  { value: 6, symbol: 'BSh', description: 'Arid, steppe, hot', color: '#f5a500' },
  { value: 7, symbol: 'BSk', description: 'Arid, steppe, cold', color: '#ffdc64' },
  { value: 8, symbol: 'Csa', description: 'Temperate, dry summer, hot summer', color: '#ffff00' },
  { value: 9, symbol: 'Csb', description: 'Temperate, dry summer, warm summer', color: '#c8c800' },
  { value: 10, symbol: 'Csc', description: 'Temperate, dry summer, cold summer', color: '#969600' },
  { value: 11, symbol: 'Cwa', description: 'Temperate, dry winter, hot summer', color: '#96ff96' },
  { value: 12, symbol: 'Cwb', description: 'Temperate, dry winter, warm summer', color: '#64c864' },
  { value: 13, symbol: 'Cwc', description: 'Temperate, dry winter, cold summer', color: '#329632' },
  { value: 14, symbol: 'Cfa', description: 'Temperate, no dry season, hot summer', color: '#c8ff50' },
  { value: 15, symbol: 'Cfb', description: 'Temperate, no dry season, warm summer', color: '#64ff50' },
  { value: 16, symbol: 'Cfc', description: 'Temperate, no dry season, cold summer', color: '#32c800' },
  { value: 17, symbol: 'Dsa', description: 'Cold, dry summer, hot summer', color: '#ff00ff' },
  { value: 18, symbol: 'Dsb', description: 'Cold, dry summer, warm summer', color: '#c800c8' },
  { value: 19, symbol: 'Dsc', description: 'Cold, dry summer, cold summer', color: '#963296' },
  { value: 20, symbol: 'Dsd', description: 'Cold, dry summer, very cold winter', color: '#966496' },
  { value: 21, symbol: 'Dwa', description: 'Cold, dry winter, hot summer', color: '#aaafff' },
  { value: 22, symbol: 'Dwb', description: 'Cold, dry winter, warm summer', color: '#5a78dc' },
  { value: 23, symbol: 'Dwc', description: 'Cold, dry winter, cold summer', color: '#4b50b4' },
  { value: 24, symbol: 'Dwd', description: 'Cold, dry winter, very cold winter', color: '#320087' },
  { value: 25, symbol: 'Dfa', description: 'Cold, no dry season, hot summer', color: '#00ffff' },
  { value: 26, symbol: 'Dfb', description: 'Cold, no dry season, warm summer', color: '#37c8ff' },
  { value: 27, symbol: 'Dfc', description: 'Cold, no dry season, cold summer', color: '#007d7d' },
  { value: 28, symbol: 'Dfd', description: 'Cold, no dry season, very cold winter', color: '#00465f' },
  { value: 29, symbol: 'ET', description: 'Polar, tundra', color: '#b2b2b2' },
  { value: 30, symbol: 'EF', description: 'Polar, frost', color: '#666666' },
]

/** The table as categorical-scale classes: legend rows and tooltips read `Cfb · Temperate, ...`. */
export const KOPPEN_CLASSES: readonly CategoricalClass[] = KOPPEN_TABLE.map((c) => ({
  value: c.value,
  label: `${c.symbol} · ${c.description}`,
  color: c.color,
}))
