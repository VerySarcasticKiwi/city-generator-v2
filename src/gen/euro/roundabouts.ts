/** Roundabouts: where main roads meet, where motorway slip roads end, and small ones on residential
 * crossroads. A roundabout is a mark on a junction of the street network; the streets still meet at
 * its middle in the graph, and are drawn (and the land round it is cut) as a circle. */

import type { EuroParams } from "../../params";
import type { Transport } from "../special/transport";
import type { Terrain } from "../terrain";
import { distToSegment } from "../geom";
import { pointInRing } from "../buildings";
import { nearOldTown, type OldTown } from "../oldtown";
import type { Rng } from "../rng";
import { isWater } from "../roads/field";
import type { RoadGraph } from "../roads/graph";
import { M } from "../dmath";

export interface Roundabout {
  node: number;
  x: number;
  y: number;
  /** Outer edge of the carriageway, m. */
  r: number;
  /** Radius of the island, m. */
  island: number;
}

const SIZE = { main: { r: 20, island: 11 }, small: { r: 13.5, island: 6 } } as const;
/** Footway and verge round the carriageway, m. */
export const ROUNDABOUT_VERGE_M = 5;
/** Least angle between two arms. */
const ARM_RAD = (38 * Math.PI) / 180;

export function siteRoundabouts(g: RoadGraph, t: Terrain, transport: Transport, ot: OldTown, euro: EuroParams, avoid: { x: number; y: number; r: number }[], rng: Rng): Roundabout[] {
  if (euro.roundabouts <= 0) return [];
  const crossings = transport.rail?.crossings ?? [];
  const cand: { n: number; main: boolean; score: number }[] = [];
  g.nodes.forEach((q, n) => {
    const adj = g.adj[n];
    if (adj.length < 3 || adj.length > 5) return;
    const u = rng.next();
    const cls = adj.map((k) => g.edges[k].cls);
    if (cls.includes("highway") || cls.includes("lane") || adj.some((k) => g.edges[k].bridge)) return;
    const arterial = cls.filter((c) => c === "arterial").length, ramps = cls.filter((c) => c === "ramp").length;
    const main = arterial >= 2 && (arterial >= 3 || ramps > 0 || adj.length >= 4);
    // Small ones only on residential crossroads away from the main roads.
    if (!main && !(arterial === 0 && adj.length === 4)) return;
    const s = main ? SIZE.main : SIZE.small;
    const angles = adj.map((k) => { const e = g.edges[k], o = g.nodes[e.a === n ? e.b : e.a]; return M.atan2(o.y - q.y, o.x - q.x); }).sort((a, b) => a - b);
    if (angles.some((a, i) => (i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI) - a < ARM_RAD)) return;
    if (nearOldTown(ot, q.x, q.y, -6) || (!main && nearOldTown(ot, q.x, q.y, 40))) return;
    const R = s.r + ROUNDABOUT_VERGE_M;
    // Room for it: no other junction on it, dry, and clear of the railway.
    if (!armsRun(g, n, R + (main ? 22 : 12))) return;
    for (let a = 0; a < 12; a++) if (isWater(t, q.x + (R + 6) * M.cos((a * Math.PI) / 6), q.y + (R + 6) * M.sin((a * Math.PI) / 6))) return;
    if (crossings.some((c) => M.hypot(c.x - q.x, c.y - q.y) < R + 25)) return;
    if (avoid.some((c) => M.hypot(c.x - q.x, c.y - q.y) < R + c.r)) return;
    if (transport.reserved.some((r) => pointInRing([q.x, q.y], r) || r.some((p, i) => distToSegment([q.x, q.y], p, r[(i + 1) % r.length]) < R + 1))) return;
    // Nothing but its own arms passes through it.
    const own = new Set(adj);
    for (const k of g.edgesNear(q.x - R - 14, q.y - R - 14, q.x + R + 14, q.y + R + 14)) {
      if (own.has(k)) continue;
      const A = g.nodes[g.edges[k].a], B = g.nodes[g.edges[k].b];
      const clear = g.edges[k].cls === "arterial" ? 14 : 8;
      if (distToSegment([q.x, q.y], [A.x, A.y], [B.x, B.y]) < s.r + clear && !linked(g, n, k, R + 22)) return;
    }
    cand.push({ n, main, score: (main ? 1 : 0) + (ramps ? 1 : 0) + 0.5 * u });
  });
  cand.sort((a, b) => b.score - a.score || a.n - b.n);
  const out: Roundabout[] = [];
  // Of the main junctions the share the slider asks; small ones are rarer.
  const quota = { main: Math.round(cand.filter((c) => c.main).length * euro.roundabouts), small: Math.round(cand.filter((c) => !c.main).length * euro.roundabouts * 0.2) };
  for (const c of cand) {
    const kind = c.main ? "main" : "small";
    if (quota[kind] <= 0) continue;
    const q = g.nodes[c.n];
    if (out.some((o) => M.hypot(o.x - q.x, o.y - q.y) < (c.main ? 110 : 320))) continue;
    out.push({ node: c.n, x: q.x, y: q.y, ...SIZE[kind] });
    quota[kind]--;
  }
  return out;
}

/** Every arm runs at least `m` before the next junction or dead end. */
function armsRun(g: RoadGraph, n: number, m: number): boolean {
  const P = g.nodes[n];
  return g.adj[n].every((k0) => {
    let k = k0, v = n;
    for (let guard = 0; guard < 50; guard++) {
      const e = g.edges[k];
      v = e.a === v ? e.b : e.a;
      const q = g.nodes[v];
      if (M.hypot(q.x - P.x, q.y - P.y) >= m) return true;
      if (g.adj[v].length !== 2) return false;
      k = g.adj[v][0] === k ? g.adj[v][1] : g.adj[v][0];
    }
    return true;
  });
}

/** Whether edge k is a further piece of one of n's own arms, within `m`. */
function linked(g: RoadGraph, n: number, k: number, m: number): boolean {
  const P = g.nodes[n];
  return g.adj[n].some((k0) => {
    let e0 = k0, v = n;
    for (let guard = 0; guard < 50; guard++) {
      if (e0 === k) return true;
      const e = g.edges[e0];
      v = e.a === v ? e.b : e.a;
      if (M.hypot(g.nodes[v].x - P.x, g.nodes[v].y - P.y) >= m || g.adj[v].length !== 2) return false;
      e0 = g.adj[v][0] === e0 ? g.adj[v][1] : g.adj[v][0];
    }
    return false;
  });
}
