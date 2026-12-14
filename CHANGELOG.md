# Changelog

Changes to the maps you see and interact with, newest first. This project follows
[Semantic Versioning](https://semver.org).

## [0.1.4] - 2026-12-17

Maps of the past, and a climate map of the present. You can now draw the world's polities (states,
empires, kingdoms and other political units) at any year from 3400 BCE to 2024, and lay the borders
of one era over a map of another. This release also adds Köppen climate zones and a better layout
on phones.

### Historical maps
- Switch the map from modern countries to historical polities and pick a year from 3400 BCE to
  2024. A year control on the map steps from one change in the borders to the next, and also takes
  a typed year. It shows the span of years over which the borders drawn stay the same.
- A map of polities starts as borders only. Pick a colouring from the colour list, where the
  datasets that apply to the chosen geography are now listed first and the others are greyed out
  below them.
- The borders come from Seshat's Cliopatria, a scholarly reconstruction drawn from 508 source maps.
  They show who controlled the ground, not claims or recognised sovereignty, and they are not a
  survey: each state holds between two source maps and is not checked for every year in between.
  Frontiers in sparsely documented regions are drawn conservatively. A note under the geography
  picker says this, with the details one click away.
- Polygons are drawn as published, so in places the fill runs a little past the coastline.
- Year zero is skipped, as in the historical calendar: the year after 1 BCE is 1 CE.
- New gallery cards: the classical empires in 117 CE, the Mongol Empire at its peak in 1279, the
  world in 1500, and the empires of 1900 on the globe.

### Colour by polity or by empire
- Each polity gets its own colour, chosen so that polities that share a border at the same time
  look different. Hover a polity to see its name.
- Or colour each polity by the empire or confederation it belonged to, so the British Empire in
  1900, for example, reads as one colour across every continent. The tooltip names both, such as
  "Holy Roman Empire (Kingdom of Bohemia)".

### Polity area
- The area of each polity in km², as the source records it, can colour the map, size bubbles, or
  resize polities as a cartogram. A bubble sits inside the polity it stands for, even for an empire
  spread across oceans, and a cartogram resizes each part of such an empire where it lies.

### Borders of another era as an outline
- Draw the borders of one geography as an outline over a map of the other: the 1914 frontiers over
  today's GDP per capita, or modern borders over a map of 1500 to see where things are. The outline
  passes your pointer through, so the map beneath still shows its tooltips.
- A new gallery card shows the 1914 frontiers over today's GDP per capita.

### Name labels
- Turn on labels to write each unit's name on the map, on historical and modern maps alike. Labels
  follow zoom, rotation and cartograms, stay inside their own country or polity, never overlap, and
  are left out where a name does not fit. When colouring by empire, each empire is named once.

### Data sources page
- A new sources page lists every geography and dataset with its provider, licence and notes, and
  states the changes made to the historical borders. It is linked from the composer.
- Credits under the map now link to the source and its licence: the historical borders link to
  the Cliopatria release and to their entry on the sources page, and licence names such as
  CC BY 4.0 link to the licence itself.

### Climate zones
- A world map of Köppen climate zones: every place on land coloured by its climate, from rainforest
  and desert to tundra and ice cap, for 1991–2020 (Beck et al. 2023). Hover a zone to see its name;
  the legend lists every zone on the map.
- It works as a backdrop under the other layers, on every view, and has its own card in the gallery.

### Sharper relief and sea temperature
- Elevation and sea-surface temperature were drawn slightly off position; they now line up with the
  coastlines, and sea temperature no longer shows a thin gap where the map wraps at the date line.

### Phones
- On narrow screens the map now shows above the controls, with its legend and credits below it,
  instead of disappearing.

## [0.1.3] - 2026-09-16

A performance pass. The maps open faster and stay responsive as you zoom, showing the same places and
data as before.

### Faster to open
- The world outline now loads light by default and sharpens as you zoom in, so the first view paints
  sooner. Coastlines, borders, and the river network fill in more detail the closer you look.
- The base map is served from the app's own storage rather than a third-party CDN, so it loads
  alongside the rest of the data.
- The gallery no longer loads the map engine until you open a map, so the front page is lighter.

### Smoother when zoomed
- Features outside the view are skipped, so panning and spinning the globe stay responsive with dense
  layers such as rivers, shipping lanes and earthquakes turned on.

## [0.1.2] - 2026-07-28

A breadth pass on the same platform: new overlays across hazards, reference geography, and
society, plus scalar surfaces (elevation, sea-surface temperature) and a month control that
walks winds, currents, and SST through the seasons. It also adds a legend, tells more countries
apart by colour, and shows the sign of measures that can go negative.

### Hazards
- Earthquakes from USGS, sized by magnitude, in two layers: the strongest events of the last
  two years (a live "where the ground is moving now" map) and the great quakes of the
  instrumental record (magnitude 7 and up since 1900).
- Volcanoes from NOAA, sized by summit elevation.
- Tectonic plate boundaries as a context network, the lines the quakes and volcanoes trace.
- A "Ring of Fire" pairing of earthquakes, volcanoes, and plate boundaries, on the flat map
  and the globe.

### Reference geography
- The world's largest cities, sized by population (Natural Earth).
- Rivers and lake centerlines as a network, with major rivers drawn wider than minor ones.

### Maritime
- Submarine communications cables, the other network under the sea, drawn alongside the
  shipping lanes (OpenStreetMap).

