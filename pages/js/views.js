// HTML for every screen - a straight port of web/templates/*.html and
// _components/parts.html, so the static site and the Flask site read the same.
import {
  BAND_CHOICES, SCHOOL_LIST_LIMIT, SEED_RADIUS_M, WALK_MINUTES, pyRound,
} from "./engine.js";

export const PRODUCT_NAME = "Suburblens";
export const DATA_SOURCES =
  "NSW Planning Portal · Valuer General property sales · "
  + "NSW DoE school locations · TfNSW bus GTFS · NSW rental bond board";

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);
const enc = encodeURIComponent;
const int = (n) => Math.trunc(n);
const group = (n) => Math.round(n).toLocaleString("en-US");

/** Python's str.title(): every run of letters gets a capital first letter. */
export const title = (text) => String(text ?? "").replace(/[A-Za-z]+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];
const formatDate = (d) => `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

export const reportUrl = (address, at) => `report.html?address=${enc(address)}&at=${at}`;
export const mapUrl = (address, at) => `map.html?address=${enc(address)}&at=${at}`;

// ---------------------------------------------------------------- components

export const logo = (href = "index.html") =>
  `<a class="logo" href="${href}"><span class="logo-dot"></span>${PRODUCT_NAME}</a>`;

const pinIcon = () => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
     stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z"></path>
  <circle cx="12" cy="9" r="2.5"></circle>
</svg>`;

const HIDDEN_LABEL = 'style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)"';

export function addressSearch(query = "", autofocus = false) {
  return `<form class="search-form" action="report.html" method="get" role="search"
      style="width:100%" autocomplete="off">
  <div class="search">
    <div class="search-row">
      ${pinIcon()}
      <label class="visually-hidden" for="address" ${HIDDEN_LABEL}>Address</label>
      <input id="address" name="address" type="text" value="${esc(query)}"
             placeholder="Start typing a Sydney street or address"
             autocomplete="street-address" role="combobox" aria-expanded="false"
             aria-controls="suggestions" aria-autocomplete="list" ${autofocus ? "autofocus" : ""}>
      <button type="submit">Get report</button>
    </div>
    <div class="suggestions" id="suggestions" role="listbox" aria-label="Address suggestions"></div>
  </div>
</form>`;
}

const viewSwitch = (active, address, band) => `<nav class="view-switch" aria-label="View">
  <a href="${reportUrl(address, band)}" ${active === "report" ? 'aria-current="page"' : ""}>Report</a>
  <a href="${mapUrl(address, band)}" ${active === "map" ? 'aria-current="page"' : ""}>Map</a>
</nav>`;

const bandPicker = (serviceBand, address, view) => `<form class="band-picker" method="get" action="${view}.html">
  <input type="hidden" name="address" value="${esc(address)}">
  <label class="label" for="at">Service band</label>
  <select id="at" name="at" onchange="this.form.submit()">
    ${BAND_CHOICES.map(([value, text]) => `<option value="${value}" ${value === serviceBand.value ? "selected" : ""}>${text}</option>`).join("")}
  </select>
  <noscript><button type="submit" class="btn btn-secondary">Apply</button></noscript>
</form>`;

export function compareTrigger(report, queryB = "") {
  return `<div class="compare-trigger">
  <button type="button" class="btn btn-secondary" aria-expanded="false"
          aria-controls="compare-popover">Compare</button>
  <form class="compare-popover" id="compare-popover" method="get" action="compare.html"
        autocomplete="off" hidden>
    <input type="hidden" name="a" value="${esc(report.address.address_text)}">
    <input type="hidden" name="at" value="${report.commute.service_band.value}">
    <label class="visually-hidden" for="compare-b" ${HIDDEN_LABEL}>Second address</label>
    <div class="search-row">
      ${pinIcon()}
      <input id="compare-b" name="b" type="text" value="${esc(queryB)}"
             placeholder="Second address to compare" autocomplete="street-address"
             role="combobox" aria-expanded="false" aria-controls="compare-suggestions"
             aria-autocomplete="list">
      <button type="submit" class="btn btn-primary">Compare</button>
    </div>
    <div class="suggestions" id="compare-suggestions" role="listbox"
         aria-label="Address suggestions"></div>
  </form>
</div>`;
}

