// The browser-side replacement for web/report.py, web/geocode.py,
// web/isochrone.py, web/layers.py and web/stats.py: the same questions, answered
// from the CSVs in pages/csv instead of SQL. No DOM in here, so it also runs in
// node (see pages/test/parity.mjs, which checks it against the live database).
import concaveman from "./vendor/concaveman.js";
import { parseCsv } from "./csv.js";
import { distToSegment, project, unproject } from "./geo.js";

export const WALK_RADIUS_M = 1200;
export const WALK_SPEED_M_PER_MIN = 80;
export const WALK_MINUTES = Math.floor(WALK_RADIUS_M / WALK_SPEED_M_PER_MIN);
export const ACTIVITY_RADIUS_M = 300;
export const ACTIVITY_MAP_RADIUS_M = 1000;
export const SCHOOL_LIST_LIMIT = 3;
export const SEED_RADIUS_M = 800;
export const DEFAULT_MINUTES = 20;
export const CENTRAL_STOP_IDS = [200017, 200064];
export const DEVELOPMENT_RADIUS_M = 1000;
export const PRICE_RADIUS_M = 1500;
export const TOP_N = 10;
export const SUBURB_RADIUS_M = 800;

const SUGGEST_LIMIT = 6;
const MIN_QUERY_LENGTH = 3;
const RESOLVE_CANDIDATES = 12;
const HEX_EDGE_M = 173.205;
const HEX_HALF_EDGE_M = HEX_EDGE_M / 2;
const HEX_HEIGHT_HALF_M = 150;

export const BANDS = { peak: "peak", offpeak: "off-peak" };
export const BAND_CHOICES = [["peak", "Peak"], ["offpeak", "Off-peak"]];

// ---------------------------------------------------------------- helpers

