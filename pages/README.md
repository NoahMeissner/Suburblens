# Suburblens - static site (GitHub Pages)

The same address report, map, compare and rankings screens as `web/`, but with
no server and no database: every answer is computed in the browser from the CSV
files in `csv/`.

## Run it locally

```bash
cd pages
python3 -m http.server 8000      # then open http://localhost:8000
```

(Opening the .html files straight from disk does not work: browsers block
`fetch()` on `file://`.)

## Refresh the data

The CSVs are an export of the Postgres warehouse. After re-running the pipeline:

```bash
./start.sh
python -m pipeline.run
python -m pipeline.export_static     # rewrites pages/csv/*.csv
```

## How it maps onto the Flask site

| Flask (`web/`)                         | Static (`pages/js/`)                                |
|----------------------------------------|-----------------------------------------------------|
| `geocode.py` (trigram search)          | `engine.js` `suggest` / `resolve` (token matching)  |
| `report.py` hexagon market/investment  | pre-aggregated per hexagon in `csv/hex_market.csv`  |
| `isochrone.py` recursive SQL           | `engine.js` `reach` (Dijkstra over `csv/edges.csv`) |
| PostGIS `ST_ConcaveHull`               | `concaveman` (vendored, `js/vendor`)                |
| PostGIS distances in EPSG:7856         | `geo.js` (same projection, checked to 0.03 mm)      |
| `layers.py`, `stats.py`                | `engine.js` `layers`, `overview`                    |
| Jinja templates                        | `views.js`                                          |

Hexagon-level figures (median price, investment, rankings) are aggregated at
export time because a median over a neighbourhood cannot be rebuilt from
per-hexagon medians. Everything that depends on the exact address (schools,
bus segments, the commute search, development points) is measured in the
browser.

## Check it against the database

```bash
node pages/test/parity.mjs 40    # compares reports and map layers with web.report
```

Known, expected differences: the reach outline is a different concave-hull
algorithm (same stops, slightly different edge), and a stop or application
sitting exactly on a 20-minute / 1 km boundary can land on the other side
through floating-point rounding.

## Deploy

`.github/workflows/pages.yml` publishes this folder. Set the repository's
Settings -> Pages -> Source to "GitHub Actions" once. The addresses file is
~12 MB (about 4.7 MB gzipped, which GitHub Pages applies) and is only fetched
when a report or the search box needs it.
