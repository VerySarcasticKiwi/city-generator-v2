/** Municipal airport: a single runway with a parallel taxiway, apron, terminal and hangars.
 *
 * Only towns of 35,000 or more get one; smaller towns use a neighbouring city's.
 * Sizes follow FAA Advisory Circular 150/5300-13B: a 2,000 m × 45 m runway (aircraft design group
 * III, regional jets) for towns of 30,000 or more, otherwise a 1,200 m × 30 m general-aviation strip.
 * Runway-to-taxiway separation 120 m (group II) or 180 m (group III, rounded up), taxiways 23 m
 * (15 m for small aircraft). The longitudinal runway grade may not exceed 1.5% overall and between
 * sample points, so the airport only goes where the land is that flat, 2 to 6 km from downtown,
 * clear of water, highways and the railway. Arterials that would cross the field end at its fence. */

import { isLimitedAccess } from "../roads/interchanges";
import type { DensityField } from "../density";
import type { Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { Rng } from "../rng";
import type { RoadGraph, Pt } from "../roads/graph";
import { segIntersect } from "../roads/graph";
import { heightAt, isWater, segmentWet } from "../roads/field";
import type { P2, Ring } from "../geom";
import type { RailPoint } from "./rail";
import { M } from "../dmath";

export const RUNWAY_MAX_GRADE = 0.015;
/** Smaller towns use a neighbouring city's airport. */
export const AIRPORT_MIN_POPULATION = 35_000;

export interface Airport {
  /** Runway centreline, threshold to threshold. */
  axis: [P2, P2];
  lengthM: number;
  widthM: number;
  runway: Ring;
  taxiway: Ring;
  /** Short taxiways joining the runway to the parallel taxiway. */
  links: Ring[];
  apron: Ring;
  terminal: Ring;
  hangars: Ring[];
  parking: Ring;
  /** The whole fenced field. */
  site: Ring;
}

interface Layout {
  L: number;
  rw: number;
  sep: number;
  tw: number;
  apron: [number, number, number, number];
  terminal: [number, number, number, number];
  hangars: [number, number, number, number][];
  parking: [number, number, number, number];
  /** Site extent across the runway: [t0, t1]; along it: ±(L/2 + overrun). */
  t0: number;
  t1: number;
  overrun: number;
}

export function airportLayout(population: number): Layout {
  const big = population >= 30_000;
  const L = big ? 2000 : 1200, rw = big ? 45 : 30, sep = big ? 180 : 120, tw = big ? 23 : 15;
  // Apron starts at the taxiway edge; terminal and hangars stand along its back edge.
  const a0 = sep + tw / 2, depth = big ? 130 : 90;
  const a1 = a0 + depth;
  const termHalf = big ? 40 : 15, termD = big ? 30 : 15;
  const hw = big ? 25 : 18, hd = big ? 30 : 20;
  const hangars: [number, number, number, number][] = [];
  const count = big ? 3 : 2;
  for (let k = 0; k < count; k++) {
    const s0 = termHalf + 30 + k * (2 * hw + 15);
    hangars.push([s0, s0 + 2 * hw, a1 - hd, a1]);
  }
  const half = hangars[hangars.length - 1][1] + 15;
  const parking: [number, number, number, number] = [-termHalf - 30, termHalf + 30, a1 + termD + 10, a1 + termD + 70];
  return {
    L, rw, sep, tw,
    apron: [-half, half, a0, a1],
    terminal: [-termHalf, termHalf, a1, a1 + termD],
    hangars,
    parking,
    t0: -150,
    t1: parking[3] + 10,
    overrun: 300,
  };
}

interface Frame {
  c: P2;
  u: P2;
  v: P2;
}

const toWorld = (f: Frame, s: number, t: number): P2 => [f.c[0] + f.u[0] * s + f.v[0] * t, f.c[1] + f.u[1] * s + f.v[1] * t];
const toLocal = (f: Frame, p: Pt): [number, number] => {
  const dx = p.x - f.c[0], dy = p.y - f.c[1];
  return [dx * f.u[0] + dy * f.u[1], dx * f.v[0] + dy * f.v[1]];
};
/** Counter-clockwise ring for a local rectangle (the frame may be mirrored, so check). */
function rect(f: Frame, s0: number, s1: number, t0: number, t1: number): Ring {
  const r: Ring = [toWorld(f, s0, t0), toWorld(f, s1, t0), toWorld(f, s1, t1), toWorld(f, s0, t1)];
  const cross = f.u[0] * f.v[1] - f.u[1] * f.v[0];
  return cross > 0 ? r : r.reverse();
}

/** Does segment ab touch the local box? (Liang–Barsky in the frame.) */
function segHitsBox(f: Frame, a: Pt, b: Pt, box: [number, number, number, number]): boolean {
  const [as, at] = toLocal(f, a), [bs, bt] = toLocal(f, b);
  let lo = 0, hi = 1;
  const ds = bs - as, dt = bt - at;
  const clip = (p: number, q: number) => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > hi) return false; if (r > lo) lo = r; } else { if (r < lo) return false; if (r < hi) hi = r; }
    return true;
  };
  return clip(-ds, as - box[0]) && clip(ds, box[1] - as) && clip(-dt, at - box[2]) && clip(dt, box[3] - at) && lo <= hi;
}