/** Python's round(): halves go to the even neighbour, so numbers match the Flask site. */
export function pyRound(x) {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

const toNum = (s) => (s === "" || s === undefined ? null : Number(s));
const toInt = (s) => (s === "" || s === undefined ? null : parseInt(s, 10));

export function parseBand(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  return value in BANDS ? value : "peak";
}

export function serviceBand(raw) {
  const value = parseBand(raw);
  return { value, label: BANDS[value] };
}

const ABBREVIATIONS = {
  ROAD: "RD", STREET: "ST", AVENUE: "AVE", PARADE: "PDE", DRIVE: "DR", LANE: "LN",
  PLACE: "PL", COURT: "CT", CRESCENT: "CRES", HIGHWAY: "HWY", BOULEVARD: "BVD",
  TERRACE: "TCE", CLOSE: "CL", CIRCUIT: "CCT", SQUARE: "SQ", ESPLANADE: "ESP",
  AV: "AVE",
};

/** Upper-case, punctuation to spaces, street types abbreviated - the same
 *  shape on both sides of a comparison, so "Enmore Road" meets "ENMORE RD". */
export function normalise(text) {
  const words = String(text ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(" ");
  return words.map((w) => ABBREVIATIONS[w] ?? w).join(" ").trim();
}

export function houseNumber(text) {
  const match = /^\s*(\d+)/.exec(text ?? "");
  return match ? match[1] : null;
}

// ---------------------------------------------------------------- store

/** Lazy, cached access to every CSV. `fetchText(path)` is injected so the same
 *  code runs against fetch() in the browser and fs in node. */
export class Store {
  constructor(fetchText) {
    this.fetchText = fetchText;
    this.cache = new Map();
  }

  once(name, build) {
    if (!this.cache.has(name)) this.cache.set(name, build());
    return this.cache.get(name);
  }

  async rows(file) {
    return parseCsv(await this.fetchText(`csv/${file}`));
  }

  addresses() {
    return this.once("addresses", async () => {
      const [localityRows, rows] = await Promise.all([
        this.rows("localities.csv"), this.rows("addresses.csv"),
      ]);
      const localities = localityRows.map((r) => r[0]);
      const n = rows.length;
      const a = {
        n, text: new Array(n), key: new Array(n), lat: new Float64Array(n),
        lon: new Float64Array(n), exact: new Uint8Array(n), acc: new Float32Array(n),
        hex: new Array(n), locality: new Array(n), postcode: new Array(n),
        byKey: new Map(),
      };
      for (let i = 0; i < n; i++) {
        const r = rows[i];
        a.text[i] = r[0];
        a.key[i] = normalise(r[0]);
        a.lat[i] = Number(r[1]);
        a.lon[i] = Number(r[2]);
        a.exact[i] = r[3] === "a" ? 1 : 0;
        a.acc[i] = Number(r[4]);
        a.hex[i] = r[5] || null;
        a.locality[i] = r[6] === "" ? null : localities[Number(r[6])];
        a.postcode[i] = r[7] || null;
        if (!a.byKey.has(a.key[i])) a.byKey.set(a.key[i], i);
      }
      return a;
    });
  }

  transit() {
    return this.once("transit", async () => {
      const [lgaRows, stopRows, edgeRows] = await Promise.all([
        this.rows("lga.csv"), this.rows("stops.csv"), this.rows("edges.csv"),
      ]);
      const lgas = lgaRows.map((r) => ({
        name: r[0], house: toNum(r[1]), flat: toNum(r[2]), period: r[3] || null,
      }));
      const n = stopRows.length;
      const stops = {
        n, id: new Int32Array(n), name: new Array(n), routes: new Array(n),
        routeCount: new Int32Array(n), lat: new Float64Array(n), lon: new Float64Array(n),
        x: new Float64Array(n), y: new Float64Array(n), lga: new Int32Array(n),
        index: new Map(),
      };
      for (let i = 0; i < n; i++) {
        const r = stopRows[i];
        stops.id[i] = Number(r[0]);
        stops.name[i] = r[1];
        stops.routes[i] = r[2] ? r[2].split("|") : [];
        stops.routeCount[i] = Number(r[3]);
        stops.lat[i] = Number(r[4]);
        stops.lon[i] = Number(r[5]);
        [stops.x[i], stops.y[i]] = project(stops.lat[i], stops.lon[i]);
        stops.lga[i] = r[6] === "" ? -1 : Number(r[6]);
        stops.index.set(stops.id[i], i);
      }
      const m = edgeRows.length;
      const edges = {
        m, from: new Int32Array(m), to: new Int32Array(m),
        peak: new Float64Array(m), offpeak: new Float64Array(m),
        trips: new Int32Array(m), nRoutes: new Int32Array(m), band: new Int32Array(m),
        long: new Uint8Array(m), routes: new Array(m),
      };
      const out = Array.from({ length: n }, () => []);
      for (let i = 0; i < m; i++) {
        const r = edgeRows[i];
        edges.from[i] = stops.index.get(Number(r[0]));
        edges.to[i] = stops.index.get(Number(r[1]));
        edges.peak[i] = r[2] === "" ? NaN : Number(r[2]);
        edges.offpeak[i] = r[3] === "" ? NaN : Number(r[3]);
        edges.trips[i] = Number(r[4]);
        edges.nRoutes[i] = Number(r[5]);
        edges.band[i] = Number(r[6]);
        edges.long[i] = r[7] === "1" ? 1 : 0;
        edges.routes[i] = r[8] ? r[8].split("|") : [];
        out[edges.from[i]].push(i);
      }
      edges.out = out;
      return { lgas, stops, edges };
    });
  }

  schools() {
    return this.once("schools", async () => {
      const rows = await this.rows("schools.csv");
      return rows.map((r) => {
        const lat = Number(r[3]);
        const lon = Number(r[4]);
        const [x, y] = project(lat, lon);
        return {
          code: Number(r[0]), name: r[1], level: r[2] || null, lat, lon, x, y,
          icsea: toNum(r[5]), enrolment: toNum(r[6]),
        };
      });
    });
  }

  market() {
    return this.once("market", async () => {
      const [hexRows, subRows] = await Promise.all([
        this.rows("hex_market.csv"), this.rows("suburb_comparison.csv"),
      ]);
      const hex = new Map();
      for (const r of hexRows) {
        hex.set(r[0], {
          nSales: Number(r[1]), medianPrice: toInt(r[2]), pricePerM2: toInt(r[3]),
          changePct: toNum(r[4]), changeFrom: toInt(r[5]), changeTo: toInt(r[6]),
          series: r[7] ? r[7].split("|").map((p) => p.split(":").map(Number)) : [],
          pipelineN: Number(r[8]), pipelineValue: toInt(r[9]), pipelineDwellings: toInt(r[10]),
          determinedN: Number(r[11]), determinedValue: toInt(r[12]),
          determinedDwellings: toInt(r[13]), largest: r[14] || null,
        });
      }
      const suburbs = new Map();
      for (const r of subRows) {
        suburbs.set(r[0], {
          locality: r[0], nSales: Number(r[1]), rankPrice: toInt(r[2]),
          rankPerM2: toInt(r[3]), rankGrowth: toInt(r[4]), nRanked: Number(r[5]),
          nRankedChange: Number(r[6]), medianPrice: toNum(r[7]), pricePerM2: toNum(r[8]),
          change5y: toNum(r[9]), lgaName: r[10] || null, rankRent: toInt(r[11]),
          nRankedRent: toInt(r[12]), priceVs: toNum(r[13]), perM2Vs: toNum(r[14]),
          rentVs: toNum(r[15]),
        });
      }
      return { hex, suburbs };
    });
  }

  development() {
    return this.once("development", async () => {
      const rows = await this.rows("development.csv");
      return rows.map((r) => {
        const lat = Number(r[0]);
        const lon = Number(r[1]);
        const [x, y] = project(lat, lon);
        return {
          lat, lon, x, y, status: r[2], tier: r[3] === "p" ? "pipeline" : "determined",
          cost: toInt(r[4]), dwellings: toInt(r[5]), address: r[6] || null,
          lodged: r[7] || null,
        };
      });
    });
  }

  hexPrices() {
    return this.once("hexPrices", async () => {
      const rows = await this.rows("hex_prices.csv");
      return rows.map((r) => ({
        hex: r[0], x: Number(r[1]), y: Number(r[2]), median: toNum(r[3]),
        nSales: Number(r[4]), toYear: Number(r[5]), fromPrice: toNum(r[6]),
        fromYear: toInt(r[7]),
      }));
    });
  }

  suburbStats() {
    return this.once("suburbStats", async () => {
      const rows = await this.rows("suburb_stats.csv");
      return rows.map((r) => ({
        locality: r[0], lgaName: r[1] || null, medianPrice: toNum(r[2]),
        priceRank: toInt(r[3]), nRankedPrice: Number(r[4]), tripsPerDay: Number(r[5]),
        nSegments: Number(r[6]), nSchools: Number(r[7]), nDa: Number(r[8]),
      }));
    });
  }

  /** Everything a report needs, fetched in parallel. */
  async loadReportData() {
    await Promise.all([this.addresses(), this.transit(), this.schools(), this.market()]);
  }
}

// ---------------------------------------------------------------- geocoding

function scoreMatch(key, query, tokens) {
  let score = 0;
  if (key === query) score += 4;
  else if (key.startsWith(query)) score += 2;
  const words = key.split(" ");
  for (const t of tokens) if (words.some((w) => w.startsWith(t))) score += 0.5;
  return score - key.length / 1000;
}

/** Rows whose key holds every query token, best first. `minShare` < 1 lets a
 *  mistyped word go missing (autocomplete is permissive; resolving is not). */
function matches(a, text, { limit, minShare = 1, precision = null, skipNumber = false }) {
  let tokens = normalise(text).split(" ").filter(Boolean);
  if (skipNumber && tokens.length > 1 && /^\d+$/.test(tokens[0])) tokens = tokens.slice(1);
  if (!tokens.length) return [];
  const query = tokens.join(" ");
  const need = Math.max(1, Math.ceil(tokens.length * minShare));
  const hits = [];
  for (let i = 0; i < a.n; i++) {
    if (precision !== null && a.exact[i] !== precision) continue;
    const key = a.key[i];
    let found = 0;
    for (const t of tokens) if (key.includes(t)) found++;
    if (found >= need) hits.push([found / tokens.length + scoreMatch(key, query, tokens), i]);
  }
  hits.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
  return hits.slice(0, limit).map((h) => h[1]);
}

function splitLabel(text, locality, postcode) {
  const tail = [locality, "NSW", postcode].filter(Boolean).join(" ");
  let head = text;
  if (locality && text.toUpperCase().includes(locality.toUpperCase())) {
    const cut = text.toUpperCase().lastIndexOf(locality.toUpperCase());
    head = text.slice(0, cut).replace(/^[ ,]+|[ ,]+$/g, "");
  }
  return [head || text, tail];
}

export async function suggest(store, query, limit = SUGGEST_LIMIT) {
  const text = (query ?? "").trim();
  if (text.length < MIN_QUERY_LENGTH) return [];
  const a = await store.addresses();
  let rows = matches(a, text, { limit });
  if (!rows.length) rows = matches(a, text, { limit, minShare: 0.6 });
  return rows.map((i) => {
    const [primary, secondary] = splitLabel(a.text[i], a.locality[i], a.postcode[i]);
    return {
      address_text: a.text[i], primary, secondary,
      precision: a.exact[i] ? "address" : "street",
    };
  });
}

function pick(a, candidates, wanted) {
  if (wanted !== null) {
    for (const i of candidates) {
      if (a.exact[i] && houseNumber(a.text[i]) === wanted) return i;
    }
  }
  for (const i of candidates) if (!a.exact[i]) return i;
  return null;
}

function addressAt(a, i) {
  return {
    address_text: a.text[i], latitude: a.lat[i], longitude: a.lon[i],
    precision: a.exact[i] ? "address" : "street", accuracy_m: a.acc[i],
    hex_id: a.hex[i], locality: a.locality[i], postcode: a.postcode[i],
    is_exact: a.exact[i] === 1,
    coordinates_label: `${Math.abs(a.lat[i]).toFixed(2)}° S · ${Math.abs(a.lon[i]).toFixed(2)}° E`,
  };
}

/** The single best point for a typed address, or null. Same rule as the site:
 *  an exact-address row only wins if it carries the typed house number,
 *  otherwise only a street centre is acceptable. */
export async function resolve(store, query) {
  const text = (query ?? "").trim();
  if (!text) return null;
  const a = await store.addresses();

  const direct = a.byKey.get(normalise(text));
  if (direct !== undefined) return addressAt(a, direct);

  const wanted = houseNumber(text);
  let row = pick(a, matches(a, text, { limit: RESOLVE_CANDIDATES }), wanted);
  if (row === null) {
    row = pick(a, matches(a, text, { limit: RESOLVE_CANDIDATES, precision: 0, skipNumber: true }), null);
  }
  return row === null ? null : addressAt(a, row);
}

// ---------------------------------------------------------------- commute

class MinHeap {
  constructor() { this.items = []; }
  get size() { return this.items.length; }
  push(cost, node) {
    const h = this.items;
    h.push([cost, node]);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p][0] <= h[i][0]) break;
      [h[p], h[i]] = [h[i], h[p]];
      i = p;
    }
  }
  pop() {
    const h = this.items;
    const top = h[0];
    const last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let s = i;
        if (l < h.length && h[l][0] < h[s][0]) s = l;
        if (r < h.length && h[r][0] < h[s][0]) s = r;
        if (s === i) break;
        [h[s], h[i]] = [h[i], h[s]];
        i = s;
      }
    }
    return top;
  }
}

