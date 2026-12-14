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

The app adds context the engine never sees: the **geography** (which set of political units the
region channels join to: modern countries or historical polities), an optional reference outline of
another geography, and the time selectors (month, year). Each resolves app-side into concrete
`ResolvedLayer`s before the engine draws, so the engine stays two-axis (see §5, M9).

### Dataset × Channel × Scale (M2)

A "layer" is not one fused thing; it is three decoupled concepts, so the same dataset can be shown many
ways and two datasets can share a map:

- **Dataset** — display-agnostic values + metadata (`src/app/catalog.ts`). Kinds: `region` (values
  keyed by the unit id of the active geography: ISO numeric for modern countries, the polity name for
  historical polities), `point` (lon/lat), `pair` (flow endpoints), `grid` (vector field, baked to streamlines),
  `lines` (a baked LineString network, e.g. shipping lanes), `surface` (baked value-carrying polygons:
  a scalar field contoured to bands, e.g. elevation, or a classified field as one polygon set per
  class, e.g. Köppen climate zones).
- **Channel** — how values map to a visual variable, with a **capacity** (`src/engine/channels.ts`):
  - *single-occupancy* (a second selection replaces the first): `choropleth` (region→colour),
    `area` (region→size, an in-place cartogram), `bubble` (region-centroid→size), `surface`
    (a scalar field as a full-map relief/heatmap fill — one background at a time).
  - *multi-occupancy* (distinguished by style): `marker` (points), `arc` (flows), `field` (gridded
    vector streamlines — winds, currents), `lane` (a baked line network drawn as context).
  - *structural*: `base` (no dataset): a land fill plus the active geography's borders, drawn as two
    layers (borders only under a land-covering surface).
- **Scale** — `{ type: linear | log | quantile | threshold | sqrt, ramp }` for magnitudes,
  `{ type: categorical, classes }` for class codes (M8), or `{ type: identity, palette }` for palette
  indexes that only tell units apart (M9), defaulted per dataset (log/quantile for skewed
  magnitudes) and overridable per binding with an ordered type only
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
| `base`          | land fill (one dissolved path), unfilled borders, and stroke-only outlines (rings as open lines, pointer passed through) | `base` (and the reference outline, which is state, not a channel) | Natural Earth land; modern or polity borders; an outline of the other geography |
| `region`        | choropleth fill and/or in-place area scaling, with optional unit labels | `choropleth`, `area` | population, GDP, polity identity, any fundamental |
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
  the app supplies the tier URLs. Since M9 these tiers are one geography's units (and the land under
  every geography); the historical polities are a second family of geometry files, an index plus
  interval chunks built from Seshat Cliopatria (see M9 below). They have one detail tier and are not
  re-fetched on zoom.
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
type UrlSource =
  | { mode: 'baked';  snapshot: string }                         // open license, re-hosted snapshot (basename)
  | { mode: 'client'; url: string; join: JoinSpec }              // restricted, runtime fetch, not re-hosted
type DataSource = UrlSource
  | { mode: 'unit';   field: UnitField }                         // a field of the geography's resolved units (M9)
