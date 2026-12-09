/** Transport districts: the railway (main line, station, freight yard), the airport and the port.
 * Runs after the primary roads and before zoning, so districts and streets form around them. */

import type { DensityField } from "../density";
import type { Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import { RoadGraph, filterEdges, segIntersect, type Pt } from "../roads/graph";
import { assignElevations } from "../roads/elevation";
import type { P2, Ring } from "../geom";
import { buildRail, corridorChunks, RAIL_ROW_M, type Rail, type RoadCrossing } from "./rail";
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
}

export const NO_TRANSPORT: Transport = { rail: null, airport: null, port: null, reserved: [], barriers: [] };

export function buildTransport(
  t: Terrain, d: DensityField, primary: RoadGraph, bounds: Bounds, population: number, rng: (name: string) => Rng,
): { transport: Transport; roads: RoadGraph } {
  const rail = buildRail(t, d, primary, bounds, rng("rail"));
  const ap = buildAirport(t, d, primary, bounds, population, rail?.main ?? [], rng("airport"));
  let g = primary;
  let changed = false;
  if (ap) {
    if (ap.cut.size) g = filterEdges(g, (k) => !ap.cut.has(k));
    if (ap.access) g.addSegment(ap.access[0], ap.access[1], "arterial");
    changed = true;
  }
  const pr = buildPort(t, d, g, bounds, population, rail?.main ?? [], ap ? [ap.airport.site] : [], rng("port"));
  if (pr) {
    if (pr.cut.size) g = filterEdges(g, (k) => !pr.cut.has(k));
    if (pr.access) g.addSegment(pr.access[0], pr.access[1], "arterial");
    changed = true;
  }
  if (changed) assignElevations(g, t);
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
  return { transport: { rail, airport: ap?.airport ?? null, port: pr?.port ?? null, reserved, barriers }, roads: g };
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
      if (out.some((c) => c.edge === e && Math.hypot(c.x - x, c.y - y) < 1)) continue;
      out.push({ x, y, kind: ed.cls === "highway" ? "overpass" : "level", edge: e });
    }
  }
  return out;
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
