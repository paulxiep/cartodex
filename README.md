# Cartodex

A composable engine and gallery for maps: projections and cartograms, with data layers that combine freely.

[View deployment](https://cartodex.app/)

Cartodex is a codex of maps: pick a **view** (an equirectangular plane, an **equal-area** base, a polar **azimuthal-equidistant** map, or a spin/zoom **orthographic globe**) and bind datasets into display **channels** on top of it. View and channels are **orthogonal axes**, so the gallery is a grid of combinations rather than a pile of one-off maps. Under the hood it is a small, typed **engine** with open registries: a new map is a new *dataset* or a new *binding*, not a new bespoke page.

## Architecture

Cartodex is **two orthogonal axes over one typed engine**, rendered as SVG with `d3-geo`. A map is a
**view** plus a set of **channel bindings**; a binding places a **dataset** into a **channel** with a
**scale** (dataset × channel × scale).

- **View axis** (how area geometry is laid out, mutually exclusive): `equirectangular`, `equal-earth` (equal-area base), `azimuthal-equidistant` (polar), `orthographic` (spin/zoom globe).
- **Channel axis** (how a dataset is drawn, composable by capacity): `choropleth` (region→colour), `area` (region→size, an in-place cartogram — needs the equal-area base), `bubble` (region-centroid→size), `marker` (points), `arc` (flows), plus structural `base`. Single-occupancy channels (choropleth/area/bubble) hold one dataset; multi-occupancy (marker/arc) hold many. A **colored cartogram** is `area` + `choropleth` composed; a **bivariate** map is choropleth + bubble. Routes and country relations are the same `arc` channel: topic content is *data*, not new code.
- **Scale**: per-binding `linear | log | quantile | threshold | sqrt` for magnitudes, defaulted per dataset (log/quantile for skewed magnitudes so GDP/population read as differentiated colour, not near-monochrome); a classified dataset instead draws with a `categorical` scale from its own class table (fill, legend, and tooltip), which no binding overrides. `linear` is range-aware by default (a robust percentile domain, so a few outliers do not flatten the ramp); signed measures use a **diverging** scale around a pivot; and each colour channel renders a **legend** from the resolved scale.
- **Geography** (which political units the region channels join to, one at a time): modern countries (Natural Earth, keyed by ISO numeric) or historical polities resolved at a **year** (Seshat Cliopatria, keyed by polity name). Land, a stroke-only outline of the other geography, and the year are independent of that choice, and the geography and year resolve app-side, so the engine stays two-axis.
- **Engine, app boundary**: a reusable `engine/` (views, channels, primitives, render; takes a container, holds no datasets or page chrome) and a thin `app/` (gallery, composer, catalog, geography registry, loaders, presets) that consumes it. The engine is publishable as a standalone package.

| Part | Responsibility |
|------|----------------|
| **Engine, views** | One module per view; `build(w,h)` returns a `Projector` `(lon,lat) => [x,y]` |
| **Engine, channels** | Display modes (`choropleth`/`area`/`bubble`/`marker`/`arc`/`base`) with capacity, over five primitives + a `drawSVG` renderer that projects GeoJSON through the active view |
| **Engine, render** | `createMap(container, { view, layers })`: builds the projector, draws each layer, wires zoom + drag-rotate + tooltips |
| **App** | Domain-neutral catalog (kind + licence + default scale), geography registry and providers (units, land, year axis), one binding policy, loaders, binding resolver, named `view × bindings` presets; four pages: gallery, composer, changelog, and a data-sources ledger |
| **Producer** | `scripts/build-data.ts`: fetch open sources, join to geometry ids, emit id-keyed snapshots to `public/data/`; the historical polities as an index plus interval chunks, written index last; per-snapshot weight-budget report |

```
                Natural Earth base tiers (self-hosted)     thematic / layer sources
                            | geometry, lazy by zoom       (World Bank · OpenFlights)
                            |                                          | fetch + join (producer)
                            v                                          v
┌─ ENGINE (publishable, no datasets/chrome) ─────────┐    ┌─ public/data/*.json (id-keyed snapshots) ─┐
│  views:    equirectangular · equal-earth ·         │    │  open data re-hosted on our CDN            │
│            azimuthal · orthographic                │    └──────────────────┬─────────────────────────┘
│  channels: choropleth · area · bubble · marker ·   │        restricted ──── client-fetch / Worker-proxy
│            arc · base   (dataset × scale)          │                       |
│  render:   createMap() -> SVG via d3-geo           │                       |
└───────────────────────┬─────────────────────────────┘                     |
                        v                                                    v
        per-feature SVG: hover/click/transitions;       ┌─ APP: gallery + composer (consumes engine) ─┐
        drag-rotate + wheel-zoom on globe-like views    │  preset grid of (view × bindings) · view    │
                                                         │  picker · channel slots · attribution       │
                                                         └─────────────────────────────────────────────┘
   delivery: static app on a CDN; snapshots refreshed off-build by a scheduled producer, served same-origin
```

## Tech stack

- **Engine / projections:** `d3-geo` for azimuthal-equidistant, orthographic, and equal-area (Equal Earth) bases; `d3-drag` and wheel handlers drive pan/zoom and globe rotation by mutating the projection and re-projecting
- **Channels / scales:** `d3-scale` (sequential / log / quantile / threshold / diverging colour over a robust-by-default domain, sqrt size) + `d3-scale-chromatic`, with a legend rendered from the resolved scale; the `area` channel is a per-feature affine transform over the equal-area base (non-contiguous cartogram), composable with `choropleth`
- **Data:** `topojson-client`; self-hosted multi-resolution base geometry (Natural Earth, fetched by zoom); a licensing-aware per-dataset loader (`baked` / `client` / Worker-proxy)
- **Language / build / quality:** TypeScript (strict), Vite, **pnpm** (global hard-linked store), ESLint (typescript-eslint)
- **Delivery:** static `dist/` served from a CDN; data snapshots are refreshed off-build by a scheduled producer and read same-origin, so an app deploy never waits on a source

## Current state

**M0 scaffold, M1 country fundamentals, M2 platform architecture, M3 maritime & environmental, and M4 overlay breadth complete; M5 adds a scalar-surface encoding with real global elevation & bathymetry; M6 makes the colour scales range-aware and adds a legend; M7 adds render and delivery performance (viewport culling, self-hosted multi-resolution geometry tiers fetched by zoom, and a bundle split); M8 adds a categorical scale with real Köppen-Geiger climate zones; M9 makes the political geography swappable, with historical polities from 3400 BCE to 2024 on a year control.** The engine runs on a general **dataset × channel × scale** model: two datasets can share a map, skewed magnitudes read clearly, and the cartogram is a composable area channel. Seaports, the real shipping-lane network, wind/current fields, earthquakes, volcanoes, plate boundaries, rivers, submarine cables, world cities, hypsometric relief, and climate zones ride the same platform.

**M0 — Scaffold** laid the engine: four views (equirectangular, azimuthal-equidistant, orthographic, and a non-contiguous cartogram), the four layer primitives, the gallery + composer (view picker, layer toggles, compatibility gating, attribution), the licensing-aware data loader, and a producer that emits id-keyed snapshots. First data: World Bank population and OpenFlights airports + routes.

**M1 — Country fundamentals** turns the single population layer into a themed catalog and moves data off the app build:

- **A declarative indicator catalog** — around 30 World Bank indicators (CC-BY 4.0) across **demographics, economy, resources/environment, and health**: GDP and GDP per capita, life expectancy, fertility, CO2 per capita, forest and arable land, renewable energy, and more. Each is a `region` choropleth joined to geometry through the ISO-3166 crosswalk, and adding one is a single config row, not new code.
- **Themed composer** — layer toggles are grouped by theme, and any indicator composes with any view (choropleth under the projections, scaled in place under the cartogram).
- **Data off the build** — a scheduled producer fetches the sources and writes the snapshots to private storage; the app reads them same-origin, so the store is never public and an app deploy never depends on a source being up. Each dataset is fetched independently and non-destructively: one source failing never blanks another or overwrites good data with a partial result.
- **Interaction that holds** — toggling a layer keeps the globe/polar orientation and zoom instead of snapping back to the pole.

**M2 — Platform architecture** decoupled the fused "layer" into **dataset × channel × scale**:

- **Display-mode channels** — a dataset binds into a channel (`choropleth`, `area`, `bubble`, `marker`, `arc`) with a capacity. The composer moved from a flat toggle list to **per-channel slots**, so **bivariate** maps (e.g. choropleth GDP per capita + population bubbles) and a **colored cartogram** (area + colour on one path set) are expressible.
- **Scale engine** — linear / log / quantile / threshold colour + sqrt size, defaulted per dataset, so GDP, population, and land area render as differentiated colour instead of "160 near-white countries + 2 saturated".
- **Bubble layer** — a proportional `region-symbol` (centroid bubble) that works across every view, including the polar and globe projections.
- **Domain-neutral catalog** — the WDI-shaped registry became a general `Dataset` catalog (World Bank is one source adapter); `docs/DATA_SOURCES.md` is generated from it, and the producer reports a per-snapshot weight budget.

**M3 — Maritime & environmental** opens two new domains on the platform, all from real open sources:

- **Seaports by real traffic** — a full outer join of the NGA World Port Index (the port registry, public domain) and IMF PortWatch AIS vessel traffic. Markers are sized by real vessel count; a port with no traffic datum renders empty rather than faked, and inland river ports (the Amazon, Elbe, Mississippi) are included.
- **Real shipping lanes** — the observed global shipping-lane network (newzealandpaul/Shipping-Lanes, CC BY-SA) drawn as a subtle context layer on a new `lane` channel. Not a computed shortest path or great circle: the corridors ships actually use, shaped by the winds and currents shown beside them.
- **Winds and currents** — surface winds (FNMOC) and ocean surface currents (Aviso), real gridded fields fetched via NOAA ERDDAP and integrated at build time into streamlines on a new `field` channel, coloured by layer and sized by magnitude.

**M4 — Overlay breadth** is a datasets-and-producers-only pass with **zero engine change**: new layers ride the existing `marker`, `lane`, and `choropleth` channels.

- **Hazards** — global seismicity (USGS FDSN, recent significant + great historic quakes), volcanoes (NOAA NCEI), and the tectonic plate boundaries they trace (fraxen/tectonicplates, Bird 2003, ODC-BY) — composable overlays, not a one-off image. The "Ring of Fire" preset reads the seismic belt tracing the boundaries.
- **Reference geography** — the world's largest cities (Natural Earth, sized by population) and the river + lake-centerline network (Natural Earth, major rivers drawn wider by rank on the `lane` channel).
- **Submarine cables** — the other network under the sea, from OpenStreetMap (ODbL) via Overpass. TeleGeography was rejected as CC BY-NC-SA (non-commercial); OSM coverage is thinner but permissive, and a build guard ships only what OSM actually has.
- **Society domain** — a batch of new World Bank indicators (internet users, mobile subscriptions, literacy, secondary enrolment, R&D spending, tourism, tax revenue, protected areas, child mortality, immunization) as pure config rows, under a new `society` domain.

**M5 — Scalar surfaces** adds the **`surface`** encoding: a scalar field drawn as build-time contour bands, the sibling of M3's vector `field`, carrying elevation and sea-surface temperature, plus a monthly temporal axis over the environment fields.

- **Elevation & bathymetry** — global relief from **ETOPO1** (NOAA NGDC, public domain, via NOAA CoastWatch ERDDAP). One grid covers land elevation and ocean depth, drawn on a **diverging sea/land colour ramp** centred at sea level (a general `ScaleSpec.diverging` capability — per-side ramps meeting at a pivot). Marching squares (`d3-contour`, build-time) cut the grid at a shared hypsometric level list that is also the colour thresholds, so each band maps to its own swatch.
- **Composes as a background** — a single-occupancy relief under the other layers (earthquakes over the sea floor), with `base` drawn borders-only on top.
- **Projection-invariant by construction** — the band geometry is produced full-sphere (no dropped antimeridian strip) and antimeridian-cut in one shared build-time factory, so it renders seamlessly under flat, globe, and polar views alike.
- **Sea-surface temperature** — the second `surface` dataset, proving the encoding generalises: **NOAA OISST** (public domain) as a monthly climatology, ocean-only (masked land renders transparent), on a sequential cold→warm ramp with fixed thresholds so months are comparable. A "SST & currents" preset draws the surface currents over it. The encoding cost this: a per-dataset ramp is now a scheme name **or** a custom stop-list for any scale, and the band factory masks no-data — both shared, so climate surfaces follow for free.
- **A monthly temporal axis** — winds, currents, and SST are month-resolved (12 monthly climatology snapshots each); a global month control on the map steps through the seasonal cycle, deep-linked in the URL. The month resolves app-side into a concrete snapshot before layers reach the engine, so the engine stays two-axis and lazy-loads only the shown month.

**M6 — Scale & legend robustness** makes the colour layer range-aware and decodable, an engine pass on today's data with no new producers:

- **Range-aware domains** — a `linear` colour scale clamps to a robust percentile window by default, so a couple of outliers no longer flatten the ramp for the rest; choropleths differentiate without per-dataset hand-flagging. The money and extreme-skew indicators keep their `log`/`quantile` defaults where a magnitude axis still reads best.
- **Diverging signed indicators** — population growth, GDP growth, net migration, and the new **FDI net inflows** (% of GDP, World Bank) render on a diverging scale around zero, so sign reads at a glance with a neutral midpoint. It reuses the same per-side ramp model M5 built for sea/land relief, extended from threshold bands to a continuous `linear` scale.
- **A legend** — each active colour channel draws a compact legend (ramp, value range, units from the dataset label, clamp and centre markers) built from the same resolved scale the renderer fills with, so it cannot drift from the map. Categorical support is deferred until a classified dataset lands.

**M7: Render & delivery performance** buys speed without leaving the single d3-svg backend, an engine-and-build pass with no new datasets:

- **Viewport culling**: a per-frame test skips features outside the drawn viewport (a flat lon/lat window, a globe cap sized to the frame), widened by how far each layer draws past its geometry, so a zoomed-in map projects rivers, lanes, markers and countries only where they show. World-spanning relief and sea-temperature bands still draw whole, and the cartogram, whose scaling moves regions, is never culled. It is an optimization, never a correctness requirement: every uncertain case draws, so nothing goes missing at the dateline or the poles.
- **Lazy, multi-resolution geometry**: the base map ships as coarse/mid/fine tiers (110m/50m/10m) built from one Natural Earth 1:10m source, stitched at the antimeridian and keyed one ISO id per country, and the heavy river network as a light default plus a finer tier. The coarse tier draws at world-fit; a finer one is fetched only when you zoom in, with hysteresis so it does not thrash at the threshold, and swapped in without interrupting a drag. Globe and polar views stop at the mid tier. The tiers are self-hosted same-origin, so the CDN base dependency is dropped.
- **Bundle split**: d3 and the engine load for the composer, not the gallery, so the gallery's first paint no longer parses the map engine.

**M8: Categorical scales** adds the classified colour scale M6 deferred, proven by a real dataset:

- **Köppen-Geiger climate zones**: the 1991–2020 classification of Beck et al. 2023 (CC BY 4.0), 28 classes at 0.5°, drawn as a land surface under the other layers with a class legend and class-name tooltips. The build range-reads the 0.5° raster out of the 130 MB release archive and pins it by size and digests.
- **A categorical scale**: a dataset declares its classes (code, label, colour) and the same table drives fill, legend, and tooltip. Legend renderers are chosen per scale kind, and a scale override in a shared link is accepted only where it makes sense (a magnitude scale on a magnitude dataset).
- **An exact class partition**: the raster becomes one polygon set per class that tiles the classified cells exactly (shared edges, no gaps or overlaps), checked at build time, valid on every view.
- **Sharper relief and sea temperature**: elevation and SST bands were half a grid cell off; they now sit on their samples, and SST closes its seam at the antimeridian.
- **Mobile composer**: the map, legend, and attribution now stack above the controls on narrow screens.

**M9: Historical polities** makes the set of political units a choice (a geography), and adds a second one resolved at a year:

- **Seshat Cliopatria v0.2.2** (CC BY 4.0): polity borders from 3400 BCE to 2024, reconstructed from 508 source maps and drawn as the source's `control` basis (who held the ground, not claims). The producer range-reads one pinned member out of the release archive and ships 1,551 polities as an index plus 11 interval chunks of at most 900 KiB each, published index last so a reader never sees a half-written generation.
- **A year control**: steps between the source's 508 change points (year 0 skipped, 1 BCE to 1 CE), deep-linked in the URL. The year resolves app-side, as the month does, and only the chunk for the shown year is fetched.
- **Identity colour**: a palette index per polity, assigned at build time so that coexisting neighbours differ, with no legend; or the colour of the outermost composite (an empire) a polity belonged to. Polity area (the source's km²) binds colour, bubble and cartogram.
- **Reference outlines**: the other geography drawn stroke-only over the map, in both directions (1914 frontiers over modern GDP; modern borders over 1500).
- **Labels**: optional unit names on either geography, placed in screen space every paint so they follow zoom, rotation and the cartogram.
- **A data-sources page** rendered from the same ledger as `docs/DATA_SOURCES.md`; credits link to the source and its licence. Five new gallery cards, from the classical empires to the 1914 frontiers.

Strict TypeScript and ESLint pass; `pnpm build` ships a self-contained static `dist/` (app plus local data snapshots), and `pnpm build-app` the app-only `dist/` that is deployed, with data served separately.

Not wired: detailed energy mix and emissions, agricultural production volumes, mineral reserves, bilateral-trade relations, and the contiguous cartogram.

## Roadmap

| Milestone | Capability | Status |
|-----------|-----------|--------|
| **M0, scaffold** | Two-axis engine (`createMap`, view/layer/dataset registries, compatibility table), four layer primitives, gallery + composer, licensing-aware loader, data producer, and the TypeScript + ESLint + Vite + pnpm toolchain | Done |
| **M1 — Country fundamentals** | ~30 World Bank indicators (demographics · economy · resources · health) as themed `region` choropleths from a declarative catalog; data decoupled from the build (scheduled producer → private storage, read same-origin); interaction state preserved across layer toggles | Done |
| **M2 — Platform architecture** | dataset × channel × scale model; display-mode channels + per-channel composer (bivariate maps); scale engine (log/quantile/threshold colour, sqrt size) fixing magnitude skew; `region-symbol` bubble layer; area-channel colored cartogram; domain-neutral catalog + generated `DATA_SOURCES.md` + weight-budget report | Done |
| **M3 — Maritime & environmental** | seaports sized by real AIS traffic (WPI ∪ IMF PortWatch); the real shipping-lane network on a `lane` channel; surface winds and ocean currents (FNMOC, Aviso via NOAA ERDDAP) as streamlines on a new `field` channel | Done |
| **M4 — Overlay breadth** | hazards (USGS earthquakes, NOAA volcanoes, plate boundaries); reference geography (Natural Earth cities + rivers); submarine cables (OSM/ODbL); a `society` domain of new World Bank indicators — all on existing channels, zero engine change | Done |
| **M5 — Scalar surfaces** | a `surface` encoding (scalar contour bands): global elevation & bathymetry from ETOPO1 on a diverging sea/land ramp, and sea-surface temperature from NOAA OISST (both public domain) as a sequential ocean-heat surface; band geometry produced full-sphere and antimeridian-cut in a shared build-time factory; plus a monthly temporal axis (a global month control) walking winds, currents, and SST through the seasonal cycle | Done |
| **M6 — Scale & legend robustness** | range-aware colour (a robust percentile domain by default, so outliers stop flattening the ramp); a diverging scale for signed indicators (growth, net migration, and the new FDI net inflows) reusing the M5 per-side ramp model; and a legend rendered from the resolved scale for each colour channel. Categorical support deferred until a classified dataset lands | Done |
| **M7: Render & delivery performance** | viewport culling (flat window + frame-sized globe cap); self-hosted multi-resolution base tiers (110m/50m/10m from one Natural Earth source) plus a coarse/fine river tier, fetched on zoom with hysteresis (coarse by default); a d3/engine bundle split so the gallery ships neither. Single d3-svg, client-side | Done |
| **M8: Categorical scales** | a `categorical` colour scale (declared class table → fill, legend, tooltip) with an exhaustive per-kind legend and one scale-override rule; Köppen-Geiger 1991–2020 climate zones (Beck et al. 2023, CC BY 4.0) built as an exact class partition of the 0.5° raster; scalar contour registration fixed; mobile composer layout | Done |
| **M9: Historical polities** | a geography registry (exclusive unit set; land, outline, year and basis orthogonal) with one binding policy; Seshat Cliopatria v0.2.2 polities (CC BY 4.0) from 3400 BCE to 2024 as interval chunks with an index published last; an app-side year control over the source's change points; an `identity` colour scale and composite colouring; polity area; reference outlines in both directions; screen-space labels; a data-sources page with linked credits | Done |

Later milestones are refined here as work is defined.

## License

Cartodex is licensed under the [GNU Affero General Public License v3.0](LICENSE). Commercial or proprietary use beyond AGPL compliance is available separately from the copyright holder; the project uses a Contributor License Agreement to keep that option open. See [LICENSING_STRATEGY.md](LICENSING_STRATEGY.md).

## Contributing

Contributions are welcome. Contributors sign a Contributor License Agreement (License Grant); see [CONTRIBUTING.md](CONTRIBUTING.md).

---

### Keywords

- **Maps & projections:** `d3-geo` · `Azimuthal Equidistant (Polar)` · `Orthographic` · `Equirectangular` · `Cartogram (Non-contiguous)` · `Density-Equalizing (D∘P, equal-area base)` · `Great-Circle Densification`
- **Architecture:** `Two Orthogonal Axes (View x Layers)` · `Layer Primitives x Datasets` · `Routes = Relations (flow)` · `Engine / App Boundary` · `Open View/Layer/Dataset Registries` · `Compatibility Table` · `Publishable Engine`
- **Data & licensing:** `TopoJSON base tiers (Natural Earth)` · `World Bank WDI · OpenFlights` · `Licensing-Aware Loader (baked · client-fetch · Worker-proxy)` · `Attribution / Display Rights` · `Id-Keyed Snapshots` · `Geometry-Join Crosswalk (ISO-3166)` · `Off-Build Scheduled Producer`
- **Country data:** `World Bank WDI (CC-BY 4.0)` · `~30 Indicators (Demographics · Economy · Resources · Health)` · `Declarative Indicator Registry` · `Themed Layer Grouping` · `Latest Non-Null Value Select (mrv)`
- **Historical geography:** `Swappable Geography Registry` · `Seshat Cliopatria v0.2.2 (CC BY 4.0)` · `Historical Polities 3400 BCE–2024` · `App-Side Year Axis` · `Interval Chunks, Index Published Last` · `Identity Colour (Graph-Coloured Palette)` · `Composite (Empire) Colouring` · `Reference Outlines` · `Screen-Space Label Placement` · `De Facto Control Basis`
- **Toolchain & delivery:** `TypeScript (strict)` · `ESLint (typescript-eslint)` · `Vite` · `pnpm (global hard-linked store)` · `Static App on CDN` · `Off-Build Producer` · `Private Storage, Same-Origin Read`