/** Stops reachable within `minutes`, walking to any stop within 800 m first:
 *  one multi-source search, each seed starting at its own walking time. */
export function reach(transit, x, y, band, minutes = DEFAULT_MINUTES) {
  const { stops, edges } = transit;
  const budget = minutes * 60;
  const column = band === "peak" ? edges.peak : edges.offpeak;

  const seeds = [];
  for (let i = 0; i < stops.n; i++) {
    const d = Math.hypot(stops.x[i] - x, stops.y[i] - y);
    if (d <= SEED_RADIUS_M) seeds.push({ i, d, walk: (d / WALK_SPEED_M_PER_MIN) * 60 });
  }
  seeds.sort((p, q) => p.d - q.d);
  const walkable = seeds.filter((s) => s.walk <= budget);
  if (!walkable.length) {
    return {
      minutes_to_central: null, reach_minutes: minutes, band, stop_ids: [], stop_index: [],
      n_stops_reachable: 0, n_seed_stops: 0, n_routes_available: 0, nearest: null,
    };
  }
  const first = seeds[0];
  const nearest = {
    stop_id: stops.id[first.i], stop_name: stops.name[first.i],
    route_count: stops.routeCount[first.i], distance_m: first.d,
  };

  const cost = new Float64Array(stops.n).fill(Infinity);
  const heap = new MinHeap();
  for (const s of walkable) {
    if (s.walk < cost[s.i]) { cost[s.i] = s.walk; heap.push(s.walk, s.i); }
  }
  while (heap.size) {
    const [c, u] = heap.pop();
    if (c > cost[u]) continue;
    for (const e of edges.out[u]) {
      const t = column[e];
      if (Number.isNaN(t)) continue;
      const next = c + t;
      const v = edges.to[e];
      if (next <= budget && next < cost[v]) { cost[v] = next; heap.push(next, v); }
    }
  }

  const reached = [];
  for (let i = 0; i < stops.n; i++) if (cost[i] !== Infinity) reached.push(i);
  reached.sort((p, q) => stops.id[p] - stops.id[q]);

  const central = CENTRAL_STOP_IDS
    .map((id) => stops.index.get(id))
    .filter((i) => i !== undefined && cost[i] !== Infinity)
    .map((i) => cost[i]);
  const routes = new Set();
  for (const s of walkable) for (const r of stops.routes[s.i]) routes.add(r);

  return {
    minutes_to_central: central.length ? pyRound(Math.min(...central) / 60) : null,
    reach_minutes: minutes, band,
    stop_ids: reached.map((i) => stops.id[i]), stop_index: reached,
    n_stops_reachable: reached.length, n_seed_stops: walkable.length,
    n_routes_available: routes.size, nearest,
  };
}

