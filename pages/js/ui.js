// Behaviour shared by the screens: address autocomplete, the compare popover,
// and the one-A4-page print fit. Ported from web/static/{suggest,compare,print}.js;
// the only change is that suggestions come from the in-browser engine rather
// than /api/suggest.
import { suggest } from "./engine.js";

const DEBOUNCE_MS = 120;

function wireAutocomplete(input, list, store) {
  let timer = null;
  let rows = [];
  let active = -1;
  let latest = 0;

  const close = () => {
    list.classList.remove("open");
    list.innerHTML = "";
    input.setAttribute("aria-expanded", "false");
    rows = [];
    active = -1;
  };

  const choose = (row) => {
    input.value = row.address_text;
    close();
    input.form.submit();
  };

  const highlight = (next) => {
    const buttons = list.querySelectorAll("button");
    if (!buttons.length) return;
    active = (next + buttons.length) % buttons.length;
    buttons.forEach((b, i) => b.setAttribute("aria-selected", i === active ? "true" : "false"));
  };

  const render = (items) => {
    rows = items;
    list.innerHTML = "";
    if (!items.length) { close(); return; }
    items.forEach((row) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      const primary = document.createElement("span");
      primary.className = "primary";
      primary.textContent = row.primary;
      const secondary = document.createElement("span");
      secondary.className = "secondary";
      secondary.textContent = row.secondary;
      button.append(primary, secondary);
      if (row.precision === "street") {
        const tag = document.createElement("span");
        tag.className = "precision";
        tag.textContent = "street";
        button.append(tag);
      }
      button.addEventListener("click", () => choose(row));
      list.append(button);
    });
    list.classList.add("open");
    input.setAttribute("aria-expanded", "true");
  };

  const search = async () => {
    const query = input.value.trim();
    if (query.length < 3) { close(); return; }
    const ticket = ++latest;
    try {
      const items = await suggest(store, query);
      if (ticket === latest) render(items);
    } catch {
      close();
    }
  };

  // the address file is the big one: start fetching it as soon as the box is used
  input.addEventListener("focus", () => { store.addresses(); }, { once: true });
  input.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(search, DEBOUNCE_MS);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") { event.preventDefault(); highlight(active + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); highlight(active - 1); }
    else if (event.key === "Escape") close();
    else if (event.key === "Enter" && active >= 0 && rows[active]) {
      event.preventDefault();
      choose(rows[active]);
    }
  });
  document.addEventListener("click", (event) => {
    if (!list.contains(event.target) && event.target !== input) close();
  });
}

export function wireSearch(store) {
  document.querySelectorAll('input[role="combobox"]').forEach((input) => {
    const list = document.getElementById(input.getAttribute("aria-controls"));
    if (list) wireAutocomplete(input, list, store);
  });
}

export function wireCompare() {
  const trigger = document.querySelector(".compare-trigger > button");
  const popover = document.getElementById("compare-popover");
  if (!trigger || !popover) return;
  const open = () => { popover.hidden = false; trigger.setAttribute("aria-expanded", "true"); };
  const close = () => { popover.hidden = true; trigger.setAttribute("aria-expanded", "false"); };
  trigger.addEventListener("click", () => (popover.hidden ? open() : close()));
  document.addEventListener("click", (event) => {
    if (!popover.hidden && !popover.contains(event.target) && event.target !== trigger) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !popover.hidden) close();
  });
}

/** Guarantees the report prints as exactly one A4 page: measures just before
 *  printing and, only if needed, scales the sheet down (never below 0.82). */
export function wirePrint() {
  const MM_TO_PX = 96 / 25.4;
  const MIN_SCALE = 0.82;
  const page = document.querySelector(".page");
  if (!page) return;
  const available = (297 - 2 * 12) * MM_TO_PX; // must match @page in app.css
  const fit = () => {
    page.style.zoom = "";
    const actual = page.scrollHeight;
    if (actual <= available) return;
    page.style.zoom = String(Math.max(MIN_SCALE, available / actual));
  };
  const reset = () => { page.style.zoom = ""; };
  window.addEventListener("beforeprint", fit);
  window.addEventListener("afterprint", reset);
  if (window.matchMedia) {
    const query = window.matchMedia("print");
    if (query.addEventListener) query.addEventListener("change", (e) => (e.matches ? fit() : reset()));
  }
}