export function appHeader(report, view) {
  const text = report.address.address_text;
  const band = report.commute.service_band;
  return `<header class="app-header no-print">
  <div class="app-header-inner">
    ${logo()}
    <a class="address-pill" href="index.html?address=${enc(text)}">
      <span>${esc(text)}</span>
      <span class="change">Change</span>
    </a>
    ${bandPicker(band, text, view)}
    ${viewSwitch(view, text, band.value)}
    ${view === "report" ? compareTrigger(report) : ""}
    <button type="button" class="btn btn-primary" onclick="window.print()">Download PDF</button>
  </div>
</header>`;
}

const eyebrow = (number, name, dotClass) =>
  `<span class="eyebrow"><span class="dot ${dotClass}"></span>${number} ${name}</span>`;

export const keyFigure = (figure) => `<div class="key-figure">
  <span class="figure-value">${esc(figure.value)}</span>
  <span class="label">${esc(figure.label)}</span>
</div>`;

export function sectionSchools(report) {
  const schools = report.schools;
  const head = eyebrow("01", "Schools", "dot-schools");
  if (!schools.length) {
    return `<section class="section">
  ${head}
  <h2>No school within walking distance</h2>
  <span class="note">Nothing in the school dataset falls inside the
    search radius of this address.</span>
</section>`;
  }
  const rows = schools.slice(0, SCHOOL_LIST_LIMIT).map((s) => `
      <li class="row">
        <span class="rank">${s.rank}</span>
        <span class="grow">${esc(s.name)}${s.level ? ` · ${esc(s.level)}` : ""}</span>
        <span class="row-value">${s.distance_m} m</span>
      </li>`).join("");
  const more = schools.length > SCHOOL_LIST_LIMIT
    ? `<span class="note">${schools.length - SCHOOL_LIST_LIMIT} more within
      walking distance; all are shown on the map.</span>` : "";
  return `<section class="section">
  ${head}
  <h2>${schools.length}
    school${schools.length !== 1 ? "s" : ""} within a
    ${WALK_MINUTES}-minute walk</h2>
  <ol class="rows" style="list-style:none">${rows}
  </ol>
  ${more}
</section>`;
}

export function sectionActivity(report) {
  const a = report.activity;
  return `<section class="section">
  ${eyebrow("02", "Street activity", "dot-activity")}
  <h2>${esc(a.label)} — ${a.trips_per_day}
    scheduled bus trips a day nearby</h2>
  <div class="scale">
    <div class="scale-track">
      <span class="scale-marker" style="left:${a.scale_position}%"></span>
    </div>
    <div class="scale-ends"><span>Quiet</span><span>Busy</span></div>
  </div>
  <div class="rows">
    <div class="row">
      <span class="grow">Bus trips per day</span>
      <span class="row-value">${a.trips_per_day}</span>
    </div>
    <div class="row">
      <span class="grow">Nearest bus segment</span>
      <span class="row-value">
        ${a.busiest_segment_m !== null ? a.busiest_segment_m : "—"} m</span>
    </div>
  </div>
  <span class="note">A proxy for how busy the street is, not a noise
    measurement. No noise data exists for this project.</span>
</section>`;
}