/** The reachable area as a GeoJSON polygon geometry (concave hull, like PostGIS). */
export function reachPolygon(transit, stopIndex) {
  if (stopIndex.length < 4) return null;
  const { stops } = transit;
  const points = stopIndex.map((i) => [stops.x[i], stops.y[i]]);
  const hull = concaveman(points, 2, 0);
  if (hull.length < 4) return null;
  const ring = hull.map(([x, y]) => {
    const [lat, lon] = unproject(x, y);
    return [lon, lat];
  });
  return { type: "Polygon", coordinates: [ring] };
}

// ---------------------------------------------------------------- report

function schoolsNear(schools, x, y) {
  return schools
    .map((s) => ({ s, d: Math.hypot(s.x - x, s.y - y) }))
    .filter((r) => r.d <= WALK_RADIUS_M)
    .sort((p, q) => p.d - q.d)
    .map((r, i) => ({
      rank: i + 1, school_code: r.s.code, name: r.s.name, level: r.s.level,
      distance_m: pyRound(r.d), icsea: r.s.icsea, enrolment: r.s.enrolment,
      lat: r.s.lat, lon: r.s.lon,
    }));
}

const ACTIVITY_LABELS = {
  0: "No data", 1: "Very quiet", 2: "Quiet", 3: "Moderate", 4: "Busy", 5: "Very busy",
};

