/** Swimming pools, behind the villas and in the gardens of the seaside hotels. */

import { convexOverlap, frontEdges, insideWithMargin, pointInRing, type Building } from "../buildings";
import { boundsOf, isConvex, nearerThan, ringArea, type P2, type Ring } from "../geom";
import type { Parcel } from "../parcels";
import { ZONE } from "../zoning";
import type { Rng } from "../rng";
import { M } from "../dmath";
import type { Tree } from "../special/parks";
import type { Sunbed } from "./seafront";

/** Share of the villas with a pool. */
const VILLA_POOLS = 0.3;
/** Clear of the fence and the house, m. */
const MARGIN_M = 1.8;

export function layPools(parcels: Parcel[], buildings: Building[], rng: Rng, sunbeds: Sunbed[]): Ring[] {
  const byLot = new Map<number, Building[]>(), out: Ring[] = [];
  for (const b of buildings) if (b.parcel >= 0) { const l = byLot.get(b.parcel); if (l) l.push(b); else byLot.set(b.parcel, [b]); }
  parcels.forEach((lot, i) => {
    const on = byLot.get(i), u = rng.next(), size = rng.next();
    if (!on || !lot.street.length) return;
    const hotel = on.some((b) => b.kind === "hotel");
    if (!hotel && !(on.length === 1 && on[0].kind === "house" && (lot.zone === ZONE.suburban || lot.zone === ZONE.rural) && lot.areaM2 > 420 && u < VILLA_POOLS)) return;
    const [w, d] = hotel ? [18 + 12 * size, 9 + 4 * size] : [7 + 4 * size, 3.6 + 1.2 * size];
    const pool = place(lot, on, w, d) ?? (hotel ? place(lot, on, 10, 5) : null);
    if (!pool) return;
    out.push(pool);
    if (hotel) sunbeds.push(...poolside(pool, lot, on, i % 6));
  });
  return out;
}

/** Beds under umbrellas along the long sides of a hotel's pool. */
function poolside(pool: Ring, lot: Parcel, on: Building[], hue: number): Sunbed[] {
  const out: Sunbed[] = [];
  for (let k = 0; k < 4; k++) {
    const a = pool[k], b = pool[(k + 1) % 4], l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 9.5) continue;
    const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], n: P2 = [u[1], -u[0]];
    for (let s = 1.8; s < l - 1; s += 3.4) {
      const x = a[0] + u[0] * s + n[0] * 2.9, y = a[1] + u[1] * s + n[1] * 2.9;
      const room: Ring = [[x - 1.6, y - 1.6], [x + 1.6, y - 1.6], [x + 1.6, y + 1.6], [x - 1.6, y + 1.6]];
      if (insideWithMargin(room, lot.outer, 0.3) && !on.some((q) => pointInRing([x, y], q.outer) || room.some((p) => pointInRing(p, q.outer)))) out.push({ x, y, angle: M.atan2(-n[1], -n[0]), hue });
    }
  }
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
    if (!insideWithMargin(ring, lot.outer, MARGIN_M) || on.some((b) => isConvex(b.outer) ? convexOverlap(box(s, t, MARGIN_M), b.outer) : touches(box(s, t, MARGIN_M), b.outer))) continue;
    return ringArea(ring) < 0 ? ring.reverse() : ring;
  }
  return null;
}

/** Whether a rectangle and the wings of a building meet. */
function touches(r: Ring, wings: Ring): boolean {
  return wings.some((p) => pointInRing(p, r)) || r.some((a, k) => {
    const b = r[(k + 1) % r.length], n = Math.ceil(M.hypot(b[0] - a[0], b[1] - a[1]) / 2);
    for (let i = 0; i < n; i++) if (pointInRing([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n], wings)) return true;
    return false;
  });
}

/** Palms in the gardens of the hotels. */
export function hotelPalms(parcels: Parcel[], buildings: Building[], pools: Ring[], rng: Rng): Tree[] {
  const out: Tree[] = [], byLot = new Map<number, Building[]>();
  for (const b of buildings) if (b.kind === "hotel") byLot.set(b.parcel, [...(byLot.get(b.parcel) ?? []), b]);
  for (const [i, on] of byLot) {
    const lot = parcels[i], [x0, y0, x1, y1] = boundsOf(lot.outer);
    const clear = [...on.map((b) => b.outer), ...pools.filter((p) => pointInRing(p[0], lot.outer))], here: Tree[] = [];
    const want = Math.min(16, Math.round(lot.areaM2 / 210));
    for (let k = 0; k < 6 * want && here.length < want; k++) {
      const x = rng.range(x0, x1), y = rng.range(y0, y1), r = rng.range(2.2, 3), h = rng.range(8, 13);
      if (!pointInRing([x, y], lot.outer) || nearerThan([x, y], lot.outer, 2) || clear.some((c) => pointInRing([x, y], c) || nearerThan([x, y], c, 3.6)) || here.some((t) => M.hypot(t.x - x, t.y - y) < 6)) continue;
      here.push({ x, y, r, h, kind: "deciduous", species: "palm" });
    }
    out.push(...here);
  }
  return out;
}
