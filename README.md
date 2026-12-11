<div align="center">

# Suburblens

**Type a Sydney address. Get schools, street activity, commute and prices — on one page and one map.**

A medallion data pipeline over NSW open data, with **bus stops as the reference point**.

[![Live demo](https://img.shields.io/badge/live%20demo-GitHub%20Pages-111?style=flat-square)](https://noahmeissner.github.io/Advanced_Databases/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Pylint](https://img.shields.io/github/actions/workflow/status/NoahMeissner/Advanced_Databases/pylint.yml?label=pylint&style=flat-square)](.github/workflows/pylint.yml)
![PostgreSQL + PostGIS](https://img.shields.io/badge/PostgreSQL-PostGIS-336791?style=flat-square)
![Neo4j](https://img.shields.io/badge/Neo4j-graph-018bff?style=flat-square)

[**Try it live**](https://noahmeissner.github.io/Advanced_Databases/) ·
[Sample report](https://noahmeissner.github.io/Advanced_Databases/report.html?address=59+ENMORE+ROAD+NEWTOWN+2042) ·
[Top 10 suburbs](https://noahmeissner.github.io/Advanced_Databases/rankings.html)

<img src="docs/img/report.jpg" alt="An address report: schools, street activity, commute and market on one A4 page" width="860">

</div>

---

## What you get

| | |
|---|---|
| 🏫 **Schools** | Every school within a 15-minute walk, nearest first, numbered to match the map |
| 🚌 **Street activity** | Scheduled bus trips a day on the streets around the address (a proxy — there is no noise data) |
| 🕑 **Commute** | Minutes to Central by bus, and the area you can reach in 20 minutes, peak or off-peak |
| 💰 **Market** | Median price, price per m², five-year trend, rent, suburb rankings and the development pipeline |

Everything is printable as **one A4 page** (the "Download PDF" button is the browser's own print).

<p align="center">
  <img src="docs/img/map.jpg" alt="The map: schools, bus traffic, 20-minute reach, price hexagons and development applications" width="860"><br>
  <sub>The same findings as five toggleable map layers.</sub>
</p>

## Two ways to run it

| | **Static site** (`pages/`) | **Full stack** (`web/`) |
|---|---|---|
| Needs | a browser | Docker, Postgres/PostGIS, Neo4j |
| Data | CSV files in `pages/csv/` | the live warehouse |
| Hosted on | GitHub Pages | your machine (Flask) |
| Use it for | showing it, sharing it | rebuilding the data, changing the pipeline |

### Just look at it (no install)

Open the **[live demo](https://noahmeissner.github.io/Advanced_Databases/)**, or serve the static site yourself:

```bash
cd pages
python3 -m http.server 8000       # then open http://localhost:8000
```

Every report is computed in your browser from the CSV files — no server, no database.
([How that works](pages/README.md).)

### Build everything

1. Download the Raw folder from Google Drive and put the files in `data/raw/`
2. Install Docker, then `./start.sh`
3. `python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt`
4. `python -m pipeline.run`

```bash
python -m web.app                       # the Flask site, http://127.0.0.1:5000
python -m pipeline.export_static        # refresh pages/csv for the static site
```

```
./start.sh stop     stop Docker (data is kept)
./start.sh reset    delete the databases
./start.sh purge    delete everything that was installed
```

## How it fits together

```mermaid
flowchart LR
    S[("NSW open data<br/>DAs · sales · schools<br/>bus GTFS · rent · traffic")] --> B[Bronze<br/>raw copy]
    B --> Si[Silver<br/>typed, flagged,<br/>mapped to bus stops]
    Si --> G[Gold<br/>Postgres marts<br/>+ Neo4j graph]
    G --> W[Flask site<br/>web/]
    G -->|export_static.py| C[CSV files]
    C --> P[Static site<br/>pages/ · GitHub Pages]
```

| Layer | Code | Schema | Rule |
|---|---|---|---|
| Bronze | `pipeline/bronze/` | `bronze` | Unaltered copy of the source. Rows in the file == rows in the table |
| Silver | `pipeline/silver/` | `silver` | Typed, standardised, quality-flagged, mapped onto bus stops. Problems get a `flag_*` column; nothing is deleted |
| Gold | `pipeline/gold/` | `gold` + Neo4j | Serving layer: one graph, comparison marts, the tables the site reads. Reads Silver only |
| Website | `web/` | — | Address → report + map, via one `get_report()` function |
| Static site | `pages/` | — | The same screens with no database: CSV in, JavaScript out |

```bash
python -m pipeline.run                 # every layer, then the quality checks
python -m pipeline.run --skip-graph    # everything except the Neo4j load
python -m pipeline.quality             # all checks
python -m test.web_smoke               # site routes vs. SQL
node pages/test/parity.mjs 40          # static site vs. the database
```

`python -m pipeline.run` exits non-zero on any failed quality check.

## The website

<p align="center">
  <img src="docs/img/start.jpg" alt="The start screen: an address box and Sydney by the numbers" width="760">
</p>

| Screen | What it does |
|---|---|
| `/` | Type an address. Autocomplete over 147,508 geocoded points |
| `/report?address=…&at=peak\|offpeak` | A4 report: schools, street activity, commute, market |
| `/map?address=…&at=peak\|offpeak` | The same findings as toggleable Leaflet layers |
| `/compare?a=…&b=…` | Two addresses side by side |
| `/rankings` | Top 10 Sydney suburbs in five categories |

`at=` is the service band (peak/off-peak — there is no raw GTFS feed, so no finer
detail exists). The URL carries it, so a link reproduces exactly what you saw.
Built from the design handoff in `design/` (`DESIGN.md` is the spec).

**Deliberate calls worth knowing about**

- **One-page PDF.** The report prints as one A4 page by scoping the responsive grid
  to `screen`, forcing background colours with `print-color-adjust`, and giving
  `@page` real margins.
- **No noise data.** Section 02 reports scheduled bus traffic instead, on real
  geometry, and says so on the page.
- **Reach** starts from every stop within walking distance (not just the closest
  one), via a Postgres recursive CTE — ~100x faster than the Neo4j GDS equivalent
  for this multi-source case. The static site runs the same search as Dijkstra in
  the browser.
- **Rankings** publish both median price and price/m², because they can disagree
  (Ultimo is cheap by median, expensive per m² — it is mostly small apartments).
  The report flags that divergence automatically.
- **Geocoding** has no G-NAF: addresses fall back to street-centre points when the
  exact house number is not known, and low-confidence matches return nothing rather
  than a wrong guess. Precision is always shown next to the number.
- **No single sale is ever published.** The static site only shows a price when at
  least **10 sales** stand behind it (never fewer than 5); with 3, the median *is*
  one real sale with its place and year. Thin areas are left blank, not guessed.
  The rule lives in `pipeline/export_static.py` (`MIN_SALES`).

## Data

| Source | Used for |
|---|---|
| NSW Planning Portal | Development applications (pipeline and approved) |
| NSW Valuer General | Property sales |
| NSW Department of Education | School locations, ICSEA, enrolment |
| Transport for NSW | Bus stops, routes, timetabled travel times |
| NSW Rental Bond Board | Median rent by council area |

All sources are public NSW open data. Check each source's licence before you
redistribute the raw files.

<details>
<summary><b>What Silver produces</b> — one row per bus stop, every source joined</summary>

`silver.bus_stop_profile` is the deliverable.

| Measure | Table | How it reaches a stop |
|---|---|---|
| Development applications | `da_hex_300m`, `bus_stop_da` | 300 m hexagon + k-ring-1 average |
| Property sales | `property_sales_hex_300m`, `bus_stop_property_sales` | same hexagon + k-ring-1 average |
| Schools | `bus_stop_school`, `bus_stop_school_summary` | every stop within 200 m |
| Transit travel time | `bus_edge`, `bus_edge_travel_time` | per stop-to-stop edge, per time band |
| Traffic volume | `traffic_segment_daypart`, `bus_stop_traffic` | stops within 500 m |

**Spatial conventions:** `geom` is EPSG:4326, `geom_m` is EPSG:7856 (GDA2020 / MGA
zone 56) and all distances use it. `silver.hex_300m` is a real 300 m hex grid;
`silver.hex_300m_neighbour` (the k-ring) is the headline figure for DA and sales,
since most individual cells are empty.

**Reading the numbers safely:** `has_*_data` flags on `bus_stop_profile` distinguish
"nothing there" from "not ingested" — don't `coalesce` past them. Aggregates use
`is_usable` rows only; failed rows keep their `flag_*` and stay in the table. Every
quality check's outcome is itself stored, in `silver.dq_run`.

</details>

<details>
<summary><b>The graph</b> — Postgres is the contract, Neo4j is the projection</summary>

`gold.graph_node` / `gold.graph_edge` in Postgres are the contract;
`pipeline/gold/graph.py` projects them into Neo4j for Cypher and GDS — so the graph
is checkable in SQL and still builds when Neo4j is down.

| Node | Count | Relationship | Count |
|---|---:|---|---:|
| `Stop` | 23,427 | `CONNECTS` (routing) | 28,340 |
| `School` | 1,077 | `ROUTE_SEGMENT` | 47,047 |
| `LGA` | 33 | `NEAR_SCHOOL` | 2,209 |
| `Route` | 602 | `SERVES` | 46,265 |

`travel_time_s` (the routing weight) is never NULL or zero — both break GDS
silently — and falls back `best_peak → avg_peak → best_offpeak → avg_offpeak →
distance estimate`, with `weight_source` recording which was used.

Neo4j Browser: http://localhost:7474 (`grep NEO4J_PASSWORD .env`).

</details>

<details>
<summary><b>Comparison marts</b> — LGAs, suburbs, traffic</summary>

| Table | Grain | Answers |
|---|---|---|
| `gold.lga_comparison` | 33 LGAs | highest rent, most development, dearest sales, most stops (`rank_*` columns) |
| `gold.suburb_comparison` | 802 suburbs | median price, price/m², 5-year growth, each with a percentile and a % gap to the Sydney median |
| `gold.traffic_ranking` | 6 segments | most traffic by rush / non-rush / night |

`silver.lga` is the conformed LGA dimension these rest on — one `silver.lga_key()`
function resolves four different spellings per council to the same key.

</details>

<details>
<summary><b>Known data gaps</b> — read before you trust a number</summary>

| Gap | Size | What it means |
|---|---:|---|
| No raw GTFS feed | — | Only pre-computed peak/offpeak bands exist, not finer windows |
| Property sales have no coordinates | all rows | Geocoded to street centre from DA points (p50 error 86 m) |
| No traffic segment geometry | all 6 | Traffic can't be joined to stops yet; the 500 m join is written and ready |
| Traffic volume is a sample | 432 rows | 6 synthetic segments over 3 days, flagged `is_mock_data` |
| DA coordinates | 1,105 bad | Flagged against each council's median point |
| Schools outside the study area | 1,133 of 2,210 | Source is NSW-wide; kept and flagged, not projected |
| Recent sale periods incomplete | last ~7 months | Late-published sales keep moving recent medians |
| Rent is LGA-level and tiny | 48 rows, 6 LGAs | Only 19.5% of stops carry a rent figure |
| Stop → LGA is inferred | 22,599 of 23,427 | No boundary polygons on disk; nearest-council heuristic used instead |

</details>

## Contributing

Issues and pull requests are welcome. A few ground rules:

- Keep the layer rule: Gold reads Silver only, Silver never deletes — it flags.
- New measures need a quality check in `pipeline/quality.py`.
- Code is linted with Pylint on every push (3.11 – 3.13).
- Changing the report? Run `node pages/test/parity.mjs` so the static site and the
  database keep agreeing.

**Ideas that would help most:** real GTFS timetables (finer than peak/off-peak),
street geometry for traffic, rent beyond six councils, and train/ferry data for
the commute.

This is a student project, and the report is **not financial advice**: prices are
medians of past sales, and the numbers say nothing about where a market will go.

## Team

Noah Meißner · Kang Donghyun · Wujie Liang · Ryo Arimura · Taekyun Kim

## License

## License
Code: MIT. Data: CC BY 4.0, except property sales data (CC BY-NC-ND 4.0, non-commercial only).
See [LICENSE](LICENSE) for details.
