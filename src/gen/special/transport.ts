/** Transport districts: the railway (main line, station, freight yard), the airport and the port.
 * Runs after the primary roads and before zoning, so districts and streets form around them. */

import { addInterchanges, isLimitedAccess, type Interchange } from "../roads/interchanges";
import { M } from "../dmath";

/** Ramps keep this far from the railway's centreline and the station, yard, airfield and port:
 * half the rail right-of-way plus half a ramp's. */
const RAMP_CLEARANCE_M = 15 + 10 + 3;
/** The least of it, for the only exit of a small town: the railway's strip plus half a ramp. */
const RAMP_CLEARANCE_MIN_M = 15 + 5;
import type { OldTown } from "../oldtown";
import type { DensityField } from "../density";
import { WATER, type Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import { RoadGraph, components, filterEdges, segIntersect, type Pt } from "../roads/graph";
import { assignElevations } from "../roads/elevation";
import { tidyArterialEnds, tieDistricts } from "../roads/primary";
import type { P2, Ring } from "../geom";
import { buildRail, corridorChunks, crossesYard, yardOffRoads, FRONTAGE_OFFSET_M, RAIL_ROW_M, type Rail, type RoadCrossing } from "./rail";
import { clearOldTown } from "../euro/network";
import { farOut } from "../euro/site";
import { buildAirport, type Airport } from "./airport";
import { buildPort, PORT_MIN_POPULATION, type Port, type PortResult } from "./port";
import { buildHarbour, CONTAINER_PORT_MIN_POPULATION, MED_CONTAINER_PORT_MIN_POPULATION } from "../euro/harbour";

export interface Transport {
  rail: Rail | null;
  airport: Airport | null;
  port: Port | null;
  /** Land taken out of city blocks: rail right-of-way, station forecourt, yard, airfield and port. */
  reserved: Ring[];
  /** Lines local streets may not cross (track centrelines and the airfield fence). */
  barriers: [Pt, Pt][];
  /** Where the airport's and the port's access roads end. */
  gates: Pt[];
}

/** Farthest out a station may stand in a Mediterranean city; 1 is the edge of town. */
const STATION_FARTHEST = 1.3;

export const NO_TRANSPORT: Transport = { rail: null, airport: null, port: null, reserved: [], barriers: [], gates: [] };

type Built = { transport: Transport; roads: RoadGraph; interchanges: Interchange[] };

export function buildTransport(
  t: Terrain, d: DensityField, primary: RoadGraph, bounds: Bounds, population: number, rng: (name: string) => Rng,
  ot: OldTown | null = null,
  /** Whether the user left the airport and the port in. */
  allow: (what: "airport" | "port") => boolean = () => true,
  /** People/km² at a crossing worth a highway exit, where not the usual. */
  exitDensity?: number,
  /** What a metre of railway costs at a point, where the usual is 1 (a shore wanted for its beach). */
  railCost?: (x: number, y: number) => number,
  /** Ports of the Mediterranean style: only in bigger cities, and built out into deep water. */
  med = false,
): Built {
  const first = layTransport(t, d, primary, bounds, population, rng, ot, allow, true, exitDensity, railCost, med);
  if (first.interchanges.length || !first.transport.rail || !primary.edges.some((e) => e.cls === "highway")) return first;
  // On a small map the railway can leave no room for a single highway exit. The exit matters more.
  const second = layTransport(t, d, primary, bounds, population, rng, ot, allow, false, exitDensity, railCost, med);
  return second.interchanges.length ? second : first;
}

function layTransport(
  t: Terrain, d: DensityField, primary0: RoadGraph, bounds: Bounds, population: number, rng: (name: string) => Rng,
  ot: OldTown | null, allow: (what: "airport" | "port") => boolean, withRail: boolean, exitDensity?: number, railCost?: (x: number, y: number) => number, med = false,
): Built {
  // Ramps split the roads they join, so each attempt works on its own copy.
  const primary = filterEdges(primary0, () => true);
  const rail = withRail ? buildRail(t, d, primary, bounds, rng("rail"), ot, railCost) : null;
  // A Mediterranean town whose station would lie far out in the fields has none.
  if (med && rail?.station && d.extent && farOut(d, rail.station.centre[0], rail.station.centre[1]) > STATION_FARTHEST) rail.station = null;
  const ap = !allow("airport") ? null : buildAirport(t, d, primary, bounds, population, rail?.main ?? [], rng("airport"));
  let g = primary;
  let changed = false;
  if (ap) {
    if (ap.cut.size) g = filterEdges(g, (k) => !ap.cut.has(k));
    if (ap.access) g.addSegment(ap.access[0], ap.access[1], "arterial");
    changed = true;
  }
  const pr = !allow("port") ? null
    : ot && d.extent ? euroPort(t, d, g, bounds, population, ot, rail?.main ?? [], ap ? [ap.airport.site] : [], rng, med)
    : population < PORT_MIN_POPULATION || !t.water.includes(WATER.sea) ? null
    : buildPort(t, d, g, bounds, population, rail?.main ?? [], ap ? [ap.airport.site] : [], rng("port"));
  if (pr) {
    if (pr.cut.size) g = filterEdges(g, (k) => !pr.cut.has(k));
    if (pr.access) g.addSegment(pr.access[0], pr.access[1], "arterial");
    changed = true;
  }
  const gates = [ap?.access, pr?.access].flatMap((a) => (a ? [a[0], a[1]] : []));
  if (changed) {
    // Arterials cut by the airfield or the port are trimmed or linked onward like any other loose end.
    const fences = [ap?.airport.site, pr?.port.site].filter((r): r is Ring => !!r);
    const fenceLines: [Pt, Pt][] = fences.flatMap((r) => r.map((p, k): [Pt, Pt] => [pt(p), pt(r[(k + 1) % r.length])]));
    g = tidyArterialEnds(g, t, bounds.widthM, bounds.heightM, barrierTest(fenceLines), [...gates, ...d.centres]);
    if (ot && d.extent) g = clearOldTown(g, ot);
    if (!d.extent) {
      const near = nearLinesTest(fenceLines);
      g = tieDistricts({ g, t, d, W: bounds.widthM, H: bounds.heightM }, barrierTest(fenceLines), (x, y) => near({ x, y }, 40));
    }
    assignElevations(g, t);
  }
  if (rail && !d.extent) Object.assign(rail, yardOffRoads(rail, g, d.centres, [ap?.airport.site, pr?.port.site], bounds.widthM, bounds.heightM, rng("yard")));
  // Interchanges come last, so their ramps can keep clear of the railway, its station and yard,
  // and the airfield and port fences.
  const keepOut: [Pt, Pt][] = [];
  if (rail) {
    for (let k = 0; k < rail.main.length - 1; k++) keepOut.push([rail.main[k], rail.main[k + 1]]);
    for (const r of [rail.station?.plaza, rail.yard]) if (r) for (let k = 0; k < r.length; k++) keepOut.push([pt(r[k]), pt(r[(k + 1) % r.length])]);
  }
  for (const site of [ap?.airport.site, pr?.port.site]) if (site) for (let k = 0; k < site.length; k++) keepOut.push([pt(site[k]), pt(site[(k + 1) % site.length])]);
  const near = nearLinesTest(keepOut);
  const closed: number[] = [];
  const interchanges = addInterchanges(g, t, d, bounds.widthM, bounds.heightM, rng("interchanges"), (p) => near(p, RAMP_CLEARANCE_M), (p) => near(p, RAMP_CLEARANCE_MIN_M), closed, exitDensity);
  if (closed.length) g = filterEdges(g, (k) => !closed.includes(k));
  if (interchanges.length) assignElevations(g, t);
  // A motorway past a European city that no exit fits on lies beyond the map instead.
  else if (d.extent) g = filterEdges(g, (k) => g.edges[k].cls !== "highway");
  if (rail && d.extent) g = cornersByTrack(g, rail);
  if (rail && railCost) clearJunctions(g, rail);
  if (rail?.yard && !d.extent && crossesYard(g, rail.yard)) Object.assign(rail, { yard: null, sidings: [] });
  if (rail) rail.crossings = crossings(g, rail, !!d.extent);

  const reserved: Ring[] = [];
  const barriers: [Pt, Pt][] = [];
  if (rail) {
    reserved.push(...corridorChunks(rail.main, RAIL_ROW_M / 2));
    if (rail.station) reserved.push(rail.station.plaza);
    if (rail.yard) reserved.push(rail.yard);
    for (let k = 0; k < rail.main.length - 1; k++) barriers.push([rail.main[k], rail.main[k + 1]]);
  }
  for (const site of [ap?.airport.site, pr?.port.site]) {
    if (!site) continue;
    reserved.push(site);
    for (let k = 0; k < site.length; k++) barriers.push([pt(site[k]), pt(site[(k + 1) % site.length])]);
  }
  return { transport: { rail, airport: ap?.airport ?? null, port: pr?.port ?? null, reserved, barriers, gates }, roads: g, interchanges };
}

/** A container port in a big enough city on the coast, a small harbour elsewhere; no port that no
 * road reaches. */
function euroPort(t: Terrain, d: DensityField, g: RoadGraph, bounds: Bounds, population: number, ot: OldTown, rail: Rail["main"], avoid: Ring[], rng: (name: string) => Rng, med: boolean): PortResult | null {
  const joined = (cut: ReadonlySet<number>) => {
    const left = cut.size ? filterEdges(g, (k) => !cut.has(k)) : g, { comp } = components(left);
    let town = -1, bd = Infinity;
    left.nodes.forEach((n, v) => { const r = M.hypot(n.x - ot.centre[0], n.y - ot.centre[1]); if (comp[v] >= 0 && r < bd) { bd = r; town = comp[v]; } });
    if (left === g) return (v: number) => comp[v] === town;
    const own = new Set(left.nodes.filter((_, v) => comp[v] === town).map((n) => `${n.x},${n.y}`));
    return (v: number) => own.has(`${g.nodes[v].x},${g.nodes[v].y}`);
  };
  const sea = population >= (med ? MED_CONTAINER_PORT_MIN_POPULATION : CONTAINER_PORT_MIN_POPULATION) && t.water.includes(WATER.sea);
  return (sea ? buildPort(t, d, g, bounds, population, rail, avoid, rng("port"), joined, med) : null)
    ?? buildHarbour(t, d, g, bounds, population, ot, rail, avoid, joined(new Set()), rng("euro-harbour"), med);
}

const pt = (p: P2): Pt => ({ x: p[0], y: p[1] });

/** Puts a corner on every main road where the street along the tracks will meet it, so that the two
 * join there and not on the railway bridge, which is straight from one to the other. */
function cornersByTrack(g: RoadGraph, rail: Rail): RoadGraph {
  const track: [Pt, Pt][] = rail.main.slice(1).map((q, k) => [rail.main[k], q]), near = nearLinesTest(track);
  const at: Pt[] = [];
  for (const e of g.edges) {
    if (e.cls !== "arterial" || e.bridge) continue;
    const a = g.nodes[e.a], b = g.nodes[e.b], l = M.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(l / 2));
    let was = near(a, FRONTAGE_OFFSET_M);
    for (let k = 1; k <= n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }, is = near(p, FRONTAGE_OFFSET_M);
      if (is !== was) at.push(p);
      was = is;
    }
  }
  for (const p of at) {
    const k = g.edgesNear(p.x - 1, p.y - 1, p.x + 1, p.y + 1).find((e) => g.edges[e].cls === "arterial" && distToSeg(p, g.nodes[g.edges[e].a], g.nodes[g.edges[e].b]) < 0.2);
    if (k === undefined) continue;
    const e = g.edges[k];
    if ([e.a, e.b].every((v) => M.hypot(g.nodes[v].x - p.x, g.nodes[v].y - p.y) > 3)) g.splitEdge(k, p);
  }
  const drop = new Set<number>();
  g.nodes.forEach((q, v) => {
    if (g.adj[v].length !== 2 || !near(q, FRONTAGE_OFFSET_M - 1) || g.adj[v].some((k) => g.edges[k].cls !== "arterial" || g.edges[k].bridge)) return;
    const [k, m] = g.adj[v], w = g.edges[m].a === v ? g.edges[m].b : g.edges[m].a, u = g.edges[k].a === v ? g.edges[k].b : g.edges[k].a;
    if (u === w || g.hasEdge(u, w)) return;
    g.reattach(k, v, w);
    g.adj[w] = g.adj[w].filter((x) => x !== m);
    g.adj[v] = [];
    drop.add(m);
  });
  return drop.size ? filterEdges(g, (k) => !drop.has(k)) : g;
}

