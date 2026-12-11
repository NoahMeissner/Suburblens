// The map screen: Leaflet plus five toggleable layers. Ported from
// web/static/map.js; layers are now built in the browser by engine.layers
// instead of fetched from /api/layers/<name>, and are still built lazily the
// first time they are switched on (the reach polygon and the development file
// are the expensive ones).
import { layers } from "./engine.js";

export function initMap(store, report) {
  const host = document.getElementById("map");
  const L = window.L;
  if (!host || !L) return;

  const address = host.dataset.address;
  const lat = parseFloat(host.dataset.lat);
  const lon = parseFloat(host.dataset.lon);

  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const COLOUR = {
    activity: token("--layer-noise"), commute: token("--layer-commute"),
    market: token("--layer-market"), marketDown: token("--layer-market-down"),
  };

  const map = L.map(host, { zoomControl: false, attributionControl: true }).setView([lat, lon], 15);

  // Keyless OSM tiles, desaturated in CSS (.basemap) so the data layers are
  // the only colour on the map. Leaflet itself is vendored; only tiles need
  // the network.
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors", className: "basemap", maxZoom: 19,
  }).addTo(map);
  L.control.zoom({ position: "topright" }).addTo(map);

  // the address is the only black mark on the map
  L.marker([lat, lon], {
    icon: L.divIcon({ className: "", html: '<div class="mark-address"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }),
    keyboard: false, title: address,
  }).addTo(map);

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const schoolsLayer = (data) => L.geoJSON(data, {
    pointToLayer: (f, latlng) => L.marker(latlng, {
      icon: L.divIcon({ className: "", html: `<div class="mark-school">${f.properties.rank}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
      title: f.properties.name,
    }),
    onEachFeature: (f, layer) => layer.bindPopup(
      `<strong>${f.properties.rank}. ${esc(f.properties.name)}</strong><br>${esc(f.properties.level || "")} · ${f.properties.distance_m} m`),
  });

  const activityLayer = (data) => L.geoJSON(data, {
    style: (f) => {
      const band = f.properties.band || 1;
      return { color: COLOUR.activity, weight: 1 + band * 1.2, opacity: 0.25 + band * 0.13 };
    },
    onEachFeature: (f, layer) => layer.bindPopup(
      `${f.properties.trips_per_day} bus trips/day<br>${f.properties.n_routes} route(s): ${(f.properties.routes || []).map(esc).join(", ")}`),
  });

  const reachLayer = (data) => L.geoJSON(data, {
    style: { color: COLOUR.commute, weight: 1.5, fillColor: COLOUR.commute, fillOpacity: 0.09 },
    onEachFeature: (f, layer) => layer.bindPopup(
      `Reachable by bus in ${f.properties.minutes} minutes<br>${f.properties.n_stops} stops, from ${f.properties.n_seed_stops} starting stops<br>${f.properties.band} timetable`),
  });

  // Square markers, sized on a square-root scale so a $200m tower reads bigger
  // than a $2m renovation without swallowing the block.
  const daSize = (cost, tier) => {
    const base = tier === "pipeline" ? 9 : 6;
    if (!cost || cost <= 0) return base;
    return Math.max(base, Math.min(tier === "pipeline" ? 26 : 16, base + Math.sqrt(cost / 1000000) * 3));
  };
  const money = (v) => (!v ? "cost not stated" : v >= 1000000 ? `$${(v / 1000000).toFixed(1)}m` : `$${v.toLocaleString()}`);

  const developmentLayer = (data) => L.geoJSON(data, {
    pointToLayer: (f, latlng) => {
      const p = f.properties;
      const size = daSize(p.cost, p.tier);
      return L.marker(latlng, {
        icon: L.divIcon({
          className: "",
          html: `<div class="mark-da${p.tier === "pipeline" ? '"' : ' mark-da-determined"'} style="width:${size}px;height:${size}px"></div>`,
          iconSize: [size, size], iconAnchor: [size / 2, size / 2],
        }),
        title: p.address || p.status,
      });
    },
    onEachFeature: (f, layer) => {
      const p = f.properties;
      layer.bindPopup(
        `<strong>${esc(p.address || "Development application")}</strong><br>${esc(p.status)} · ${money(p.cost)}`
        + (p.dwellings ? `<br>${p.dwellings} new dwellings` : "")
        + (p.lodged ? `<br>lodged ${esc(p.lodged)}` : "")
        + `<br>${p.distance_m} m away`
        + (p.tier === "determined" ? "<br><em>Determined — approved, not necessarily built: the source has no completion date.</em>" : ""));
    },
  });

  const pricesLayer = (data) => L.geoJSON(data, {
    style: (f) => {
      const change = f.properties.change_pct;
      const up = change === null || change >= 0;
      return {
        color: up ? COLOUR.market : COLOUR.marketDown,
        weight: f.properties.is_address_hex ? 1.6 : 0.5,
        fillColor: up ? COLOUR.market : COLOUR.marketDown,
        fillOpacity: change === null ? 0.12 : Math.min(0.55, 0.12 + Math.abs(change) / 120),
      };
    },
    onEachFeature: (f, layer) => {
      const p = f.properties;
      layer.bindPopup(
        `Median $${(p.median_price || 0).toLocaleString()}<br>${p.n_sales} sales`
        + (p.change_pct === null ? "" : `<br>${p.change_pct > 0 ? "+" : ""}${p.change_pct}% since ${p.from_year}`));
    },
  });

  const BUILDERS = {
    schools: schoolsLayer, activity: activityLayer, reach: reachLayer,
    prices: pricesLayer, development: developmentLayer,
  };
  const groups = {};

  async function show(name, button) {
    if (groups[name]) { groups[name].addTo(map); return; }
    button.disabled = true;
    try {
      const data = await layers[name](store, report);
      // switched off again while it was loading? then leave it off
      groups[name] = BUILDERS[name](data);
      if (button.getAttribute("aria-pressed") === "true") groups[name].addTo(map);
    } catch (error) {
      console.error(error);
      button.setAttribute("aria-pressed", "false");
    } finally {
      button.disabled = false;
    }
  }

  document.querySelectorAll(".layer").forEach((row) => {
    const name = row.dataset.layer;
    const button = row.querySelector("button");
    if (!BUILDERS[name]) return;
    if (button.getAttribute("aria-pressed") === "true") show(name, button);
    button.addEventListener("click", () => {
      const on = button.getAttribute("aria-pressed") === "true";
      button.setAttribute("aria-pressed", on ? "false" : "true");
      if (on) { if (groups[name]) map.removeLayer(groups[name]); } else show(name, button);
    });
  });
}
