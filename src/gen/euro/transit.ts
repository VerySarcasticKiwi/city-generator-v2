/** Trams, bike lanes and streets for walking.
 *
 *  - Tram lines run from one side of the city to the other along the main roads, past the old town
 *    on its ring road, on tracks of their own in the middle of the street.
 *  - Protected bike lanes run along main roads in the built-up area, between kerb and pavement.
 *  - Old-town lanes nearest the market square are closed to cars.
 *
 *  - The busiest ways in from the motorway have two lanes each way as far as the ring road.
 *
 * All of it is a mark on the streets (`RoadEdge.variant`): the land they take stays the same, only
 * how much of it is paved differs (`pavedM`). */

import type { City } from "../types";
import type { P2 } from "../geom";
import { MinHeap } from "../heap";
import { insideOldTown } from "../oldtown";
import { Noise2D } from "../noise";
import type { Rng } from "../rng";
import { EURO_MAIN_PAVED_M } from "../roads/classes";
import type { RoadEdge } from "../roads/graph";
import type { BusStop, Buses } from "../special/buses";
import { M } from "../dmath";
import { farOut, withinWalls } from "./site";

/** One tram line per this many people at most. */
export const PEOPLE_PER_TRAM_LINE = 12_000;
export const TRAM_STOP_SPACING_M = 420;

export function dressStreets(city: City, rng: Rng): Buses {
  const trams = planTrams(city, rng);
  wideApproaches(city);
  bikeLanes(city, rng);
  walkingStreets(city);
  return trams;
}

