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
import type { Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import { RoadGraph, filterEdges, segIntersect, type Pt } from "../roads/graph";
import { assignElevations } from "../roads/elevation";
import { tidyArterialEnds } from "../roads/primary";
import type { P2, Ring } from "../geom";
import { buildRail, corridorChunks, RAIL_ROW_M, type Rail, type RoadCrossing } from "./rail";
import { clearOldTown } from "../euro/network";
import { buildAirport, type Airport } from "./airport";
import { buildPort, type Port } from "./port";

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

export const NO_TRANSPORT: Transport = { rail: null, airport: null, port: null, reserved: [], barriers: [], gates: [] };

type Built = { transport: Transport; roads: RoadGraph; interchanges: Interchange[] };

export function buildTransport(
  t: Terrain, d: DensityField, primary: RoadGraph, bounds: Bounds, population: number, rng: (name: string) => Rng,
  ot: OldTown | null = null,
  /** Whether the user left the airport and the port in. */
  allow: (what: "airport" | "port") => boolean = () => true,
  /** People/km² at a crossing worth a highway exit, where not the usual. */
  exitDensity?: number,
): Built {
  const first = layTransport(t, d, primary, bounds, population, rng, ot, allow, true, exitDensity);
  if (first.interchanges.length || !first.transport.rail || !primary.edges.some((e) => e.cls === "highway")) return first;
  // On a small map the railway can leave no room for a single highway exit. The exit matters more.
  const second = layTransport(t, d, primary, bounds, population, rng, ot, allow, false, exitDensity);
  return second.interchanges.length ? second : first;
}

function layTransport(
  t: Terrain, d: DensityField, primary0: RoadGraph, bounds: Bounds, population: number, rng: (name: string) => Rng,
  ot: OldTown | null, allow: (what: "airport" | "port") => boolean, withRail: boolean, exitDensity?: number,
): Built {
  // Ramps split the roads they join, so each attempt works on its own copy.
  const primary = filterEdges(primary0, () => true);
  const rail = withRail ? buildRail(t, d, primary, bounds, rng("rail"), ot) : null;
  const ap = !allow("airport") ? null : buildAirport(t, d, primary, bounds, population, rail?.main ?? [], rng("airport"));
  let g = primary;
  let changed = false;
  if (ap) {
    if (ap.cut.size) g = filterEdges(g, (k) => !ap.cut.has(k));
    if (ap.access) g.addSegment(ap.access[0], ap.access[1], "arterial");
    changed = true;
  }
  const pr = !allow("port") ? null : buildPort(t, d, g, bounds, population, rail?.main ?? [], ap ? [ap.airport.site] : [], rng("port"));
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
    assignElevations(g, t);
  }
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
  if (rail) rail.crossings = crossings(g, rail);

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

const pt = (p: P2): Pt => ({ x: p[0], y: p[1] });

/** Road crossings of the main line, one per road edge and place. */
function crossings(g: RoadGraph, rail: Rail): RoadCrossing[] {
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
      out.push({ x, y, z: A.z + hit.t * (B.z - A.z), kind: isLimitedAccess(ed.cls) ? "overpass" : "level", edge: e });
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
