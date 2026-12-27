/** Old town walls. About half of the Mediterranean towns that had walls still show them: whole circuits
 * now and then (Lucca, Ávila, Dubrovnik), mostly a stretch or two between houses, with a tower every
 * bowshot and a gate wherever a street goes through. */

import type { Building } from "../buildings";
import * as clip from "../clip";
import { boundsOf, disc, openRing, ringArea, strip, type P2, type Ring } from "../geom";
import type { OldTown } from "../oldtown";
import { rowOf, specsOf } from "../roads/classes";
import type { RoadGraph } from "../roads/graph";
import type { Rng } from "../rng";
import { M } from "../dmath";
import { ZONE } from "../zoning";

/** Share of the towns with some of their walls left, and of those the share with nearly all of them. */
const WALLED = 0.55, WHOLE = 0.2;
/** Half the thickness of a wall and of the ground kept clear for it and its towers; radius of a tower, m. */
const HALF_M = 1.4, KEPT_M = 4.4, TOWER_M = 3.7;
/** Between towers, m. */
const TOWERS_APART_M = 58;
const WALL_HEIGHT_M = 8.5, TOWER_HEIGHT_M = 12.5;
const STONE = 0xcdbd98, WALK = 0xb9aa88;

const closed = (r: Ring): clip.Polygon => [[...r, r[0]]];
const ahead = (a: P2, b: P2): { u: P2; l: number } => { const l = M.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { u: [(b[0] - a[0]) / l, (b[1] - a[1]) / l], l }; };

/** Where the walls still stand: lines just inside the street that follows them. */
export function planWalls(ot: OldTown, rng: Rng): P2[][] {
  const here = rng.next() < WALLED, whole = rng.next() < WHOLE, r = ot.core ?? ot.outline, n = r.length;
  if (!here) return [];
  // The ring road runs along the outline; where there is a belt, the walls are its inner edge.
  const inset = KEPT_M + (ot.core ? 1 : specsOf({ euro: true })[ot.ringless ? "local" : "arterial"].rightOfWayM / 2);
  const line = r.map((p, i): P2 => {
    const { u } = ahead(r[(i + n - 1) % n], r[(i + 1) % n]);
    return [p[0] - u[1] * inset, p[1] + u[0] * inset];
  });
  const count = whole ? 1 : rng.int(1, 3), left = whole ? rng.range(0.8, 0.95) : rng.range(0.25, 0.55), from = rng.range(0, n);
  return Array.from({ length: count }, (_, k) => {
    const first = Math.floor(from + (k * n) / count), long = Math.max(4, Math.round((left * n) / count));
    return Array.from({ length: long + 1 }, (_, j) => line[(first + j) % n]);
  });
}

/** The ground of the walls, which no lot may reach into. */
export function wallGround(walls: P2[][]): Ring[] {
  return walls.flatMap((w) => [...w.slice(1).map((b, i) => strip(w[i], b, KEPT_M)), ...w.map((p) => disc(p, KEPT_M, 10))]);
}

/** The walls and their towers, open where a street goes through. `free` tells ground they may stand on. */
export function buildWalls(walls: P2[][], g: RoadGraph, free: (x: number, y: number) => boolean, rng: Rng): Building[] {
  const out: Building[] = [];
  const add = (outer: Ring, heightM: number) => {
    if (ringArea(outer) < 0) outer.reverse();
    out.push({ outer, kind: "wall", roof: "flat", floors: 1, heightM, residents: 0, parcel: -1, zone: ZONE.mixed, footprintM2: Math.abs(ringArea(outer)), wallHex: STONE, roofHex: WALK });
  };
  for (const w of walls) {
    const [x0, y0, x1, y1] = boundsOf(w), P = (v: number): P2 => [g.nodes[v].x, g.nodes[v].y];
    const roads = g.edgesNear(x0 - 20, y0 - 20, x1 + 20, y1 + 20).map((k) => ({ a: P(g.edges[k].a), b: P(g.edges[k].b), hw: rowOf(g, g.edges[k]) / 2 }));
    const ways = roads.flatMap((e) => [closed(strip(e.a, e.b, e.hw + 0.3)), closed(disc(e.a, e.hw + 0.3, 10)), closed(disc(e.b, e.hw + 0.3, 10))]);
    const clear = (p: P2, r: number) => free(p[0], p[1]) && !roads.some((e) => { const { u, l } = ahead(e.a, e.b), s = (p[0] - e.a[0]) * u[0] + (p[1] - e.a[1]) * u[1], t = Math.max(0, Math.min(l, s)); return M.hypot(p[0] - e.a[0] - u[0] * t, p[1] - e.a[1] - u[1] * t) < e.hw + r + 0.3; });
    // Towers: one on each side of a gate, the rest a bowshot apart.
    const long = w.slice(1).map((b, i) => ahead(w[i], b)), towers: P2[] = [];
    let next = rng.range(4, 20), at = 0, open = false;
    long.forEach(({ u, l }, i) => {
      for (let s = 0; s < l; s += 1.5) {
        const p: P2 = [w[i][0] + u[0] * s, w[i][1] + u[1] * s], here = clear(p, TOWER_M);
        const due = at + s >= next || (here && !open && at + s > 6);
        if (here && due && towers.every((q) => M.hypot(p[0] - q[0], p[1] - q[1]) > 13)) { towers.push(p); next = at + s + TOWERS_APART_M; }
        // (The last place before a street takes the other tower of the gate.)
        if (!here && open) { const q: P2 = [p[0] - 1.5 * u[0], p[1] - 1.5 * u[1]]; if (clear(q, TOWER_M) && towers.every((v) => M.hypot(q[0] - v[0], q[1] - v[1]) > 13)) { towers.push(q); next = at + s + TOWERS_APART_M; } }
        open = here;
      }
      at += l;
    });
    const line: clip.Polygon[] = [...w.slice(1).map((b, i) => closed(strip(w[i], b, HALF_M))), ...w.slice(1, -1).map((p) => closed(disc(p, HALF_M, 8)))];
    for (const poly of clip.difference(clip.union(...line), ...ways, ...towers.map((p) => closed(disc(p, TOWER_M + 0.02, 12))))) {
      const r = openRing(poly[0] as Ring);
      if (poly.length === 1 && r.length > 2 && Math.abs(ringArea(r)) > 14 && r.every((p) => free(p[0], p[1]))) add(r, WALL_HEIGHT_M);
    }
    for (const p of towers) add(disc(p, TOWER_M, 12), TOWER_HEIGHT_M);
  }
  return out;
}
