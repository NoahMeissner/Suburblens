"""Exports what the website needs as CSV, for the static GitHub Pages site.

    python -m pipeline.export_static            # writes pages/csv/*.csv

The Flask site (web/) answers every request with SQL. GitHub Pages has no
database, so the same answers are rebuilt in the browser from these files
(pages/js/engine.js). The split is:

  * things that depend only on a hexagon (market, rent, investment, rankings)
    are aggregated HERE, once, exactly as web/report.py does it - a median over
    a neighbourhood cannot be rebuilt from per-hexagon medians;
  * things that depend on the exact address (schools, bus segments, the commute
    search, development points) are shipped as plain rows and measured in the
    browser, in the same projected CRS (EPSG:7856) the SQL uses.

Needs the databases up and loaded (./start.sh, python -m pipeline.run).
"""
import csv
import sys
from pathlib import Path

import psycopg

import paths
from web import stats
from web.report import PIPELINE_STATUSES, PRICE_SERIES_YEARS, _price_change

OUT_DIR = paths.ROOT / "pages" / "csv"
MIN_SALES = 10
"""A published price figure must rest on at least this many sales. With 3, the
median IS one real sale, and a single hexagon in a single year would publish
that sale's price with its place and year. Never go below 5."""
assert MIN_SALES >= 5, "fewer than 5 sales per published value is not allowed"

DETERMINED_MIN_COST = 1_000_000
"""Same cut-off as web/layers.py: determined applications under $1m are never
drawn, so they are never shipped."""


def _cell(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, float):
        return repr(round(value, 6)).rstrip("0").rstrip(".")
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value)


def _write(name: str, header: list[str], rows) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    path = OUT_DIR / name
    count = 0
    with path.open("w", newline="", encoding="utf-8") as handle:
        out = csv.writer(handle, lineterminator="\n")
        out.writerow(header)
        for row in rows:
            out.writerow([_cell(v) for v in row])
            count += 1
    print(f"  {name:<22} {count:>8,} rows  {path.stat().st_size / 1e6:6.2f} MB")


def _num(value):
    return float(value) if value is not None else None


def export_addresses(conn) -> dict[str, int]:
    """Every geocoded point. Locality text is stored once, the rows point at it."""
    localities: dict[str, int] = {}
    rows = conn.execute(
        """SELECT address_text, ST_Y(geom), ST_X(geom), precision, accuracy_m,
                  hex_id, locality, postcode
             FROM gold.address_point ORDER BY address_id"""
    ).fetchall()

    def encode():
        for text, lat, lon, precision, acc, hex_id, locality, postcode in rows:
            idx = ""
            if locality:
                idx = localities.setdefault(locality, len(localities))
            yield (text, f"{lat:.7f}", f"{lon:.7f}", "a" if precision == "address" else "s",
                   f"{float(acc):g}", hex_id, idx, postcode)

    _write("addresses.csv", ["text", "lat", "lon", "p", "acc", "hex", "loc", "pc"], encode())
    _write("localities.csv", ["locality"], ((name,) for name in localities))
    return localities