function planTrams(city: City, rng: Rng): Buses {
  const { roads, density: d } = city;
  const euro = city.params.euro!;
  const ot = city.oldTown!;
  const lines = Math.min(euro.trams, Math.floor(city.params.population / PEOPLE_PER_TRAM_LINE));
  const none: Buses = { routes: [], stops: [] };
  if (lines < 1) return none;
  const { nodes, edges } = roads;
  const adj: number[][] = nodes.map(() => []);
  edges.forEach((e, k) => { if (e.cls === "arterial") { adj[e.a].push(k); adj[e.b].push(k); } });
  const degree = new Uint8Array(nodes.length);
  for (const e of edges) { degree[e.a]++; degree[e.b]++; }
  const L = (e: RoadEdge) => M.hypot(nodes[e.a].x - nodes[e.b].x, nodes[e.a].y - nodes[e.b].y);
  const used = new Set<number>();
  const from = (start: number) => {
    const dist = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1);
    const heap = new MinHeap();
    dist[start] = 0;
    heap.push(start, 0);
    while (heap.size) {
      const v = heap.pop()!;
      for (const k of adj[v]) {
        const e = edges[k], u = e.a === v ? e.b : e.a;
        // Lines share track where they can, up to a point.
        const c = dist[v] + L(e) * (used.has(k) ? 0.8 : 1);
        if (c < dist[u] - 1e-9) { dist[u] = c; prev[u] = k; heap.push(u, c); }
      }
    }
    return { dist, prev };
  };
  // The hub: where the ring road meets a main road, nearest the station if there is one.
  const st = city.transport.rail?.station?.plaza;
  const goal: P2 = st ? [st.reduce((s, p) => s + p[0], 0) / st.length, st.reduce((s, p) => s + p[1], 0) / st.length] : [ot.centre[0], ot.centre[1]];
  const onRing = (n: number) => nearRing(ot, nodes[n].x, nodes[n].y);
  let hub = -1, hd = Infinity;
  nodes.forEach((q, n) => { if (adj[n].length >= 3 && onRing(n)) { const v = M.hypot(q.x - goal[0], q.y - goal[1]); if (v < hd) { hd = v; hub = n; } } });
  if (hub < 0) return none;
  const reach = from(hub);
  // Ends: junctions and bends of main roads near the edge of the built-up area, the villages and
  // the business district first.
  const wants = [...d.centres.slice(1), ...(d.business ? [d.business] : [])];
  const near = nodes.map((q, n) => ({ n, f: farOut(d, q.x, q.y), th: M.atan2(q.y - ot.centre[1], q.x - ot.centre[0]), u: rng.next() })).filter(({ n, f }) => adj[n].length > 0 && reach.dist[n] < Infinity && f > 0.6 && f < 0.93);
  const ends: { n: number; th: number }[] = [];
  const apart = (a: number, b: number) => Math.abs(M.atan2(M.sin(a - b), M.cos(a - b)));
  const take = (list: typeof near, score: (q: (typeof near)[number]) => number) => {
    let best: (typeof near)[number] | null = null, bs = Infinity;
    for (const q of list) {
      if (ends.some((e) => apart(e.th, q.th) < 0.55)) continue;
      const s = score(q);
      if (s < bs) { bs = s; best = q; }
    }
    if (best) ends.push({ n: best.n, th: best.th });
  };
  for (const w of wants) if (ends.length < 2 * lines) take(near.filter((q) => M.hypot(nodes[q.n].x - w.x, nodes[q.n].y - w.y) < 900), (q) => M.hypot(nodes[q.n].x - w.x, nodes[q.n].y - w.y) - 500 * q.f);
  while (ends.length < 2 * lines) {
    const before = ends.length;
    take(near, (q) => Math.abs(q.f - 0.85) + 0.3 * q.u - 0.4 * Math.min(1.2, ...ends.map((e) => apart(e.th, q.th))));
    if (ends.length === before) break;
  }
  if (ends.length < 2) return none;
  // Each end is paired with one across the city.
  ends.sort((a, b) => a.th - b.th || a.n - b.n);
  const half = Math.floor(ends.length / 2);
  const stops: BusStop[] = [], routes: Buses["routes"] = [];
  // One of the lines goes round by the main road nearest the station, if that is not far out of its way.
  let via = -1, vd = Infinity;
  if (st) nodes.forEach((q, n) => { const v = M.hypot(q.x - goal[0], q.y - goal[1]); if (adj[n].length >= 2 && reach.dist[n] < Infinity && v < vd) { vd = v; via = n; } });
  const byStation = via >= 0 ? from(via) : null;
  const wayBack = (n: number): number[] => { const ks: number[] = []; for (let v = n; v !== via && ks.length < 5000; ) { const k = byStation!.prev[v]; ks.push(k); v = edges[k].a === v ? edges[k].b : edges[k].a; } return ks; };
  let calling = -1, least = 1100;
  if (byStation) for (let i = 0; i < half; i++) {
    const a = ends[i].n, b = ends[i + half].n, more = byStation.dist[a] + byStation.dist[b] - from(a).dist[b];
    const first = new Set(wayBack(a));
    if (more < least && !wayBack(b).some((k) => first.has(k))) { least = more; calling = i; }
  }
  for (let i = 0; i < half; i++) {
    const a = ends[i].n, b = ends[i + half].n;
    const { prev, dist } = from(a);
    if (!(dist[b] < Infinity)) continue;
    const path: number[] = [b], ks: number[] = [];
    for (let v = b; v !== a && path.length < 5000; ) { const k = prev[v]; ks.push(k); v = edges[k].a === v ? edges[k].b : edges[k].a; path.push(v); }
    path.reverse();
    ks.reverse();
    if (i === calling) {
      ks.splice(0, ks.length, ...wayBack(a), ...wayBack(b).reverse());
      path.splice(0, path.length, a);
      for (const k of ks) { const v = path[path.length - 1]; path.push(edges[k].a === v ? edges[k].b : edges[k].a); }
    }
    for (const k of ks) used.add(k);
    const pts = path.map((n): P2 => [nodes[n].x, nodes[n].y]);
    const lengthM = ks.reduce((s, k) => s + L(edges[k]), 0);
    const number = routes.length + 1;
    const own: number[] = [];
    // Stops, moved along to stay clear of junctions and bridges.
    const junctions: number[] = [];
    let s = 0;
    path.forEach((n, j) => { if (j) s += L(edges[ks[j - 1]]); if (degree[n] >= 3) junctions.push(s); });
    const want = Math.max(2, Math.round(lengthM / TRAM_STOP_SPACING_M) + 1), step = (lengthM - 60) / (want - 1);
    // The stop at the station comes first, the others keep their distance from it.
    const call = i === calling ? path.slice(1, path.indexOf(via) + 1).reduce((q, _, j) => q + L(edges[ks[j]]), 0) : -1;
    for (const s0 of [...(call >= 0 ? [call] : []), ...Array.from({ length: want }, (_, j) => 30 + j * step)]) {
      for (const o of [0, 20, -20, 40, -40, 60, -60, 85, -85]) {
        const at = s0 + o;
        if (at < 20 || at > lengthM - 20 || junctions.some((q) => Math.abs(q - at) < 38)) continue;
        const spot = along(pts, at);
        if (edges[ks[spot.seg]].bridge) continue;
        const shared = stops.findIndex((q) => M.hypot(q.x - spot.x, q.y - spot.y) < 130);
        if (shared >= 0) {
          if (!stops[shared].routes.includes(number)) stops[shared].routes.push(number);
          if (own[own.length - 1] !== shared) own.push(shared);
        } else {
          own.push(stops.length);
          stops.push({ x: spot.x, y: spot.y, angle: spot.angle, offsetM: EURO_MAIN_PAVED_M.tram / 2 + 0.1, routes: [number], shelter: true, name: stopName(city, spot.x, spot.y) });
        }
        break;
      }
    }
    if (call >= 0) { const order = own.map((q) => ({ q, at: nearestAlong(pts, stops[q]) })).sort((x, y) => x.at - y.at); own.splice(0, own.length, ...new Set(order.map((o) => o.q))); }
    routes.push({ number, name: "", path: pts, lengthM, stops: own });
  }
  for (const r of routes) {
    const a = stops[r.stops[0]]?.name ?? "", b = stops[r.stops[r.stops.length - 1]]?.name ?? "";
    r.name = `${a} \u2013 ${b}`;
  }
  for (const k of used) edges[k].variant = "tram";
  return { routes, stops };
}