/** Edges (bus segments) within `radius` of the point, with their distance. */
function segmentsNear(transit, x, y, radius) {
  const { stops, edges } = transit;
  const out = [];
  for (let e = 0; e < edges.m; e++) {
    if (edges.long[e]) continue;
    const a = edges.from[e];
    const b = edges.to[e];
    const d = distToSegment(x, y, stops.x[a], stops.y[a], stops.x[b], stops.y[b]);
    if (d <= radius) out.push({ e, d });
  }
  return out;
}

function activityFor(transit, x, y) {
  const near = segmentsNear(transit, x, y, ACTIVITY_RADIUS_M);
  const { edges } = transit;
  let trips = 0;
  let band = 0;
  let nearest = null;
  let busiest = null;
  for (const { e, d } of near) {
    trips += edges.trips[e];
    band = Math.max(band, edges.band[e]);
    nearest = nearest === null ? d : Math.min(nearest, d);
    if (busiest === null || edges.trips[e] > edges.trips[busiest]) busiest = e;
  }
  return {
    trips_per_day: trips, n_segments: near.length,
    busiest_segment_m: nearest !== null ? pyRound(nearest) : null,
    busiest_routes: busiest !== null ? edges.routes[busiest].slice(0, 4) : [],
    band, scale_position: 10 + (Math.max(band, 1) - 1) * 20,
    label: ACTIVITY_LABELS[band] ?? "No data",
  };
}

const ordinal = (rank) => {
  if (rank === null) return "n/a";
  const tail = rank % 100;
  const suffix = tail >= 10 && tail <= 20 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[rank % 10] ?? "th");
  return `${rank}${suffix}`;
};

function makeRank(rank, nRanked, { value = null, unit = "suburbs", vsPct = null,
  reference = "the Sydney median" } = {}) {
  const known = rank !== null && nRanked > 0;
  let context = null;
  if (vsPct !== null) {
    if (Math.abs(vsPct) < 0.5) context = `about the same as ${reference}`;
    else context = `${pyRound(Math.abs(vsPct))}% ${vsPct > 0 ? "above" : "below"} ${reference}`;
  }
  return {
    rank, n_ranked: nRanked, value, unit, vs_pct: vsPct, reference, known,
    ordinal: ordinal(rank),
    summary: `${ordinal(rank)} of ${nRanked.toLocaleString("en-US")} ${unit}`,
    context,
  };
}

