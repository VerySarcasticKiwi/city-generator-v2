/** Parking stall markings: white stripes laid in double-loaded rows (two 5.5 m stalls either side
 * of a 7.3 m two-way aisle, 18.3 m a module) with stalls 2.75 m wide, the common US layout for
 * 90° parking (ITE / ULI). Stripes are 0.12 m wide (4 in) and only drawn where the whole stripe
 * lies in the car park, at least 1.5 m from its edge and clear of the buildings. */

import type { GolfCourse } from "../gen/special/golf";
import * as THREE from "three";
import type { Building } from "../gen/buildings";
import type { Parcel } from "../gen/parcels";
import type { Campus } from "../gen/special/campus";
import type { Landmark } from "../gen/special/landmarks";
import { pointInRing } from "../gen/buildings";
import { distToSegment, type P2, type Ring } from "../gen/geom";
import { ZONE } from "../gen/zoning";

export const STALL_W_M = 2.75;
export const STALL_D_M = 5.5;
export const AISLE_M = 7.3;
const STRIPE_W_M = 0.12;
const EDGE_CLEAR_M = 1.5;
const Z = 0.07;

export interface ParkingArea {
  ring: Ring;
  /** Direction the rows run (unit). */
  dir: P2;
  /** Buildings to keep clear of, and by how much. */
  avoid: { ring: Ring; clear: number }[];
}

/** Stripe segments for one car park. */
export function stallStripes(area: ParkingArea): [P2, P2][] {
  const u = area.dir, n: P2 = [-u[1], u[0]];
  const o = area.ring[0];
  let u0 = Infinity, u1 = -Infinity, n0 = Infinity, n1 = -Infinity;
  for (const p of area.ring) {
    const su = (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1], sn = (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
    u0 = Math.min(u0, su); u1 = Math.max(u1, su); n0 = Math.min(n0, sn); n1 = Math.max(n1, sn);
  }
  const at = (su: number, sn: number): P2 => [o[0] + u[0] * su + n[0] * sn, o[1] + u[1] * su + n[1] * sn];
  const ok = (p: P2) => {
    if (!pointInRing(p, area.ring)) return false;
    for (let i = 0; i < area.ring.length; i++) if (distToSegment(p, area.ring[i], area.ring[(i + 1) % area.ring.length]) < EDGE_CLEAR_M) return false;
    for (const a of area.avoid) {
      if (pointInRing(p, a.ring)) return false;
      for (let i = 0; i < a.ring.length; i++) if (distToSegment(p, a.ring[i], a.ring[(i + 1) % a.ring.length]) < a.clear) return false;
    }
    return true;
  };
  const out: [P2, P2][] = [];
  const module = 2 * STALL_D_M + AISLE_M;
  for (let m = n0 + EDGE_CLEAR_M; m + STALL_D_M <= n1; m += module) {
    for (const row of [m, m + STALL_D_M + AISLE_M]) {
      if (row + STALL_D_M > n1) continue;
      for (let s = u0 + EDGE_CLEAR_M; s <= u1; s += STALL_W_M) {
        const a = at(s, row), b = at(s, row + STALL_D_M);
        if (ok(a) && ok(b) && ok(at(s, row + STALL_D_M / 2))) out.push([a, b]);
      }
    }
  }
  return out;
}

/** The car parks of a city: mall lots, the open ground of commercial lots (strip-mall parking
 * in front of and behind the stores) and downtown lots with no building. */
export function parkingAreas(parcels: Parcel[], buildings: Building[], landmarks: Landmark[], campus: Campus | null = null, golf: GolfCourse | null = null): ParkingArea[] {
  const byLot = new Map<number, Building[]>();
  for (const b of buildings) {
    if (b.parcel < 0) continue;
    if (!byLot.has(b.parcel)) byLot.set(b.parcel, []);
    byLot.get(b.parcel)!.push(b);
  }
  const out: ParkingArea[] = [];
  const held = new Set(landmarks.map((l) => l.parcel));
  for (const l of landmarks) {
    const avoid = [...(byLot.get(l.parcel) ?? []).map((b) => ({ ring: b.outer, clear: 6 })), ...l.ground.filter((g) => g.kind !== "lawn").map((g) => ({ ring: g.ring, clear: 3 }))];
    for (const ring of l.parking) out.push({ ring, dir: l.dir, avoid });
  }
  for (const g of campus?.ground ?? []) if (g.kind === "parking") out.push({ ring: g.ring, dir: g.dir ?? [1, 0], avoid: [] });
  for (const g of golf?.ground ?? []) if (g.kind === "parking") out.push({ ring: g.ring, dir: g.dir ?? [1, 0], avoid: [] });
  parcels.forEach((p, i) => {
    if (held.has(i) || p.holes.length) return;
    const bs = byLot.get(i) ?? [];
    const downtownLot = (p.zone === ZONE.cbd || p.zone === ZONE.mixed) && !bs.length;
    if (p.zone !== ZONE.commercial && !downtownLot) return;
    // Rows run along the lot's main street.
    let dir: P2 = [1, 0], best = 0;
    for (const [a, b] of p.street) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L > best) { best = L; dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; }
    }
    if (!best) return;
    out.push({ ring: p.outer, dir, avoid: bs.map((b) => ({ ring: b.outer, clear: 3 })) });
  });
  return out;
}

/** One mesh of white stripes for all the car parks. */
export function buildParkingMarks(areas: ParkingArea[]): THREE.Mesh {
  const pos: number[] = [];
  for (const a of areas) {
    for (const [p, q] of stallStripes(a)) {
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const nx = (-(q[1] - p[1]) / L) * (STRIPE_W_M / 2), ny = ((q[0] - p[0]) / L) * (STRIPE_W_M / 2);
      pos.push(
        p[0] + nx, p[1] + ny, Z, q[0] + nx, q[1] + ny, Z, q[0] - nx, q[1] - ny, Z,
        p[0] + nx, p[1] + ny, Z, q[0] - nx, q[1] - ny, Z, p[0] - nx, p[1] - ny, Z,
      );
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xf4f4f0, side: THREE.DoubleSide }));
  return mesh;
}
