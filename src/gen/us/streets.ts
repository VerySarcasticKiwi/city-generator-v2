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

/** Tightest of the long curves, m, and how far apart the land bends its streets one way and the other. */
const CURVE_R_M = 85, CURVES_M = 520;

/** Change of heading of a growing street over `stepM`, rad. It depends on the place alone, so streets
 * side by side bend together and keep their distance. */
export function winding(field: Noise2D, x: number, y: number, stepM: number): number {
  return (stepM * Math.max(-1, Math.min(1, 1.6 * field.noise(x / CURVES_M + 40, y / CURVES_M - 17)))) / CURVE_R_M;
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
