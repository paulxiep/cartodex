// Producer: assemble id-keyed dataset snapshots into public/data/ from open sources.
// Run: `pnpm build-data` (incremental) or `pnpm refresh-data` (--force refetch).
//
//   wdi-<id>.json : World Bank WDI indicators (latest per country), joined to the ISO
//                   numeric ids world-atlas uses. The catalog is src/app/catalog.ts.
//   airports.json : OpenFlights airports (id/name/lon/lat + route-degree as value).
//   flights.json  : OpenFlights routes, aggregated by airport pair (value = airline
//                   count). All pairs baked; density is a render-time minCount.
//
// Each dataset is independent: a source that is down is skipped, keeping the existing
// snapshot rather than failing the whole build. Snapshots are a gitignored build artifact.

import { existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { WDI_INDICATORS } from '../src/app/catalog'
import { loadA3ToNum, sleep } from './sources/_shared'
import { buildWorldBankIndicator } from './sources/reference/worldbank'
import { buildAirportsAndFlights } from './sources/transport/openflights'
import { buildPorts } from './sources/maritime/ports'
import { buildLanes } from './sources/maritime/lanes'
import { buildWinds } from './sources/environment/winds'
import { buildCurrents } from './sources/environment/currents'
import { buildElevation } from './sources/environment/elevation'
import { buildSST } from './sources/environment/sst'
import { buildKoppen } from './sources/environment/koppen'
import { buildEarthquakes } from './sources/hazards/earthquakes'
import { buildVolcanoes } from './sources/hazards/volcanoes'
import { buildPlates } from './sources/hazards/plates'
import { buildCities, buildRivers } from './sources/reference/naturalearth'
import { buildBasemap } from './sources/reference/basemap'
import { buildCables } from './sources/maritime/cables'
import { POLITIES_RELEASE, buildPolities } from './sources/history/cliopatria'
import { DATA_FAMILIES } from './check-data'
import type { FamilyId } from './check-data'
import { diskReader, stagedReader, writeFamily } from './data-family'

// Incremental by default: skip a dataset whose snapshot already exists. Pass --force
// (via `pnpm refresh-data`) to re-fetch. A fresh checkout / CI still produces data once.
const FORCE = process.argv.includes('--force')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = resolve(ROOT, 'public', 'data')

// Temp file + rename, so neither the dev server nor a concurrent seed snapshot reads a half-written
// snapshot (the temp is a dotfile without `.json`, so nothing lists it).
function write(name: string, data: unknown): void {
  const json = JSON.stringify(data)
  const tmp = resolve(OUT, `.${name}.tmp-${process.pid}`)
  writeFileSync(tmp, json)
  renameSync(tmp, resolve(OUT, name))
  console.log(`  wrote ${name} (${json.length} bytes)`)
}

const present = (...names: string[]): boolean => names.every((n) => existsSync(resolve(OUT, n)))

/** Why a family (an index plus the members it names) is not this producer's release: the index,
 *  every member, their lengths and fingerprints, and the release policy (pinned source, floors,
 *  ceiling; check-data.ts). Empty when it is. A well-formed family from elsewhere (a test fixture)
 *  does not count. */
const familyRelease = (id: FamilyId): string[] => DATA_FAMILIES[id].release(diskReader(OUT))

// ── Weight families ─────────────────────────────────────────────────────────────────────────
// Every snapshot belongs to exactly one weight family, which sets its per-file raw byte budget and
// how the report lists it. `snapshot` is the default; the others match by name and are disjoint.
type WeightFamilyId = 'snapshot' | 'lazy' | 'polities'

interface WeightFamily {
  label: string
  /** whether a snapshot file belongs to the family (`snapshot` takes whatever no other family does) */
  match: (file: string) => boolean
  /** raw bytes allowed per file */
  budget: number
  /** list every file (true) or the five heaviest */
  listAll: boolean
}

const WEIGHT_FAMILIES: Record<WeightFamilyId, WeightFamily> = {
  // Loaded on first paint or on selection: the per-snapshot guardrail (world-110m.json included).
  snapshot: { label: 'Snapshots', match: () => true, budget: 900 * 1024, listAll: false },
  // Fetched only on zoom: the finer base tiers and heavy topic `-fine` tiers.
  lazy: {
    label: 'Lazy tiers - finer base + topic fine (fetched on zoom)',
    match: (f) => f === 'world-50m.json' || f === 'world-10m.json' || /-fine\.json$/.test(f),
    budget: 4 * 1024 * 1024,
    listAll: true,
  },
  // Historical polities: the index plus one interval chunk per year range, one fetched at a time.
  // The budget is the release policy's hard per-chunk ceiling, which the producer packs to and the
  // release check enforces (WP-0: 900 KiB).
  polities: {
    label: 'Historical polities - index + interval chunks (one chunk per year range)',
    match: (f) => /^polities-.*\.json$/.test(f),
    budget: POLITIES_RELEASE.ceiling,
    listAll: true,
  },
}

const weightFamilyOf = (file: string): WeightFamilyId =>
  (Object.keys(WEIGHT_FAMILIES) as WeightFamilyId[]).find((id) => id !== 'snapshot' && WEIGHT_FAMILIES[id].match(file)) ?? 'snapshot'

async function buildWdi(): Promise<void> {
  const pending = WDI_INDICATORS.filter((ind) => FORCE || !present(`wdi-${ind.id}.json`))
  if (pending.length === 0) {
    console.log(`  WDI: all ${WDI_INDICATORS.length} present, skipping (pnpm refresh-data to refresh)`)
    return
  }
  let a3ToNum: Map<string, string>
  try {
    a3ToNum = await loadA3ToNum()
  } catch (e) {
    console.warn(`  WDI skipped (ISO crosswalk unavailable): ${(e as Error).message}`)
    return
  }
  // The WB API returns sporadic 400s/timeouts under load, hitting a random subset each
  // pass. Retry only the ones that errored, in additional rounds, so a single run clears
  // almost all of them. An empty result (200 with no data) is a dead/renamed code, not a
  // transient failure, so it is not retried.
  const MAX_ROUNDS = 4
  let remaining = pending
  for (let round = 1; round <= MAX_ROUNDS && remaining.length > 0; round++) {
    console.log(`  WDI round ${round}: ${remaining.length} indicator(s) (World Bank × ISO-3166)`)
    const failed: typeof remaining = []
    for (const ind of remaining) {
      try {
        const table = await buildWorldBankIndicator(ind.code, a3ToNum)
        if (Object.keys(table).length > 0) write(`wdi-${ind.id}.json`, table)
        else console.warn(`  ${ind.id} skipped (no data for ${ind.code})`)
      } catch (e) {
        console.warn(`  ${ind.id}: ${(e as Error).message}, will retry`)
        failed.push(ind)
      }
    }
    remaining = failed
    if (remaining.length > 0 && round < MAX_ROUNDS) await sleep(1500) // brief cool off before retrying failures
  }
  if (remaining.length > 0) {
    console.warn(`  WDI: ${remaining.length} still failing after ${MAX_ROUNDS} rounds (kept existing): ${remaining.map((r) => r.id).join(', ')}`)
  }
}

async function buildFlights(): Promise<void> {
  if (!FORCE && present('airports.json', 'flights.json')) {
    console.log('  airports/flights: present, skipping (pnpm refresh-data to refresh)')
    return
  }
  try {
    const { airports, flights } = await buildAirportsAndFlights()
    // Guard against a degraded (non-throwing but tiny/partial) fetch overwriting good data.
    if (airports.length >= 500) write('airports.json', airports)
    else console.warn(`  airports: only ${airports.length}, kept existing`)
    if (flights.length >= 500) write('flights.json', flights)
    else console.warn(`  flights: only ${flights.length}, kept existing`)
  } catch (e) {
    console.warn(`  airports/flights skipped, kept existing: ${(e as Error).message}`)
  }
}

// Maritime: ports (IMF PortWatch, real AIS traffic) and the real shipping-lane network. The
// two are independent - lanes are geometry, ports are traffic - so each guards its own fetch.
async function buildMaritime(): Promise<void> {
  if (FORCE || !present('ports.json')) {
    try {
      const ports = await buildPorts()
      // Guard against a degraded fetch overwriting a good snapshot (PortWatch has ~2k ports).
      if (ports.length >= 1000) write('ports.json', ports)
      else console.warn(`  ports: only ${ports.length}, kept existing`)
    } catch (e) {
      console.warn(`  ports skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  ports: present, skipping (pnpm refresh-data to refresh)')

  if (FORCE || !present('shipping.json')) {
    try {
      const lanes = await buildLanes()
      if (lanes.features.length >= 50) write('shipping.json', lanes)
      else console.warn(`  lanes: only ${lanes.features.length}, kept existing`)
    } catch (e) {
      console.warn(`  lanes skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  shipping: present, skipping (pnpm refresh-data to refresh)')

  // Submarine cables (OSM/Overpass, ODbL). OSM coverage is patchy, so the guard ships only what
  // OSM actually has and never overwrites a good snapshot with a thin/empty fetch.
  if (FORCE || !present('cables.json')) {
    try {
      const cables = await buildCables()
      if (cables.features.length >= 20) write('cables.json', cables)
      else console.warn(`  cables: only ${cables.features.length}, kept existing (OSM coverage thin)`)
    } catch (e) {
      console.warn(`  cables skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  cables: present, skipping (pnpm refresh-data to refresh)')
}

// Environment: relief, climate zones, and the monthly fields (winds + currents as streamlines, SST).
// Each is independent and self-guarding; a source that is down is skipped (currents may defer
// without blocking winds) - never faked.
async function buildEnvironment(): Promise<void> {
  // Elevation + bathymetry: real ETOPO1 relief contoured to hypsometric bands (M5). Self-guarding
  // like the fields below; a down ERDDAP keeps the existing snapshot rather than failing the build.
  if (FORCE || !present('elevation.json')) {
    try {
      const relief = await buildElevation()
      if (relief.features.length >= 8) write('elevation.json', relief)
      else console.warn(`  elevation: only ${relief.features.length} bands, kept existing`)
    } catch (e) {
      console.warn(`  elevation skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  elevation: present, skipping (pnpm refresh-data to refresh)')

  // Koppen-Geiger climate zones (M8): a classified land surface, one MultiPolygon per class. Static
  // (one pinned 1991-2020 baseline), so it is seeded once; every pin is verified on fetch, and a
  // mismatch, an outage, or a failed partition check keeps the existing snapshot. 28 classes occur
  // at 0.5 degrees, so far fewer means a degraded input.
  if (FORCE || !present('koppen.json')) {
    try {
      const zones = await buildKoppen()
      if (zones.features.length >= 20) write('koppen.json', zones)
      else console.warn(`  koppen: only ${zones.features.length} classes, kept existing`)
    } catch (e) {
      console.warn(`  koppen skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  koppen: present, skipping (pnpm refresh-data to refresh)')

  // Month-resolved climatologies: winds, currents, and SST each write 12 snapshots (<id>-MM.json),
  // one per calendar month. The composer's month control picks which loads (lazy, one at a time). A
  // month whose fetch fails keeps its existing snapshot; the min-feature guard matches the datasets.
  const monthly: Array<{ id: string; min: number; build: (m: number) => Promise<{ features: unknown[] }> }> = [
    { id: 'winds', min: 20, build: buildWinds },
    { id: 'currents', min: 20, build: buildCurrents },
    { id: 'sst', min: 8, build: buildSST },
  ]
  for (const { id, min, build } of monthly) {
    for (let m = 1; m <= 12; m++) {
      const name = `${id}-${String(m).padStart(2, '0')}.json`
      if (!FORCE && present(name)) {
        console.log(`  ${name}: present, skipping (pnpm refresh-data to refresh)`)
        continue
      }
      try {
        const fc = await build(m)
        if (fc.features.length >= min) write(name, fc)
        else console.warn(`  ${name}: only ${fc.features.length} features, kept existing`)
      } catch (e) {
        console.warn(`  ${name} skipped, kept existing: ${(e as Error).message}`)
      }
    }
  }
}

// Hazards: earthquakes (recent + historic), volcanoes, and tectonic plate boundaries. Each is
// independent and self-guarding; a down source keeps its existing snapshot rather than failing
// the whole build. Plate boundaries are a `lines` snapshot (uniform lane geometry).
async function buildHazards(): Promise<void> {
  if (FORCE || !present('quakes-recent.json', 'quakes-historic.json')) {
    try {
      const { recent, historic } = await buildEarthquakes()
      if (recent.length >= 100) write('quakes-recent.json', recent)
      else console.warn(`  quakes-recent: only ${recent.length}, kept existing`)
      if (historic.length >= 100) write('quakes-historic.json', historic)
      else console.warn(`  quakes-historic: only ${historic.length}, kept existing`)
    } catch (e) {
      console.warn(`  earthquakes skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  earthquakes: present, skipping (pnpm refresh-data to refresh)')

  if (FORCE || !present('volcanoes.json')) {
    try {
      const volcanoes = await buildVolcanoes()
      if (volcanoes.length >= 100) write('volcanoes.json', volcanoes)
      else console.warn(`  volcanoes: only ${volcanoes.length}, kept existing`)
    } catch (e) {
      console.warn(`  volcanoes skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  volcanoes: present, skipping (pnpm refresh-data to refresh)')

  if (FORCE || !present('plate-boundaries.json')) {
    try {
      const plates = await buildPlates()
      if (plates.features.length >= 20) write('plate-boundaries.json', plates)
      else console.warn(`  plates: only ${plates.features.length}, kept existing`)
    } catch (e) {
      console.warn(`  plates skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  plates: present, skipping (pnpm refresh-data to refresh)')
}

// Reference geography: Natural Earth cities (point) and rivers + lake centerlines (lines). Each
// is independent and self-guarding; a down source keeps its existing snapshot.
async function buildReference(): Promise<void> {
  if (FORCE || !present('cities.json')) {
    try {
      const cities = await buildCities()
      if (cities.length >= 100) write('cities.json', cities)
      else console.warn(`  cities: only ${cities.length}, kept existing`)
    } catch (e) {
      console.warn(`  cities skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  cities: present, skipping (pnpm refresh-data to refresh)')

  if (FORCE || !present('rivers.json', 'rivers-fine.json')) {
    try {
      const { coarse, fine } = await buildRivers()
      if (coarse.features.length >= 100) write('rivers.json', coarse)
      else console.warn(`  rivers: only ${coarse.features.length}, kept existing`)
      if (fine.features.length >= 100) write('rivers-fine.json', fine)
      else console.warn(`  rivers-fine: only ${fine.features.length}, kept existing`)
    } catch (e) {
      console.warn(`  rivers skipped, kept existing: ${(e as Error).message}`)
    }
  } else console.log('  rivers: present, skipping (pnpm refresh-data to refresh)')
}

// Base geometry: self-hosted multi-resolution country tiers (world-{110m,50m,10m}.json), derived
// from ONE Natural Earth 1:10m source (public domain). Static - seeded once - so skip when all
// three exist unless --force. Replaces the world-atlas CDN base dependency; 110m loads at world-fit
// and the finer tiers are fetched as the user zooms in.
async function buildBase(): Promise<void> {
  if (!FORCE && present('world-110m.json', 'world-50m.json', 'world-10m.json')) {
    console.log('  basemap: all tiers present, skipping (pnpm refresh-data to refresh)')
    return
  }
  try {
    const tiers = await buildBasemap()
    for (const t of tiers) {
      if (t.countries >= 200) write(t.file, t.topo)
      else console.warn(`  ${t.file}: only ${t.countries} countries, kept existing`)
    }
  } catch (e) {
    console.warn(`  basemap skipped, kept existing: ${(e as Error).message}`)
  }
}

// Historical polities (M9): Cliopatria v0.2.2 as an index plus interval chunks. Static (one pinned
// release), so it is seeded once. The whole family is staged and validated before anything is
// written; chunks go first and the index is replaced last, atomically, so on any failure the previous
// index and its chunks still resolve (data-family.ts).
async function buildHistory(): Promise<void> {
  const before = familyRelease('polities')
  if (!FORCE && before.length === 0) {
    console.log('  polities: release verified (index, every chunk, pinned source), skipping (pnpm refresh-data to refresh)')
    return
  }
  if (!FORCE) console.log(`  polities: no verified release (${before[0]}${before.length > 1 ? `, +${before.length - 1} more` : ''}), building`)
  try {
    const family = await buildPolities({ ceiling: POLITIES_RELEASE.ceiling, floors: POLITIES_RELEASE.floors })
    const s = family.stats
    console.log(
      `  polities: ${s.units} units, ${s.records.leaves} records, ${s.groups} groups, ${s.changes} change points; ` +
        `${s.chunks.length} chunks (records ×${s.duplication.toFixed(3)}, ${s.continuing} continuing verified); ` +
        `colour collisions ${s.collisions.map((c) => `${c.units}/${c.composite} at ${c.palette}`).join(', ')}`,
    )
    const staged = DATA_FAMILIES.polities.release(stagedReader(family.staged))
    if (staged.length) throw new Error(`the built family fails the release check: ${staged.slice(0, 3).join('; ')}`)
    const { written, unchanged, pruned } = writeFamily(OUT, family.staged, DATA_FAMILIES.polities)
    console.log(`  wrote ${family.staged.index.file} (${family.staged.index.bytes.length} bytes) after ${written.length} chunk(s) (${unchanged.length} unchanged, ${pruned.length} unreferenced removed)`)
  } catch (e) {
    // Keep the existing family only if there is one worth keeping; otherwise the build must not
    // report success (the other datasets still run; main exits non-zero at the end).
    const existing = familyRelease('polities')
    if (existing.length === 0) console.warn(`  polities skipped, kept existing (verified release): ${(e as Error).message}`)
    else {
      console.error(`  polities FAILED and no verified release exists in ${OUT} (${existing[0]}): ${(e as Error).message}`)
      process.exitCode = 1
    }
  }
}

// Per-snapshot weight-budget report, by weight family. A guardrail, not a gate (the polity
// producer enforces its own ceiling); its job is to keep dense snapshots honest. Warns past budget.
function reportWeights(): void {
  if (!existsSync(OUT)) return
  const kb = (b: number): string => `${(b / 1024).toFixed(1)}K`
  const all = readdirSync(OUT)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ name: f, bytes: statSync(resolve(OUT, f)).size }))
    .sort((a, b) => b.bytes - a.bytes)
  if (all.length === 0) return
  // Listed in reverse key order so the default family (the long tail) prints last.
  for (const id of (Object.keys(WEIGHT_FAMILIES) as WeightFamilyId[]).reverse()) {
    const fam = WEIGHT_FAMILIES[id]
    const files = all.filter((f) => weightFamilyOf(f.name) === id)
    if (files.length === 0) continue
    const total = files.reduce((s, f) => s + f.bytes, 0)
    console.log(`\n${fam.label} (per file ≤ ${kb(fam.budget)}):`)
    for (const f of fam.listAll ? files : files.slice(0, 5)) {
      const flag = f.bytes > fam.budget ? '  ⚠ over budget' : ''
      console.log(`  ${f.name.padEnd(30)} ${kb(f.bytes).padStart(8)}${flag}`)
    }
    if (!fam.listAll && files.length > 5) console.log(`  … ${files.length - 5} more`)
    const over = files.filter((f) => f.bytes > fam.budget)
    console.log(`  ${files.length} files, ${kb(total)} total${over.length ? `, ${over.length} over budget` : ''}`)
  }
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true })
  console.log(`Building datasets → ${OUT}${FORCE ? ' (--force)' : ''}`)
  await buildBase()
  await buildWdi()
  await buildFlights()
  await buildMaritime()
  await buildEnvironment()
  await buildHazards()
  await buildReference()
  await buildHistory()
  reportWeights()
  console.log(process.exitCode ? 'Done, with a required family missing (see above): exit 1.' : 'Done.')
}

void main()
