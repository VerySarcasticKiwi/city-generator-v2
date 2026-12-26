/** Main roads of a European city.
 *
 *  - Old roads radiate from the gates of the old town to the neighbouring towns, some of them by way
 *    of the villages the city has since swallowed.
 *  - Ring roads tie them together: the first on the line of the old walls, the others farther out,
 *    following the shape of the city.
 *  - A motorway passes the city on its outskirts and never enters it. Where the map has no room for
 *    that it lies beyond the map. */

import type { CityParams, EuroParams } from "../../params";
import type { DensityField } from "../density";
import { insideOldTown, type OldTown } from "../oldtown";
import { distToRing, distToSegment, type P2, type Ring } from "../geom";
import { distanceTransform } from "../raster";
import type { Rng } from "../rng";
import { Noise2D } from "../noise";
import { EURO_SPECS } from "../roads/classes";
import { assignElevations } from "../roads/elevation";
import { cellIndex, isWater } from "../roads/field";
import { filterEdges, RoadGraph, type Pt } from "../roads/graph";
import {
  STEP_M, addPolyline, alignHighway, connectCentres, dropAlongHighways, dropLongBridges, growAlong, keepMainComponent,
  landEnd, lineThroughBox, longBridge, relaxCurve, ringOldTown, tidyArterialEnds, walkAgent, type Ctx,
} from "../roads/primary";
import { resample, route, smooth } from "../roads/route";
import type { Terrain } from "../terrain";
import type { Bounds } from "../types";
import { M } from "../dmath";
import { euroUrbanThreshold, extentAt, HAMLET_PEOPLE, settleVillages, villagePeople } from "./site";

/** Smallest city a motorway passes. */
export const MOTORWAY_MIN_POPULATION = 10_000;
/** The motorway's centreline stays this far from built-up land, m. */
export const MOTORWAY_CLEAR_M = 180;
/** Ring roads at least this far apart, m. */
const RING_APART_M = 380;
/** Longest bridge of a main road over an arm of a lake or of the sea, m: longer ways round are gone. */
const LAKE_BRIDGE_M = 90, COAST_BRIDGE_M = 250;
/** Widest angle between two neighbouring main roads out of town. */
const GAP_RAD = (62 * Math.PI) / 180;

export function buildEuroRoads(t: Terrain, d: DensityField, bounds: Bounds, params: CityParams, rng: Rng, ot: OldTown): RoadGraph {
  const euro = params.euro as EuroParams;
  const ctx: Ctx = { t, d, W: bounds.widthM, H: bounds.heightM, g: new RoadGraph(), rng, ot, hubs: [] };
  ctx.g.euro = true;
  if (params.med) ctx.g.steep = true;
  if (params.population >= MOTORWAY_MIN_POPULATION) addMotorway(ctx, params);
  addRadials(ctx);
  addRings(ctx, ot, euro.rings - 1);
  ringOldTown(ctx, ot);
  ctx.g = dropAlongHighways(ctx.g);
  let g = dropAlongHighways(connectCentres(ctx));
  g = keepMainComponent(dropLongBridges(g, d.centres, params.water === "lake" ? LAKE_BRIDGE_M : params.water === "coast" ? COAST_BRIDGE_M : longBridge(params.population)), ctx);
  g = tidyArterialEnds(g, t, ctx.W, ctx.H, undefined, d.centres.slice(1));
  g = clearOldTown(g, ot);
  assignElevations(g, t);
  return g;
}

/** How far villages stand from the edge of the city, from each other, from the edge of the map and
 * from the motorway, m: what is usual, and what will do where the usual leaves too few places. */
const VILLAGE_ROOM = [{ clear: 340, apart: 800, edge: 200, motorway: 420 }, { clear: 230, apart: 620, edge: 150, motorway: 300 }, { clear: 170, apart: 480, edge: 120, motorway: 230 }];
/** Share of the people who live in the villages at most. */
const VILLAGE_SHARE = 0.22;