export interface AirportResult {
  airport: Airport;
  /** Primary edges that end at the airport fence. */
  cut: Set<number>;
  /** Access road from the terminal car park to the road network. */
  access: [Pt, Pt] | null;
}

export function buildAirport(
  t: Terrain, d: DensityField, g: RoadGraph, bounds: Bounds, population: number, rail: RailPoint[], rng: Rng,
): AirportResult | null {
  if (population < AIRPORT_MIN_POPULATION) return null;
  const lay = airportLayout(population);
  const W = bounds.widthM, H = bounds.heightM;
  const centre = d.centres[0];
  const half = lay.L / 2 + lay.overrun;
  const box: [number, number, number, number] = [-half, half, lay.t0, lay.t1];
  const rMin = lay.L >= 2000 ? 2000 : 1500;
  let best: { f: Frame; score: number; cut: Set<number> } | null = null;
  const jitter = rng.next() * Math.PI;

  for (let r = rMin; r <= 6000; r += 250) {
    for (let ai = 0; ai < 30; ai++) {
      const ang = jitter + (ai / 30) * Math.PI * 2;
      const c: P2 = [centre.x + r * M.cos(ang), centre.y + r * M.sin(ang)];
      if (c[0] < 0 || c[1] < 0 || c[0] > W || c[1] > H) continue;
      for (let oi = 0; oi < 12; oi++) {
        const th = jitter * 0.37 + (oi / 12) * Math.PI;
        const u: P2 = [M.cos(th), M.sin(th)];
        // Landside (terminal) faces town.
        let v: P2 = [-u[1], u[0]];
        if ((centre.x - c[0]) * v[0] + (centre.y - c[1]) * v[1] < 0) v = [-v[0], -v[1]];
        const f: Frame = { c, u, v };
        const corners = [toWorld(f, -half, lay.t0), toWorld(f, half, lay.t0), toWorld(f, half, lay.t1), toWorld(f, -half, lay.t1)];
        if (corners.some(([x, y]) => x < 50 || y < 50 || x > W - 50 || y > H - 50)) continue;
        const s = scoreSite(f);
        if (s && (!best || s.score < best.score)) best = { f, ...s };
      }
    }
  }
  if (!best) return null;
  const f = best.f;
  const airport: Airport = {
    axis: [toWorld(f, -lay.L / 2, 0), toWorld(f, lay.L / 2, 0)],
    lengthM: lay.L,
    widthM: lay.rw,
    runway: rect(f, -lay.L / 2, lay.L / 2, -lay.rw / 2, lay.rw / 2),
    taxiway: rect(f, -lay.L / 2, lay.L / 2, lay.sep - lay.tw / 2, lay.sep + lay.tw / 2),
    links: (lay.L >= 2000 ? [-lay.L / 2, -lay.L / 4, lay.L / 4, lay.L / 2] : [-lay.L / 2, 0, lay.L / 2]).map((s) => {
      const s0 = Math.max(-lay.L / 2, Math.min(lay.L / 2 - lay.tw, s - lay.tw / 2));
      return rect(f, s0, s0 + lay.tw, lay.rw / 2, lay.sep);
    }),
    apron: rect(f, ...lay.apron),
    terminal: rect(f, ...lay.terminal),
    hangars: lay.hangars.map((h) => rect(f, ...h)),
    parking: rect(f, ...lay.parking),
    site: rect(f, ...box),
  };
  const front = toWorld(f, 0, lay.t1);
  return { airport, cut: best.cut, access: accessRoad({ x: front[0], y: front[1] }) };

  function scoreSite(f: Frame): { score: number; cut: Set<number> } | null {
    // Runway profile: 1.5% between samples 100 m apart and over the whole length.
    let prev = NaN;
    for (let s = -lay.L / 2; s <= lay.L / 2 + 1e-6; s += 100) {
      const [x, y] = toWorld(f, s, 0);
      const h = heightAt(t, x, y);
      if (!Number.isNaN(prev) && Math.abs(h - prev) / 100 > RUNWAY_MAX_GRADE) return null;
      prev = h;
    }
    const [ax, ay] = toWorld(f, -lay.L / 2, 0), [bx, by] = toWorld(f, lay.L / 2, 0);
    if (Math.abs(heightAt(t, bx, by) - heightAt(t, ax, ay)) / lay.L > RUNWAY_MAX_GRADE * 0.67) return null;
    // Whole field: dry, and graded within 15 m.
    let lo = Infinity, hi = -Infinity, people = 0;
    for (let s = -half; s <= half; s += 40) {
      for (let tt = lay.t0; tt <= lay.t1; tt += 40) {
        const [x, y] = toWorld(f, s, tt);
        if (isWater(t, x, y)) return null;
        const h = heightAt(t, x, y);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
        const i = Math.min(t.cols - 1, Math.floor(x / t.cellM)), j = Math.min(t.rows - 1, Math.floor(y / t.cellM));
        people += d.people[j * t.cols + i] * (1600 / (t.cellM * t.cellM));
      }
    }
    if (hi - lo > 15) return null;
    // Rail and highways: hard no. Arterials: cut at the fence.
    const pad: [number, number, number, number] = [box[0] - 20, box[1] + 20, box[2] - 20, box[3] + 20];
    for (let k = 0; k < rail.length - 1; k++) if (segHitsBox(f, rail[k], rail[k + 1], pad)) return null;
    const corners = [toWorld(f, -half, lay.t0), toWorld(f, half, lay.t0), toWorld(f, half, lay.t1), toWorld(f, -half, lay.t1)];
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
    const cut = new Set<number>();
    for (const e of g.edgesNear(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))) {
      const ed = g.edges[e];
      if (!segHitsBox(f, g.nodes[ed.a], g.nodes[ed.b], box)) continue;
      if (isLimitedAccess(ed.cls)) return null;
      cut.add(e);
    }
    const r = M.hypot(f.c[0] - centre.x, f.c[1] - centre.y);
    const score = Math.abs(r - 3500) / 1000 + (hi - lo) / 6 + people / Math.max(500, population * 0.01) + cut.size * 0.15 + rng.next() * 0.2;
    return { score, cut };
  }

  function accessRoad(p: Pt): [Pt, Pt] | null {
    const cands: { id: number; d: number }[] = [];
    g.nodes.forEach((n, id) => {
      const edges = g.adj[id].filter((e) => !best!.cut.has(e));
      if (!edges.length || edges.some((e) => isLimitedAccess(g.edges[e].cls))) return;
      const [, tt] = toLocal(f, n);
      if (tt < lay.t1) return; // behind the car park: would cross the field
      cands.push({ id, d: M.hypot(n.x - p.x, n.y - p.y) });
    });
    cands.sort((a, b) => a.d - b.d);
    for (const { id } of cands.slice(0, 8)) {
      const q = g.nodes[id];
      if (segmentWet(t, p, q)) continue;
      let blocked = false;
      for (const e of g.edgesNear(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y))) {
        if (isLimitedAccess(g.edges[e].cls) && segIntersect(p, q, g.nodes[g.edges[e].a], g.nodes[g.edges[e].b])) blocked = true;
      }
      for (let k = 0; k < rail.length - 1 && !blocked; k++) if (segIntersect(p, q, rail[k], rail[k + 1])) blocked = true;
      if (!blocked) return [p, { x: q.x, y: q.y }];
    }
    return null;
  }
}
