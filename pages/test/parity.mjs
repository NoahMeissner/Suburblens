// Checks the browser engine against the Flask site's own get_report() on the
// live database. Needs the databases up and the CSVs exported:
//
//   python -m pipeline.export_static
//   node pages/test/parity.mjs            # 40 random addresses
//   node pages/test/parity.mjs 200        # more
//
// Python side: pages/test/dump_reports.py (called from here).
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Store, getReport, layers } from "../js/engine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const pagesDir = path.join(root, "pages");
const count = process.argv[2] ?? "40";

const python = path.join(root, ".venv", "bin", "python");
const expected = JSON.parse(execFileSync(python, ["-m", "pages.test.dump_reports", count], {
  cwd: root, maxBuffer: 1 << 28, encoding: "utf8",
}));

const store = new Store((p) => readFile(path.join(pagesDir, p), "utf8"));
let bad = 0;
const diffs = (label, a, b) => { bad++; console.log(`  ✗ ${label}: site=${JSON.stringify(a)} static=${JSON.stringify(b)}`); };

const num = (a, b, tol = 0) => a === b || (a !== null && b !== null && Math.abs(a - b) <= tol);

for (const exp of expected) {
  const label = `${exp.query} [${exp.band}]`;
  const got = await getReport(store, exp.query, exp.band);
  if (!got) { diffs(label, "report", "null"); continue; }
  const before = bad;
  const E = exp.report;
  if (got.address.address_text !== E.address.address_text) diffs("resolved", E.address.address_text, got.address.address_text);
  if (got.schools.length !== E.schools.length) diffs("n schools", E.schools.length, got.schools.length);
  else E.schools.forEach((s, i) => {
    if (s.school_code !== got.schools[i].school_code || !num(s.distance_m, got.schools[i].distance_m, 1)) diffs(`school ${i}`, [s.school_code, s.distance_m], [got.schools[i].school_code, got.schools[i].distance_m]);
  });
  for (const k of ["trips_per_day", "n_segments", "band", "label"]) {
    if (E.activity[k] !== got.activity[k]) diffs(`activity.${k}`, E.activity[k], got.activity[k]);
  }
  if (!num(E.activity.busiest_segment_m, got.activity.busiest_segment_m, 1)) diffs("activity.nearest", E.activity.busiest_segment_m, got.activity.busiest_segment_m);
  for (const k of ["minutes_to_central", "n_stops_reachable", "n_seed_stops", "n_routes_available"]) {
    if (E.commute[k] !== got.commute[k]) diffs(`commute.${k}`, E.commute[k], got.commute[k]);
  }
  if (JSON.stringify(E.commute.stop_ids) !== JSON.stringify(got.commute.stop_ids)) diffs("reachable stop set", E.commute.stop_ids.length, got.commute.stop_ids.length);
  if ((E.commute.stop?.stop_id ?? null) !== (got.commute.stop?.stop_id ?? null)) diffs("nearest stop", E.commute.stop?.stop_id, got.commute.stop?.stop_id);
  // The static export publishes a price only when >= 10 sales stand behind it
  // (pipeline/export_static.py MIN_SALES), so it may be blank where the site
  // shows a value - but a value it does show must be the site's value.
  if (E.market.n_sales !== got.market.n_sales) diffs("market.n_sales", E.market.n_sales, got.market.n_sales);
  for (const k of ["median_price", "price_per_m2"]) {
    if (got.market[k] !== null && E.market[k] !== got.market[k]) diffs(`market.${k}`, E.market[k], got.market[k]);
  }
  const siteSeries = JSON.stringify(E.market.price_series);
  const inSite = (pt) => E.market.price_series.some((q) => q[0] === pt[0] && q[1] === pt[1]);
  if (!got.market.price_series.every(inSite)) diffs("price series (not a subset of the site's)", E.market.price_series, got.market.price_series);
  else if (siteSeries === JSON.stringify(got.market.price_series)
           && JSON.stringify(E.market.change) !== JSON.stringify(got.market.change)) diffs("market.change", E.market.change, got.market.change);
  for (const k of ["lga_name", "house", "flat"]) {
    if (E.market.rent[k] !== got.market.rent[k]) diffs(`rent.${k}`, E.market.rent[k], got.market.rent[k]);
  }
  for (const k of Object.keys(E.investment)) {
    if (E.investment[k] !== got.investment[k]) diffs(`investment.${k}`, E.investment[k], got.investment[k]);
  }
  if (JSON.stringify(E.rankings?.price) !== JSON.stringify(got.rankings ? { rank: got.rankings.price.rank, n_ranked: got.rankings.price.n_ranked, value: got.rankings.price.value, unit: got.rankings.price.unit, vs_pct: got.rankings.price.vs_pct, reference: got.rankings.price.reference } : undefined)) diffs("rankings.price", E.rankings?.price, got.rankings?.price);
  // the price sentence disappears when the 10-sales rule blanks the change figure
  const expectedSummary = got.market.change.pct === null
    ? E.summary.replace(/ Prices have (risen|fallen) \d+% since \d+\./, "") : E.summary;
  if (expectedSummary !== got.summary) diffs("summary", expectedSummary, got.summary);
  if (JSON.stringify(E.key_figures) !== JSON.stringify(got.key_figures)) diffs("key figures", E.key_figures, got.key_figures);
  if (JSON.stringify(E.caveats) !== JSON.stringify(got.caveats)) diffs("caveats", E.caveats, got.caveats);

  // map layers: feature counts per layer
  for (const name of Object.keys(exp.layers)) {
    const f = await layers[name](store, got);
    // the prices layer drops hexagons with < 10 sales, so it can only be smaller
    const ok = name === "prices" ? f.features.length <= exp.layers[name] : f.features.length === exp.layers[name];
    if (!ok) diffs(`layer ${name} count`, exp.layers[name], f.features.length);
  }
  console.log(bad === before ? `✓ ${label}` : `✗ ${label}`);
}
console.log(bad ? `\n${bad} difference(s)` : `\nall ${expected.length} reports match the database`);
process.exit(bad ? 1 : 0);