### Society
- New World Bank indicators under a new Society theme: internet users, mobile subscriptions,
  adult literacy, secondary enrolment, and research spending. Also added across existing
  themes: tourism arrivals, tax revenue, protected areas, under-5 mortality, and immunization.

### Relief
- A global elevation and bathymetry map: land height and ocean depth on one colour scale,
  from deep-ocean blues through a green-to-brown-to-snow land ramp, from public-domain NOAA
  ETOPO data. It reads as a complete relief-and-sea-floor picture in one layer.
- Relief works as a backdrop under the other layers, so you can read earthquakes over the sea
  floor, with country outlines drawn on top.
- It covers the whole Earth with no seam, and works on every view: the flat maps, the
  spin-and-zoom globe, and the polar map.

### Sea-surface temperature
- A global sea-surface temperature map: ocean heat as filled colour bands, from cold polar
  water through the warm tropical pools, from NOAA's public-domain OISST record. Land stays
  clear, so it reads as an ocean layer beneath the currents that move that heat.
- A "SST & currents" pairing shows the temperature field with the surface currents over it.

### Seasons (a month control)
- Winds, ocean currents, and sea-surface temperature are now month by month. A month control on
  the map steps through the year, so you can watch the monsoon winds reverse, the currents
  shift, and the ocean warm and cool. Each month is a climatology: the typical field for that
  month built from real data, not one day's weather.
- Winds and currents, previously a single averaged field, now carry the full seasonal cycle.

### Legend
- A legend now appears on the map for each coloured layer, showing the range of values and the
  colours they map to, so you can read a colour back to a number. It marks the zero point on
  measures that can go negative, and says when the largest or smallest values run past the ends
  of the shown range.

### Colour
- Maps that used to wash out now show more variation: a few extreme values no longer drown out the
  rest, so more countries are told apart by colour.
- Measures that can be positive or negative (population growth, GDP growth, net migration, and the
  new foreign direct investment net inflows) now use two colours meeting at zero, so gains and
  losses read as different colours at a glance.

### Data and sources
- New sources: USGS earthquakes, NOAA volcanoes, tectonic plate boundaries (Bird 2003),
  Natural Earth cities and rivers, OpenStreetMap submarine cables, NOAA ETOPO relief, NOAA OISST
  sea-surface temperature, and more World Bank indicators, including foreign direct investment
  net inflows. Each active layer shows its source and licence.

## [0.1.1] - 2026-07-03

The platform changes that let several datasets share one map, plus two new data
domains on top: maritime and environmental.

### Maps and views
- Build a map by choosing a view and binding datasets into display channels:
  colour, in-place area, bubbles, markers, arcs, streamlines, and lanes. Each
  channel holds what it can read clearly, so combinations stay legible.
- Two datasets can share a map, for example GDP per capita as colour with
  population as proportional bubbles.
- A colored cartogram resizes each country by one value and colours it by another.
  Skewed measures like population density now read clearly instead of shrinking
  every country to a dot.
- Colour scales spread values that previously washed out, so GDP, population, and
  land area show a fuller range instead of a few saturated countries.
- An Equal Earth (equal-area) view joins the equirectangular, polar, and globe views.
- Country values can be shown as proportional bubbles as well as choropleth fill.
- Clearer base map: land, sea, and borders are easier to tell apart.

### Maritime
- Seaports from the World Port Index, sized by vessel traffic from IMF PortWatch, and
  selectable by ship type: total, container, tanker, or dry bulk (so a
  container hub reads differently from a tanker terminal). Inland river ports such as
  Manaus, Hamburg, and New Orleans are included; a port with no traffic figure is
  drawn at a minimal size.
- The global shipping-lane network, weighted by real ship traffic (World Bank / IMF
  AIS) and split by ship type: cargo (commercial and oil and gas) versus other traffic
  (passenger, leisure, fishing), or any class on its own. Busy corridors draw heavier;
  the plain network is available as a background layer.

### Environment
- Surface winds and ocean currents as streamlines, coloured by layer, drawn heavier
  where the flow is stronger, and now carrying a small arrow so the flow direction is
  clear. Winds show the trade winds and westerlies; currents show the major ocean gyres.

### Data and sources
- Each active layer shows its source. The new layers draw on the NGA World Port
  Index, IMF PortWatch, the World Bank / IMF Global Ship Density, NOAA (winds and
  currents), and the Shipping-Lanes dataset.

## [0.1.0] - 2026-07-01

First release: a composable gallery of world maps.

### Maps and views
- Pick a view and it applies to every layer: an equirectangular world, a polar
  azimuthal-equidistant map, a spin-and-zoom orthographic globe, and a non-contiguous
  cartogram that resizes each country by value.
- Drag to rotate and scroll to zoom the globe and polar views. Your orientation and zoom
  are kept when you toggle layers.

### Country data
- Around 30 World Bank indicators across demographics, economy, resources and environment,
  and health: population, GDP and GDP per capita, life expectancy, fertility, CO2 per
  capita, forest and arable land, renewable energy, and more.
- Each indicator draws as a choropleth on any view, and scales in place under the cartogram.
- Layers are grouped by theme, and each active dataset shows its source and licence.

### Transport
- Airports and flight routes (OpenFlights): airports as sized markers and routes as
  great-circle arcs, best read on the polar map.

### Sharing
- Every combination of view and layers is captured in the page URL, so a map can be
  bookmarked or shared and it reopens exactly as composed.
