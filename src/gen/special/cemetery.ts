/**
 * Cemeteries: one in a small town, two from 25,000 people. US towns laid out their cemetery at
 * the edge of town and the town later grew round it, so the first (the older) sits well inside
 * today's town and the second (a newer memorial park) out near the edge.
 *
 * Each takes a whole block of 3 to 11 ha (more with population). An entrance off the longest
 * street leads to a small chapel and office with a car park; 4 m drives, gently curving, run
 * front to back and across about every 60 to 90 m. The land between the drives is divided into
 * burial sections, drawn as rows of headstones 3.3 m apart (each plot about 1.5 × 3 m). An 8 m
 * planted belt runs round the edge, and trees line the drives.
 */

import * as clip from "../clip";
import type { Polygon } from "../clip";
import type { Block } from "../blocks";
import type { Building } from "../buildings";
import { pointInRing } from "../buildings";
import type { Parcel } from "../parcels";
import { allows, type CityParams } from "../../params";
import type { Rng } from "../rng";
import { disc, distToSegment, openRing, ringArea, ringCentroid, strip, type P2, type Ring } from "../geom";
import { ZONE } from "../zoning";
import type { Tree } from "./parks";
import { fits, frame, type Landmark, type Plan, type SiteApi } from "./landmarks";
import { ccw } from "./sitepack";
import { M } from "../dmath";

export const CEMETERY_MIN_POPULATION = 1_500;
export const TWO_CEMETERIES_POPULATION = 25_000;
/** Planted belt round the edge, drive width and the clearance of burial sections from a drive, m. */
const BELT_M = 8, DRIVE_M = 4, SECTION_CLEAR_M = 1.5;
const ZONES = new Set<number>([ZONE.suburban, ZONE.resLow, ZONE.park, ZONE.rural]);

export function cemeteryAreaM2(population: number): number {
  return Math.min(110_000, Math.max(30_000, 25_000 + population * 0.6));
}

/** Sites the town's cemeteries on free blocks (see siteLandmarks' `more`). */
export function siteCemeteries(api: SiteApi, parcels: Parcel[], params: CityParams, centre: P2, rng: Rng): void {
  if (params.population < CEMETERY_MIN_POPULATION || !allows(params, "cemeteries")) return;
  const target = cemeteryAreaM2(params.population);
  // Radius of the town: 90th percentile of home lots' distance from downtown.
  const homes = parcels.filter((p) => p.zone === ZONE.suburban || p.zone === ZONE.resLow || p.zone === ZONE.resHigh)
    .map((p) => { const c = ringCentroid(p.outer); return M.hypot(c[0] - centre[0], c[1] - centre[1]); })
    .sort((a, b) => a - b);
  if (!homes.length) return;
  const R = homes[Math.floor(homes.length * 0.9)];
  // The older cemetery, now well inside town, then the newer one near the edge.
  const want = params.population >= TWO_CEMETERIES_POPULATION ? [0.55, 0.9] : [0.75];
  const placed: P2[] = [];
  for (const f of want) {
    let found = api.blocksFor(target * 0.6, target * 2.2, ZONES, 0.6);
    // A small American town takes what block there is.
    if (!params.euro && found.length < 3) found = api.blocksFor(target * 0.6, target * 4.5, ZONES, 0.45);
    const cands = found
      .map((b) => {
        const c = ringCentroid(b.outer), d = M.hypot(c[0] - centre[0], c[1] - centre[1]);
        return { b, c, score: Math.abs(d - f * R) / R + 0.6 * Math.abs(b.areaM2 / target - 1) + rng.range(0, 0.1) };
      })
      .filter((x) => placed.every((p) => M.hypot(p[0] - x.c[0], p[1] - x.c[1]) > 1000))
      .sort((p, q) => p.score - q.score || p.b.id - q.b.id)
      .slice(0, 25);
    for (const { b, c } of cands) {
      const plan = layOutCemetery(b, api.zoneOf(b), rng);
      if (!plan) continue;
      api.claim(b, plan);
      placed.push(c);
      break;
    }
  }
}

/** Lays a cemetery out on a block: entrance, chapel and car park at the front, drives, burial
 * sections between them. Null when the block is too cramped. */
