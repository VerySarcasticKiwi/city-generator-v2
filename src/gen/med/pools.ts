/** Swimming pools, behind the villas and in the gardens of the seaside hotels. */

import { convexOverlap, frontEdges, insideWithMargin, type Building } from "../buildings";
import { ringArea, type P2, type Ring } from "../geom";
import type { Parcel } from "../parcels";
import { ZONE } from "../zoning";
import type { Rng } from "../rng";

/** Share of the villas with a pool. */
const VILLA_POOLS = 0.3;
/** Clear of the fence and the house, m. */
const MARGIN_M = 1.8;

export function layPools(parcels: Parcel[], buildings: Building[], rng: Rng): Ring[] {
  const byLot = new Map<number, Building[]>(), out: Ring[] = [];
  for (const b of buildings) if (b.parcel >= 0) { const l = byLot.get(b.parcel); if (l) l.push(b); else byLot.set(b.parcel, [b]); }
  parcels.forEach((lot, i) => {
    const on = byLot.get(i), u = rng.next(), size = rng.next();
    if (!on || !lot.street.length) return;
    const hotel = on.some((b) => b.kind === "hotel");
    if (!hotel && !(on.length === 1 && on[0].kind === "house" && (lot.zone === ZONE.suburban || lot.zone === ZONE.rural) && lot.areaM2 > 420 && u < VILLA_POOLS)) return;
    const [w, d] = hotel ? [16 + 10 * size, 8 + 4 * size] : [7 + 4 * size, 3.6 + 1.2 * size];
    const pool = place(lot, on, w, d) ?? (hotel ? place(lot, on, 10, 5) : null);
    if (pool) out.push(pool);
  });
  return out;
}

/** The place farthest from the street with room for it. */
function place(lot: Parcel, on: Building[], w: number, d: number): Ring | null {
  const front = frontEdges(lot)[0];
  if (!front) return null;
  const [a, u] = front, n: P2 = [-u[1], u[0]];
  const ss = lot.outer.map((p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]), ts = lot.outer.map((p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]);
  const box = (s: number, t: number, g: number): Ring => ([[-w / 2 - g, -d / 2 - g], [w / 2 + g, -d / 2 - g], [w / 2 + g, d / 2 + g], [-w / 2 - g, d / 2 + g]] as P2[])
    .map(([x, y]) => [a[0] + u[0] * (s + x) + n[0] * (t + y), a[1] + u[1] * (s + x) + n[1] * (t + y)]);
  for (let t = Math.max(...ts) - d / 2 - MARGIN_M; t > d / 2 + MARGIN_M; t -= 2.5) for (let s = Math.min(...ss) + w / 2 + MARGIN_M; s < Math.max(...ss) - w / 2; s += 3) {
    const ring = box(s, t, 0);
    if (!insideWithMargin(ring, lot.outer, MARGIN_M) || on.some((b) => convexOverlap(box(s, t, MARGIN_M), b.outer))) continue;
    return ringArea(ring) < 0 ? ring.reverse() : ring;
  }
  return null;
}
