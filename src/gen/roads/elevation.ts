/** Road surface elevations: start from the ground (or a bridge deck over water), then relax until
 * no edge is steeper than its class allows. Cuts and embankments are what real roads do too. */

import type { Terrain } from "../terrain";
import { CLASS_RANK, ROAD_SPECS } from "./classes";
import { heightAt, isWater, waterSurfaceAt } from "./field";
import { zFor, type RoadGraph, type RoadNode } from "./graph";
import type { RoadClass } from "./classes";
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

/** Alternating projection onto each edge's grade constraint. Higher-class roads hold their
 * profile where they meet lower ones; equal classes meet halfway. Converges because a flat
 * profile satisfies every constraint. */
export function relaxGrades(g: RoadGraph, maxSweeps = 5000): number {
  // At an overpass the classes are decoupled, so no class holds another's profile there.
  const rank = g.nodes.map((node, n) => (node.overpass ? 0 : Math.max(0, ...g.adj[n].map((e) => CLASS_RANK[g.edges[e].cls]))));
  let worst = Infinity;
  for (let sweep = 0; sweep < maxSweeps && worst > 1e-6; sweep++) {
    worst = 0;
    for (const ed of g.edges) {
      const A = g.nodes[ed.a], B = g.nodes[ed.b];
      const lim = ROAD_SPECS[ed.cls].maxGrade * M.hypot(B.x - A.x, B.y - A.y);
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