export function layOutCemetery(b: Block, zone: number, rng: Rng): Plan | null {
  const f = frame(b);
  if (!f || f.depth < 120 || f.s1 - f.s0 < 140) return null;
  const mid = (Math.max(0, f.s0) + f.s1) / 2;
  for (const se of [mid, mid - 25, mid + 25, mid - 50, mid + 50]) {
    const chapel = f.rect(se + 9, se + 23, 10, 20);
    const lot = f.rect(se - 34, se - 7, 6, 22);
    if (!fits(b, chapel, 3) || !fits(b, lot, 2) || !pointInRing(f.at(se, 1.5), b.outer)) continue;
    // Drives: the main drive in from the entrance, others parallel to it and across.
    const lines: P2[][] = [];
    const sway = () => ({ A: rng.range(2, 7), L: rng.range(55, 90), ph: rng.range(0, 6.28) });
    const lengthwise = (s: number, main: boolean) => {
      const w = sway();
      const pts: P2[] = [];
      for (let t = main ? -5 : BELT_M; t <= f.depth; t += 6) pts.push(f.at(s + (main && t < 30 ? 0 : w.A * M.sin(t / w.L + w.ph)), t));
      return pts;
    };
    const across = (t: number) => {
      const w = sway();
      const pts: P2[] = [];
      for (let s = f.s0; s <= f.s1; s += 6) pts.push(f.at(s, t + w.A * M.sin(s / w.L + w.ph)));
      return pts;
    };
    const gap = rng.range(70, 95);
    const ss = [se];
    for (let s = se - gap; s > f.s0 + BELT_M + 30; s -= gap * rng.range(0.9, 1.1)) ss.push(s);
    for (let s = se + gap; s < f.s1 - BELT_M - 30; s += gap * rng.range(0.9, 1.1)) ss.push(s);
    for (const s of ss) lines.push(lengthwise(s, s === se));
    const step = rng.range(58, 72);
    for (let t = 34 + step * 0.4; t < f.depth - BELT_M - 25; t += step * rng.range(0.9, 1.1)) lines.push(across(t));
    // Keep the runs inside the planted belt (the main drive reaches the street).
    const paths: { path: P2[]; widthM: number }[] = [];
    lines.forEach((line, k) => {
      let run: P2[] = [];
      const flush = () => { if (run.length >= 2 && runLength(run) >= 25) paths.push({ path: run, widthM: DRIVE_M }); run = []; };
      for (const [idx, p] of line.entries()) {
        // The main drive runs from the street through the belt.
        const ok = (k === 0 && idx <= 3) || (pointInRing(p, b.outer) && b.holes.every((h) => !pointInRing(p, h)) && edgeDistance(p, b) >= BELT_M + 1);
        if (ok) run.push(p);
        else flush();
      }
      flush();
    });
    // The main drive must reach the street; where a hole or a narrow end cuts it off, try
    // another entrance.
    if (!paths.some((d) => !pointInRing(d.path[0], b.outer) || edgeDistance(d.path[0], b) < 2)) continue;
    // Burial sections: the land inside the belt, less the drives, the chapel and the car park.
    let sections: Ring[];
    try {
      const outer: Polygon = [closeR(b.outer), ...b.holes.map(closeR)];
      const belt: Polygon[] = b.outer.map((p, i) => [closeR(strip(p, b.outer[(i + 1) % b.outer.length], BELT_M))]);
      for (const p of b.outer) belt.push([closeR(disc(p, BELT_M, 8))]);
      for (const h of b.holes) belt.push([closeR(h)]);
      const cuts: Polygon[] = [];
      for (const { path } of paths) {
        for (let i = 0; i + 1 < path.length; i++) cuts.push([closeR(strip(path[i], path[i + 1], DRIVE_M / 2 + SECTION_CLEAR_M))]);
        for (const p of path) cuts.push([closeR(disc(p, DRIVE_M / 2 + SECTION_CLEAR_M, 8))]);
      }
      cuts.push([closeR(grow(chapel, 6, f.u))], [closeR(grow(lot, 4, f.u))]);
      const mp = clip.difference(outer, ...belt, ...cuts);
      sections = mp.filter((poly) => poly.length === 1).map((poly) => ccw(openRing(poly[0] as Ring))).filter((r) => Math.abs(ringArea(r)) >= 250);
    } catch {
      continue;
    }
    if (!sections.length) continue;
    return {
      kind: "cemetery", zone, dir: f.u, parking: [lot],
      ground: [{ ring: ccw(b.outer), kind: "lawn" }, ...sections.map((ring) => ({ ring, kind: "graves" as const, dir: f.u }))],
      paths,
      label: ringCentroid(b.outer),
      parts: [{ ring: chapel, heightM: 7.5, floors: 1, kind: "chapel", roof: "gable" }],
    };
  }
  return null;
}