/** Villages along the roads out of town, clear of the airport and other `sites` already taken. */
export function addVillages(t: Terrain, d: DensityField, bounds: Bounds, g: RoadGraph, params: CityParams, count: number, closed: Ring[], rng: Rng): void {
  const W = bounds.widthM, H = bounds.heightM;
  const sites: { x: number; y: number; angle: number }[] = [];
  const urban = euroUrbanThreshold(params.sprawl) * (t.cellM / 1000) ** 2;
  const toTown = distanceTransform((k) => d.people[k] >= urban, t.cols, t.rows, t.cellM);
  const motorway = g.edges.filter((e) => e.cls === "highway").map((e): [P2, P2] => [[g.nodes[e.a].x, g.nodes[e.a].y], [g.nodes[e.b].x, g.nodes[e.b].y]]);
  const spots = g.edges.filter((e) => e.cls === "arterial" && !e.bridge).map((e) => {
    const a = g.nodes[e.a], b = g.nodes[e.b];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: M.atan2(b.y - a.y, b.x - a.x), u: rng.next() };
  }).filter((s) => !closed.some((r) => distToRing([s.x, s.y], r) < 300)
    && [0, 1, 2, 3, 4, 5, 6, 7].every((k) => !isWater(t, s.x + 120 * M.cos(k * Math.PI / 4), s.y + 120 * M.sin(k * Math.PI / 4))))
    .map((s) => ({ ...s, edge: Math.min(s.x, s.y, W - s.x, H - s.y), town: toTown[cellIndex(t, s.x, s.y)], motorway: Math.min(Infinity, ...motorway.map(([a, b]) => distToSegment([s.x, s.y], a, b))) }));
  // Round a small town they are hamlets.
  const most = Math.min(count, Math.round((VILLAGE_SHARE * params.population) / HAMLET_PEOPLE));
  for (const room of VILLAGE_ROOM) while (sites.length < most) {
    // Well apart rather than in a bunch, with some chance in it.
    let best = 0, at = -1;
    spots.forEach((s, k) => {
      if (s.edge < room.edge || s.town < room.clear || s.motorway < room.motorway) return;
      const near = Math.min(3000, ...sites.map((q) => M.hypot(q.x - s.x, q.y - s.y)));
      if (near < room.apart) return;
      const v = near / 3000 + 0.8 * s.u;
      if (v > best) { best = v; at = k; }
    });
    if (at < 0) break;
    sites.push(spots[at]);
  }
  settleVillages(d, t, params, sites, Math.min(villagePeople(params.population), (VILLAGE_SHARE * params.population) / Math.max(1, sites.length)), rng);
}

/** One motorway past the city, on the side with the most room. */
function addMotorway(ctx: Ctx, params: CityParams): void {
  const { t, d, W, H, rng } = ctx;
  const c = d.centres[0];
  const urban = euroUrbanThreshold(params.sprawl) * (t.cellM / 1000) ** 2;
  const toTown = distanceTransform((k) => d.people[k] >= urban, t.cols, t.rows, t.cellM);
  const townDist = (x: number, y: number) => toTown[cellIndex(t, x, y)];
  ctx.keepOff = (x, y) => townDist(x, y) < MOTORWAY_CLEAR_M + 60;
  const phase = rng.range(0, 2 * Math.PI);
  const cands: { th: number; via: Pt; score: number }[] = [];
  for (let k = 0; k < 24; k++) {
    const th = phase + (k / 24) * 2 * Math.PI, u = rng.next();
    // Clear of everything the city reaches on that side.
    let reach = 0;
    for (let a = -80; a <= 80; a += 10) reach = Math.max(reach, extentAt(d, th + (a * Math.PI) / 180) * M.cos((a * Math.PI) / 180));
    const r = reach + MOTORWAY_CLEAR_M + 200;
    const via = { x: c.x + r * M.cos(th), y: c.y + r * M.sin(th) };
    const edge = Math.min(via.x, via.y, W - via.x, H - via.y);
    if (edge < 120 || isWater(t, via.x, via.y)) continue;
    cands.push({ th, via, score: Math.min(edge, 700) / 700 - (0.5 * r) / Math.min(W, H) + 0.4 * u });
  }
  cands.sort((a, b) => b.score - a.score);
  let best: { line: Pt[]; cost: number } | null = null;
  for (const q of cands.slice(0, 6)) {
    const [p0, p1] = lineThroughBox(q.via, { x: -M.sin(q.th), y: M.cos(q.th) }, W, H);
    const from = landEnd(t, p0, p1, W, H), to = landEnd(t, p1, from, W, H);
    const line = alignHighway(ctx, from, to, q.via);
    let near = 0, wet = 0;
    for (let k = 0; k + 1 < line.length; k++) {
      const len = M.hypot(line[k + 1].x - line[k].x, line[k + 1].y - line[k].y);
      if (townDist(line[k].x, line[k].y) < MOTORWAY_CLEAR_M) near += len;
      if (isWater(t, line[k].x, line[k].y)) wet += len;
    }
    const cost = 10 * near + Math.max(0, wet - 260);
    if (!best || cost < best.cost) best = { line, cost };
    if (cost <= 0) break;
  }
  if (best && best.cost < 700) addPolyline(ctx, best.line, "highway");
}

