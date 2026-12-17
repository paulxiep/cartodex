# Cartodex — Data Sources

> Generated from the geography registry (`src/app/geographies.ts`) and the dataset catalog
> (`src/app/catalog.ts`) by `pnpm gen-docs`. Do not edit by hand; edit the registries and
> regenerate. Every baked snapshot is an open-licensed source, normalised and re-hosted; the
> in-app attribution string carries the same credit. The app serves the same ledger as
> `sources.html`.

## Geographies

Land, borders and the units region datasets are drawn on.

| Geography | Provider | Licence | Credit | Changes shipped |
|---|---|---|---|---|
| Modern countries | Natural Earth | Public domain | Basemap: Natural Earth (public domain) | — |
| Historical polities | Seshat Global History Databank, Cliopatria v0.2.2 (doi:10.5281/zenodo.24518977) | CC BY 4.0 | Polities: Seshat Global History Databank, Cliopatria v0.2.2, CC BY 4.0, modified | leaf polities only (composite and relation rows not drawn); coordinates snapped to a 1e5 world grid; rings rewound to d3 winding |

- **Historical polities.** A reconstruction from 508 source maps, not a survey; borders show who controlled the ground, not claims or recognised sovereignty. Each state holds between two source maps and is not verified for every year in between, and frontiers in sparsely documented regions are drawn conservatively. Polygons were traced from rasters and do not always follow the basemap’s coastlines; they are drawn as published, not clipped, so some fill extends over water and small islands keep their shape.

## Datasets

70 datasets across 10 domains.