/** Trees of the cemeteries: along both sides of the drives and round the planted belt, clear of
 * the chapel and the car park. */
export function cemeteryTrees(landmarks: Landmark[], buildings: Building[], rng: Rng): Tree[] {
  const trees: Tree[] = [];
  for (const l of landmarks) {
    if (l.kind !== "cemetery") continue;
    const parts = buildings.filter((q) => q.parcel === l.parcel).map((q) => q.outer);
    const drives = (l.paths ?? []).map((p) => p.path);
    const clear = (p: P2, r: number) =>
      pointInRing(p, l.site) && ![...parts, ...l.parking].some((q) => pointInRing(p, q) || ringDist(p, q) < 5)
      && drives.every((d) => lineDist(p, d) > DRIVE_M / 2 + 0.6) && trees.every((t) => M.hypot(t.x - p[0], t.y - p[1]) > r);
    const tree = (p: P2, conifer: boolean): Tree => conifer
      ? { x: p[0], y: p[1], r: rng.range(2, 3.2), h: rng.range(9, 16), kind: "conifer" }
      : { x: p[0], y: p[1], r: rng.range(3, 5), h: rng.range(9, 15), kind: "deciduous" };
    // Along the drives: alternate sides every 14 m, on the verge between the drive and the graves.
    for (const d of drives) {
      let s = 7, side = rng.next() < 0.5 ? 1 : -1;
      for (let i = 0; i + 1 < d.length; i++) {
        const a = d[i], b = d[i + 1], L = M.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 1e-6) continue;
        while (s <= L) {
          const u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], off = DRIVE_M / 2 + 0.8;
          const p: P2 = [a[0] + u[0] * s - u[1] * off * side, a[1] + u[1] * s + u[0] * off * side];
          if (rng.next() < 0.85 && clear(p, 8)) trees.push(tree(p, rng.next() < 0.25));
          side = -side;
          s += 14;
        }
        s -= L;
      }
    }
    // The belt: a loose row 4 m in from the edge, with gaps.
    const r = l.site;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], L = M.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 8) continue;
      const u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      for (let s = 6; s < L - 6; s += 12) {
        const p: P2 = [a[0] + u[0] * s - u[1] * 4, a[1] + u[1] * s + u[0] * 4];
        if (rng.next() < 0.75 && clear(p, 7)) trees.push(tree(p, rng.next() < 0.4));
      }
    }
  }
  return trees;
}

function closeR(r: Ring): Ring {
  return [...r, r[0]];
}

/** A rectangle (from frame.rect) grown by m on every side. */
function grow(r: Ring, m: number, u: P2): Ring {
  const n: P2 = [-u[1], u[0]];
  const c = ringCentroid(r);
  return r.map((p) => {
    const du = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1], dn = (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1];
    const su = du + Math.sign(du) * m, sn = dn + Math.sign(dn) * m;
    return [c[0] + u[0] * su + n[0] * sn, c[1] + u[1] * su + n[1] * sn] as P2;
  });
}

function edgeDistance(p: P2, b: Block): number {
  let d = Infinity;
  for (const r of [b.outer, ...b.holes]) d = Math.min(d, ringDist(p, r));
  return d;
}

function ringDist(p: P2, r: Ring): number {
  let d = Infinity;
  for (let i = 0; i < r.length; i++) d = Math.min(d, distToSegment(p, r[i], r[(i + 1) % r.length]));
  return d;
}

function lineDist(p: P2, line: P2[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, distToSegment(p, line[i], line[i + 1]));
  return d;
}

function runLength(line: P2[]): number {
  let s = 0;
  for (let i = 0; i + 1 < line.length; i++) s += M.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  return s;
}