/** Main roads that were linked up after the line was laid may meet right beside it: one of them then joins
 * the other a little farther along. */
function clearJunctions(g: RoadGraph, rail: Rail): void {
  const track: [Pt, Pt][] = rail.main.slice(1).map((q, k) => [rail.main[k], q]), near = nearLinesTest(track);
  const over = (a: Pt, b: Pt) => track.some(([p, q]) => segIntersect(a, b, p, q));
  for (let v = 0; v < g.nodes.length; v++) {
    if (g.adj[v].length !== 3 || !near(g.nodes[v], 14) || g.adj[v].some((k) => g.edges[k].cls !== "arterial")) continue;
    const far = (k: number) => (g.edges[k].a === v ? g.edges[k].b : g.edges[k].a);
    search: for (const k of g.adj[v]) for (const m of g.adj[v]) {
      const u = far(k), w = far(m);
      if (k === m || g.edges[k].bridge || g.hasEdge(u, w) || near(g.nodes[w], 14) || over(g.nodes[v], g.nodes[w]) || over(g.nodes[u], g.nodes[w])) continue;
      if (M.hypot(g.nodes[w].x - g.nodes[v].x, g.nodes[w].y - g.nodes[v].y) > 120) continue;
      g.reattach(k, v, w);
      break search;
    }
  }
}