### Demographics

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Population | `region` | World Bank WDI | CC-BY 4.0 |
| Population density (per km²) | `region` | World Bank WDI | CC-BY 4.0 |
| Population growth (%/yr) | `region` | World Bank WDI | CC-BY 4.0 |
| Life expectancy (years) | `region` | World Bank WDI | CC-BY 4.0 |
| Fertility rate (births/woman) | `region` | World Bank WDI | CC-BY 4.0 |
| Urban population (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Infant mortality (per 1k births) | `region` | World Bank WDI | CC-BY 4.0 |
| Net migration | `region` | World Bank WDI | CC-BY 4.0 |
| World cities | `point` | Natural Earth | Public domain |

### Economy

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| GDP (current US$) | `region` | World Bank WDI | CC-BY 4.0 |
| GDP per capita (US$) | `region` | World Bank WDI | CC-BY 4.0 |
| GDP per capita, PPP (int$) | `region` | World Bank WDI | CC-BY 4.0 |
| GDP growth (%/yr) | `region` | World Bank WDI | CC-BY 4.0 |
| FDI net inflows (% of GDP) | `region` | World Bank WDI | CC-BY 4.0 |
| GNI per capita (US$) | `region` | World Bank WDI | CC-BY 4.0 |
| Inflation (%/yr) | `region` | World Bank WDI | CC-BY 4.0 |
| Unemployment (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Gini index | `region` | World Bank WDI | CC-BY 4.0 |
| Exports (% of GDP) | `region` | World Bank WDI | CC-BY 4.0 |
| Tourism arrivals | `region` | World Bank WDI | CC-BY 4.0 |
| Tax revenue (% of GDP) | `region` | World Bank WDI | CC-BY 4.0 |

### Society

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Internet users (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Mobile subscriptions (per 100) | `region` | World Bank WDI | CC-BY 4.0 |
| Adult literacy (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Secondary enrolment (% gross) | `region` | World Bank WDI | CC-BY 4.0 |
| R&D spending (% of GDP) | `region` | World Bank WDI | CC-BY 4.0 |

### Resources & environment

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| CO₂ per capita (t) | `region` | World Bank WDI | CC-BY 4.0 |
| Forest area (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Arable land (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Agricultural land (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Renewable energy (% of final) | `region` | World Bank WDI | CC-BY 4.0 |
| Electricity access (%) | `region` | World Bank WDI | CC-BY 4.0 |
| Energy use per capita (kg oil eq) | `region` | World Bank WDI | CC-BY 4.0 |
| Renewable freshwater per capita (m³) | `region` | World Bank WDI | CC-BY 4.0 |
| Land area (km²) | `region` | World Bank WDI | CC-BY 4.0 |
| Terrestrial protected areas (%) | `region` | World Bank WDI | CC-BY 4.0 |

### Health

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Health spending (% of GDP) | `region` | World Bank WDI | CC-BY 4.0 |
| Physicians (per 1k) | `region` | World Bank WDI | CC-BY 4.0 |
| Hospital beds (per 1k) | `region` | World Bank WDI | CC-BY 4.0 |
| Under-5 mortality (per 1k) | `region` | World Bank WDI | CC-BY 4.0 |
| DPT immunization (% of children) | `region` | World Bank WDI | CC-BY 4.0 |

### Transport

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Airports | `point` | OpenFlights | Open Database License |
| Flight routes | `pair` | OpenFlights | Open Database License |

### Maritime

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Seaports (all vessels) | `point` | NGA World Port Index + IMF PortWatch | Public domain (WPI) · IMF PortWatch (attribution) |
| Container | `point` | NGA World Port Index + IMF PortWatch | Public domain (WPI) · IMF PortWatch (attribution) |
| Tanker | `point` | NGA World Port Index + IMF PortWatch | Public domain (WPI) · IMF PortWatch (attribution) |
| Dry bulk | `point` | NGA World Port Index + IMF PortWatch | Public domain (WPI) · IMF PortWatch (attribution) |
| Shipping lanes (network) | `lines` | newzealandpaul/Shipping-Lanes | CC BY-SA 4.0 |
| All traffic | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Cargo | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Commercial | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Oil & gas | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Non-cargo | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Passenger | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Leisure | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Fishing | `lines` | Shipping-Lanes + Global Ship Density | CC BY-SA 4.0 (lanes) · CC BY 4.0 (density) |
| Submarine cables | `lines` | OpenStreetMap | ODbL |

### Environment

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Surface winds | `grid` | FNMOC via NOAA CoastWatch ERDDAP | Public domain (US Gov) |
| Ocean currents | `grid` | Aviso via NOAA CoastWatch ERDDAP | Aviso+ altimetry (attribution) |
| Sea-surface temperature | `surface` | NOAA OISST v2.1 via NOAA ERDDAP | Public domain (US Gov) |
| Elevation & bathymetry | `surface` | NOAA NGDC (ETOPO1) via NOAA CoastWatch ERDDAP | Public domain (US Gov) |
| Köppen climate zones | `surface` | Beck et al. 2023, Scientific Data, via Figshare (doi:10.6084/m9.figshare.21789074.v2) | CC BY 4.0 (versioned DataCite record) |
| Rivers & lakes | `lines` | Natural Earth | Public domain |

### Hazards

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Earthquakes (recent, significant) | `point` | USGS | Public domain (US Gov) |
| Earthquakes (great, since 1900) | `point` | USGS | Public domain (US Gov) |
| Volcanoes | `point` | NOAA NCEI | Public domain (US Gov) |
| Tectonic plate boundaries | `lines` | fraxen/tectonicplates (Bird 2003) | ODC-BY 1.0 |

### History

| Dataset | Kind | Provider | Licence |
|---|---|---|---|
| Polities (identity colour) | `region` | Seshat Global History Databank, Cliopatria v0.2.2 (doi:10.5281/zenodo.24518977) | CC BY 4.0 |
| Polities by composite (identity colour) | `region` | Seshat Global History Databank, Cliopatria v0.2.2 (doi:10.5281/zenodo.24518977) | CC BY 4.0 |
| Polity area (km², source) | `region` | Seshat Global History Databank, Cliopatria v0.2.2 (doi:10.5281/zenodo.24518977) | CC BY 4.0 |

- **Polities (identity colour).** Polities that coexist and share a border get different colours.
- **Polities by composite (identity colour).** Each polity takes the colour of the outermost composite (an empire, a confederation) it belonged to when its record starts; polities outside any composite keep their own colour.
- **Polity area (km², source).** The source’s area for the whole record in km², not the area of the polygon as drawn here; it changes from one record of a polity to the next.