export function sectionCommute(report) {
  const c = report.commute;
  let headline;
  if (c.minutes_to_central !== null) headline = `${int(c.minutes_to_central)} minutes to the city centre`;
  else if (c.stop) headline = "Central Station is not reachable by bus from here";
  else headline = "No bus stop within walking distance";
  return `<section class="section">
  ${eyebrow("03", "Commute", "dot-commute")}
  <h2>${headline}</h2>
  <div class="rows">
    <div class="row">
      <span class="grow">Central Station</span>
      <span class="qualifier">by bus, ${c.service_band.label}</span>
      <span class="row-value pad">
        ${c.minutes_to_central !== null ? `${int(c.minutes_to_central)} min` : "—"}</span>
    </div>
    <div class="row">
      <span class="grow">Reachable area</span>
      <span class="qualifier">${c.n_stops_reachable} stops</span>
      <span class="row-value pad">${c.reach_minutes} min</span>
    </div>
    <div class="row">
      <span class="grow">Measured from</span>
      <span class="qualifier">${c.n_routes_available} routes</span>
      <span class="row-value pad">${c.n_seed_stops} stops</span>
    </div>
  </div>
  <span class="note">
    Every stop within ${SEED_RADIUS_M} m is a starting point, not just the nearest
    (${c.stop ? `${esc(c.stop.stop_name)},
    ${int(c.stop.distance_m)} m` : "none"}).
    Scheduled buses in the ${c.service_band.label} timetable; walking and
    riding only, no waiting. The area is on the interactive map.</span>
</section>`;
}

function sparkline(series, label) {
  if (series.length <= 1) return '<span class="note">Not enough sales for a trend.</span>';
  const values = series.map((p) => p[1]);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi > lo ? hi - lo : 1;
  const points = series.map(([, value], i) =>
    `${(Math.round(((i * 200) / (series.length - 1)) * 10) / 10)},${Math.round((38 - ((value - lo) / span) * 32) * 10) / 10}`).join(" ");
  return `<svg viewBox="0 0 200 44" width="100%" height="40" role="img"
       aria-label="${esc(label)}" preserveAspectRatio="none">
    <polyline fill="none" stroke="var(--layer-market)" stroke-width="1.5"
              stroke-linejoin="round" vector-effect="non-scaling-stroke"
              points="${points}"></polyline>
  </svg>`;
}

const rankRow = (label, rank) => `<div class="row">
  <span class="grow">${label}${rank.context ? `<br><span class="note">${esc(rank.context)}</span>` : ""}</span>
  <span class="row-value">${esc(rank.summary)}</span>
</div>`;

const millions = (value) => (value ? `$${int(pyRound(value / 1000000))}m` : "—");

export function sectionMarket(report) {
  const m = report.market;
  const inv = report.investment;
  const r = report.rankings;
  let headline;
  if (m.change.pct !== null) {
    headline = `Prices have
      ${m.change.pct >= 0 ? "risen" : "fallen"}
      ${int(pyRound(Math.abs(m.change.pct)))}% since
      ${m.change.from_year}`;
  } else if (m.median_price) headline = `Median price ${group(m.median_price)}`;
  else if (m.n_sales > 0) headline = "Too few sales nearby to show a price";
  else headline = "No sales recorded nearby";

  const rankRows = r ? `<div class="rows">
    ${rankRow("Suburb by median price", r.price)}
    ${rankRow("Suburb by price per m²", r.price_per_m2)}
    ${r.growth.known ? rankRow("Suburb by 5-year growth", r.growth) : ""}
    ${r.rent_house.known ? rankRow("LGA by median rent", r.rent_house) : ""}
  </div>` : "";

  return `<section class="section">
  ${eyebrow("04", "Market", "dot-market")}
  <h2>${headline}</h2>
  <div class="market-grid">
    <div class="market-cell">
      <div class="head">
        <span>Median price</span>
        <span class="row-value">
          ${m.median_price ? `$${group(m.median_price)}` : "—"}</span>
      </div>
      ${sparkline(m.price_series, "Median sale price by year")}
    </div>
    <div class="market-cell">
      <div class="head">
        <span>Median rent, house</span>
        <span class="row-value">
          ${m.rent.house ? `$${int(pyRound(m.rent.house))}/wk` : "n/a"}</span>
      </div>
      <div class="head">
        <span>Median rent, unit</span>
        <span class="row-value">
          ${m.rent.flat ? `$${int(pyRound(m.rent.flat))}/wk` : "n/a"}</span>
      </div>
      <div class="head">
        <span>Price per m²</span>
        <span class="row-value">
          ${m.price_per_m2 ? `$${group(m.price_per_m2)}` : "—"}</span>
      </div>
    </div>
  </div>
  ${rankRows}

  <div class="rows">
    <div class="row">
      <span class="grow">Development pipeline</span>
      <span class="qualifier">${inv.pipeline_n} applications</span>
      <span class="row-value pad">
        ${millions(inv.pipeline_value)}</span>
    </div>
    <div class="row">
      <span class="grow">Already determined</span>
      <span class="qualifier">${inv.determined_n} applications</span>
      <span class="row-value pad">
        ${millions(inv.determined_value)}</span>
    </div>
  </div>
  <span class="note">${m.n_sales} standard sales within about
    900 m${m.rent.lga_name ? `; rent is the
    ${esc(m.rent.lga_name)} median` : ""}.
    ${inv.pipeline_dwellings ? `Pipeline adds
    ${inv.pipeline_dwellings} dwellings — approved work is
    already counted in prices, the pipeline is not.` : ""}</span>
</section>`;
}

