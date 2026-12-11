"""Prints the Flask site's own reports as JSON, for pages/test/parity.mjs.

    python -m pages.test.dump_reports 40

Picks N geocoded addresses (a fixed sample, so a run is repeatable), builds each
with web.report.get_report at both service bands, and records the report plus
how many features each map layer holds. The browser engine must reproduce this.
"""
import dataclasses
import datetime
import decimal
import json
import sys

import psycopg

import paths
from web import layers
from web.report import get_report

SAMPLE_SQL = """
    (SELECT address_text FROM gold.address_point
      WHERE precision = 'address' ORDER BY md5(address_id || 'a') LIMIT %(n)s)
    UNION ALL
    (SELECT address_text FROM gold.address_point
      WHERE precision = 'street' ORDER BY md5(address_id || 's') LIMIT %(s)s)
    UNION ALL
    (SELECT address_text FROM gold.address_point
      WHERE locality IN ('SYDNEY', 'NEWTOWN', 'PARRAMATTA', 'MANLY')
        AND precision = 'address' ORDER BY md5(address_id || 'c') LIMIT %(c)s)
"""


def _plain(value):
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    raise TypeError(type(value))


def main(n: int) -> None:
    """Writes the expected reports to stdout."""
    with psycopg.connect(paths.postgres_dsn()) as conn:
        queries = [r[0] for r in conn.execute(
            SAMPLE_SQL, {"n": n, "s": max(2, n // 5), "c": max(2, n // 5)})]
    queries.append("59 ENMORE ROAD NEWTOWN 2042")

    out = []
    for query in queries:
        for band in ("peak", "offpeak"):
            report = get_report(query, band)
            if report is None:
                continue
            out.append({
                "query": query, "band": band,
                "report": dataclasses.asdict(report),
                "layers": {name: len(build(report)["features"])
                           for name, build in layers.LAYERS.items()},
            })
    json.dump(out, sys.stdout, default=_plain)


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 40)