/** Road crossings of the main line, one per road edge and place. */
function crossings(g: RoadGraph, rail: Rail, apart: boolean): RoadCrossing[] {
  const out: RoadCrossing[] = [];
  const m = rail.main;
  for (let k = 0; k < m.length - 1; k++) {
    const A = m[k], B = m[k + 1];
    for (const e of g.edgesNear(Math.min(A.x, B.x), Math.min(A.y, B.y), Math.max(A.x, B.x), Math.max(A.y, B.y))) {
      const ed = g.edges[e];
      const hit = segIntersect(A, B, g.nodes[ed.a], g.nodes[ed.b]);
      if (!hit) continue;
      const x = A.x + hit.t * (B.x - A.x), y = A.y + hit.t * (B.y - A.y);
      if (out.some((c) => c.edge === e && M.hypot(c.x - x, c.y - y) < 1)) continue;
      out.push({ x, y, z: A.z + hit.t * (B.z - A.z), kind: isLimitedAccess(ed.cls) ? "overpass" : "level", edge: e, ...(apart && ed.cls === "arterial" ? { apart: true as const } : {}) });
    }
  }
  return out;
}

/** Lines a cul-de-sac must keep clear of: the tracks, the airfield and port fences, and the edges of
 * the station forecourt and freight yard. */