def export_transit(conn) -> dict[int, int]:
    """Stops, and the edges between them (travel times + traffic in one row)."""
    lga_index: dict[str, int] = {}
    lga_rows = conn.execute(
        """SELECT l.lga_code, l.lga_name,
                  max(r.median_weekly_rent) FILTER (WHERE r.dwelling_type = 'house'),
                  max(r.median_weekly_rent) FILTER (WHERE r.dwelling_type = 'flat'),
                  max(r.period_start)
             FROM silver.lga l
             LEFT JOIN silver.rent_lga_latest r ON r.lga_code = l.lga_code
            GROUP BY l.lga_code, l.lga_name ORDER BY l.lga_code"""
    ).fetchall()
    for i, row in enumerate(lga_rows):
        lga_index[row[0]] = i
    _write("lga.csv", ["name", "rent_house", "rent_flat", "period"],
           ((r[1], _num(r[2]), _num(r[3]), r[4]) for r in lga_rows))

    stops = conn.execute(
        """SELECT s.stop_id, s.stop_name, s.routes_served, s.route_count,
                  ST_Y(s.geom), ST_X(s.geom), sl.lga_code
             FROM silver.bus_stop s
             LEFT JOIN silver.bus_stop_lga sl USING (stop_id)
            ORDER BY s.stop_id"""
    ).fetchall()
    _write("stops.csv", ["id", "name", "routes", "route_count", "lat", "lon", "lga"],
           ((i, name, "|".join(routes or []), n, f"{lat:.7f}", f"{lon:.7f}",
             lga_index.get(code, ""))
            for i, name, routes, n, lat, lon, code in stops))

    edges = conn.execute(
        """SELECT e.from_stop_id, e.to_stop_id, e.peak_s, e.offpeak_s,
                  t.trips_per_day, t.n_routes, t.activity_band, t.flag_long_segment,
                  t.route_short_names
             FROM gold.connects_edge e
             JOIN gold.transit_segment t USING (from_stop_id, to_stop_id)
            ORDER BY e.from_stop_id, e.to_stop_id"""
    ).fetchall()
    _write("edges.csv",
           ["from", "to", "peak_s", "offpeak_s", "trips", "n_routes", "band", "long", "routes"],
           ((a, b, _num(p), _num(o), trips, n, band, long_, "|".join(routes or []))
            for a, b, p, o, trips, n, band, long_, routes in edges))
    return lga_index


def export_schools(conn) -> None:
    """Usable schools - the same filter the report applies."""
    rows = conn.execute(
        """SELECT school_code, school_name, level_of_schooling, ST_Y(geom), ST_X(geom),
                  icsea_value, latest_year_enrolment_fte
             FROM silver.school WHERE is_usable ORDER BY school_code"""
    ).fetchall()
    _write("schools.csv", ["code", "name", "level", "lat", "lon", "icsea", "enrolment"],
           ((c, n, lvl, f"{lat:.7f}", f"{lon:.7f}", _num(i), _num(e))
            for c, n, lvl, lat, lon, i, e in rows))


def _ring_table(conn) -> None:
    """hexagon -> itself plus its 6 neighbours, for every hexagon holding an address."""
    conn.execute("DROP TABLE IF EXISTS ring")
    conn.execute(
        """CREATE TEMP TABLE ring AS
           SELECT h.hex_id AS center, n.neighbour_hex_id AS member
             FROM (SELECT DISTINCT hex_id FROM gold.address_point
                    WHERE hex_id IS NOT NULL) h
             JOIN silver.hex_300m_neighbour n ON n.hex_id = h.hex_id"""
    )
    conn.execute("CREATE INDEX ON ring (member)")
    conn.execute("ANALYZE ring")


