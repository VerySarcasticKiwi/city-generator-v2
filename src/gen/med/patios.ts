/**
 * Yards of Mediterranean old towns. The plots there filled up over the centuries: what stays open behind
 * a house is a patio of a few paces each way, and round it stand back houses, kitchens and stores.
 * Measured in Girona, Almería, Perpignan, Lecce, Trapani, Zadar, Chania and Kalamata, the densest 500 m
 * of the old town are built over by 32 to 72%, about 59% in the middle.
 */
import { pointInRing } from "../buildings";
import type { P2, Ring } from "../geom";
import type { Parcel } from "../parcels";

/** Share of a plot its patio takes, and the least and most it takes, m². */
const PATIO_SHARE = 0.12, PATIO_M2: [number, number] = [16, 48];
/** Least width and ground of a building in the yard, how long one gets, m, and how many a yard takes. */
const LEAST_M = 3.2, LEAST_M2 = 13, LONGEST_M = 13, MOST = 5;
/** How deep a house on the street is, m. */
const HOUSE_M = 13;

interface Room { s: number; t: number; w: number; h: number }

/** The largest rectangle of free cells of 1 m, no side longer than `most`. */
function largest(free: Uint8Array, cols: number, rows: number, most: number): Room | null {
  let best: Room | null = null, area = 0;
  const up = new Int32Array(cols);
  for (let j = 0; j < rows; j++) for (let i = cols - 1; i >= 0; i--) {
    up[i] = free[j * cols + i] ? up[i] + 1 : 0;
    // (Columns to the right of i are up to date; walk along them as far as the rectangle can go.)
    let h = Math.min(up[i], most);
    for (let k = i; k < cols && k - i < most && h > 0; k++) {
      h = Math.min(h, up[k]);
      const w = k - i + 1;
      if (w * h > area && Math.min(w, h) >= Math.floor(LEAST_M)) { area = w * h; best = { s: i, t: j - h + 1, w, h }; }
    }
  }
  return best;
}

/** Buildings for the open ground of a plot, `front` being a point on its street and the direction of it.
 * `there` are the houses that already stand on it. The first one faces the street if nothing does yet. */
export function fillYard(lot: Parcel, front: [P2, P2], there: Ring[], side: boolean): Ring[] {
  const [a, u] = front, n: P2 = [-u[1], u[0]];
  const ss = lot.outer.map((p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]), ts = lot.outer.map((p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]);
  const s0 = Math.min(...ss), t0 = Math.min(...ts), cols = Math.floor(Math.max(...ss) - s0), rows = Math.floor(Math.max(...ts) - t0);
  if (cols < 3 || rows < 3 || cols > 90 || rows > 90) return [];
  const at = (s: number, t: number): P2 => [a[0] + u[0] * (s0 + s) + n[0] * (t0 + t), a[1] + u[1] * (s0 + s) + n[1] * (t0 + t)];
  const out: Ring[] = [];
  const open = (s: number, t: number) => { const p = at(s, t); return pointInRing(p, lot.outer) && !lot.holes.some((h) => pointInRing(p, h)) && !there.some((r) => pointInRing(p, r)) && !out.some((r) => pointInRing(p, r)); };
  const nodes = new Uint8Array((cols + 1) * (rows + 1)), free = new Uint8Array(cols * rows);
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) nodes[j * (cols + 1) + i] = open(i, j) ? 1 : 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * (cols + 1) + i;
    free[j * cols + i] = nodes[k] && nodes[k + 1] && nodes[k + cols + 1] && nodes[k + cols + 2] && open(i + 0.5, j + 0.5) ? 1 : 0;
  }
  const fill = (r: Room) => { for (let j = r.t; j < r.t + r.h; j++) for (let i = r.s; i < r.s + r.w; i++) free[j * cols + i] = 0; };
  let patio: Room | null = null;
  const inPatio = (s: number, t: number) => !!patio && s > patio.s && s < patio.s + patio.w && t > patio.t && t < patio.t + patio.h;
  /** Builds on the room, out to the walls beside it. */
  const build = (r: Room) => {
    let [x0, y0, x1, y1] = [r.s, r.t, r.s + r.w, r.t + r.h];
    const clear = (p: P2, q: P2) => { const steps = Math.ceil(Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1])); for (let k = 0; k <= steps; k++) { const s = p[0] + ((q[0] - p[0]) * k) / steps, t = p[1] + ((q[1] - p[1]) * k) / steps; if (!open(s, t) || inPatio(s, t)) return false; } return true; };
    for (let k = 0; k < 9 && clear([x0 - 0.15, y0], [x0 - 0.15, y1]); k++) x0 -= 0.1;
    for (let k = 0; k < 9 && clear([x1 + 0.15, y0], [x1 + 0.15, y1]); k++) x1 += 0.1;
    for (let k = 0; k < 9 && clear([x0, y0 - 0.15], [x1, y0 - 0.15]); k++) y0 -= 0.1;
    for (let k = 0; k < 9 && clear([x0, y1 + 0.15], [x1, y1 + 0.15]); k++) y1 += 0.1;
    fill(r);
    // (What it took of the cells beside it is gone too.)
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) if (i + 0.95 > x0 && i + 0.05 < x1 && j + 0.95 > y0 && j + 0.05 < y1) free[j * cols + i] = 0;
    if (Math.min(x1 - x0, y1 - y0) >= LEAST_M && (x1 - x0) * (y1 - y0) >= LEAST_M2) out.push([at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]);
  };
  if (!there.length) {
    const street = free.map((v, k) => (v && Math.floor(k / cols) < HOUSE_M ? 1 : 0)), house = largest(street, cols, rows, HOUSE_M);
    if (!house || house.w * house.h < 38) return [];
    build(house);
  }
  const yard = largest(free, cols, rows, LONGEST_M);
  if (!yard) return out;
  // The patio lies behind the house, against one side of the plot.
  const m2 = Math.max(PATIO_M2[0], Math.min(PATIO_M2[1], PATIO_SHARE * lot.areaM2)), w = Math.min(yard.w, Math.max(4, Math.round(Math.sqrt(m2)))), h = Math.min(yard.h, Math.max(4, Math.round(m2 / w)));
  patio = { s: side ? yard.s : yard.s + yard.w - w, t: yard.t, w, h };
  fill(patio);
  for (let k = 0; k < MOST; k++) {
    const room = largest(free, cols, rows, LONGEST_M);
    if (!room) break;
    build(room);
  }
  return out;
}