function rankingsFor(market, address) {
  if (!address.locality) return null;
  const row = market.suburbs.get(address.locality.toUpperCase());
  if (!row) return null;
  return {
    locality: row.locality, n_sales: row.nSales,
    price: makeRank(row.rankPrice, row.nRanked, { value: row.medianPrice, vsPct: row.priceVs }),
    price_per_m2: makeRank(row.rankPerM2, row.nRanked, { value: row.pricePerM2, vsPct: row.perM2Vs }),
    growth: makeRank(row.rankGrowth, row.nRankedChange, { value: row.change5y }),
    rent_house: makeRank(row.rankRent, row.nRankedRent ?? 0, {
      unit: "LGAs", vsPct: row.rentVs,
      reference: `the median of the ${row.nRankedRent ?? 0} LGAs with rent data`,
    }),
    lga_name: row.lgaName,
  };
}

function rentFor(transit, stopIdx) {
  if (stopIdx === null || stopIdx === undefined) return { lga_name: null, house: null, flat: null, period: null, available: false };
  const lga = transit.stops.lga[stopIdx];
  if (lga < 0) return { lga_name: null, house: null, flat: null, period: null, available: false };
  const row = transit.lgas[lga];
  return {
    lga_name: row.name, house: row.house, flat: row.flat, period: row.period,
    available: row.house !== null || row.flat !== null,
  };
}

function marketFor(market, address, rent) {
  const row = address.hex_id ? market.hex.get(address.hex_id) : null;
  if (!row) {
    return {
      n_sales: 0, median_price: null, price_per_m2: null,
      change: { pct: null, from_year: null, to_year: null }, price_series: [], rent,
    };
  }
  return {
    n_sales: row.nSales, median_price: row.medianPrice, price_per_m2: row.pricePerM2,
    change: { pct: row.changePct, from_year: row.changeFrom, to_year: row.changeTo },
    price_series: row.series, rent,
  };
}

function investmentFor(market, address) {
  const row = address.hex_id ? market.hex.get(address.hex_id) : null;
  if (!row) {
    return {
      pipeline_n: 0, pipeline_value: null, pipeline_dwellings: null, determined_n: 0,
      determined_value: null, determined_dwellings: null, largest_project: null,
    };
  }
  return {
    pipeline_n: row.pipelineN, pipeline_value: row.pipelineValue,
    pipeline_dwellings: row.pipelineDwellings, determined_n: row.determinedN,
    determined_value: row.determinedValue, determined_dwellings: row.determinedDwellings,
    largest_project: row.largest,
  };
}

function summaryText(address, schools, activity, commute, market) {
  const parts = [];
  if (schools.length) {
    parts.push(`${schools.length} school${schools.length > 1 ? "s" : ""} within a ${WALK_MINUTES}-minute walk`);
  }
  if (commute.minutes_to_central !== null) {
    parts.push(`${commute.minutes_to_central} minutes to Central by bus in the ${commute.service_band.label} timetable`);
  }
  if (activity.band) parts.push(`${activity.label.toLowerCase()} street activity`);
  if (market.change.pct !== null) {
    const direction = market.change.pct >= 0 ? "risen" : "fallen";
    parts.push(`prices have ${direction} ${pyRound(Math.abs(market.change.pct))}% since ${market.change.from_year}`);
  }
  if (!parts.length) {
    return `No measurements are available around ${address.address_text} in the data loaded so far.`;
  }
  return parts.map((p) => p[0].toUpperCase() + p.slice(1)).join(". ") + ".";
}

function keyFigures(schools, activity, commute, rankings) {
  const nearest = schools.length ? `${schools[0].distance_m} m` : "none";
  const central = commute.minutes_to_central !== null ? `${commute.minutes_to_central} min` : "n/a";
  let rankValue = "n/a";
  let rankLabel = "suburb price rank";
  if (rankings && rankings.price.known) {
    rankValue = rankings.price.ordinal;
    rankLabel = `of ${rankings.price.n_ranked} suburbs by price`;
  }
  return [
    { value: nearest, label: "nearest school" },
    { value: activity.label, label: "street activity" },
    { value: central, label: `to Central, ${commute.service_band.label}` },
    { value: rankValue, label: rankLabel },
  ];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];