def export_hex_market(conn) -> None:
    """Market and investment per address hexagon, over its ~900 m ring.

    The same four queries as web.report._market and _investment, run once for
    every hexagon instead of once per request.
    """
    _ring_table(conn)

    # n_sales is only a count and is always published; a price is published
    # only when at least MIN_SALES sales stand behind it (price per m2 counts
    # its own sales, because some sales have no area)
    totals = {
        center: (n, price if n >= MIN_SALES else None,
                 per_m2 if n_area >= MIN_SALES else None)
        for center, n, n_area, price, per_m2 in conn.execute(
            """SELECT r.center, count(*)::integer, count(s.price_per_m2)::integer,
                      percentile_cont(0.5) WITHIN GROUP (ORDER BY s.purchase_price),
                      percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_per_m2)
                 FROM ring r JOIN silver.property_sale s ON s.hex_id = r.member
                WHERE s.is_usable AND NOT s.flag_period_incomplete
                GROUP BY r.center"""
        )
    }

    series: dict[str, list[tuple[int, int]]] = {}
    for center, year, price in conn.execute(
        """SELECT r.center, s.contract_year,
                  percentile_cont(0.5) WITHIN GROUP (ORDER BY s.purchase_price)
             FROM ring r JOIN silver.property_sale s ON s.hex_id = r.member
            WHERE s.is_usable AND s.contract_year IS NOT NULL
            GROUP BY r.center, s.contract_year
           HAVING count(*) >= %s AND NOT bool_or(s.flag_period_incomplete)
            ORDER BY r.center, s.contract_year""",
        [MIN_SALES],
    ):
        if price is not None:
            series.setdefault(center, []).append((int(year), int(price)))

    pipeline = list(PIPELINE_STATUSES)
    invest = {
        row[0]: row[1:]
        for row in conn.execute(
            """SELECT r.center,
                      count(*) FILTER (WHERE d.application_status = ANY(%(p)s))::integer,
                      sum(d.cost_of_development) FILTER (WHERE d.application_status = ANY(%(p)s)),
                      sum(d.number_of_new_dwellings) FILTER (WHERE d.application_status = ANY(%(p)s)),
                      count(*) FILTER (WHERE d.application_status = 'Determined')::integer,
                      sum(d.cost_of_development) FILTER (WHERE d.application_status = 'Determined'),
                      sum(d.number_of_new_dwellings) FILTER (WHERE d.application_status = 'Determined')
                 FROM ring r JOIN silver.da_application d ON d.hex_id = r.member
                WHERE d.is_usable AND NOT d.flag_cost_outlier
                GROUP BY r.center""",
            {"p": pipeline},
        )
    }
    largest = {
        center: address
        for center, address in conn.execute(
            """SELECT DISTINCT ON (r.center) r.center, d.full_address
                 FROM ring r JOIN silver.da_application d ON d.hex_id = r.member
                WHERE d.is_usable AND NOT d.flag_cost_outlier
                  AND d.application_status = ANY(%s) AND d.cost_of_development > 0
                ORDER BY r.center, d.cost_of_development DESC""",
            [pipeline],
        )
    }

    def rows():
        for center in sorted(set(totals) | set(series) | set(invest)):
            n, price, per_m2 = totals.get(center, (0, None, None))
            points = series.get(center, [])
            change = _price_change(points)
            inv = invest.get(center, (0, None, None, 0, None, None))
            yield (
                center, n,
                int(price) if price is not None else None,
                int(per_m2) if per_m2 is not None else None,
                change.pct, change.from_year, change.to_year,
                "|".join(f"{y}:{p}" for y, p in points[-PRICE_SERIES_YEARS:]),
                inv[0],
                int(inv[1]) if inv[1] is not None else None,
                int(inv[2]) if inv[2] is not None else None,
                inv[3],
                int(inv[4]) if inv[4] is not None else None,
                int(inv[5]) if inv[5] is not None else None,
                largest.get(center),
            )

    _write("hex_market.csv",
           ["hex", "n_sales", "median_price", "price_per_m2", "change_pct", "change_from",
            "change_to", "series", "pipe_n", "pipe_value", "pipe_dwellings", "det_n",
            "det_value", "det_dwellings", "largest"],
           rows())


def export_hex_prices(conn) -> None:
    """The map's 'prices by area' layer: one row per hexagon with enough sales.

    Both the latest-year median and the one five years earlier need at least
    MIN_SALES sales in that hexagon and year; a hexagon below that is left out
    (and an earlier year below it simply has no change figure).

    Centroids are in EPSG:7856 metres: the hexagon is a regular 346 m-wide shape
    there, so the browser can rebuild its outline from the centre alone.
    """
    rows = conn.execute(
        """WITH latest AS (
               SELECT hex_id, max(period) FILTER (WHERE period <> 'all') AS to_period
                 FROM silver.property_sales_hex_300m
                WHERE property_type = 'all' AND period <> 'all'
                GROUP BY hex_id
           )
           SELECT h.hex_id, ST_X(h.centroid_m), ST_Y(h.centroid_m),
                  a.median_price, a.n_sales, l.to_period::integer,
                  CASE WHEN e.n_sales >= %(min)s THEN e.median_price END,
                  CASE WHEN e.n_sales >= %(min)s THEN e.period::integer END
             FROM latest l
             JOIN silver.hex_300m h USING (hex_id)
             JOIN silver.property_sales_hex_300m a
               ON a.hex_id = l.hex_id AND a.property_type = 'all' AND a.period = l.to_period
             LEFT JOIN silver.property_sales_hex_300m e
               ON e.hex_id = l.hex_id AND e.property_type = 'all'
              AND e.period = (l.to_period::integer - 5)::text
            WHERE a.n_sales >= %(min)s
            ORDER BY h.hex_id""",
        {"min": MIN_SALES},
    ).fetchall()
    _write("hex_prices.csv",
           ["hex", "e", "n", "median_price", "n_sales", "to_year", "from_price", "from_year"],
           ((hx, f"{x:.2f}", f"{y:.2f}", _num(m), n, to, _num(fp), fy)
            for hx, x, y, m, n, to, fp, fy in rows))