const sections = (report) =>
  sectionSchools(report) + sectionActivity(report) + sectionCommute(report) + sectionMarket(report);

export const layerToggle = (key, name, dotClass, summary, on = false) => `<div class="layer" data-layer="${key}">
  <button type="button" aria-pressed="${on ? "true" : "false"}">
    <span class="dot ${dotClass}"></span>
    <span style="flex:1">${name}</span>
    <span class="track"><span class="knob"></span></span>
  </button>
  <p class="summary">${summary}</p>
</div>`;

export function statCard(cardTitle, h) {
  const body = h ? `
  <span class="stat-suburb">${esc(title(h.locality))}</span>
  <span class="stat-metric">${esc(h.metric_label)}</span>
  <span class="stat-value mono">${esc(h.value)}</span>
  <span class="stat-detail">${esc(h.context)}</span>`
    : '<span class="stat-detail">Not enough data to show this yet.</span>';
  return `<div class="stat-card">
  <span class="stat-title">${cardTitle}</span>${body}
</div>`;
}

function rankingSection(number, name, dotClass, rows, note) {
  const list = rows.length ? `<ol class="rows" style="list-style:none">${rows.map((item) => `
    <li class="row">
      <span class="rank">${item.rank}</span>
      <span class="grow">${esc(title(item.locality))}</span>
      <span class="row-value pad">${esc(item.value)}</span>
    </li>`).join("")}
  </ol>` : '<span class="note">Not enough data to show this yet.</span>';
  return `<section class="section">
  ${eyebrow(number, name, dotClass)}
  ${list}
  <span class="note">${note}</span>
</section>`;
}

// ---------------------------------------------------------------- screens

export function startScreen(overview, query) {
  return `<div class="start">
  <header>
    ${logo()}
    <a href="report.html?address=59%20ENMORE%20ROAD%20NEWTOWN%202042"
       style="font-size:14px;color:var(--color-ink-2);text-decoration:none">Sample report</a>
  </header>

  <main>
    <div class="start-inner">
      <div style="display:flex;flex-direction:column;align-items:center;gap:14px">
        <h1>Enter an address in Sydney</h1>
        <p class="subline">Get a report on schools, street activity, commute and prices.</p>
      </div>

      ${addressSearch(query, true)}

      <div class="topics">
        <span class="topic"><span class="dot dot-schools"></span>Schools</span>
        <span class="topic"><span class="dot dot-activity"></span>Street activity</span>
        <span class="topic"><span class="dot dot-commute"></span>Commute</span>
        <span class="topic"><span class="dot dot-market"></span>Prices &amp; rent</span>
      </div>
    </div>

    <section class="start-stats">
      <h2>Sydney, by the numbers</h2>
      <div class="stat-grid">
        ${statCard("Most expensive suburb", overview.most_expensive)}
        ${statCard("Quietest suburb", overview.quietest)}
        ${statCard("Most schools", overview.most_schools)}
        ${statCard("Most development applications", overview.most_applications)}
        ${statCard("Fewest development applications", overview.fewest_applications)}
      </div>
      <a class="link" href="rankings.html">See the top 10 in every category →</a>
    </section>
  </main>

  <footer class="site-footer">
    <span>Data: ${DATA_SOURCES}</span>
  </footer>
</div>`;
}