/** The old roads out of town. */
function addRadials(ctx: Ctx): void {
  const { t, d, W, H, rng } = ctx;
  const main = d.centres[0];
  const far = Math.ceil(M.hypot(W, H) / STEP_M);
  const headings: number[] = [];
  // By way of the villages.
  for (const s of d.centres.slice(1)) {
    const path = relaxCurve(resample(smooth(route(t, d, main, s, W, H, { cellM: 30, maxGrade: EURO_SPECS.arterial.maxGrade * 0.8, waterCost: 10, densityAvoid: 0 }), 2), STEP_M), 6, (q) => !isWater(t, q.x, q.y));
    const last = path[Math.max(0, path.length - 4)];
    const th = M.atan2(s.y - last.y, s.x - last.x);
    growAlong(ctx, [...path, ...walkAgent(ctx, s, th, far).slice(1)], { threshold: 0, bridges: true, lateral: null });
    headings.push(M.atan2(s.y - main.y, s.x - main.x));
  }
  if (!headings.length) headings.push(rng.range(0, 2 * Math.PI));
  const own = d.centres.length > 1 ? headings.length : 0;
  // Then into the widest gap, until none is left.
  while (headings.length < 9) {
    headings.sort((a, b) => a - b);
    let gap = 0, at = 0;
    headings.forEach((h, i) => {
      const next = i + 1 < headings.length ? headings[i + 1] : headings[0] + 2 * Math.PI;
      if (next - h > gap) { gap = next - h; at = h; }
    });
    if (gap < GAP_RAD && headings.length >= 5) break;
    const parts = Math.max(2, Math.round(gap / (0.8 * GAP_RAD)));
    const h = at + gap / parts + rng.range(-0.12, 0.12);
    growAlong(ctx, walkAgent(ctx, main, h, far), { threshold: headings.length - own < 5 ? 0 : 300, bridges: true, lateral: null });
    headings.push(M.atan2(M.sin(h), M.cos(h)));
  }
}

/** Ring roads outside the first, spaced evenly between it and the edge of the city. */
function addRings(ctx: Ctx, ot: OldTown, count: number): void {
  const { d, rng } = ctx;
  const [cx, cy] = ot.centre;
  const wander = new Noise2D(rng);
  const mean = d.extent!.reduce((s, v) => s + v, 0) / d.extent!.length;
  for (let k = 1; k <= count; k++) {
    const f = k / (count + 0.75);
    if (((mean - ot.radiusM) * 1) / (count + 0.75) < RING_APART_M) return;
    const n = Math.round((2 * Math.PI * (ot.radiusM + f * (mean - ot.radiusM))) / STEP_M);
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const th = ((i % n) / n) * 2 * Math.PI;
      const e = extentAt(d, th);
      const r = ot.radiusM + f * (Math.max(e, ot.radiusM + 2 * RING_APART_M) - ot.radiusM);
      const w = 1 + 0.1 * wander.noise(2.2 * M.cos(th) + 7 * k, 2.2 * M.sin(th));
      pts.push({ x: cx + r * w * M.cos(th), y: cy + r * w * M.sin(th) });
    }
    growAlong(ctx, resample(pts, STEP_M), { threshold: 300, bridges: true, lateral: null });
  }
}

/** Lanes round the inside of the walls and out through the gates to the ring road, where a green
 * belt lies between them. `gates` are where the town's own lanes reach the walls. */
export function layGates(ot: OldTown, gates: Pt[], add: (a: Pt, b: Pt) => boolean): void {
  if (!ot.core) return;
  const wall = ot.core.map(([x, y]) => ({ x, y }));
  wall.forEach((p, i) => add(p, wall[(i + 1) % wall.length]));
  const [cx, cy] = ot.centre;
  const kept: Pt[] = [];
  for (const p of gates) {
    if (kept.some((q) => M.hypot(q.x - p.x, q.y - p.y) < 130)) continue;
    const th = M.atan2(p.y - cy, p.x - cx);
    // Out to the ring road along the same bearing.
    let r = M.hypot(p.x - cx, p.y - cy);
    while (insideOldTown(ot, cx + r * M.cos(th), cy + r * M.sin(th)) && r < 5000) r += 1;
    if (add(p, { x: cx + r * M.cos(th), y: cy + r * M.sin(th) })) kept.push(p);
  }
}

/** Main roads go round the old town. Joining up loose ends can lay a short cut across it, which is
 * taken out again (the ring road still joins its two ends). */
export function clearOldTown(g: RoadGraph, ot: OldTown): RoadGraph {
  const n = ot.outline.length;
  const deep = (x: number, y: number) => {
    if (!insideOldTown(ot, x, y)) return false;
    for (let i = 0; i < n; i++) if (distToSegment([x, y], ot.outline[i], ot.outline[(i + 1) % n]) < 4) return false;
    return true;
  };
  const drop = new Set<number>();
  const degree = g.nodes.map(() => 0);
  g.edges.forEach((e, k) => {
    const a = g.nodes[e.a], b = g.nodes[e.b];
    if (e.cls === "arterial" && deep((a.x + b.x) / 2, (a.y + b.y) / 2)) drop.add(k);
    else { degree[e.a]++; degree[e.b]++; }
  });
  if (!drop.size) return g;
  // What is left of a short cut beside the ring.
  for (let again = true; again;) {
    again = false;
    g.edges.forEach((e, k) => {
      if (drop.has(k) || e.cls !== "arterial" || (degree[e.a] > 1 && degree[e.b] > 1)) return;
      const end = g.nodes[degree[e.a] > 1 ? e.b : e.a];
      if (!insideOldTown(ot, end.x, end.y)) return;
      drop.add(k); degree[e.a]--; degree[e.b]--; again = true;
    });
  }
  return filterEdges(g, (k) => !drop.has(k));
}
