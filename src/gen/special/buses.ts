/** Buses: a network of numbered routes on the town's arterials and main streets, and the stops
 * along them.
 *
 * Like most North American systems, routes run through downtown: each pairs two radial legs from
 * a downtown hub out to residential areas on opposite sides of town. Legs are shortest paths on
 * arterials (local streets cost more, so they are used only to reach areas with no arterial), and
 * each leg makes the streets it uses dearer for the next, so routes spread out instead of sharing
 * one corridor. After the radial legs, extra legs go to whatever housing is still more than a
 * walk from a stop, until about four in five residents are within 400 m of one or the route
 * count reaches its cap.
 *
 * Stops are about every 350 m (US practice is 1/5 to 1/4 mile), kept back from junctions, with a
 * pair of kerbside stops, one each way. Stops served by more than one route, near downtown or at
 * a school, the hospital or the mall get a shelter. Each stop is named after its street and the
 * nearest cross street. */

import type { City } from "../types";
import type { Rng } from "../rng";
import { pavedM, type RoadClass } from "../roads/classes";
import type { RoadEdge } from "../roads/graph";
import { MinHeap } from "../heap";
import { distToSegment, ringCentroid, type P2 } from "../geom";
import { M } from "../dmath";

export interface BusStop {
  /** On the street's centreline. */
  x: number;
  y: number;
  /** Direction of the street here, radians; the two kerbside stops face each way. */
  angle: number;
  /** From the centreline to the stop's pole on the sidewalk, m. */
  offsetM: number;
  /** Route numbers. */
  routes: number[];
  shelter: boolean;
  name: string;
}

export interface BusRoute {
  number: number;
  /** "Downtown – Westside" style: its two ends. */
  name: string;
  path: P2[];
  lengthM: number;
  /** Indices into `stops`, in order along the route. */
  stops: number[];
}

export interface Buses {
  routes: BusRoute[];
  stops: BusStop[];
}

export const BUS_STOP_SPACING_M = 350;
/** Walking distance a stop serves, as the crow flies (about a quarter mile). */
export const BUS_WALK_M = 400;
/** One route per this many people, between the limits below. */
const PEOPLE_PER_ROUTE = 7_000;
const MIN_ROUTES = 2, MAX_ROUTES = 14;
/** Below this, a town has no buses (it is too small for a fixed-route system). */
export const BUS_MIN_POPULATION = 5_000;
const COVERAGE_GOAL = 0.8;

const COST: Partial<Record<RoadClass, number>> = { arterial: 1, local: 1.5, lane: 2.5 };

interface Leg { nodes: number[]; end: number }