/** How far along a line the point nearest to p lies, m. */
function nearestAlong(pts: P2[], p: { x: number; y: number }): number {
  let s = 0, best = 0, bd = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1], l = M.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const u = Math.min(1, Math.max(0, ((p.x - a[0]) * (b[0] - a[0]) + (p.y - a[1]) * (b[1] - a[1])) / (l * l)));
    const v = M.hypot(a[0] + u * (b[0] - a[0]) - p.x, a[1] + u * (b[1] - a[1]) - p.y);
    if (v < bd) { bd = v; best = s + u * l; }
    s += l;
  }
  return best;
}

function along(pts: P2[], at: number): { x: number; y: number; angle: number; seg: number } {
  let s = at;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1], l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= l || k + 2 === pts.length) {
      const u = Math.min(1, s / (l || 1));
      return { x: a[0] + u * (b[0] - a[0]), y: a[1] + u * (b[1] - a[1]), angle: M.atan2(b[1] - a[1], b[0] - a[0]), seg: k };
    }
    s -= l;
  }
  return { x: pts[0][0], y: pts[0][1], angle: 0, seg: 0 };
}

/** Named after the square, station or street it stands by. */
function stopName(city: City, x: number, y: number): string {
  const st = city.transport.rail?.station?.plaza;
  if (st && M.hypot(st[0][0] - x, st[0][1] - y) < 280) return "Main Station";
  let best = "", bd = 90;
  for (const s of city.names.streets) {
    if (s.cls === "highway" || s.shield) continue;
    for (const [px, py] of s.path) { const v = M.hypot(px - x, py - y) + (s.cls === "arterial" ? 25 : 0); if (v < bd) { bd = v; best = s.name; } }
  }
  return best || "Tram stop";
}

/** Runs of edges between junctions, of one class. */
function runs(city: City, cls: RoadEdge["cls"], ok: (e: RoadEdge) => boolean): { ks: number[]; x: number; y: number; len: number }[] {
  const { nodes, edges } = city.roads;
  const inc: number[][] = nodes.map(() => []);
  edges.forEach((e, k) => { inc[e.a].push(k); inc[e.b].push(k); });
  const seen = new Uint8Array(edges.length), out: { ks: number[]; x: number; y: number; len: number }[] = [];
  edges.forEach((e0, k0) => {
    if (seen[k0] || e0.cls !== cls || !ok(e0)) return;
    const ks = [k0];
    seen[k0] = 1;
    for (const start of [e0.a, e0.b]) {
      let v = start, k = k0;
      while (inc[v].length === 2) {
        const n = inc[v][0] === k ? inc[v][1] : inc[v][0], e = edges[n];
        if (seen[n] || e.cls !== cls || !ok(e)) break;
        seen[n] = 1;
        ks.push(n);
        v = e.a === v ? e.b : e.a;
        k = n;
      }
    }
    let x = 0, y = 0, len = 0;
    for (const k of ks) { const A = nodes[edges[k].a], B = nodes[edges[k].b], l = M.hypot(B.x - A.x, B.y - A.y); x += ((A.x + B.x) / 2) * l; y += ((A.y + B.y) / 2) * l; len += l; }
    out.push({ ks, x: x / (len || 1), y: y / (len || 1), len });
  });
  return out;
}

