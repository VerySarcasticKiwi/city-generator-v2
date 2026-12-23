/** Civic squares: the market square in the middle of the old town, one in the middle of each village
 * the city swallowed, and smaller ones where old-town lanes meet. */

import type { EuroParams } from "../../params";
import type { Building } from "../buildings";
import { pointInRing } from "../buildings";
import type { Centre } from "../density";
import { distToSegment, ringArea, type P2, type Ring } from "../geom";
import { insideOldTown, type OldTown } from "../oldtown";
import type { Rng } from "../rng";
import { ROAD_SPECS } from "../roads/classes";
import type { RoadGraph } from "../roads/graph";
import { M } from "../dmath";
import { withinWalls } from "./site";

export interface Square {
  kind: "market" | "village" | "town";
  /** Set once the city has its names; the market square goes by its streets'. */
  name?: string;
  ring: Ring;
  centre: P2;
  /** Fountain or monument, where one stands (m). */
  fountain: { x: number; y: number; r: number } | null;
  /** Cafe tables under parasols along the fronts. */
  parasols: P2[];
  /** Market stalls. */
  stalls: Ring[];
  trees: P2[];
}

/** Squares, m from corner to middle. */
const VILLAGE_R = 30, TOWN_R = 21;

const box = (c: P2, u: P2, hl: number, hw: number): Ring => {
  const v: P2 = [-u[1], u[0]];
  const p = (a: number, b: number): P2 => [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b];
  return [p(-hl, -hw), p(hl, -hw), p(hl, hw), p(-hl, hw)];
};

/** Sites for the squares, once the streets are laid. `clear` is false on water and on land that is
 * held (the railway). */
export function siteSquares(ot: OldTown, centres: Centre[], g: RoadGraph, euro: EuroParams, clear: (r: Ring) => boolean, rng: Rng): Square[] {
  const out: Square[] = [furnish("market", ot.square, ot.centre, [], rng)];
  const walls = withinWalls(ot);
  const nodes = g.nodes.map((q, n) => ({ q, n })).filter(({ n }) => g.adj[n].length >= 3);
  /** The square round a junction: turned with its longest street. */
  const at = (n: number, r: number): { ring: Ring; roads: [P2, P2, number][] } => {
    const q = g.nodes[n];
    const e = g.edges[g.adj[n][0]], o = g.nodes[e.a === n ? e.b : e.a];
    const l = M.hypot(o.x - q.x, o.y - q.y) || 1, u: P2 = [(o.x - q.x) / l, (o.y - q.y) / l];
    const ring = box([q.x, q.y], u, r, r * 0.8);
    const roads = g.edgesNear(q.x - 2 * r, q.y - 2 * r, q.x + 2 * r, q.y + 2 * r).map((k): [P2, P2, number] => {
      const A = g.nodes[g.edges[k].a], B = g.nodes[g.edges[k].b];
      return [[A.x, A.y], [B.x, B.y], ROAD_SPECS[g.edges[k].cls].pavementM / 2];
    });
    return { ring, roads };
  };
  const apart = (q: { x: number; y: number }, m: number) => out.every((s) => M.hypot(s.centre[0] - q.x, s.centre[1] - q.y) > m);
  for (const c of centres.slice(1)) {
    if (out.length >= euro.squares) return out;
    const found = nodes
      .filter(({ q, n }) => M.hypot(q.x - c.x, q.y - c.y) < 260 && g.adj[n].every((k) => g.edges[k].cls === "local"))
      .sort((a, b) => M.hypot(a.q.x - c.x, a.q.y - c.y) - M.hypot(b.q.x - c.x, b.q.y - c.y) || a.n - b.n)
      .find(({ q, n }) => apart(q, 300) && clear(at(n, VILLAGE_R).ring));
    if (!found) continue;
    const { ring, roads } = at(found.n, VILLAGE_R);
    out.push(furnish("village", ring, [found.q.x, found.q.y], roads, rng));
  }
  const lanes = nodes.filter(({ q, n }) => insideOldTown(walls, q.x, q.y) && g.adj[n].every((k) => g.edges[k].cls === "lane"));
  for (let k = lanes.length - 1; k > 0; k--) { const m = Math.floor(rng.next() * (k + 1)); [lanes[k], lanes[m]] = [lanes[m], lanes[k]]; }
  for (const { q, n } of lanes) {
    if (out.length >= euro.squares) break;
    if (!apart(q, 170)) continue;
    const { ring, roads } = at(n, TOWN_R);
    if (!clear(ring) || ring.some((p) => !insideOldTown(walls, p[0], p[1]))) continue;
    out.push(furnish("town", ring, [q.x, q.y], roads, rng));
  }
  return out;
}