function caveatsFor(address, market, rankings) {
  const out = [];
  if (!address.is_exact) {
    out.push(`Located to the centre of ${address.address_text} (±${pyRound(address.accuracy_m)} m), not to the exact address.`);
  }
  out.push("Travel times are scheduled bus journeys only - this project has no train, metro or ferry data, and waiting and transfer time is not counted.");
  out.push("Travel times reflect the chosen service band, not a specific hour - the data has two timetable windows, peak and off-peak, not hourly detail.");
  if (rankings && rankings.price.known && rankings.price_per_m2.known
      && Math.abs(rankings.price.rank - rankings.price_per_m2.rank) > 200) {
    out.push(`${rankings.locality} ranks ${rankings.price.ordinal} on median price but ${rankings.price_per_m2.ordinal} per square metre - the difference is dwelling size, not value.`);
  }
  out.push("Street activity is scheduled bus traffic nearby, used as a proxy. It is not a noise measurement.");
  if (rankings && rankings.rent_house.known) {
    out.push(`The rent rank is out of ${rankings.rent_house.n_ranked} LGAs, not all of Sydney - rent data covers 6 of 33.`);
  }
  if (!market.rent.available) {
    out.push("No rent data exists for this area - it covers 6 of 33 LGAs.");
  } else if (market.rent.period) {
    const [year, month] = market.rent.period.split("-").map(Number);
    out.push(`Rent is the median for ${market.rent.lga_name} in the quarter from ${MONTHS[month - 1]} ${year}; only four quarters exist, so no multi-year rent trend can be shown.`);
  }
  return out;
}

const fileName = (text) => {
  let slug = [...text].map((c) => (/[a-z0-9]/i.test(c) ? c.toLowerCase() : "-")).join("");
  while (slug.includes("--")) slug = slug.replace(/--/g, "-");
  return `report-${slug.replace(/^-+|-+$/g, "").slice(0, 48)}.pdf`;
};

/** The full report for a typed address, at a service band; null if unresolved. */
export async function getReport(store, query, atBand) {
  await store.loadReportData();
  const address = await resolve(store, query);
  if (address === null) return null;

  const band = serviceBand(atBand);
  const [transit, schools, market] = await Promise.all([store.transit(), store.schools(), store.market()]);
  const [x, y] = project(address.latitude, address.longitude);

  const found = reach(transit, x, y, band.value);
  const commute = {
    stop: found.nearest, minutes_to_central: found.minutes_to_central,
    reach_minutes: found.reach_minutes, n_stops_reachable: found.n_stops_reachable,
    n_seed_stops: found.n_seed_stops, n_routes_available: found.n_routes_available,
    service_band: band, stop_ids: found.stop_ids, stop_index: found.stop_index,
  };
  const nearestIdx = found.nearest ? transit.stops.index.get(found.nearest.stop_id) : null;

  const near = schoolsNear(schools, x, y);
  const activity = activityFor(transit, x, y);
  const mkt = marketFor(market, address, rentFor(transit, nearestIdx));
  const investment = investmentFor(market, address);
  const rankings = rankingsFor(market, address);

  return {
    address, x, y,
    summary: summaryText(address, near, activity, commute, mkt),
    schools: near, activity, commute, market: mkt, investment, rankings,
    key_figures: keyFigures(near, activity, commute, rankings),
    caveats: caveatsFor(address, mkt, rankings),
    generated_on: new Date(),
    file_name: fileName(address.address_text),
  };
}

// ---------------------------------------------------------------- map layers

const collection = (features) => ({ type: "FeatureCollection", features });

