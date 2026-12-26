/** Road surface elevations: start from the ground (or a bridge deck over water), then relax until
 * no edge is steeper than its class allows. Cuts and embankments are what real roads do too. */

import type { Terrain } from "../terrain";
import { CLASS_RANK, ROAD_SPECS } from "./classes";
import { heightAt, isWater, waterSurfaceAt } from "./field";
import { zFor, type RoadGraph, type RoadNode } from "./graph";
import type { RoadClass } from "./classes";
import { distToSegment } from "../geom";
import type { RoadCrossing } from "../special/rail";
import { M } from "../dmath";

/** Bridge deck clearance above the water surface, metres. */
export const BRIDGE_CLEARANCE_M = 8;

export function assignElevations(g: RoadGraph, t: Terrain): void {
  g.nodes.forEach((n, id) => {
    n.z = isWater(t, n.x, n.y) ? waterSurfaceAt(t, n.x, n.y) + BRIDGE_CLEARANCE_M : heightAt(t, n.x, n.y);
    n.overpass = undefined;
    n.zMinor = undefined;
    // Freeways cross other roads on bridges, not at grade (North American practice).
    // Ramps join the highway at grade (that is their purpose); any other road crosses it.
    const classes = new Set(g.adj[id].map((e) => g.edges[e].cls));
    // Two highways that cross are grade-separated too (one bridges the other).
    const highways = g.adj[id].filter((e) => g.edges[e].cls === "highway").length;
    if ((classes.has("highway") && [...classes].some((c) => c !== "highway" && c !== "ramp")) || highways === 4) {
      n.overpass = true;
      n.zMinor = n.z;
    }
  });
  relaxGrades(g);
}

function setZ(n: RoadNode, cls: RoadClass, v: number): void {
  if (n.overpass && cls !== "highway") n.zMinor = v;
  else n.z = v;
}

/** Sweeps in which higher-class roads hold their profile. After those everything may move, so that
 * a short street between two arterials at different heights still comes out within its limit. */
const HOLD_SWEEPS = 400;

/** Sweeps in which roads that cross are kept apart. The grade limits have the last word. */
const LEVEL_SWEEPS = 2000;

/** Height of the upper roadway over the lower one where two roads cross: 5 m of headroom (16.5 ft
 * over freeways) under a deck about 2 m deep. */
export const OVERPASS_M = 7;
/** Road over railway: 7 m (23 ft) of clearance above the rails, and a slimmer deck. */
export const OVER_RAIL_M = 8;
/** Railway over road: headroom for trucks under a ballasted deck. */
export const UNDER_RAIL_M = 6.5;
/** A road whose ground lies within this of the rails is graded to meet them at a level crossing. */
const LEVEL_CROSSING_M = 4;

/** Gives every crossing its real levels: highways climb over (or run above) the roads and tracks
 * they cross, and other roads meet the railway at its own height, or pass over or under it where
 * it runs in a cutting or on an embankment. Settles the kind of each railway crossing. */
export function separateLevels(g: RoadGraph, crossings: RoadCrossing[] = []): void {
  const over = g.nodes.filter((n, id) => n.overpass && g.adj[id].some((k) => g.edges[k].cls !== "highway"));
  const at: { a: RoadNode; b: RoadNode; cls: RoadClass; u: number; lo: number; hi: number }[] = [];
  for (const c of crossings) {
    let k = -1, bd = 1;
    for (const e of g.edgesNear(c.x - 1, c.y - 1, c.x + 1, c.y + 1)) {
      const A = g.nodes[g.edges[e].a], B = g.nodes[g.edges[e].b];
      const d = distToSegment([c.x, c.y], [A.x, A.y], [B.x, B.y]);
      if (d < bd) { bd = d; k = e; }
    }
    if (k < 0) continue;
    const { a, b, cls } = g.edges[k], A = g.nodes[a], B = g.nodes[b];
    const u = Math.min(1, M.hypot(c.x - A.x, c.y - A.y) / Math.max(1e-6, M.hypot(B.x - A.x, B.y - A.y)));
    const rise = zFor(A, cls) * (1 - u) + zFor(B, cls) * u - c.z;
    const limited = cls === "highway" || cls === "ramp";
    c.kind = c.apart ? (rise > 2 ? "overpass" : "underpass") : rise < -LEVEL_CROSSING_M ? "underpass" : limited || rise > LEVEL_CROSSING_M ? "overpass" : "level";
    at.push({ a: A, b: B, cls, u, lo: c.kind === "overpass" ? c.z + OVER_RAIL_M : c.kind === "level" ? c.z : -Infinity, hi: c.kind === "underpass" ? c.z - UNDER_RAIL_M : c.kind === "level" ? c.z : Infinity });
  }
  if (!over.length && !at.length) return;
  relaxGrades(g, 5000, () => {
    let worst = 0;
    for (const n of over) {
      const d = n.zMinor! + OVERPASS_M - n.z;
      if (d > 0) { n.z += d; worst = Math.max(worst, d); }
    }
    for (const c of at) {
      const za = zFor(c.a, c.cls), zb = zFor(c.b, c.cls), z = za * (1 - c.u) + zb * c.u;
      const d = z < c.lo ? c.lo - z : z > c.hi ? c.hi - z : 0;
      if (!d) continue;
      setZ(c.a, c.cls, za + d);
      setZ(c.b, c.cls, zb + d);
      worst = Math.max(worst, Math.abs(d));
    }
    return worst;
  });
}

/** How much steeper than usual the streets of a hill town may climb. */
const STEEP = 1.6;

/** Alternating projection onto each edge's grade constraint. Higher-class roads hold their
 * profile where they meet lower ones; equal classes meet halfway. Converges because a flat
 * profile satisfies every constraint. */
export function relaxGrades(g: RoadGraph, maxSweeps = 5000, levels: () => number = () => 0): number {
  // At an overpass the classes are decoupled, so no class holds another's profile there.
  const rank = g.nodes.map((node, n) => (node.overpass ? 0 : Math.max(0, ...g.adj[n].map((e) => CLASS_RANK[g.edges[e].cls]))));
  let worst = Infinity;
  const limit = (cls: RoadClass) => ROAD_SPECS[cls].maxGrade * (g.steep && cls !== "highway" && cls !== "ramp" ? STEEP : 1);
  for (let sweep = 0; sweep < maxSweeps && worst > 1e-6; sweep++) {
    worst = sweep < LEVEL_SWEEPS ? levels() : 0;
    for (const ed of g.edges) {
      const A = g.nodes[ed.a], B = g.nodes[ed.b];
      const lim = limit(ed.cls) * M.hypot(B.x - A.x, B.y - A.y);
      const za = zFor(A, ed.cls), zb = zFor(B, ed.cls);
      const diff = zb - za;
      const excess = Math.abs(diff) - lim;
      if (excess <= 0) continue;
      worst = Math.max(worst, excess);
      const s = Math.sign(diff);
      const own = sweep < HOLD_SWEEPS ? CLASS_RANK[ed.cls] : Infinity;
      const holdA = rank[ed.a] > own && rank[ed.b] <= own;
      const holdB = rank[ed.b] > own && rank[ed.a] <= own;
      if (holdA) setZ(B, ed.cls, zb - s * excess);
      else if (holdB) setZ(A, ed.cls, za + s * excess);
      else { setZ(A, ed.cls, za + (s * excess) / 2); setZ(B, ed.cls, zb - (s * excess) / 2); }
    }
  }
  return worst;
}
