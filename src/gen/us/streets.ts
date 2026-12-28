/** American suburban streets: they run in long curves, and where a street turns a corner without
 * meeting another it goes round it in a bend rather than at an angle.
 *
 * In 14 real towns only 12 to 38% of all the turning along residential streets is at sharp corners. */

import { ZONE, type Zoning } from "../zoning";
import type { Terrain } from "../terrain";
import { cellIndex } from "../roads/field";
import { RoadGraph, type Pt } from "../roads/graph";
import type { Noise2D } from "../noise";
import { spotHash } from "./downtown";
import { M } from "../dmath";

/** How far the land turns its streets at most, rad, and how far apart, m, it bends them one way and the other. */
const BEND_RAD = 0.5, CURVES_M = 520;

/** How far the streets round a place are turned from the lie of the land's main roads, radians: a grid
 * bent by gentle curves, so streets side by side bend together and run back into line farther on. */
export function winding(field: Noise2D, x: number, y: number): number {
  return BEND_RAD * field.noise(x / CURVES_M + 40, y / CURVES_M - 17);
}

/** Radius of a bend at the corner of a residential street, m. */
const CORNER_R_M = 48;
/** Share of the corners that are not rounded. */
const SQUARE_CORNERS = 0.22;
/** Corners in these districts stay as the grid made them. */
const SQUARE = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.industrial]);

/** The same streets with their corners rounded. `free` tells whether a street may run from a to b. */
export function roundCorners(g: RoadGraph, t: Terrain, z: Zoning, free: (a: Pt, b: Pt) => boolean): RoadGraph {
  const out = new RoadGraph();
  if (g.euro) out.euro = g.euro;
  if (g.steep) out.steep = g.steep;
  const arcs = new Map<number, Pt[]>(), ends1 = g.nodes.filter((_, i) => g.degree(i) === 1);
  g.nodes.forEach((n, i) => {
    if (g.degree(i) !== 2) return;
    const [e, f] = g.adj[i].map((k) => g.edges[k]);
    if (e.cls !== "local" || f.cls !== "local" || e.bridge || f.bridge) return;
    const p = g.nodes[e.a === i ? e.b : e.a], q = g.nodes[f.a === i ? f.b : f.a];
    const lp = M.hypot(p.x - n.x, p.y - n.y), lq = M.hypot(q.x - n.x, q.y - n.y);
    const ux = (p.x - n.x) / lp, uy = (p.y - n.y) / lp, vx = (q.x - n.x) / lq, vy = (q.y - n.y) / lq;
    const turn = Math.PI - M.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy);
    if (turn < 0.09 || turn > 2.4 || (turn > 0.7 && SQUARE.has(z.zone[cellIndex(t, n.x, n.y)]))) return;
    // Some were surveyed square, and still are.
    if (turn > 0.7 && spotHash(n.x, n.y, 1, 5) < SQUARE_CORNERS) return;
    const cut = Math.min(0.46 * lp, 0.46 * lq, (turn > 0.7 ? CORNER_R_M : 200) * M.tan(turn / 2));
    if (cut < 3) return;
    const a = { x: n.x + ux * cut, y: n.y + uy * cut }, b = { x: n.x + vx * cut, y: n.y + vy * cut };
    const m = Math.max(1, Math.min(8, Math.ceil(turn / 0.2))), arc: Pt[] = [];
    for (let k = 0; k <= m; k++) {
      const s = k / m, w0 = (1 - s) * (1 - s), w1 = 2 * s * (1 - s), w2 = s * s;
      arc.push({ x: w0 * a.x + w1 * n.x + w2 * b.x, y: w0 * a.y + w1 * n.y + w2 * b.y });
    }
    for (let k = 1; k < arc.length; k++) if (!free(arc[k - 1], arc[k])) return;
    // A cul-de-sac that ends by the corner would end just short of the bend.
    if (ends1.some((p) => Math.abs(p.x - n.x) < 60 && Math.abs(p.y - n.y) < 60 && arc.some((q) => M.hypot(p.x - q.x, p.y - q.y) < 32))) return;
    // Nothing else may stand in the corner that is cut off.
    const mid = arc[m >> 1], reach = M.hypot(mid.x - n.x, mid.y - n.y) + 14;
    if (turn > 0.7 && g.edgesNear(n.x - reach, n.y - reach, n.x + reach, n.y + reach).some((k) => {
      const o = g.edges[k];
      if (o === e || o === f) return false;
      const A = g.nodes[o.a], B = g.nodes[o.b], len2 = (B.x - A.x) * (B.x - A.x) + (B.y - A.y) * (B.y - A.y) || 1;
      const s = Math.max(0, Math.min(1, ((mid.x - A.x) * (B.x - A.x) + (mid.y - A.y) * (B.y - A.y)) / len2));
      return M.hypot(A.x + (B.x - A.x) * s - mid.x, A.y + (B.y - A.y) * s - mid.y) < 26;
    })) return;
    arcs.set(i, arc);
  });
  /** New node for the end at `i` of an edge that comes from `from`. */
  const ids = new Map<number, number>(), ends = new Map<number, [number, number]>();
  g.nodes.forEach((n, i) => {
    const arc = arcs.get(i);
    if (!arc) { ids.set(i, out.addNode(n)); return; }
    const at = arc.map((p) => out.addNode(p));
    ends.set(i, [at[0], at[at.length - 1]]);
    for (let k = 1; k < at.length; k++) out.addEdge(at[k - 1], at[k], "local", false);
  });
  g.edges.forEach((e, k) => {
    const end = (i: number) => ids.get(i) ?? ends.get(i)![g.adj[i][0] === k ? 0 : 1];
    const id = out.addEdge(end(e.a), end(e.b), e.cls, e.bridge);
    out.edges[id] = { ...e, a: out.edges[id].a, b: out.edges[id].b };
  });
  return out;
}

