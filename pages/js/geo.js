// EPSG:4326 <-> EPSG:7856 (GDA2020 / MGA zone 56), the CRS every distance in
// the database is measured in. Kruger series for the transverse Mercator, good
// to well under a millimetre inside the zone, so distances here agree with
// PostGIS ST_Distance / ST_DWithin on the same points.

const A = 6378137.0;
const F = 1 / 298.257222101;
const K0 = 0.9996;
const LON0 = (153 * Math.PI) / 180;
const FALSE_E = 500000;
const FALSE_N = 10000000;

const N = F / (2 - F);
const N2 = N * N;
const N3 = N2 * N;
const BIG_A = (A / (1 + N)) * (1 + N2 / 4 + (N2 * N2) / 64);
const ALPHA = [
  N / 2 - (2 * N2) / 3 + (5 * N3) / 16,
  (13 * N2) / 48 - (3 * N3) / 5,
  (61 * N3) / 240,
];
const BETA = [
  N / 2 - (2 * N2) / 3 + (37 * N3) / 96,
  N2 / 48 + N3 / 15,
  (17 * N3) / 480,
];
const DELTA = [
  2 * N - (2 * N2) / 3 - 2 * N3,
  (7 * N2) / 3 - (8 * N3) / 5,
  (56 * N3) / 15,
];
const E_CONST = (2 * Math.sqrt(N)) / (1 + N);

/** lon/lat in degrees -> [easting, northing] in metres. */
export function project(lat, lon) {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180 - LON0;
  const sinPhi = Math.sin(phi);
  const t = Math.sinh(Math.atanh(sinPhi) - E_CONST * Math.atanh(E_CONST * sinPhi));
  const xiP = Math.atan2(t, Math.cos(lam));
  const etaP = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let xi = xiP;
  let eta = etaP;
  for (let j = 1; j <= 3; j++) {
    xi += ALPHA[j - 1] * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += ALPHA[j - 1] * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  return [FALSE_E + K0 * BIG_A * eta, FALSE_N + K0 * BIG_A * xi];
}

/** [easting, northing] in metres -> [lat, lon] in degrees. */
export function unproject(easting, northing) {
  const xi = (northing - FALSE_N) / (K0 * BIG_A);
  const eta = (easting - FALSE_E) / (K0 * BIG_A);
  let xiP = xi;
  let etaP = eta;
  for (let j = 1; j <= 3; j++) {
    xiP -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xiP) / Math.cosh(etaP));
  let phi = chi;
  for (let j = 1; j <= 3; j++) phi += DELTA[j - 1] * Math.sin(2 * j * chi);
  const lam = LON0 + Math.atan2(Math.sinh(etaP), Math.cos(xiP));
  return [(phi * 180) / Math.PI, (lam * 180) / Math.PI];
}

/** Distance from point p to the segment a-b (all [x, y] in metres). */
export function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
