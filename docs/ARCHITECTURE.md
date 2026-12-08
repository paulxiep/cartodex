# Cartodex, Architecture

This document is the deep design behind the [README](../README.md). It explains why the engine is
shaped the way it is, so that adding a map later is a mechanical act (register a view, or add a
dataset) rather than a redesign.

## 1. Two orthogonal axes: view × channel bindings

A map in cartodex is a **view** plus a set of **channel bindings**:

```
map = View × { channel: dataset (with a scale) }*
```

- A **View** decides how area geometry is laid out on screen (the projection). Exactly one is active:
  `equirectangular`, `equal-earth` (an equal-area base), `azimuthal-equidistant` (polar), or
  `orthographic` (spin/zoom globe).
- A **channel binding** places a **dataset** into a display **channel** (with a **scale**). Many
  compose freely, subject to each channel's capacity.

Modeling these as independent axes is the core factoring. It turns `O(views × datasets)` hand-built
maps into `O(views + channels + datasets)` engine pieces. The gallery is a grid of preset cells, and a
"new map" is usually just a new dataset row or a new binding, with no new code.

### Dataset × Channel × Scale (M2)

A "layer" is not one fused thing; it is three decoupled concepts, so the same dataset can be shown many
ways and two datasets can share a map:

- **Dataset** — display-agnostic values + metadata (`src/app/catalog.ts`). Kinds: `region` (keyed by
  numeric ISO), `point` (lon/lat), `pair` (flow endpoints), `grid` (vector field, baked to streamlines),
  `lines` (a baked LineString network, e.g. shipping lanes), `surface` (baked value-carrying polygons:
  a scalar field contoured to bands, e.g. elevation, or a classified field as one polygon set per
  class, e.g. Köppen climate zones).
- **Channel** — how values map to a visual variable, with a **capacity** (`src/engine/channels.ts`):
  - *single-occupancy* (a second selection replaces the first): `choropleth` (region→colour),
    `area` (region→size, an in-place cartogram), `bubble` (region-centroid→size), `surface`
    (a scalar field as a full-map relief/heatmap fill — one background at a time).
  - *multi-occupancy* (distinguished by style): `marker` (points), `arc` (flows), `field` (gridded
    vector streamlines — winds, currents), `lane` (a baked line network drawn as context).
  - *structural*: `base` (land/borders, no dataset).
- **Scale** — `{ type: linear | log | quantile | threshold | sqrt, ramp }` for magnitudes, or
  `{ type: categorical, classes }` for class codes (M8), defaulted per dataset (log/quantile for
  skewed magnitudes) and overridable per binding with an ordered type only
  (`src/engine/lib/scales.ts`, `src/app/scale-policy.ts`).
  `linear` clamps to a robust percentile domain by default (M6, so outliers do not flatten the
  ramp), and a `diverging` ramp (per-side, meeting at a pivot) serves both threshold relief bands
  and continuous signed indicators. `resolveColorScale` returns the fill function plus the resolved
  domain/breaks a legend reads (see §5).

Consequences that fall out: **bivariate maps** (e.g. choropleth GDP + bubble population), a **skew
fix** (magnitudes read as sqrt bubbles or log/quantile colour instead of near-monochrome), and a
**colored cartogram** (`area` + `choropleth` compose on one path set — not exclusive).

### Why a cartogram is a channel, not a view

A projection is a pure function `P: (lon,lat) -> (x,y)`. A non-contiguous cartogram scales each region
in place by value on top of `P`. Because it only *decorates* region geometry (like a choropleth fill
does), it is an **area encoding on the region primitive**, not a separate spatial layout — so it is the
single-occupancy **`area` channel**, and it composes with `choropleth` (colour) on the same path set.
Its one constraint: density-equalization assumes true areas, so `area` requires an **equal-area base**
(`equal-earth`). `compatible(view, channel)` gates exactly that; every other channel is valid on all
views. (Earlier drafts modeled the cartogram as a `D ∘ P` *view*; M2 reconciled it as an area channel
so colour and area can combine.)

## 2. Channels reduce to seven primitives by datasets

Topic content (flights, demographics, resources, relations, winds) is not separate code paths. Every
channel draws through one of seven rendering **primitives**, each parameterized by a **dataset**:

| Primitive | Renders | Channels | Example datasets |
|-----------|---------|----------|------------------|
| `base`          | land / borders | `base` | Natural Earth land + country mesh |
| `region`        | choropleth fill and/or in-place area scaling | `choropleth`, `area` | population, GDP, any fundamental |
| `region-symbol` | proportional bubble at a region centroid | `bubble` | population, GDP magnitudes |
| `point`         | sized markers at coordinates | `marker` | airports, seaports |
| `flow`          | weighted arcs between geo-nodes | `arc` | flight routes; political relations |
| `field`         | per-feature lines, width by magnitude | `field`, `lane` | surface winds, ocean currents; shipping lanes |
| `surface`       | scalar contour bands, filled by value | `surface` | elevation & bathymetry (relief); sea-surface temperature |

The key collapse: a flight route and a political relation are the same shape (a weighted edge), so both
are `arc` over the `flow` primitive with different data; likewise the shipping-lane network rides the
`field` primitive (per-feature width by traffic), the same one that draws winds and currents. A colored
cartogram is not a new primitive: it is the `region` primitive carrying both a colour binding and an
area binding.

## 3. One render backend, one layer contract

Views render in **SVG** via `d3-geo`. Feature counts are modest (hundreds to a few thousand
polygons), and per-feature SVG DOM gives free hover/click/tooltip/transition. Globe-like views
(orthographic, azimuthal) add drag-to-rotate and wheel-zoom by mutating the projection and
repainting.

A view contributes a `Projector`; a primitive contributes a `drawSVG` that projects its GeoJSON
through that projector. The app resolves channel bindings into `ResolvedLayer`s (loading data, picking
scales, **merging a `choropleth` + `area` binding into one region layer**) and hands them to
`createMap`; it enforces `compatible(view, channel)` at that point, so the renderer just draws what it
is given.

```ts
interface Projector {
  project(coord: [number, number]): [number, number] | null  // null = clipped (e.g. globe backside)
  path: GeoPath | null                                        // d3 path for area/line features
  projection: GeoProjection | null                            // raw projection (graticule, rotate)
}

interface View {
  id: ViewId
  kind: 'projection'
  equalArea?: boolean       // required by the `area` channel
  rotatable?: boolean
  build(width: number, height: number): Projector
}

interface PrimitiveRenderer {
  drawSVG(group: SvgGroup, layer: ResolvedLayer, ctx: RenderContext): void
}
```

**Rendering per primitive**, the subtle parts:

- *Great-circle flows*: densify `flow` LineStrings first so they curve correctly; on globe-like
  projections geoPath clips back-hemisphere arcs for free.
- *Point-like marks* (`point`, `region-symbol`): d3 does not clip points, so a shared far-side test
  (`lib/cull.ts`, `farSideTest`) drops marks on a globe's hidden hemisphere.
- *Area encoding*: the `region` primitive scales each feature around its **screen-space centroid**
  (`path.centroid`) by `sqrt(value / max)` when an `area` binding is present, on an equal-area base.

### Projection-invariant geometry (spherical base coordinate)

Spherical **lon/lat is the canonical base coordinate**: the invariant truth of where things are on
Earth. The four views (flat equirectangular/equal-earth, sphere orthographic, radial polar) are just
different **flattenings** of that sphere, which is exactly d3-geo's model — data on the sphere, a
projection maps sphere→plane. So the view and layer axes are genuinely orthogonal: the render path
has **no view-specific branches**; a primitive projects the same GeoJSON identically under every
projection.

The corollary is a boundary rule: **producing valid, seamless-on-the-sphere geometry is a build-time
/ data-layer responsibility, kept strictly outside the projection layer.** A valid spherical polygon
is projection-invariant; a malformed one (wrong ring winding, a degenerate antimeridian seam, an
unclosed ring) can render differently per flattening — the strict whole-sphere polar view exposes
defects the antimeridian-cutting flat views and the hemisphere-clipping globe forgive. The engine
therefore trusts its input geometry and never "fixes" it per projection; the producers emit geometry
that is already valid on the sphere (see §5, the surface contour bands).

### Render and delivery performance (M7)

The render path stays single d3-svg and re-projects every frame, so performance is bought without a
second backend:

- **Viewport culling** (`lib/cull.ts`): `paint()` drops each layer's features that lie outside the
  drawn viewport (a flat lon/lat window; on rotatable views a cap sized to the frame through the
  view's `radialAngle`), widened by the primitive's `cullPadding` (how far it draws past its
  geometry). A cartogram layer is not culled, since its scaling moves regions past their bounds. It is
  an optimization, never a correctness requirement; every uncertain case draws.
- **Multi-resolution geometry, lazy by zoom**: the base geometry ships as coarse/mid/fine tiers
  (`110m`/`50m`/`10m`) and heavy line layers (rivers) as a coarse default plus a `-fine` tier. The
  coarse tier draws at world-fit; the engine reports each zoom step through `MapOptions.onZoom`, and
  the composer picks a tier (`app/tiers.ts`, with hysteresis; globe and polar views stop at 50m) and
  rebuilds only the layers that depend on it. `setLayers` swaps layer groups inside the mounted SVG,
  keeping the projection and the drag/wheel handlers, so a tier landing mid-gesture does not interrupt
  it. A finer tier that fails to load falls back to the next coarser one. The base tiers are
  self-hosted, dropping the CDN dependency.
- **Bundle split**: a `d3` vendor chunk and an `engine` chunk load for the composer, not the gallery.
  View labels live only in `views/meta.ts`, which no engine module imports; the gallery and the
  composer import it directly, so the gallery entry ships no d3 or engine code.

## 4. Engine, app boundary

```
src/engine/   reusable core: views, primitives, render, lib. Takes a container element.
              NO hard-coded datasets. NO page chrome. Publishable as a package.
src/app/      consumes the engine: dataset registry, presets, gallery + composer UI, attribution.
```

The single public entry point:

```ts
createMap(container: HTMLElement, opts: {
  view: ViewId
  layers: ResolvedLayer[]   // primitive + resolved GeoJSON + values + style, built by the app
}): MapHandle               // { setView, setLayers, destroy }
```

**Invariant:** `src/engine/` imports nothing from `src/app/`. This is what lets cartodex later ship
as a private npm package consumed by a separate app: that app brings its own dataset registry and
chrome and reuses the same engine.

## 5. Data: geometry, datasets, and licensing

Two very different inputs:

- **Geometry**: self-hosted multi-resolution TopoJSON tiers (`world-{110m,50m,10m}.json`), built from
  one Natural Earth 1:10m source (public domain) by the producer and served same-origin, stitched at
  the antimeridian and keyed by **ISO 3166-1 numeric** (one id per country). Simplified with spherical
  weights, so borders along parallels keep their shape. Decoded with `topojson-client`, never
  committed. The engine's built-in default stays the `world-atlas` CDN so it still runs standalone;
  the app supplies the tier URLs.
- **Thematic / layer values**: the part that updates and rarely arrives clean. The friction is the
  **join key** (sources use country names, ISO alpha-2/-3, or custom codes, and disagree on edge
  cases like Kosovo or Taiwan), not the transport. A **producer** (`scripts/build-data.ts`)
  normalizes and joins source to geometry id, emitting small, id-keyed `public/data/<set>.json`.
  The dynamic snapshots refresh on a schedule via a Cloudflare **Worker** producer (`deploy/producer/`)
  running the same fetch-based builders into R2; snapshots derived from a WASM decoder (LERC-weighted
  shipping lanes) or fixed climatology (winds, currents) are static, so they are built locally and
  seeded once instead of re-run on the cron.

Cartograms are computed **client-side** from `{ geometry + value table }` so variable toggles stay
live; we never bake distorted geometry. `public/data/` is gitignored: it is a reproducible build
artifact, not source.

### Licensing-aware loader

Baking a dataset onto our CDN is redistribution. So each dataset declares a `DataSource` mode:

```ts
type DataSource =
  | { mode: 'baked';  snapshot: string }                         // open license, re-hosted snapshot (basename)
  | { mode: 'client'; url: string; join: JoinSpec }              // restricted, runtime fetch, not re-hosted
```

- `baked`: open data (public domain, CC0/CC-BY, World Bank open, OpenFlights ODbL), normalized and re-hosted. The `snapshot` is a bare filename; `data-loaders.ts` resolves it against the CDN base, so the pure `catalog.ts` never encodes a host.
- `client`: redistribution-restricted but CORS-enabled. The browser fetches from the licensor at runtime; we never host a copy. Display and attribution terms still apply, and no secret keys client-side.
- **Worker-proxy** (escape hatch): when a source is no-CORS or keyed, a Cloudflare Pages Function injects the key / adds CORS, forwarding without storing.

Loaders in `data-loaders.ts` branch on the mode; downstream primitive code is identical. Required
**attribution** is rendered for every active dataset, and `docs/DATA_SOURCES.md` is generated from the
catalog (`pnpm gen-docs`) so the licence ledger never drifts.

### Wired sources (scaffold)

| Layer | Source | License | Mode |
|-------|--------|---------|------|
| population (`region`) | World Bank `SP.POP.TOTL`, joined via ISO-3166 crosswalk | open | baked |
| airports (`point`) | OpenFlights | ODbL (attribution) | baked |
| flight routes (`flow`) | OpenFlights routes, aggregated by airport pair (top routes by frequency) | ODbL (attribution) | baked |

M3 adds the maritime and environment domains, all from real open sources. On the redistributability of
shipping: route *geometry* and *AIS traffic density* are open, even though proprietary
origin-destination *volume* matrices (Lloyd's, Clarksons) are not — so cartodex uses the **real
shipping-lane network** (newzealandpaul/Shipping-Lanes, CC BY-SA) and **weights each lane by real AIS
traffic per ship type**, sampled at build time from the **World Bank / IMF Global Ship Density** rasters
(cargo = commercial + oil & gas; other = passenger + leisure + fishing). The density services are
ArcGIS `TilesOnly`, but their tiles are LERC (real Int32 values), so the producer fetches the tiles the
lanes cross and decodes them — no shortest-path routing, no proxied weight. **Seaports** are the NGA
World Port Index joined to IMF PortWatch AIS traffic, selectable by vessel type (total / cargo /
container / tanker / dry bulk). Winds and currents are real gridded fields (FNMOC, Aviso via NOAA
ERDDAP) integrated into streamlines at build time. Where a port or lane has no traffic datum it renders
empty / unweighted — never faked.

M4 adds a **hazards** domain (USGS earthquakes — recent significant + great historic; NOAA NCEI
volcanoes; fraxen/tectonicplates plate boundaries, ODC-BY) and a **society** domain (World Bank
connectivity/education/research indicators), plus reference geography (Natural Earth cities and rivers)
and submarine cables. It is a datasets-and-producers-only pass with **zero engine change** — every new
layer rides the existing `marker` (point), `lane` (lines), and `choropleth` (region) channels. Rivers
carry an inverted Natural Earth `scalerank` so the `lane` channel draws major rivers wider. Cables come
from **OpenStreetMap via Overpass (ODbL)**; TeleGeography was rejected as CC BY-NC-SA (non-commercial +
share-alike). OSM cable coverage is thinner than proprietary sets, so a build guard ships only what OSM
actually has rather than padding — never faked.

M5 adds the **`surface`** encoding: a scalar field (a magnitude per cell, no direction — the sibling
of M3's vector `field`) rendered as build-time **hypsometric contour bands** filled by value. The
first dataset is **elevation & bathymetry** from **ETOPO1** (NOAA NGDC, public domain, via NOAA
CoastWatch ERDDAP): one grid covers land relief and ocean depth, so a single **diverging sea/land
colour ramp** centred at sea level reads as a complete relief-and-bathymetry map (a general scale
capability — `ScaleSpec.diverging`, per-side ramps meeting at a pivot). Because the backend is
SVG-only, the surface is the SVG-native form of a heatmap: the producer runs marching squares
(`d3-contour`, build-time) at a shared hypsometric level list — the same levels are the colour
thresholds, so each band's `value` maps to its own swatch. It composes as a single-occupancy
**background** (relief under earthquakes; SST under currents), with the `base` layer rendered
borders-only over it. The geometry work — contouring, the grid→lon/lat transform, and emitting valid
full-sphere bands **cut at the antimeridian** so they render seamlessly under every projection — lives
in one shared build-layer factory, `scripts/sources/environment/adapters/contourBands.ts` (per §3's
projection-invariant-geometry rule); the `elevation` builder is a thin fetch over it.

The second surface, **sea-surface temperature** (NOAA OISST, public domain), proves the encoding
generalises: the same factory, a **sequential** threshold ramp instead of diverging, and the same two
lines against a different variable. It cost two shared generalisations, not special cases: the factory
now **masks no-data** (non-finite cells — SST's land — sit below the floor threshold, so they yield no
band and render transparent, with no NaN vertices at coastlines), and `ScaleSpec.ramp` accepts a custom
stop-list on **every** scale type (not just the diverging path), so SST carries a bespoke cold→warm
palette. Both were the point of building the encoding right; climate surfaces follow for free.

A surface (or `field`) dataset can be **month-resolved** (`Dataset.temporal: 'monthly'`): winds,
currents, and SST are baked as 12 monthly-climatology snapshots (`<id>-MM.json`), and a global **month
control** in the composer selects the active month, deep-linked in the URL hash. This is a temporal
*selector*, not a fourth engine axis: the month resolves **app-side** into a concrete snapshot in
`data-loaders.ts` before `buildLayers` hands `ResolvedLayer`s to the engine, so the render path stays
view × channel × dataset, and only the shown month is fetched (lazy per binding). Raster surfaces stay
deferred (they need the canvas/WebGL backend the SVG-only engine intentionally omits).

### M6: range-aware colour, diverging, legend

M6 makes the colour layer range-aware and decodable, an engine pass with no producer change. Three
parts, all in the scale layer (`src/engine/lib/scales.ts`) and the app chrome:

- **Robust domains.** A `linear` scale previously pinned its domain to the raw `extent`, so one
  outlier flattened the ramp for the rest. It now clamps to a robust percentile window (2–98% by
  default) with `.clamp(true)`, so out-of-window values pin to the endpoints. `linear` defaults to
  robust; `log` keeps the raw extent (it already compresses skew, and clamping would hide the tail
  the log ramp exists to show). The per-dataset `log`/`quantile` hand-flags stay where a magnitude
  axis still reads best (money, population, land area); the robust default removes the need for them
  on the ordinary linear indicators.
- **Diverging on `linear`.** M5's `DivergingRamp` (per-side ramps meeting at a pivot), built for
  threshold relief bands, now also drives a continuous `linear` scale: two half-ramps over a
  *symmetric* robust bound, so a signed indicator (growth, net migration, FDI net inflows) reads
  opposite hues around a neutral pivot. One vocabulary serves both surface bands and region
  choropleths; there is no separate boolean/centre field.
- **Legend.** `resolveColorScale(values, spec)` returns a `ResolvedScale`: the `color` function the
  primitives fill with, plus the metadata a legend needs (kind, shown domain, true extent, pivot,
  discrete breaks, and which ends are clamped). The app builds a legend for each colour channel
  (surface, choropleth) from the *same* resolver and samples the returned `color` for its swatches,
  so legend colours are identical to the map by construction, not re-derived. This is why the
  resolver returns a struct rather than a bare function: one code path feeds both the fill and the
  legend. Categorical support (an ordinal branch) is deferred until a classified dataset exists to
  consume it.

### M8: categorical scales and classified surfaces

M8 adds the unordered colour scale M6 deferred, proven by one real classified dataset (Köppen-Geiger
climate zones). It rides the existing `surface` channel and primitive: no new channel or primitive.

- **Scale contract.** `ScaleSpec` is a union: the ordered spec, or `{ type: 'categorical', classes }`,
  where `classes` (code, label, colour) is required. `ResolvedScale` is a union by `kind`:
  `OrderedScale` keeps M6's domain/breaks/clamp metadata; `CategoricalScale` carries the declared
  classes present in the data, in declared order. Both expose `color(v)` and `label(v)`; an unknown
  code returns `undefined` from both, so it takes the primitive's no-data fill and no label (a
  region then shows its name alone; a surface feature has no name, so it shows no tooltip).
- **Tooltips from the scale.** `region` and `surface` resolve the scale once per draw and take the
  fill and the tooltip text from it. In `region`, a value read from the `area` binding is always
  formatted as a number, so an area that happens to equal a class code never shows as a class.
- **Legend dispatch.** `legend.ts` maps each `ResolvedScale['kind']` to a renderer (gradient strip,
  band strip, class list) in a table typed exhaustively, so a new scale kind does not compile until
  it names a renderer or `null`. The class list is scroll-capped; the legend hides when nothing
  rendered.
- **One override rule.** `scaleOverrideFor` (`scale-policy.ts`) accepts a binding's scale suffix only
  when it is an ordered type on an ordered dataset. `parseHash` applies it as links are read and
  `scaleSpecFor` applies it again, so `koppen:linear` and `gdp:categorical` normalise away.
- **Exact class partition** (`scripts/sources/environment/adapters/classPolygons.ts`). A classified
  raster is a partition of land, so it is not contoured per class (independent marching squares leave
  holes wherever three classes meet). The factory traces each class's exposed cell edges on the cell
  lattice, so a boundary between two classes is the same lattice segment traced once from each side:
  shared exactly, nothing to snap or merge. Saddles turn right (classes are 4-connected), rings that
  pinch are split, vertices follow a rule on the grid alone (every node on east-west runs, junctions
  on north-south runs) so both sides of a shared edge agree, and output is cut at the antimeridian
  like the contour bands. `checkPartition` re-rasterises the polygons and proves every class cell is
  covered once by its own class and no ocean cell is covered; the build refuses an unclean result.
- **Köppen producer** (`scripts/sources/environment/koppen.ts`). Range-reads two members out of the
  130 MB Figshare zip (`_zip.ts` over `getBytes`, which validates each 206 interval and streams the body
  to exactly that length), pins the archive size and each member's size, CRC-32 and SHA-256, decodes
  the uint8 GeoTIFF with `geotiff` (build-only), and checks the source legend against the shared
  class table (`src/app/koppen-classes.ts`) before polygonising. The 0.5° product gives 28 classes,
  2,412 polygons, 518 KiB. No coastline clip: the source marks a cell as land if any part is land,
  and a clip to the displayed tier would also erase islands that tier omits.
- **Culling bounds per part** (`lib/cull.ts`). d3 `geoBounds` merges a multi-part geometry's
  longitude ranges, and at the antimeridian that can collapse to a sliver (Russia's 50m/10m outline
  came back about 6° wide), so culling dropped on-screen countries when zoomed. Each part of a
  `Multi*` or `GeometryCollection` is now bounded on its own and the boxes are unioned, widening to
  all longitudes when a part wraps.
- **Scalar registration fix** (`contourBands.ts`). Contour coordinates now map back to sample
  positions (d3-contour puts sample *i* at *i* + 0.5) piecewise over the real axes, and a periodic
  longitude grid without a ±180 column is padded across the seam, closing SST's antimeridian gap.

## 6. How to add a map

- **A new projection**: add a `View` module under `engine/views/`, register it (set `equalArea` if it
  is). Every channel works under it for free, except those gated by `compatible(view, channel)`.
- **A new topic dataset**: usually no engine change. Add a `Dataset` row to `app/catalog.ts` (plus
  crosswalk entries and a producer that writes its snapshot); bind it from a preset. A region dataset
  is instantly available as choropleth, area, and bubble.
- **A genuinely new display mode**: add a `Channel` row (`engine/channels.ts`) and, if it needs a new
  draw routine, a primitive under `engine/primitives/`. This is rare; M3 added the `field` primitive
  and drew both winds/currents (`field` channel) and the shipping-lane network (`lane` channel) through
  it, and M5 added the `surface` primitive (scalar contour bands) for elevation and sea-surface temperature.
- **A classified dataset** (each place is one of N classes): no engine change for a `surface` (or a
  choropleth-only `region`; the size channels would size a region by its class code, a decision
  left to M9). Give the catalog row
  `defaultScale: 'categorical'` and a `classes` table (code, label, colour), and have the producer
  write one polygon set per class with `properties.value` = code; for a classified raster,
  `classGridToPolygons` builds that exact partition from a `ClassGrid`. Legend and tooltips follow.
- **A month-resolved dataset**: no engine change. Set `Dataset.temporal: 'monthly'`, have the producer
  write 12 `<id>-MM.json` snapshots, and the global month control + month-aware loader do the rest
  (see §5).

## 7. Toolchain & delivery

- **Docker-first dev**: `docker compose up` runs Vite in `node:24-alpine` on 5173; `docker compose
  down` is a clean kill switch (a native orphan dev-server is hard to see/kill on Windows). Bind-mount
  file events propagate without polling; `node_modules` is a named volume so container Linux deps stay
  isolated from the host. Native `pnpm dev` still works. **pnpm** uses a global hard-linked store that
  dedupes dependencies across the whole local workspace.
- **Vite + TypeScript (strict) + ESLint**: multi-page (`index.html` gallery + `compose.html`
  composer), relative `base` so the build serves from any host root.
- **Cloudflare Pages + custom domain**: `pnpm build` produces `dist/`; a scheduled Cloudflare Worker
  (`deploy/producer/`) refreshes the dynamic data snapshots into R2 and serves them same-origin at
  `/data/*`. A Worker can also front a licence-restricted source as a proxy.
