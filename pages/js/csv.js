// Minimal RFC 4180 reader. Returns the data rows (header dropped) as arrays of
// strings; the loaders in engine.js pick the columns they need by position.
export function parseCsv(text) {
  const rows = [];
  const n = text.length;
  let i = 0;
  let first = true;
  while (i < n) {
    const row = [];
    for (;;) {
      if (text.charCodeAt(i) === 34) {
        let j = i + 1;
        let out = "";
        for (;;) {
          const k = text.indexOf('"', j);
          if (k < 0) { out += text.slice(j); i = n; break; }
          out += text.slice(j, k);
          if (text.charCodeAt(k + 1) === 34) { out += '"'; j = k + 2; }
          else { i = k + 1; break; }
        }
        row.push(out);
      } else {
        let j = i;
        while (j < n) {
          const c = text.charCodeAt(j);
          if (c === 44 || c === 10 || c === 13) break;
          j++;
        }
        row.push(text.slice(i, j));
        i = j;
      }
      if (text.charCodeAt(i) === 44) { i++; continue; }
      if (text.charCodeAt(i) === 13) i++;
      if (text.charCodeAt(i) === 10) i++;
      break;
    }
    if (first) { first = false; continue; }
    rows.push(row);
  }
  return rows;
}
