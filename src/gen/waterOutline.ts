/** Water as polygons, traced from the terrain's water cells: the outline of every lake, river
 * and sea area along cell edges, smoothed into natural curves, with islands as holes. Used to keep lots off the
 * water and by the vector exports. */

import type { Terrain } from "./terrain";
import { WATER } from "./terrain";
import { pointInRing } from "./buildings";
import type { P2, Ring } from "./geom";
import { M } from "./dmath";

export interface WaterPolygon {
  kind: "sea" | "lake" | "river";
  /** Outer ring then holes, counter-clockwise outer, world metres. */
  rings: Ring[];
}

const KIND: Record<number, WaterPolygon["kind"]> = { [WATER.sea]: "sea", [WATER.lake]: "lake", [WATER.river]: "river" };

/** Traces the boundary of each water kind. Rings follow cell edges, then are smoothed (see
 * `smooth`), keeping corners on the map edge and where two kinds of water meet. */
export function waterPolygons(t: Terrain, maxW = t.cols * t.cellM, maxH = t.rows * t.cellM): WaterPolygon[] {
  const { cols, rows, cellM } = t;
  const out: WaterPolygon[] = [];
  /** True if a cell touching grid corner (i, j) is water of a different kind. */
  const other = (i: number, j: number, kind: number) => {
    for (const [a, b] of [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]) {
      if (a < 0 || b < 0 || a >= cols || b >= rows) continue;
      const w = t.water[b * cols + a];
      if (w !== WATER.land && w !== kind) return true;
    }
    return false;
  };
  for (const kind of [WATER.sea, WATER.lake, WATER.river]) {
    const is = (i: number, j: number) => i >= 0 && j >= 0 && i < cols && j < rows && t.water[j * cols + i] === kind;
    // Directed boundary edges with water on the left, keyed by start corner.
    const next = new Map<number, number[]>();
    const key = (i: number, j: number) => j * (cols + 1) + i;
    const addEdge = (a: number, b: number) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
    let any = false;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      if (!is(i, j)) continue;
      any = true;
      if (!is(i, j - 1)) addEdge(key(i, j), key(i + 1, j)); // bottom, heading east
      if (!is(i + 1, j)) addEdge(key(i + 1, j), key(i + 1, j + 1)); // right, heading north
      if (!is(i, j + 1)) addEdge(key(i + 1, j + 1), key(i, j + 1)); // top, heading west
      if (!is(i - 1, j)) addEdge(key(i, j + 1), key(i, j)); // left, heading south
    }
    if (!any) continue;
    const loops: Ring[] = [];
    for (const [start] of next) {
      while ((next.get(start)?.length ?? 0) > 0) {
        const ring: P2[] = [];
        const fixed: boolean[] = [];
        let cur = start, guard = 0;
        do {
          const list = next.get(cur)!;
          const nx = list.pop()!;
          if (!list.length) next.delete(cur);
          const i = cur % (cols + 1), j = Math.floor(cur / (cols + 1));
          ring.push([Math.min(maxW, i * cellM), Math.min(maxH, j * cellM)]);
          // Corners on the map edge, or where this water meets another kind (a river entering a
          // lake or the sea), stay put so neighbouring outlines still meet without a gap.
          fixed.push(i === 0 || j === 0 || i >= cols || j >= rows || other(i, j, kind));
          cur = nx;
        } while (cur !== start && next.has(cur) && ++guard < 4_000_000);
        if (ring.length >= 4) loops.push(smooth(ring, fixed, cellM));
      }
    }
    // Counter-clockwise loops are water outlines; clockwise ones are islands inside them.
    const outers = loops.filter((r) => area(r) > 0), holes = loops.filter((r) => area(r) < 0);
    const polys = outers.map((r) => ({ kind: KIND[kind], rings: [r] as Ring[] }));
    for (const h of holes) {
      const host = polys.find((p) => pointInRing(h[0], p.rings[0]));
      if (host) host.rings.push(h);
    }
    out.push(...polys.filter((p) => Math.abs(area(p.rings[0])) >= cellM * cellM * 2));
  }
  return out;
}

function area(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[i][1] - r[j][1]);
  return a / 2;
}

/** Rounds the cell staircase into a natural shoreline: Taubin smoothing (alternate shrink and
 * inflate steps, so the water keeps its size) over the staircase corners, Douglas–Peucker to
 * drop the points it no longer needs, then a round of Chaikin corner cutting. Fixed corners
 * are kept exactly. */
function smooth(r: Ring, fixed: boolean[], cellM: number): Ring {
  const n = r.length;
  let xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  for (let it = 0; it < 20; it++) {
    for (const f of [0.5, -0.53]) {
      const nx = xs.slice(), ny = ys.slice();
      for (let k = 0; k < n; k++) {
        if (fixed[k]) continue;
        const a = (k + n - 1) % n, b = (k + 1) % n;
        nx[k] = xs[k] + f * ((xs[a] + xs[b]) / 2 - xs[k]);
        ny[k] = ys[k] + f * ((ys[a] + ys[b]) / 2 - ys[k]);
      }
      xs = nx;
      ys = ny;
    }
  }
  const soft: Ring = xs.map((x, k) => [x, ys[k]]);
  const keep = simplify(soft, fixed, cellM * 0.1);
  const pts = soft.filter((_, k) => keep[k]);
  const fix = fixed.filter((_, k) => keep[k]);
  if (pts.length < 3) return pts;
  const out: P2[] = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], b = pts[(k + 1) % pts.length];
    if (fix[k]) out.push(a);
    out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
  }
  return out;
}

/** Douglas–Peucker on a closed ring; returns which points to keep. Fixed points are always kept. */
function simplify(r: Ring, fixed: boolean[], tol: number): Uint8Array {
  const keep = new Uint8Array(r.length);
  for (let k = 0; k < r.length; k++) if (fixed[k]) keep[k] = 1;
  if (r.length < 8) return keep.fill(1);
  // Split at the two farthest-apart points so the closed ring becomes two open chains.
  let far = 0, fd = -1;
  for (let k = 1; k < r.length; k++) { const d = M.hypot(r[k][0] - r[0][0], r[k][1] - r[0][1]); if (d > fd) { fd = d; far = k; } }
  keep[0] = keep[far] = 1;
  const stack: [number, number][] = [[0, far], [far, r.length]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = r[a], B = r[b % r.length];
    let best = -1, bd = tol;
    for (let k = a + 1; k < b; k++) {
      const P = r[k];
      const dx = B[0] - A[0], dy = B[1] - A[1];
      const l = M.hypot(dx, dy) || 1;
      const d = Math.abs((P[0] - A[0]) * dy - (P[1] - A[1]) * dx) / l;
      if (d > bd) { bd = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return keep;
}
