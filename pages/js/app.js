// One script for every page: the page's <body data-page="..."> picks the screen.
// All data comes from ../csv via engine.js - there is no server and no database.
import { Store, getReport, overview } from "./engine.js";
import { initMap } from "./map.js";
import { wireCompare, wirePrint, wireSearch } from "./ui.js";
import * as views from "./views.js";

const root = document.getElementById("root");
const params = new URLSearchParams(location.search);

const store = new Store(async (path) => {
  const response = await fetch(new URL(path, document.baseURI));
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`);
  return response.text();
});

const show = (html, title) => {
  root.innerHTML = html;
  if (title) document.title = `${title} · ${views.PRODUCT_NAME}`;
};

const PAGES = {
  async index() {
    show(views.loadingScreen());
    const data = await overview(store);
    show(views.startScreen(data, params.get("address") ?? ""), "Enter an address in Sydney");
    wireSearch(store);
    // the address file is the big one: fetch it while the visitor reads the page
    (window.requestIdleCallback ?? setTimeout)(() => store.addresses());
  },

  async rankings() {
    show(views.loadingScreen());
    show(views.rankingsScreen(await overview(store)), "Top 10 Sydney suburbs");
  },

  async report() {
    const query = (params.get("address") ?? "").trim();
    if (!query) { location.replace("index.html"); return; }
    show(views.loadingScreen("Loading the data for this address…"));
    const report = await getReport(store, query, params.get("at"));
    if (!report) { show(views.notFoundScreen(query), "Address not found"); return; }
    show(views.reportScreen(report), report.address.address_text);
    wireSearch(store);
    wireCompare();
    wirePrint();
  },

  async map() {
    const query = (params.get("address") ?? "").trim();
    if (!query) { location.replace("index.html"); return; }
    show(views.loadingScreen("Loading the data for this address…"));
    const report = await getReport(store, query, params.get("at"));
    if (!report) { show(views.notFoundScreen(query), "Address not found"); return; }
    show(views.mapScreen(report), `Map · ${report.address.address_text}`);
    initMap(store, report);
  },

  async compare() {
    const queryA = (params.get("a") ?? "").trim();
    const queryB = (params.get("b") ?? "").trim();
    if (!queryA) { location.replace("index.html"); return; }
    show(views.loadingScreen("Loading the data for these addresses…"));
    const at = params.get("at");
    const reportA = await getReport(store, queryA, at);
    if (!reportA) { show(views.notFoundScreen(queryA), "Address not found"); return; }
    const reportB = queryB ? await getReport(store, queryB, at) : null;
    show(views.compareScreen(reportA, reportB, queryB), "Compare");
    wireSearch(store);
    wireCompare();
  },
};

const page = PAGES[document.body.dataset.page];
if (page) {
  page().catch((error) => {
    console.error(error);
    show(views.errorScreen(error.message));
  });
}