```

- `baked`: open data (public domain, CC0/CC-BY, World Bank open, OpenFlights ODbL), normalized and re-hosted. The `snapshot` is a bare filename; `data-loaders.ts` resolves it against the CDN base, so the pure `catalog.ts` never encodes a host.
- `client`: redistribution-restricted but CORS-enabled. The browser fetches from the licensor at runtime; we never host a copy. Display and attribution terms still apply, and no secret keys client-side.
- **Worker-proxy** (escape hatch): when a source is no-CORS or keyed, a Cloudflare Pages Function injects the key / adds CORS, forwarding without storing.
- `unit` (M9): no file of its own. The values are a numeric field the geography's units already carry at the map's year (a polity's identity colour index, its source area), keyed by unit id. The row type allows it only on a `region` dataset that names its geography explicitly (`units`). Only `UrlSource` has a URL: the URL helpers read that type, and asking one for a unit-field dataset fails with an error naming it. `regionValues` is the one branch point.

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

### M9: geographies, the year axis and historical polities

M9 makes the set of political units a map is drawn on a choice. A **geography** is one such set: the
units the region channels join their values to, and whose borders the base draws. There are two:
`modern` (Natural Earth countries, keyed by ISO numeric) and `polities` (historical polities from
Seshat's Cliopatria v0.2.2, CC BY 4.0, keyed by polity name and resolved at a **year**). No channel or
primitive was added. The engine gained an `identity` scale, four style options (`dissolve`, `rings`,
`passThrough`, `labels`), cartogram weights, an overlay group, and verified interior points;
everything else is app-side.

**What is exclusive and what is orthogonal.** Only the unit set is exclusive. The region channels
(choropleth, area, bubble) are single-occupancy, draw one path set, and look each value up by
`feature.id`, so two partitions of the same land cannot both be filled, and a World Bank table keyed
by ISO code means nothing on a polygon of 1500. One geography is active at a time, and a region
dataset binds only on the geography whose ids it carries. Everything else is independent of that
choice:

- **Land.** Before M9 the base drew country polygons with a fill and a stroke, so land and modern
  borders were one layer; a polity map would either show modern borders underneath or lose land
  where no polity is recorded. The base is now two tasks, `base-land` (a fill) and `base-borders`
  (the active geography's units, unfilled), and land is a field of the geography row. Both
  geographies name Natural Earth land.
- **The outline of the other geography.** Exclusivity applies to filled, data-bearing units. A
  stroke-only outline of the inactive geography composes in both directions: modern borders over a
  map of 1500, or the 1914 frontiers over today's GDP.
- **Year.** A temporal selector like the month, not a property of the polity geography: a top-level
  state field that applies whenever the active geography or the outline resolves at a year.
- **Basis.** Which border relation a unit asserts: `control` (who administers the ground),
  `sovereign` or `claim`, following the vocabulary of the BorderDrift project. The record format, the index and the loaders
  carry it, so a second basis is a data addition. Both geographies declare `control` only: Natural
  Earth's default borders are de facto by its own policy, Cliopatria has no de jure concept, and the
  only de jure source found (CShapes 2.0, CC BY-NC-SA) fails the licence gate.
- **Every non-region layer.** Points, lines, fields and surfaces carry their own geometry and compose
  on either geography. Airports over a map of 1500 are anachronistic but not gated.

**Registry and providers** (`src/app/geographies.ts`, `src/app/geography-providers.ts`). Each
`Geography` row is pure data: label, ledger and credit fields, a reading note, a land source key, a
unit loader key, whether its units change with the base tier, the numeric and text fields its units
carry (`unitFields`, `unitNames`), how the size channels treat multipart units (`unitParts`), whether
it resolves at a year, and its bases. The hash parser, the binding policy, the composer and the
ledger read the same rows, and the module is Node-importable like `catalog.ts`. The providers module
maps the keys to functions (`UNIT_LOADERS`, `LAND_LOADERS`, and `YEAR_AXES` keyed by loader, so the row
that declares `temporal: 'year'` and the loader that reads the year agree), and the layer resolver
only calls `unitsAt`, `landAt` and `yearAxisOf`. Land is the Natural Earth country shapes drawn as one
dissolved path (`LayerStyle.dissolve`), not merged geometry: `geoPath` resamples a whole polygon
before clipping, so one visible corner of a merged continent costs the whole continent, while
separate shapes keep the per-feature cull.

**State, hash and the binding policy** (`state.ts`, `hash.ts`, `binding-policy.ts`, `state-edits.ts`).
`State` gains `geo`, `year?`, `outline?` and `labels?`. `toHash` appends `geo=` only when it is not
the default, `outline=` when set, `year=` only when a year applies (`yearActive`, the one predicate
the parser, the encoder and the year control share), and `labels=1`, so every modern map emits
exactly its M8 hash, which the tests snapshot. `parseHash` is pure and reads in dependency order:
geography, outline (dropped if unknown or equal to the geography), year (a strictly written signed
integer, 0 read as 1 BCE), month, then bindings. One rule decides eligibility,
`bindable(channel, dataset, geo)`: the dataset's kind is the channel's, a region dataset's `units` is
the active geography, and a channel that encodes anything other than colour rejects a nominal
dataset. The parser, `normalizeState` and the composer's option list all call it, so a link, a
geography switch and a click agree. The composer edits the *requested* state through pure functions
(`withGeography`, `withOutline`, `withSingle`, ...), each of which refuses a selection the requested
geography cannot bind, and `landedState` is the one place the year resolves. Together they hold the
invariant the tests check: the map that lands equals the map its own hash reopens
(`normalizeState(parseHash(toHash(landed)))`), apart from M8's rule that an empty modern link opens
the default map.

**Why the year resolves app-side, like the month.** The engine draws a `FeatureCollection` and never
knows what year it is; the composer resolves the year against the geography's axis, asks the
provider for the units at that year, and hands concrete layers to `createMap`, exactly as the month
picks a snapshot. The render path stays view × channel × dataset, and only the data for the shown
year is fetched. The axis (`year-axis.ts`) comes from the polity index: its range and its sorted
**change points**, the years at which the drawn state changes. The source is a series of 508
hand-drawn world maps, so a state means "unchanged between two source maps", not "checked for every
year in between"; the control therefore steps from change point to change point (a slider over them,
previous and next buttons, and a number box) and shows the span the drawn state covers. Years are
signed integers with no year 0 (`canonicalYear` reads 0 as -1). An absent year resolves to the last,
an out-of-range one is clamped, and the landed state then holds the year actually shown, so a shared
link pins it. The year follows `yearGeography`: the active geography if it resolves at a year, else
the outline.

**The identity scale.** `NominalScaleType` gains `identity`; `IdentityScaleSpec` is
`{ type: 'identity', palette }` and `IdentityScale.color(v)` is `palette[v]` for an integer in range,
else the no-data fill. It is its own scale, not M8's `categorical`, because a categorical scale is a
code book with a legend row per class, and several hundred polities in view would make that legend
unreadable; an identity colour only says "a different unit from its neighbour", which a legend cannot
help read. So `label` always returns `undefined` (the region tooltip then shows the name alone) and
the legend table maps `identity` to `null`. It is not a ramp either: a ramp is interpolated, a
palette is indexed. The indexes are assigned at build time (`scripts/sources/history/adapters/colours.ts`,
greedy DSatur with fixed tie-breaks) over a graph of units that share a border while both exist,
unioned across time, so a unit keeps one colour through its whole history. With 12 colours no two
coexisting neighbours share one, in the unit view or the composite view. The catalog's
`IdentityColor` member requires the palette (`POLITY_PALETTE`, d3's Set3 with two swaps for the dark
land). Three rows use the unit-field source (§5): `polity` (the unit's colour), `polity-composite` (the
colour of the outermost composite, such as an empire, the unit belonged to at the start of its
record, named in its tooltip as "Holy Roman Empire (Kingdom of Bohemia)"), and `polity-area` (the
source's km² for the record, quantile colour). The two identity rows are colour-only by `bindable`;
`polity-area` binds all three region channels.

**The polity family** (`polities-format.ts`, the contract shared by the producer and the app). One
stable index, `polities-index.json`, and immutable interval chunks it names. The index holds the
pinned source, the calendar, the range (-3400 to 2024), the bases, the palette size, the units as
`[name, colour]` (1,551), the composite groups (41), the change points (508) and the chunks with
their spans, file names and byte lengths. A chunk is a quantized TopoJSON topology whose one object
holds **records**: one unit over an inclusive span of years, with its source area, its group, its
basis and the source's external ids. Why intervals in chunks: the month is 12 full snapshots, but
polity records are intervals over 5,400 years, and per-year snapshots would be thousands of nearly
identical files. A record goes into every chunk its span meets, and every chunk is quantized on one
fixed world grid, so a record that crosses a chunk boundary decodes to identical coordinates on both
sides. The release has 11 chunks, each at most 921,600 bytes (900 KiB), which the producer
enforces. There is no simplification: the source's vertices are already about 0.2° apart, and the
simplification trials dropped thousands of rings and moved edges by tens of km. **Why the index is published last:** chunk names carry a content
fingerprint and never change once published, and the index is the one stable name a reader fetches
first. `scripts/data-family.ts` validates the staged family, takes the family's lock, writes the
members, re-validates on disk, then replaces the index atomically, keeps the previous generation, and
prunes only members no kept index names. A reader holding any index, new or previous, therefore finds
every chunk it names, and a failure before the swap leaves the live family untouched.
`scripts/check-data.ts` verifies a family at two levels. Structure is a well-formed, self-consistent
family: the index's shape (years must be safe integers, and every check is bounded by the size of the
files, never by a number written in them), every member's length and fingerprint, and the index's
change years recomputed from the records in the chunks by the contract's own `changePoints`, so the
year control cannot step on a list that disagrees with what is drawn. Release adds the producer's
policy: the pinned source, floors of 1,500 units and 11,000 records, the byte ceiling, the palette
size, the served years, and the one border basis the release serves (the app asks for its
geography's basis, and a manifest that does not serve it fails the load instead of drawing an empty
map). `build-data` skips a
rebuild only for a release-valid family, and the seed preflight (`check-static`,
`scripts/seed-snapshot.ts`) refuses anything else and freezes a private snapshot, from which the
seed uploads members first and the index last. The producer (`scripts/sources/history/cliopatria.ts`)
reads one pinned 47 MB member out of the ~300 MB release archive (or a verified local copy), draws leaf polities only
(composites duplicate their members' geometry), rewinds rings to d3's winding, and resolves each
record's outermost composite by date at the record's start. The family is static: built locally and
seeded, not refreshed by the scheduled Worker.

**Loading** (`polities.ts`, pure; `polities-source.ts`). A chunk decodes once into one feature per
record, with the unit name as `id`; resolving a year filters those features, so a scrub inside a
resident chunk returns the same feature objects and the renderer's per-feature caches stay warm. The
source keeps the index and at most three decoded chunks (the shown one and a neighbour each way),
least recently requested out first. It bypasses the engine's topology cache, which keeps every file
for the session, so a scrub across the whole range does not retain all eleven. Concurrent requests
share one fetch, a chunk in flight is never evicted, a failure is dropped so the next apply retries,
and a fetch is aborted after 30 s. A warm scrub makes no request.

**Layer tasks and credits** (`layer-tasks.ts`, `credits.ts`, `ledger.ts`). `buildLayers` takes one
`LayerContext` (tier, geography, outline, month, year, labels) from both the composer and the bench.
The active geography's units are requested once per build (`sharedUnits`) and shared by the borders,
choropleth, cartogram, bubbles and unit-field values, so they draw the same features or fail
together; when the year axis failed, its dependants reject without fetching. Each task declares the
credits it earns, and `settleTasks` credits only the tasks that drew (land by its land source,
borders by the geography) and reports whose units drew, which decides which reading notes the
composer shows. `tierChangeAffects` reads the rows, so polities (one detail tier) stay put while
their land or a modern outline re-tiers on zoom. A credit is rendered as parts: licence names link to
their deeds, and each row's `creditLinks` link phrases of its own credit (the polity credit links its
DOI, and "modified" links its entry on the sources page). `ledger.ts` is the one model behind both
`docs/DATA_SOURCES.md` (`pnpm gen-docs`) and the `sources.html` page, with a stable anchor per row,
so the ledger, the page and the credit links cannot drift.

**Outlines as open rings.** The outline task draws the other geography's units after the region layer
and before the overlays, keyed `outline` (a failure flags only itself), independent of the base
toggle, and credited only when it drew: two `base` layers, a dark casing under a warm core, so it reads
over pastel fills and bright relief. A polygon stroked as a polygon is clipped as an area: where a
ring crosses a globe's horizon (or the antimeridian), d3 closes the clipped area along the cut and
the stroke paints that closing edge, a border that is not in the data. `LayerStyle.rings: 'lines'`
makes the base primitive stroke each ring as an open line (`lib/rings.ts`, cached per feature),
which d3 clips as a line and stops at the cut. `LayerStyle.passThrough` keeps the outline from taking
the pointer, so the region beneath keeps its tooltip; it is opt-in, because the land fill must still
take the pointer to mask an ocean surface's tooltip.

**Scattered units, interior points and the density cartogram** (`unit-parts.ts`, `cartogram.ts`,
`engine/lib/interior.ts`). A colonial empire's centroid can lie at sea, thousands of km from its land,
and a concave unit's can lie outside it, so the engine's centroid bubble and centroid-scaled
cartogram misplace them. A geography declares `unitParts: 'scattered'` (polities; modern stays
`whole`): the bubble sits at a point inside the unit's largest part, and the cartogram scales each part
about its own centre. The point comes from `locateInterior`, shared with the labels: the centroid,
then span midpoints on scan rows, then a step inward from each edge, and the caller's `contains`
(`geoContains` on the sphere) must accept a candidate before it is returned; with none, no bubble is
drawn rather than one placed outside. Across all 11,504 records, no anchor falls outside its polity.
`polity-area` is itself an area, so scaling a region by it would count geographic area twice;
the dataset declares `cartogram: 'density'`, and the app hands the engine `area.weights` (the value
over the unit's whole drawn km²) for the scale while the tooltip still shows the value.

**Labels, placed in screen space every paint** (`engine/lib/labels.ts`, `src/app/labels.ts`). What a
label can name depends on the geometry as displayed: clipped by a globe's horizon and the
antimeridian, scaled by the cartogram, and cut by the viewport, all of which change on every drag and
zoom step. So labels are placed on every paint from the same projection pass that builds each path.
Regions sharing a key form one unit (the label field's group, else the feature id, so a cartogram's
parts pool). Units are ranked by visible area (ties by key; under 120 px² skipped; at most 400
tried). A label goes on the unit's largest visible piece, at a verified interior point and then at
span midpoints on fixed rows, sized by the square root of its area and clamped to 9 to 15 px, on one
line before two. Each line's box, measured from the browser's font metrics, must lie inside its own
piece (holes count as outside), clear of every region painted later, inside the frame, and 2 px from
labels already placed; otherwise the unit is not labelled. That exact test labels fewer units than a
looser one would, and was chosen so a label never sits on another unit. Labels draw into
`RenderContext.overlay`, one group above every layer that is cleared each paint and never takes the
pointer, so an outline or bubbles cannot paint over them and hover still reaches the layer beneath.
App-side, the `labels` toggle adds `LayerStyle.labels` to the region layer (off, the style is exactly
M8's), and `polity-composite` labels each composite once.

## 6. How to add a map

- **A new projection**: add a `View` module under `engine/views/`, register it (set `equalArea` if it
  is). Every channel works under it for free, except those gated by `compatible(view, channel)`.
- **A new topic dataset**: usually no engine change. Add a `Dataset` row to `app/catalog.ts` (plus
  crosswalk entries and a producer that writes its snapshot); bind it from a preset. A region dataset
  of magnitudes is instantly available as choropleth, area, and bubble on its geography (`units`,
  default `modern`).
- **A genuinely new display mode**: add a `Channel` row (`engine/channels.ts`) and, if it needs a new
  draw routine, a primitive under `engine/primitives/`. This is rare; M3 added the `field` primitive
  and drew both winds/currents (`field` channel) and the shipping-lane network (`lane` channel) through
  it, and M5 added the `surface` primitive (scalar contour bands) for elevation and sea-surface temperature.
- **A classified dataset** (each place is one of N classes): no engine change for a `surface` or a
  `region`. A nominal dataset (categorical or identity) binds colour channels only: `bindable`
  rejects it on the size channels, which would otherwise size a region by its class code. Give the
  catalog row
  `defaultScale: 'categorical'` and a `classes` table (code, label, colour), and have the producer
  write one polygon set per class with `properties.value` = code; for a classified raster,
  `classGridToPolygons` builds that exact partition from a `ClassGrid`. Legend and tooltips follow.
- **A month-resolved dataset**: no engine change. Set `Dataset.temporal: 'monthly'`, have the producer
  write 12 `<id>-MM.json` snapshots, and the global month control + month-aware loader do the rest
  (see §5).
- **A new geography** (another set of units, such as a different historical source or a fictional
  world): no engine change. Add its id to `GeographyId` and a row to `GEOGRAPHIES` (label, credit
  and ledger fields, a reading note, its land source, its unit loader key, `tiered`, `unitFields`,
  `unitNames`, `unitParts`, `bases` and `defaultBasis`, and `temporal: 'year'` if its units resolve at
  a year). Add the loader to `UNIT_LOADERS` (it returns a `FeatureCollection` with a stable `id` and
  `properties.name` per unit), an entry in `YEAR_AXES` (null without a year), and a new land source in
  `LAND_SOURCES` and `LAND_LOADERS` if it does not stand on Natural Earth land. Region datasets keyed
  to it name it in `units`. The geography picker, the outline select, the hash, the binding policy,
  the ledger and the credits pick it up from the row. A non-Earth geography would still need its own
  land source and a calendar label for its year axis (the year control reads BCE and CE).
- **A year-resolved preset**: no engine change. Give the preset `geo: 'polities'` (or, for a modern
  map with historical borders, `outline: 'polities'`) and a `year`, plus `labels: true` if it should
  name the units; bind datasets the geography accepts (`bindable`, which the preset tests check). Pick
  the year as the map should open: once the index loads, the landed hash carries the resolved year,
  so use a year inside the range (-3400 to 2024) and not 0, which the calendar reads as 1 BCE.

## 7. Toolchain & delivery

- **Docker-first dev**: `docker compose up` runs Vite in `node:24-alpine` on 5173; `docker compose
  down` is a clean kill switch (a native orphan dev-server is hard to see/kill on Windows). Bind-mount
  file events propagate without polling; `node_modules` is a named volume so container Linux deps stay
  isolated from the host. Native `pnpm dev` still works. **pnpm** uses a global hard-linked store that
  dedupes dependencies across the whole local workspace.
- **Vite + TypeScript (strict) + ESLint**: multi-page with four entry points (`index.html` gallery,
  `compose.html` composer, `changelog.html` rendered from `CHANGELOG.md`, and `sources.html`, the
  data-sources ledger rendered from the registries), relative `base` so the build serves from any
  host root. The polity family is static, like Köppen and relief: built locally and seeded to R2
  members first and index last, not refreshed by the scheduled Worker.
- **Two builds, one app**: `pnpm build` (`vite.config.ts`) is the self-contained local build: it
  runs the producer and copies `public/data/` into `dist/`, so the result runs from any static host
  or `vite preview`. `pnpm build-app` (`vite.app.config.ts`, the same config with the public
  directory left out) is the deployed artifact: HTML, JS and CSS only, with no data snapshot and none
  of the producer's bookkeeping files in it.
- **Cloudflare Pages + custom domain**: Pages serves the app-only `dist/`; a scheduled Cloudflare
  Worker (`deploy/producer/`) refreshes the dynamic data snapshots into R2 and serves them
  same-origin at `/data/*`. A Worker can also front a licence-restricted source as a proxy.