/* ---------------- Wide and narrow main roads, and collectors ---------------- */

/** Share of the streets, by length, that are main roads or collectors (24 to 44% in real towns). */
const MAIN_SHARE = 0.31;
/** Shortest street that collects the traffic of a neighbourhood, m. */
const COLLECTOR_MIN_M = 420;

/** Gives every main road its lanes and picks the collectors among the residential streets. A big
 * town's busiest roads have five lanes; others have three, and the quiet ones, like all those of a
 * small town, two. `busy` tells how busy the land round a place is, 0 to 1. */
export function rankStreets(g: RoadGraph, population: number, centre: Pt, busy: (x: number, y: number) => number): void {
  const len = (k: number) => M.hypot(g.nodes[g.edges[k].a].x - g.nodes[g.edges[k].b].x, g.nodes[g.edges[k].a].y - g.nodes[g.edges[k].b].y);
  // Main roads from one crossing with another to the next.
  const arms = g.nodes.map((_, n) => g.adj[n].filter((k) => g.edges[k].cls === "arterial").length);
  const seen = new Set<number>(), roads: { edges: number[]; m: number; score: number }[] = [];
  g.edges.forEach((e, k) => {
    if (e.cls !== "arterial" || seen.has(k)) return;
    const run = [k];
    seen.add(k);
    for (const from of [e.a, e.b]) for (let at = from, came = k; arms[at] === 2; ) {
      const next = g.adj[at].find((q) => q !== came && g.edges[q].cls === "arterial");
      if (next === undefined || seen.has(next)) break;
      seen.add(next);
      run.push(next);
      at = g.edges[next].a === at ? g.edges[next].b : g.edges[next].a;
      came = next;
    }
    let m = 0, score = 0;
    for (const q of run) {
      const a = g.nodes[g.edges[q].a], b = g.nodes[g.edges[q].b], x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, l = len(q);
      m += l;
      score += l * (busy(x, y) + 0.9 * M.exp(-M.hypot(x - centre.x, y - centre.y) / 1800));
    }
    roads.push({ edges: run, m, score: score / Math.max(1, m) });
  });
  const total = roads.reduce((s, r) => s + r.m, 0);
  const five = Math.max(0, Math.min(0.5, (population - 12_000) / 120_000 + (population > 20_000 ? 0.12 : 0))), three = population < 5_000 ? 0.15 : 0.4;
  let upTo = 0;
  for (const r of [...roads].sort((a, b) => b.score - a.score || a.edges[0] - b.edges[0])) {
    const at = (upTo + r.m / 2) / Math.max(1, total);
    for (const k of r.edges) { if (at < five) delete g.edges[k].variant; else g.edges[k].variant = at < five + three ? "three" : "two"; }
    upTo += r.m;
  }

  // Collectors: the longest streets that run on nearly straight from corner to corner.
  const taken = new Set<number>(), streets: { edges: number[]; m: number; ends: number }[] = [];
  const onward = (n: number, k: number): number | undefined => {
    const from = g.nodes[g.edges[k].a === n ? g.edges[k].b : g.edges[k].a], c = g.nodes[n];
    let best: number | undefined, most = 0.8;
    for (const q of g.adj[n]) {
      if (q === k || g.edges[q].cls !== "local" || taken.has(q)) continue;
      const to = g.nodes[g.edges[q].a === n ? g.edges[q].b : g.edges[q].a];
      const cos = ((c.x - from.x) * (to.x - c.x) + (c.y - from.y) * (to.y - c.y)) / ((M.hypot(c.x - from.x, c.y - from.y) * M.hypot(to.x - c.x, to.y - c.y)) || 1);
      if (cos > most) { most = cos; best = q; }
    }
    return best;
  };
  let local = 0;
  g.edges.forEach((e, k) => {
    if (e.cls !== "local") return;
    local += len(k);
    if (e.variant === "collector") delete e.variant;
    if (taken.has(k)) return;
    taken.add(k);
    const run = [k];
    let ends = 0;
    for (const from of [e.a, e.b]) {
      let at = from;
      for (let came = k; arms[at] === 0; ) {
        const next = onward(at, came);
        if (next === undefined) break;
        taken.add(next);
        run.push(next);
        at = g.edges[next].a === at ? g.edges[next].b : g.edges[next].a;
        came = next;
      }
      if (arms[at]) ends++;
    }
    streets.push({ edges: run, m: run.reduce((s, q) => s + len(q), 0), ends });
  });
  let left = MAIN_SHARE * (total + local) - total;
  for (const s of streets.filter((q) => q.m >= COLLECTOR_MIN_M && q.ends).sort((a, b) => b.ends * b.m - a.ends * a.m || a.edges[0] - b.edges[0])) {
    if (left <= 0) break;
    for (const k of s.edges) g.edges[k].variant = "collector";
    left -= s.m;
  }
}