/** Smallest city whose main way in from the motorway has two lanes each way. */
export const WIDE_MIN_POPULATION = 40_000;

/** Two lanes each way from the motorway to the ring road round the old town: only the way in from
 * the nearest exit, and in a city of twice the size from the next one too. Tram streets stay as they
 * are. */
function wideApproaches(city: City): void {
  const { nodes, edges } = city.roads, ot = city.oldTown!;
  const most = Math.floor(city.params.population / WIDE_MIN_POPULATION);
  if (most < 1) return;
  const adj: number[][] = nodes.map(() => []);
  edges.forEach((e, k) => { if (e.cls === "arterial") { adj[e.a].push(k); adj[e.b].push(k); } });
  const dist = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1);
  const heap = new MinHeap();
  nodes.forEach((q, n) => { if (adj[n].length && nearRing(ot, q.x, q.y)) { dist[n] = 0; heap.push(n, 0); } });
  while (heap.size) {
    const v = heap.pop()!;
    for (const k of adj[v]) {
      const e = edges[k], u = e.a === v ? e.b : e.a, c = dist[v] + M.hypot(nodes[e.a].x - nodes[e.b].x, nodes[e.a].y - nodes[e.b].y);
      if (c < dist[u] - 1e-9) { dist[u] = c; prev[u] = k; heap.push(u, c); }
    }
  }
  const exits = city.interchanges.map((x) => {
    let at = -1, bd = 60;
    nodes.forEach((q, n) => { const v = M.hypot(q.x - x.x, q.y - x.y); if (adj[n].length && dist[n] < Infinity && v < bd) { bd = v; at = n; } });
    return at;
  }).filter((n) => n >= 0).sort((a, b) => dist[a] - dist[b] || a - b);
  for (const n of exits.slice(0, most)) for (let v = n; prev[v] >= 0; ) {
    const e = edges[prev[v]];
    if (!e.variant) e.variant = "wide";
    v = e.a === v ? e.b : e.a;
  }
}

const nearRing = (ot: NonNullable<City["oldTown"]>, x: number, y: number): boolean => M.hypot(x - ot.centre[0], y - ot.centre[1]) < 1.5 * ot.radiusM;

function bikeLanes(city: City, rng: Rng): void {
  const share = city.params.euro!.bikeLanes;
  const { edges } = city.roads;
  // Whole streets in the built-up area, those nearer the centre first.
  const list = runs(city, "arterial", () => true).map((r) => ({ ...r, f: farOut(city.density, r.x, r.y) })).filter((r) => r.f < 1.02 && r.ks.every((k) => edges[k].variant !== "wide"));
  // One side of the city is further along with them than another, but a street is not left in pieces.
  const lean = new Noise2D(rng);
  for (const r of list) r.f += 0.35 * lean.noise(r.x / 1500, r.y / 1500);
  list.sort((a, b) => a.f - b.f || a.ks[0] - b.ks[0]);
  const total = list.reduce((s, r) => s + r.len, 0);
  let done = 0;
  for (const r of list) {
    if (done >= share * total - 1) break;
    for (const k of r.ks) edges[k].variant = edges[k].variant === "tram" ? "tram-bike" : "bike";
    done += r.len;
  }
}

function walkingStreets(city: City): void {
  const share = city.params.euro!.pedestrian, ot = city.oldTown!, walls = withinWalls(ot);
  const { edges } = city.roads;
  // From the market square outwards; the lane along the walls stays open for deliveries.
  const list = runs(city, "lane", () => true).filter((r) => insideOldTown(walls, r.x, r.y)).map((r) => ({ ...r, d: M.hypot(r.x - ot.centre[0], r.y - ot.centre[1]) }));
  list.sort((a, b) => a.d - b.d || a.ks[0] - b.ks[0]);
  const total = list.reduce((s, r) => s + r.len, 0);
  let done = 0;
  for (const r of list) {
    if (done >= share * total - 1) break;
    for (const k of r.ks) edges[k].variant = "ped";
    done += r.len;
  }
}