def export_development(conn) -> None:
    """Pipeline applications, plus determined ones over $1m (what the map draws)."""
    pipeline = list(PIPELINE_STATUSES)
    rows = conn.execute(
        """SELECT ST_Y(geom), ST_X(geom), application_status,
                  application_status = ANY(%(p)s) AS is_pipeline,
                  cost_of_development, number_of_new_dwellings, full_address, lodgement_date
             FROM silver.da_application
            WHERE is_usable AND NOT flag_cost_outlier
              AND (application_status = ANY(%(p)s)
                   OR (application_status = 'Determined'
                       AND cost_of_development >= %(min)s))
            ORDER BY cost_of_development NULLS FIRST, full_address""",
        {"p": pipeline, "min": DETERMINED_MIN_COST},
    ).fetchall()
    _write("development.csv",
           ["lat", "lon", "status", "tier", "cost", "dwellings", "address", "lodged"],
           ((f"{lat:.7f}", f"{lon:.7f}", status, "p" if is_pipeline else "d",
             int(cost) if cost is not None else None,
             int(dw) if dw is not None else None, addr, lodged)
            for lat, lon, status, is_pipeline, cost, dw, addr, lodged in rows))


def export_suburbs(conn) -> None:
    """Per-suburb rankings (report) and per-suburb figures (start + rankings pages)."""
    rows = conn.execute(
        """SELECT s.locality, s.n_sales, s.rank_median_price, s.rank_price_per_m2,
                  s.rank_change_5y, s.n_ranked, s.n_ranked_change, s.median_price,
                  s.price_per_m2, s.change_5y_pct, s.lga_name, l.rank_median_rent_house,
                  l.n_ranked_rent, s.price_vs_sydney_pct, s.price_per_m2_vs_sydney_pct,
                  l.rent_house_vs_ref_pct
             FROM gold.suburb_comparison s
             LEFT JOIN gold.lga_comparison l ON l.lga_code = s.lga_code
            ORDER BY s.locality"""
    ).fetchall()
    thin = [r[0] for r in rows if r[1] < MIN_SALES]
    if thin:
        raise SystemExit(f"suburbs with fewer than {MIN_SALES} sales: {thin[:5]}")
    _write("suburb_comparison.csv",
           ["locality", "n_sales", "rank_price", "rank_per_m2", "rank_growth", "n_ranked",
            "n_ranked_change", "median_price", "price_per_m2", "change_5y", "lga_name",
            "rank_rent", "n_ranked_rent", "price_vs", "per_m2_vs", "rent_vs"],
           ((r[0], r[1], r[2], r[3], r[4], r[5], r[6], _num(r[7]), _num(r[8]), _num(r[9]),
             r[10], r[11], r[12], _num(r[13]), _num(r[14]), _num(r[15])) for r in rows))

    _write("suburb_stats.csv",
           ["locality", "lga_name", "median_price", "price_rank", "n_ranked_price",
            "trips_per_day", "n_segments", "n_schools", "n_da"],
           ((s.locality, s.lga_name, s.median_price, s.price_rank, s.n_ranked_price,
             s.trips_per_day, s.n_segments_nearby, s.n_schools, s.n_da_applications)
            for s in stats.suburbs()))


def main() -> int:
    """Exports every CSV the static site reads."""
    print(f"Exporting to {OUT_DIR}")
    with psycopg.connect(paths.postgres_dsn()) as conn:
        export_addresses(conn)
        export_transit(conn)
        export_schools(conn)
        export_hex_market(conn)
        export_hex_prices(conn)
        export_development(conn)
        export_suburbs(conn)
    return 0


if __name__ == "__main__":
    sys.exit(main())