export const layers = {
  async schools(_store, report) {
    return collection(report.schools.map((s) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
      properties: { rank: s.rank, name: s.name, level: s.level, distance_m: s.distance_m },
    })));
  },

  async activity(store, report) {
    const transit = await store.transit();
    const { stops, edges } = transit;
    const near = segmentsNear(transit, report.x, report.y, ACTIVITY_MAP_RADIUS_M)
      .sort((p, q) => edges.band[p.e] - edges.band[q.e]);
    return collection(near.map(({ e }) => {
      const a = edges.from[e];
      const b = edges.to[e];
      return {
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[stops.lon[a], stops.lat[a]], [stops.lon[b], stops.lat[b]]] },
        properties: {
          trips_per_day: edges.trips[e], band: edges.band[e], n_routes: edges.nRoutes[e],
          routes: edges.routes[e].slice(0, 6),
        },
      };
    }));
  },

  async reach(store, report) {
    const polygon = reachPolygon(await store.transit(), report.commute.stop_index);
    if (polygon === null) return collection([]);
    return collection([{
      type: "Feature", geometry: polygon,
      properties: {
        minutes: report.commute.reach_minutes, n_stops: report.commute.n_stops_reachable,
        n_seed_stops: report.commute.n_seed_stops, band: report.commute.service_band.value,
      },
    }]);
  },

  async development(store, report) {
    const rows = await store.development();
    const near = [];
    for (const d of rows) {
      const dist = Math.hypot(d.x - report.x, d.y - report.y);
      if (dist <= DEVELOPMENT_RADIUS_M) near.push({ d, dist });
    }
    // determined first so the pipeline markers draw on top; the rows are
    // already sorted by cost, and Array.sort is stable
    near.sort((p, q) => (p.d.tier === "pipeline") - (q.d.tier === "pipeline"));
    return collection(near.map(({ d, dist }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [d.lon, d.lat] },
      properties: {
        status: d.status, tier: d.tier, cost: d.cost, dwellings: d.dwellings,
        address: d.address, lodged: d.lodged, distance_m: pyRound(dist),
      },
    })));
  },

  async prices(store, report) {
    const rows = await store.hexPrices();
    const features = [];
    for (const h of rows) {
      if (Math.hypot(h.x - report.x, h.y - report.y) > PRICE_RADIUS_M) continue;
      const ring = [
        [h.x - HEX_EDGE_M, h.y], [h.x - HEX_HALF_EDGE_M, h.y - HEX_HEIGHT_HALF_M],
        [h.x + HEX_HALF_EDGE_M, h.y - HEX_HEIGHT_HALF_M], [h.x + HEX_EDGE_M, h.y],
        [h.x + HEX_HALF_EDGE_M, h.y + HEX_HEIGHT_HALF_M], [h.x - HEX_HALF_EDGE_M, h.y + HEX_HEIGHT_HALF_M],
      ].map(([ex, ny]) => {
        const [lat, lon] = unproject(ex, ny);
        return [lon, lat];
      });
      ring.push(ring[0]);
      let change = null;
      if (h.fromPrice && h.median) {
        change = Math.round(((100 * (h.median - h.fromPrice)) / h.fromPrice) * 10) / 10;
      }
      features.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [ring] },
        properties: {
          hex_id: h.hex, median_price: h.median, n_sales: h.nSales, change_pct: change,
          from_year: h.fromYear, to_year: h.toYear, is_address_hex: h.hex === report.address.hex_id,
        },
      });
    }
    return collection(features);
  },
};

// ---------------------------------------------------------------- overview

const money = (value) => `$${Math.round(value).toLocaleString("en-US")}`;

function ranked(rows, valueFn, format) {
  return rows.slice(0, TOP_N).map((r, i) => ({ rank: i + 1, locality: r.locality, value: format(valueFn(r)) }));
}

/** The five start-page tiles and the five top-10 lists (web/stats.py overview). */
export async function overview(store) {
  const rows = await store.suburbStats();
  const byPrice = rows.filter((r) => r.priceRank !== null).sort((a, b) => a.priceRank - b.priceRank);
  const withActivity = rows.filter((r) => r.nSegments > 0).sort((a, b) => a.tripsPerDay - b.tripsPerDay);
  const bySchools = rows.filter((r) => r.nSchools > 0).sort((a, b) => b.nSchools - a.nSchools);
  const withDa = rows.filter((r) => r.nDa > 0);
  const mostDa = [...withDa].sort((a, b) => b.nDa - a.nDa);
  const fewestDa = [...withDa].sort((a, b) => a.nDa - b.nDa);
  const nRankedPrice = rows.length ? rows[0].nRankedPrice : 0;

  const tile = (list, label, value, context) => (list.length ? {
    locality: list[0].locality, metric_label: label, value: value(list[0]), context,
  } : null);

  return {
    most_expensive: tile(byPrice, "Median price", (r) => money(r.medianPrice), `rank 1 of ${nRankedPrice} ranked suburbs`),
    quietest: tile(withActivity, "Bus trips/day nearby", (r) => String(r.tripsPerDay),
      `within ${SUBURB_RADIUS_M} m of the suburb centre - a proxy, not a noise measurement`),
    most_schools: tile(bySchools, "Schools", (r) => String(r.nSchools), "the most of any suburb in this data"),
    most_applications: tile(mostDa, "Development applications", (r) => String(r.nDa), `of ${withDa.length} suburbs with at least one`),
    fewest_applications: tile(fewestDa, "Development applications", (r) => String(r.nDa), `of ${withDa.length} suburbs with at least one`),
    top_expensive: ranked(byPrice, (r) => r.medianPrice, money),
    top_quietest: ranked(withActivity, (r) => r.tripsPerDay, (v) => `${v}/day`),
    top_schools: ranked(bySchools, (r) => r.nSchools, String),
    top_applications: ranked(mostDa, (r) => r.nDa, String),
    bottom_applications: ranked(fewestDa, (r) => r.nDa, String),
    n_suburbs: rows.length,
  };
}