export function reportScreen(report) {
  return `<div class="viewer">
  ${appHeader(report, "report")}

  <main>
    <div class="page-caption no-print">
      <span>${esc(report.file_name)}</span>
      <span>A4 · 1 page</span>
    </div>

    <article class="page">
      <div class="page-head">
        <span class="brand"><span class="logo-dot"></span>${PRODUCT_NAME}</span>
        <span class="meta">Address report · ${formatDate(report.generated_on)}</span>
      </div>

      <section style="display:flex;flex-direction:column;gap:10px">
        <h1>${esc(report.address.address_text)}</h1>
        <p class="summary">${esc(report.summary)}</p>
      </section>

      <section class="key-figures">
        ${report.key_figures.map(keyFigure).join("")}
      </section>

      <div class="sections">
        ${sections(report)}
      </div>

      <div class="page-foot">
        <span>Data: ${DATA_SOURCES}</span>
        <span>${report.address.coordinates_label}</span>
        <span>Page 1 / 1</span>
      </div>
    </article>

    <ul class="caveats no-print">
      ${report.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}
    </ul>
  </main>
</div>`;
}

export function mapScreen(report) {
  const n = report.schools.length;
  const c = report.commute;
  const schoolsSummary = n
    ? `${n} school${n !== 1 ? "s" : ""} within walking distance. Numbers match the report.`
    : "No schools within walking distance.";
  const reachSummary = c.n_seed_stops
    ? `In the ${c.service_band.label} timetable: ${c.n_stops_reachable} stops, starting from ${c.n_seed_stops} stops within walking distance (${c.n_routes_available} routes).`
      + (c.minutes_to_central !== null ? ` Central: ${int(c.minutes_to_central)} min.` : "")
    : "No bus stop within walking distance.";
  const a = report.address;
  return `<div class="app">
  ${appHeader(report, "map")}

  <div class="app-body">
    <aside class="sidebar">
      <div style="display:flex;flex-direction:column;gap:4px">
        <span class="label">Layers</span>
        <span class="label">Turn findings on and off.</span>
      </div>

      <div class="layer-list">
        ${layerToggle("schools", "Schools", "dot-schools", schoolsSummary, true)}
        ${layerToggle("activity", "Street activity", "dot-activity",
          "Darker: more scheduled bus trips. A proxy for how busy a street is, not noise.")}
        ${layerToggle("reach", `${c.reach_minutes}-minute reach`, "dot-commute", esc(reachSummary), true)}
        ${layerToggle("prices", "Prices by area", "dot-market",
          "Dark: prices rose over five years. Light: they fell. 300 m hexagons.")}
        ${layerToggle("development", "Development", "dot-development",
          "Solid squares: applications still in the pipeline, sized by cost. Faint squares: already determined and over $1m — approved, not necessarily built. Everything within 1 km.")}
      </div>

      <a class="link" style="margin-top:auto"
         href="${reportUrl(a.address_text, c.service_band.value)}">Back to full report</a>
    </aside>

    <div id="map"
         data-address="${esc(a.address_text)}"
         data-lat="${a.latitude}"
         data-lon="${a.longitude}"
         data-band="${c.service_band.value}">
      <div class="map-legend">
        <span><strong>${esc(a.address_text)}</strong></span>
        <span class="mono">${a.coordinates_label}</span>
        ${a.is_exact ? "" : `<span>Street centre, ±${int(pyRound(a.accuracy_m))} m</span>`}
      </div>
    </div>
  </div>
</div>`;
}