export function planBuses(city: City, rng: Rng): Buses {
  const { roads, buildings } = city;
  const nodes = roads.nodes;
  const adj: { to: number; e: number; len: number }[][] = nodes.map(() => []);
  roads.edges.forEach((e, k) => {
    if (COST[e.cls] === undefined) return;
    const len = M.hypot(nodes[e.b].x - nodes[e.a].x, nodes[e.b].y - nodes[e.a].y);
    adj[e.a].push({ to: e.b, e: k, len });
    adj[e.b].push({ to: e.a, e: k, len });
  });
  const centre = city.density.centres[0];
  // The hub: the arterial junction nearest the centre.
  let hub = -1, hd = Infinity;
  nodes.forEach((n, i) => {
    if (!adj[i].some((a) => roads.edges[a.e].cls === "arterial")) return;
    const d = M.hypot(n.x - centre.x, n.y - centre.y);
    if (d < hd) { hd = d; hub = i; }
  });
  // In Europe the buses meet on the square in front of the station.
  const front = city.params.euro ? stationFront(city) : null;
  if (front) {
    let bd = 260;
    nodes.forEach((n, i) => { const d = M.hypot(n.x - front[0], n.y - front[1]); if ((adj[i].length > 1 || (adj[i].length && d < 15)) && d < bd) { bd = d; hub = i; } });
  }
  if (hub < 0) return { routes: [], stops: [] };

  const homes = buildings.filter((b) => b.residents > 0).map((b) => {
    const c = ringCentroid(b.outer);
    return { x: c[0], y: c[1], n: b.residents };
  });
  const total = homes.reduce((s, h) => s + h.n, 0) || 1;
  const covered = new Uint8Array(homes.length);
  const grid = new Grid<number>(200);
  homes.forEach((h, i) => grid.add(h.x, h.y, i));

  const penalty = new Float64Array(roads.edges.length).fill(1);
  const shortest = (from: number) => {
    const dist = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1);
    dist[from] = 0;
    const heap = new MinHeap();
    heap.push(from, 0);
    while (heap.size) {
      const u = heap.pop()!;
      for (const { to, e, len } of adj[u]) {
        const d = dist[u] + len * COST[roads.edges[e].cls]! * penalty[e];
        if (d < dist[to]) { dist[to] = d; prev[to] = u; heap.push(to, d); }
      }
    }
    return { dist, prev };
  };
  const legTo = (prev: Int32Array, end: number): Leg | null => {
    const out: number[] = [];
    for (let v = end; v >= 0; v = prev[v]) out.push(v);
    if (out[out.length - 1] !== hub || out.length < 3) return null;
    return { nodes: out.reverse(), end };
  };
  const cover = (leg: Leg) => {
    for (let k = 0; k + 1 < leg.nodes.length; k++) {
      const a = nodes[leg.nodes[k]], b = nodes[leg.nodes[k + 1]];
      for (const i of grid.near(Math.min(a.x, b.x) - BUS_WALK_M, Math.min(a.y, b.y) - BUS_WALK_M, Math.max(a.x, b.x) + BUS_WALK_M, Math.max(a.y, b.y) + BUS_WALK_M)) {
        if (!covered[i] && distToSegment([homes[i].x, homes[i].y], [a.x, a.y], [b.x, b.y]) <= BUS_WALK_M) covered[i] = 1;
      }
    }
  };
  const uncoveredNear = (x: number, y: number, r: number) => {
    let s = 0;
    for (const i of grid.near(x - r, y - r, x + r, y + r)) if (!covered[i] && M.hypot(homes[i].x - x, homes[i].y - y) <= r) s += homes[i].n;
    return s;
  };
  const dearer = (leg: Leg) => {
    for (let k = 0; k + 1 < leg.nodes.length; k++) {
      const e = adj[leg.nodes[k]].find((a) => a.to === leg.nodes[k + 1])!.e;
      penalty[e] *= 3;
    }
  };

  const pop = city.params.population;
  if (pop < BUS_MIN_POPULATION || !homes.length) return { routes: [], stops: [] };
  const maxRoutes = Math.max(MIN_ROUTES, Math.min(MAX_ROUTES, Math.round(pop / PEOPLE_PER_ROUTE)));
  const legs: Leg[] = [];
  // Radial legs, one per sector, to the busiest housing far out in it.
  const sectors = maxRoutes * 2;
  const reach = homes.reduce((m, h) => Math.max(m, M.hypot(h.x - nodes[hub].x, h.y - nodes[hub].y)), 0);
  const angle0 = rng.range(0, Math.PI * 2);
  for (let s = 0; s < sectors && legs.length < sectors; s++) {
    const a0 = angle0 + (s / sectors) * Math.PI * 2;
    const { dist, prev } = shortest(hub);
    let best = -1, bs = 0;
    for (let i = 0; i < nodes.length; i++) {
      if (!Number.isFinite(dist[i]) || !adj[i].length) continue;
      const dx = nodes[i].x - nodes[hub].x, dy = nodes[i].y - nodes[hub].y, r = M.hypot(dx, dy);
      if (r < 0.35 * reach || r > 0.92 * reach) continue;
      let da = M.atan2(dy, dx) - a0;
      da = Math.abs(((da % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
      if (da > Math.PI / sectors) continue;
      const score = uncoveredNear(nodes[i].x, nodes[i].y, 500) * (0.5 + r / reach);
      if (score > bs) { bs = score; best = i; }
    }
    if (best < 0 || bs < 150) continue;
    const leg = legTo(prev, best);
    if (!leg) continue;
    legs.push(leg);
    cover(leg);
    dearer(leg);
  }
  // Extra legs to the biggest pockets of housing still out of reach.
  const share = () => homes.reduce((s, h, i) => s + (covered[i] ? h.n : 0), 0) / total;
  while (legs.length < maxRoutes * 2 + Math.ceil(maxRoutes / 2) && share() < COVERAGE_GOAL) {
    let bestHome = -1, bs = 0;
    for (let i = 0; i < homes.length; i += 3) {
      if (covered[i]) continue;
      const s = uncoveredNear(homes[i].x, homes[i].y, 500);
      if (s > bs) { bs = s; bestHome = i; }
    }
    if (bestHome < 0 || bs < 200) break;
    const { dist, prev } = shortest(hub);
    let end = -1, ed = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (!Number.isFinite(dist[i])) continue;
      const d = M.hypot(nodes[i].x - homes[bestHome].x, nodes[i].y - homes[bestHome].y);
      if (d < ed) { ed = d; end = i; }
    }
    const leg = end >= 0 && ed < 300 ? legTo(prev, end) : null;
    if (!leg) { markCovered(bestHome); continue; }
    legs.push(leg);
    cover(leg);
    dearer(leg);
  }
  function markCovered(i: number): void {
    for (const k of grid.near(homes[i].x - 500, homes[i].y - 500, homes[i].x + 500, homes[i].y + 500)) {
      if (M.hypot(homes[k].x - homes[i].x, homes[k].y - homes[i].y) <= 500) covered[k] = 1;
    }
  }

  // Pair legs on opposite sides of town into through routes.
  const angleOf = (l: Leg) => M.atan2(nodes[l.end].y - nodes[hub].y, nodes[l.end].x - nodes[hub].x);
  const left = legs.map((l, i) => ({ l, i, a: angleOf(l) }));
  const routesNodes: number[][] = [];
  while (left.length) {
    const first = left.shift()!;
    let bi = -1, bd = -1;
    left.forEach((o, j) => {
      const d = Math.abs(Math.abs(((o.a - first.a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI));
      if (d > bd) { bd = d; bi = j; }
    });
    if (bi >= 0 && bd > Math.PI / 2) {
      const other = left.splice(bi, 1)[0];
      routesNodes.push([...first.l.nodes.slice().reverse(), ...other.l.nodes.slice(1)]);
    } else routesNodes.push(first.l.nodes);
  }

  // Stops.
  const deg = new Uint16Array(nodes.length), atBridge = new Uint8Array(nodes.length);
  roads.edges.forEach((e) => { deg[e.a]++; deg[e.b]++; if (e.bridge) atBridge[e.a] = atBridge[e.b] = 1; });
  const stops: BusStop[] = [];
  const stopGrid = new Grid<number>(150);
  const routes: BusRoute[] = routesNodes.map((rn, r) => {
    const path: P2[] = rn.map((i) => [nodes[i].x, nodes[i].y]);
    const edgeOf = rn.slice(1).map((v, k) => roads.edges[adj[rn[k]].find((a) => a.to === v)!.e]);
    const lengthM = path.slice(1).reduce((s, q, k) => s + M.hypot(q[0] - path[k][0], q[1] - path[k][1]), 0);
    const mine: number[] = [];
    const place = (p: P2, angle: number, e: RoadEdge) => {
      for (const i of stopGrid.near(p[0] - 90, p[1] - 90, p[0] + 90, p[1] + 90)) {
        if (M.hypot(stops[i].x - p[0], stops[i].y - p[1]) < 90) {
          if (!stops[i].routes.includes(r + 1)) stops[i].routes.push(r + 1);
          if (!mine.includes(i)) mine.push(i);
          return;
        }
      }
      stops.push({ x: p[0], y: p[1], angle, offsetM: pavedM(e, !!roads.euro) / 2 + 1.2, routes: [r + 1], shelter: false, name: "" });
      stopGrid.add(p[0], p[1], stops.length - 1);
      mine.push(stops.length - 1);
    };
    // Every bus stops at the station.
    const h = front ? rn.indexOf(hub) : -1;
    if (h >= 0) for (const way of [1, -1]) {
      let gone = 0, set = false;
      for (let k = h; k + way >= 0 && k + way < path.length && gone < 90 && !set; k += way) {
        const a = path[k], b = path[k + way], len = M.hypot(b[0] - a[0], b[1] - a[1]), e = edgeOf[way > 0 ? k : k - 1];
        const from = deg[rn[k]] >= 3 ? 25 : 0, to = len - (deg[rn[k + way]] >= 3 ? 25 : 0);
        if (!e.bridge && to >= from && len > 1e-6) { const t = (from + Math.min(to, from + 10)) / 2 / len; place([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], M.atan2((b[1] - a[1]) * way, (b[0] - a[0]) * way), e); set = true; }
        gone += len;
      }
      if (set) break;
    }
    // Walk the path, dropping a stop every BUS_STOP_SPACING_M, nudged clear of junctions.
    let next = 0, run = 0;
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k], b = path[k + 1], len = M.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      // No stops on bridges.
      if (edgeOf[k].bridge) { next = Math.max(next, run + len + 25); run += len; continue; }
      while (next <= run + len) {
        let t = (next - run) / len;
        // (A bridge end counts as a junction: the stop goes on solid ground.)
        const junctionA = (deg[rn[k]] >= 3 || atBridge[rn[k]]) && t * len < 25, junctionB = (deg[rn[k + 1]] >= 3 || atBridge[rn[k + 1]]) && (1 - t) * len < 25;
        if ((junctionA || junctionB) && len < 60) { next = run + len + 25; break; }
        if (junctionA) t = 25 / len;
        if (junctionB) t = 1 - 25 / len;
        place([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], M.atan2(b[1] - a[1], b[0] - a[0]), edgeOf[k]);
        next = run + t * len + BUS_STOP_SPACING_M;
      }
      run += len;
    }
    return { number: r + 1, name: "", path, lengthM, stops: mine };
  });

  // Shelters at the busy stops.
  const busy = (city.landmarks ?? []).filter((l) => ["high", "middle", "elementary", "hospital", "mall", "stadium", "arena", "theatre"].includes(l.kind)).map((l) => [l.x, l.y] as P2);
  if (city.campus) busy.push([city.campus.x, city.campus.y]);
  if (front) busy.push(front);
  for (const s of stops) {
    s.shelter = s.routes.length > 1 || M.hypot(s.x - centre.x, s.y - centre.y) < 800 || busy.some((p) => M.hypot(p[0] - s.x, p[1] - s.y) < 250);
  }
  nameStops(city, stops, routes, nodes[hub]);
  return { routes, stops };
}

/** The street side of the station square. */
function stationFront(city: City): P2 | null {
  const st = city.transport.rail?.station;
  if (!st) return null;
  const c = ringCentroid(st.building), l = M.hypot(c[0] - st.centre[0], c[1] - st.centre[1]);
  return [st.centre[0] + ((c[0] - st.centre[0]) * 48) / l, st.centre[1] + ((c[1] - st.centre[1]) * 48) / l];
}

/** "Main St & 3rd Ave" from the named streets; routes are named for the districts at their ends. */
function nameStops(city: City, stops: BusStop[], routes: BusRoute[], hub: { x: number; y: number }): void {
  const segs = new Grid<[P2, P2, string]>(150);
  for (const s of city.names?.streets ?? []) {
    if (s.cls === "highway" || s.cls === "ramp") continue;
    for (let k = 0; k + 1 < s.path.length; k++) {
      const a = s.path[k], b = s.path[k + 1];
      segs.add((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, [a, b, s.name]);
    }
  }
  for (const s of stops) {
    const p: P2 = [s.x, s.y];
    let on = "", od = 3;
    const others: { name: string; d: number }[] = [];
    for (const [a, b, name] of segs.near(s.x - 200, s.y - 200, s.x + 200, s.y + 200)) {
      const d = distToSegment(p, a, b);
      if (d < od) { od = d; on = name; }
      others.push({ name, d });
    }
    const cross = others.filter((o) => o.name !== on && o.d < 140).sort((x, y) => x.d - y.d)[0];
    s.name = on ? (cross ? `${on} & ${cross.name}` : on) : cross ? `near ${cross.name}` : "Bus stop";
  }
  const districts = (city.names?.places ?? []).filter((p) => p.kind === "district" || p.kind === "downtown");
  const near = (q: P2) => {
    let best = "", bd = Infinity;
    for (const d of districts) { const dd = M.hypot(d.x - q[0], d.y - q[1]); if (dd < bd) { bd = dd; best = d.name; } }
    return best;
  };
  for (const r of routes) {
    const a = near(r.path[0]), b = near(r.path[r.path.length - 1]);
    const through = M.hypot(r.path[0][0] - hub.x, r.path[0][1] - hub.y) > 300;
    const middle = city.params.euro ? "Station" : "Downtown";
    r.name = a && b && a !== b ? (through ? `${a} – ${b}` : `${middle} – ${b}`) : b ? `${middle} – ${b}` : `Route ${r.number}`;
  }
}

class Grid<T> {
  private cells = new Map<number, T[]>();
  constructor(private size: number) {}
  private key(i: number, j: number): number {
    return (i + 4096) * 8192 + (j + 4096);
  }
  add(x: number, y: number, v: T): void {
    const k = this.key(Math.floor(x / this.size), Math.floor(y / this.size));
    const c = this.cells.get(k);
    if (c) c.push(v); else this.cells.set(k, [v]);
  }
  near(x0: number, y0: number, x1: number, y1: number): T[] {
    const out: T[] = [];
    for (let i = Math.floor(x0 / this.size); i <= Math.floor(x1 / this.size); i++) {
      for (let j = Math.floor(y0 / this.size); j <= Math.floor(y1 / this.size); j++) {
        const c = this.cells.get(this.key(i, j));
        if (c) out.push(...c);
      }
    }
    return out;
  }
}
