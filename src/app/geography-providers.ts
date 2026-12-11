// Geography providers: the runtime boundary between the pure geography registry (geographies.ts)
// and the loaders that fetch its geometry. Each registry row names a land source and a unit loader
// by key; the two tables below map those keys to functions, so a new provider is a row here plus a
// row there, and the layer resolver only ever asks `unitsAt` / `landAt`.

import type { FeatureCollection } from 'geojson'
import { loadCountries } from '../engine'
import { GEOGRAPHIES } from './geographies'
import type { Basis, GeographyId, LandSourceId, UnitLoaderId } from './geographies'
import { baseGeometryUrl } from './data-loaders'
import { coarserTier } from './tiers'
import type { Tier } from './tiers'

/** What a unit loader is asked for: the base tier, the year (temporal geographies only) and the
 *  border basis (already defaulted from the geography's row). */
export interface UnitQuery {
  tier: Tier
  year?: number
  basis: Basis
}

// Tiers already reported as unavailable, per kind of geometry, so a failing tier warns once.
const reportedTiers = new Set<string>()

/**
 * Load `what` at `tier`; a finer tier that fails falls back to the next coarser one, so a missing
 * or unreachable file costs detail rather than the layers drawn from it. The default tier has no
 * fallback, so its failure propagates.
 */
async function withTierFallback<T>(load: (tier: Tier) => Promise<T>, tier: Tier, what: string): Promise<T> {
  try {
    return await load(tier)
  } catch (e) {
    const coarser = coarserTier(tier)
    if (!coarser) throw e
    const key = `${what}:${tier}`
    if (!reportedTiers.has(key)) {
      reportedTiers.add(key)
      console.warn(`${what} tier ${tier} unavailable, using ${coarser}: ${(e as Error).message}`)
    }
    return withTierFallback(load, coarser, what)
  }
}

export const UNIT_LOADERS: Record<UnitLoaderId, (q: UnitQuery) => Promise<FeatureCollection>> = {
  // Natural Earth countries, keyed by ISO numeric; one fixed `control` basis and no year.
  'natural-earth-countries': ({ tier }) => withTierFallback((t) => loadCountries(baseGeometryUrl(t)), tier, 'countries'),
}

export const LAND_LOADERS: Record<LandSourceId, (tier: Tier) => Promise<FeatureCollection>> = {
  // Land is the Natural Earth country shapes, filled as one dissolved path by the base layer (no
  // merged geometry, so the cull keeps working per country). On the modern geography this is the
  // same decoded collection as the units.
  'natural-earth': (tier) => withTierFallback((t) => loadCountries(baseGeometryUrl(t)), tier, 'land'),
}

/** A geography's drawable units at a tier (and year, for a temporal geography). `basis` defaults to
 *  the geography's own default basis. */
export function unitsAt(geo: GeographyId, q: { tier: Tier; year?: number; basis?: Basis }): Promise<FeatureCollection> {
  const row = GEOGRAPHIES[geo]
  return UNIT_LOADERS[row.loader]({ tier: q.tier, year: q.year, basis: q.basis ?? row.defaultBasis })
}

/** The land under a geography's units at a tier. */
export function landAt(geo: GeographyId, tier: Tier): Promise<FeatureCollection> {
  return LAND_LOADERS[GEOGRAPHIES[geo].land](tier)
}