export function compareScreen(a, b, queryB) {
  const column = (report) => `
        <div class="key-figures">${report.key_figures.map(keyFigure).join("")}</div>
        ${sections(report)}`;
  const second = b
    ? column(b)
    : `<div class="compare-empty">
            <p class="note">${queryB ? `No match for "${esc(queryB)}". Try again.` : "Pick a second address to compare."}</p>
            ${compareTrigger(a, queryB)}
          </div>`;
  return `<div class="viewer">
  <header class="app-header no-print">
    <div class="app-header-inner">
      ${logo()}
      <a class="address-pill" href="${reportUrl(a.address.address_text, a.commute.service_band.value)}">
        <span>${esc(a.address.address_text)}</span>
        <span class="change">Report</span>
      </a>
      <a class="address-pill"
         href="${b ? reportUrl(b.address.address_text, b.commute.service_band.value) : "#"}">
        <span>${esc(b ? b.address.address_text : (queryB || "Add a second address"))}</span>
        <span class="change">${b ? "Report" : "Add"}</span>
      </a>
      <span class="mono band-caption">${a.commute.service_band.label}</span>
    </div>
  </header>

  <main>
    <div class="compare-grid">
      <section class="compare-column">
        <h2 class="compare-column-head">${esc(a.address.address_text)}</h2>
        ${column(a)}
      </section>

      <section class="compare-column">
        <h2 class="compare-column-head">
          ${esc(b ? b.address.address_text : "Second address")}</h2>
        ${second}
      </section>
    </div>
  </main>
</div>`;
}

export function rankingsScreen(overview) {
  return `<div class="viewer">
  <header class="app-header no-print">
    <div class="app-header-inner">
      ${logo()}
      <a class="link" style="margin-left:auto" href="index.html">Back to start</a>
    </div>
  </header>

  <main class="rankings-main">
    <h1 class="rankings-title">Sydney, top 10</h1>
    <p class="note">${overview.n_suburbs} suburbs with a geocoded street
      compared. Every list below is a suburb-level figure, not an
      address-level one - read the note under each list for exactly what it
      measures and where it stops.</p>

    <div class="sections rankings-sections">
      ${rankingSection("01", "Most expensive suburbs", "dot-market", overview.top_expensive,
        "Median sale price, among the suburbs with enough sales to rank.")}
      ${rankingSection("02", "Quietest suburbs", "dot-activity", overview.top_quietest,
        "Fewest scheduled bus trips within 800 m of the suburb centre - the same street-activity proxy the address report uses, not a noise measurement. Suburbs with no bus segment nearby are left out, since that is a data gap, not a quiet suburb.")}
      ${rankingSection("03", "Most schools", "dot-schools", overview.top_schools,
        "Schools recorded against the suburb name in the NSW DoE dataset.")}
      ${rankingSection("04", "Most development applications", "dot-development", overview.top_applications,
        "Development applications recorded against the suburb name.")}
      ${rankingSection("05", "Fewest development applications", "dot-development", overview.bottom_applications,
        "Among suburbs with at least one application - a suburb with none on record is left out, since zero usually means no data reached that name, not zero development.")}
    </div>
  </main>
</div>`;
}

export function notFoundScreen(query) {
  return `<div class="start">
  <header>${logo()}</header>
  <main>
    <div class="notice">
      <h1 style="font:var(--text-h2);font-family:var(--font-sans)">No match for that address</h1>
      <p style="color:var(--color-ink-2)">
        Nothing in the data resolves “${esc(query)}”. Addresses come from
        development applications and street records for Greater Sydney, so a
        very new street — or one that has never had an application — may not be
        listed. Try just the street and suburb.
      </p>
      <div><a class="btn btn-secondary" href="index.html">Try another address</a></div>
    </div>
  </main>
</div>`;
}

export const loadingScreen = (text = "Loading data…") => `<div class="start">
  <header>${logo()}</header>
  <main><div class="notice"><p style="color:var(--color-ink-2)" role="status">${esc(text)}</p></div></main>
</div>`;

export const errorScreen = (message) => `<div class="start">
  <header>${logo()}</header>
  <main><div class="notice">
    <h1 style="font:var(--text-h2);font-family:var(--font-sans)">Something went wrong</h1>
    <p style="color:var(--color-ink-2)">${esc(message)}</p>
    <div><a class="btn btn-secondary" href="index.html">Back to start</a></div>
  </div></main>
</div>`;