/** Fountain, cafe tables, stalls and trees, clear of the carriageways that cross the square. */
function furnish(kind: Square["kind"], ring: Ring, centre: P2, roads: [P2, P2, number][], rng: Rng): Square {
  const free = (p: P2, m: number) => pointInRing(p, ring) && roads.every(([a, b, hw]) => distToSegment(p, a, b) > hw + m);
  const parasols: P2[] = [], stalls: Ring[] = [], trees: P2[] = [];
  const edge = (i: number) => {
    const a = ring[i], b = ring[(i + 1) % ring.length], l = M.hypot(b[0] - a[0], b[1] - a[1]);
    const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    return { a, u, n: [-u[1], u[0]] as P2, l };
  };
  const inset = kind === "market" ? 8 : 3;
  for (let i = 0; i < ring.length; i++) {
    const { a, u, n, l } = edge(i);
    const p = (s: number, t: number): P2 => [a[0] + u[0] * s + n[0] * t, a[1] + u[1] * s + n[1] * t];
    const cafes = rng.next() < 0.75, lined = rng.next() < 0.6;
    if (cafes) for (let s = l * 0.18; s < l * 0.82; s += 4) for (const t of [inset, inset + 4]) if (rng.next() < 0.85 && free(p(s, t), 2)) parasols.push(p(s, t));
    if (lined) for (let s = l * 0.12; s < l * 0.9; s += 9) if (free(p(s, inset + 8.5), 2.5)) trees.push(p(s, inset + 8.5));
  }
  let fountain: Square["fountain"] = null;
  const R = Math.sqrt(Math.abs(ringArea(ring)) / Math.PI);
  if (kind !== "market") {
    // In the quietest quarter of the square.
    for (let k = 0; k < 24 && !fountain; k++) {
      const a = rng.range(0, 2 * Math.PI), r = rng.range(0.25, 0.55) * R, q: P2 = [centre[0] + r * M.cos(a), centre[1] + r * M.sin(a)];
      if (free(q, 4) && parasols.every((s) => M.hypot(s[0] - q[0], s[1] - q[1]) > 6)) fountain = { x: q[0], y: q[1], r: 3 };
    }
  } else {
    // Rows of stalls on one side of the market, the fountain on the other; the town hall between.
    const { u } = edge(0), v: P2 = [-u[1], u[0]];
    const p = (s: number, t: number): P2 => [centre[0] + u[0] * s + v[0] * t, centre[1] + u[1] * s + v[1] * t];
    fountain = { x: p(-0.36 * R, 0.34 * R)[0], y: p(-0.36 * R, 0.34 * R)[1], r: Math.min(5, 0.09 * R) };
    for (const t of [-0.34, -0.5]) for (let s = -0.4 * R; s <= 0.4 * R; s += 6) {
      const q = p(s, t * R);
      if (pointInRing(q, ring) && parasols.every((o) => M.hypot(o[0] - q[0], o[1] - q[1]) > 5)) stalls.push(box(q, u, 2, 1.4));
    }
  }
  return {
    kind, ring, centre, fountain, parasols, stalls,
    trees: trees.filter((q) => parasols.every((o) => M.hypot(o[0] - q[0], o[1] - q[1]) > 2.5) && (!fountain || M.hypot(fountain.x - q[0], fountain.y - q[1]) > fountain.r + 4)),
  };
}

/** The town hall stands in the market square itself, as in Krak\u00f3w or Wroc\u0142aw: a long hall with a
 * tower at one end. A small square has none. */
export function townHall(ot: OldTown): Building[] {
  const a = ot.square[0], b = ot.square[1], l = M.hypot(b[0] - a[0], b[1] - a[1]);
  const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  const R = Math.sqrt(Math.abs(ringArea(ot.square)) / Math.PI);
  if (R < 28) return [];
  const hl = Math.min(20, 0.34 * R), hw = Math.min(8, 0.15 * R);
  const c: P2 = [ot.centre[0], ot.centre[1]];
  const hall = box(c, u, hl, hw), tw = 4.5;
  const tower = box([c[0] + u[0] * (hl + tw), c[1] + u[1] * (hl + tw)], u, tw, tw);
  const base = { residents: 0, parcel: -1, zone: 2, kind: "townhall" as const };
  return [
    { ...base, outer: hall, roof: "gable", floors: 3, heightM: 13, footprintM2: Math.abs(ringArea(hall)) },
    { ...base, outer: tower, roof: "hip", floors: 9, heightM: 34, footprintM2: Math.abs(ringArea(tower)), pitch: 3 },
  ];
}
