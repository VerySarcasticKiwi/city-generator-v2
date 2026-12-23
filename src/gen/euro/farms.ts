/** Farmsteads on the main roads through open country: a yard with the house by the road and barns
 * round the back. */

import { distToSegment, ringArea, type P2, type Ring } from "../geom";
import type { Block } from "../blocks";
import type { Parcel } from "../parcels";
import { ROAD_SPECS } from "../roads/classes";
import type { RoadGraph } from "../roads/graph";
import type { Rng } from "../rng";
import { ZONE } from "../zoning";
import { M } from "../dmath";

/** Yard: length along the road and depth, m. */
const YARD_W_M = 58, YARD_D_M = 64;
/** Farms at least this far apart, m. */
const APART_M = 420;

export function siteFarms(g: RoadGraph, bounds: { widthM: number; heightM: number }, open: (x: number, y: number) => boolean, blocks: Block[], rng: Rng): { block: Block; parcel: Parcel }[] {
  const out: { block: Block; parcel: Parcel }[] = [], at: P2[] = [];
  g.edges.forEach((e, k) => {
    const u = rng.next(), side = rng.next() < 0.5 ? 1 : -1, s0 = rng.next();
    if (e.cls !== "arterial" || e.bridge || u > 0.5) return;
    const a = g.nodes[e.a], b = g.nodes[e.b], l = M.hypot(b.x - a.x, b.y - a.y);
    if (l < YARD_W_M) return;
    const t: P2 = [(b.x - a.x) / l, (b.y - a.y) / l], n: P2 = [-t[1] * side, t[0] * side];
    const s = s0 * (l - YARD_W_M), off = ROAD_SPECS.arterial.rightOfWayM / 2;
    const p = (x: number, y: number): P2 => [a.x + t[0] * (s + x) + n[0] * (off + y), a.y + t[1] * (s + x) + n[1] * (off + y)];
    const mid = p(YARD_W_M / 2, YARD_D_M / 2);
    if (at.some((q) => M.hypot(q[0] - mid[0], q[1] - mid[1]) < APART_M)) return;
    for (let x = -10; x <= YARD_W_M + 10; x += 13) for (let y = 3; y <= YARD_D_M + 10; y += 10) {
      const q = p(x, y);
      if (q[0] < 5 || q[1] < 5 || q[0] > bounds.widthM - 5 || q[1] > bounds.heightM - 5 || !open(q[0], q[1])) return;
      for (const m of g.edgesNear(q[0] - 40, q[1] - 40, q[0] + 40, q[1] + 40)) {
        const f = g.edges[m];
        if (m !== k && distToSegment(q, [g.nodes[f.a].x, g.nodes[f.a].y], [g.nodes[f.b].x, g.nodes[f.b].y]) < ROAD_SPECS[f.cls].rightOfWayM / 2 + 1) return;
      }
    }
    let outer: Ring = [p(0, 0), p(YARD_W_M, 0), p(YARD_W_M, YARD_D_M), p(0, YARD_D_M)];
    let street: [P2, P2] = [outer[0], outer[1]], front = 0;
    if (ringArea(outer) < 0) { outer = [...outer].reverse(); street = [outer[2], outer[3]]; front = 2; }
    const areaM2 = YARD_W_M * YARD_D_M, id = blocks.length + out.length;
    at.push(mid);
    out.push({
      block: { id, outer, holes: [], areaM2, frontage: outer.map((_, i) => i === front), edge: true },
      parcel: { outer, holes: [], zone: ZONE.rural, areaM2, frontageM: YARD_W_M, street: [street], block: id },
    });
  });
  return out;
}

/** House and barns of a yard, from its front edge: the house first. */
export function farmBuildings(street: [P2, P2], rng: Rng): Ring[] {
  const [a, b] = street, l = M.hypot(b[0] - a[0], b[1] - a[1]);
  const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], n: P2 = [-u[1], u[0]], flip = rng.next() < 0.5;
  const box = (x: number, y: number, w: number, d: number): Ring => {
    const x0 = flip ? l - x - w : x;
    return ([[x0, y], [x0 + w, y], [x0 + w, y + d], [x0, y + d]] as P2[]).map(([s, t]): P2 => [a[0] + u[0] * s + n[0] * t, a[1] + u[1] * s + n[1] * t]);
  };
  const out = [box(7, 9, rng.range(12, 16), rng.range(9, 11)), box(rng.range(8, 14), 44, rng.range(24, 32), 12)];
  if (rng.next() < 0.75) out.push(box(41, 14, 11, rng.range(18, 24)));
  return out;
}
