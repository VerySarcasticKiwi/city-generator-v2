/** Widths of the lanes of a Mediterranean old town. From front to front the narrowest tenth of the streets
 * round the middle of eight real towns is 3 to 8 m wide (3 to 4 m in five of them), half of them are under
 * 5 to 14 m; a lane keeps its width from one end to the other. */

import { distToRing, type P2 } from "../geom";
import { insideOldTown, type OldTown } from "../oldtown";
import type { RoadGraph } from "../roads/graph";
import type { Rng } from "../rng";
import { M } from "../dmath";

/** Lanes this wide or less are paved from house to house, and no car gets through. */
const ON_FOOT_M = 4.6;

/** Gives the lanes inside the walls their widths, and the streets in the middle of the `villages`. */
export function narrowLanes(g: RoadGraph, walls: OldTown, villages: { x: number; y: number; radiusM: number }[], rng: Rng): void {
  const at = (v: number): P2 => [g.nodes[v].x, g.nodes[v].y];
  const inside = (k: number) => {
    const e = g.edges[k], a = at(e.a), b = at(e.b), m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // (Round the market square there is room.)
    return e.cls === "lane" && insideOldTown(walls, m[0], m[1]) && distToRing(m, walls.square) > 3;
  };
  const inVillage = (k: number) => {
    const e = g.edges[k], a = at(e.a), b = at(e.b), x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
    return e.cls === "local" && !e.bridge && villages.some((v) => M.hypot(v.x - x, v.y - y) < 0.72 * v.radiusM);
  };
  const free = new Set<number>(), rural = new Set<number>();
  g.edges.forEach((_, k) => { if (inside(k)) free.add(k); else if (inVillage(k)) { free.add(k); rural.add(k); } });
  const step = (k: number, from: number): { k: number; v: number } | null => {
    const e = g.edges[k], v = e.a === from ? e.b : e.a, a = at(from), b = at(v), l = M.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let best = 0.72, next = -1;
    for (const q of g.adj[v]) {
      if (q === k || !free.has(q) || rural.has(q) !== rural.has(k)) continue;
      const f = g.edges[q], c = at(f.a === v ? f.b : f.a), m = M.hypot(c[0] - b[0], c[1] - b[1]) || 1;
      const dot = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / l / m;
      if (dot > best) { best = dot; next = q; }
    }
    return next < 0 ? null : { k: next, v };
  };
  for (const k0 of [...free]) {
    if (!free.has(k0)) continue;
    const chain = [k0], ends: number[] = [];
    for (const start of [g.edges[k0].a, g.edges[k0].b]) {
      let k = k0, from = start;
      for (;;) {
        const n = step(k, from);
        if (!n || chain.includes(n.k)) { const e = g.edges[k]; ends.push(e.a === from ? e.b : e.a); break; }
        chain.push(n.k);
        k = n.k; from = n.v;
      }
    }
    let lengthM = 0;
    for (const k of chain) { free.delete(k); const e = g.edges[k], a = at(e.a), b = at(e.b); lengthM += M.hypot(b[0] - a[0], b[1] - a[1]); }
    const u = rng.next(), v = rng.next();
    // The ways from the gates to the square let a cart through; the rest came to be between the houses.
    const gate = ends.some((n) => g.adj[n].some((k) => g.edges[k].cls === "arterial")), square = ends.some((n) => distToRing(at(n), walls.square) < 3);
    const wide = rural.has(k0) ? 5.2 + 2.4 * u : gate && (square || lengthM > 160) ? 5.5 + 3.2 * u : u < 0.4 ? 3 + 1.1 * v : u < 0.8 ? 4 + 1.6 * v : 5.6 + 2.4 * v;
    for (const k of chain) {
      const e = g.edges[k];
      e.rowM = Math.round(10 * wide) / 10;
      if (wide <= ON_FOOT_M) e.variant = "ped";
    }
  }
}