export function clearanceLines(tr: Transport): [Pt, Pt][] {
  const out = [...tr.barriers];
  for (const r of [tr.rail?.station?.plaza, tr.rail?.yard]) {
    if (r) for (let k = 0; k < r.length; k++) out.push([pt(r[k]), pt(r[(k + 1) % r.length])]);
  }
  return out;
}

/** Fast test for "is p within r of any of these lines", via a 200 m hash grid. */
export function nearLinesTest(lines: [Pt, Pt][]): (p: Pt, r: number) => boolean {
  if (!lines.length) return () => false;
  const C = 200;
  const grid = new Map<string, number[]>();
  lines.forEach(([a, b], k) => {
    for (let i = Math.floor(Math.min(a.x, b.x) / C); i <= Math.floor(Math.max(a.x, b.x) / C); i++)
      for (let j = Math.floor(Math.min(a.y, b.y) / C); j <= Math.floor(Math.max(a.y, b.y) / C); j++) {
        const key = `${i},${j}`;
        let l = grid.get(key);
        if (!l) grid.set(key, (l = []));
        l.push(k);
      }
  });
  return (p, r) => {
    for (let i = Math.floor((p.x - r) / C); i <= Math.floor((p.x + r) / C); i++)
      for (let j = Math.floor((p.y - r) / C); j <= Math.floor((p.y + r) / C); j++)
        for (const k of grid.get(`${i},${j}`) ?? []) if (distToSeg(p, lines[k][0], lines[k][1]) < r) return true;
    return false;
  };
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const u = l2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return M.hypot(a.x + u * dx - p.x, a.y + u * dy - p.y);
}

/** Fast test for "does segment ab cross a barrier line", via a 200 m hash grid. */
export function barrierTest(barriers: [Pt, Pt][]): (a: Pt, b: Pt) => boolean {
  if (!barriers.length) return () => false;
  const C = 200;
  const grid = new Map<string, number[]>();
  const cells = (a: Pt, b: Pt, fn: (key: string) => void) => {
    for (let i = Math.floor(Math.min(a.x, b.x) / C); i <= Math.floor(Math.max(a.x, b.x) / C); i++)
      for (let j = Math.floor(Math.min(a.y, b.y) / C); j <= Math.floor(Math.max(a.y, b.y) / C); j++) fn(`${i},${j}`);
  };
  barriers.forEach(([c, d], k) => cells(c, d, (key) => {
    let l = grid.get(key);
    if (!l) grid.set(key, (l = []));
    l.push(k);
  }));
  return (a, b) => {
    let hit = false;
    cells(a, b, (key) => {
      if (hit) return;
      for (const k of grid.get(key) ?? []) if (segIntersect(a, b, barriers[k][0], barriers[k][1])) { hit = true; return; }
    });
    return hit;
  };
}
