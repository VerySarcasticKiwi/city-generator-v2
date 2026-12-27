/** The harbour of a small town, or of any town on a lake: a stone quay with a few sheds, two moles
 * that shelter the basin, fishing and sailing boats, and a slipway. It lies just outside the old
 * town, on a street of its own. (Container terminals are for the bigger ports on the coast.) */

import type { DensityField } from "../density";
import { distToRing, distToSegment, type P2, type Ring } from "../geom";
import { insideOldTown, type OldTown } from "../oldtown";
import type { Rng } from "../rng";
import { segIntersect, type Pt, type RoadGraph } from "../roads/graph";
import { heightAt, isWater, segmentWet } from "../roads/field";
import { EURO_SPECS } from "../roads/classes";
import type { PortResult } from "../special/port";
import type { RailPoint } from "../special/rail";
import type { Boat } from "../special/waterfront";
import { WATER, type Terrain } from "../terrain";
import type { Bounds } from "../types";
import { M } from "../dmath";
import { extentAt } from "./site";

/** Fewest people for a container port on the coast. */
export const CONTAINER_PORT_MIN_POPULATION = 50_000;
/** On the Mediterranean, where the shore is for hotels, smaller cities keep to their fishing harbour. */
export const MED_CONTAINER_PORT_MIN_POPULATION = 80_000;
/** Smallest town with a ferry to the islands. */
const FERRY_MIN_POPULATION = 30_000;
/** Longest street from a harbour to the main roads, m. */
const ACCESS_MAX_M = 480;

export function buildHarbour(
  t: Terrain, d: DensityField, g: RoadGraph, bounds: Bounds, population: number, ot: OldTown,
  rail: RailPoint[], avoid: Ring[],
  /** Nodes that belong to the town's own roads. */
  joined: (node: number) => boolean, rng: Rng,
  /** A Mediterranean one: longer, with docks for yachts, a light and a ferry. */
  med = false,
): PortResult | null {
  const open = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= bounds.widthM || y >= bounds.heightM) return false;
    const w = t.water[Math.floor(y / t.cellM) * t.cols + Math.floor(x / t.cellM)];
    return w === WATER.sea || w === WATER.lake;
  };
  const sea = (x: number, y: number) => open(x, y) && t.water[Math.floor(y / t.cellM) * t.cols + Math.floor(x / t.cellM)] === WATER.sea;
  /** Length of the quay, land behind it, and how far the moles reach out, m. */
  let L = 0, depth = 0, basin = 0;
  const [cx, cy] = ot.centre;
  const cands: { c: P2; u: P2; v: P2; score: number }[] = [];
  const step = Math.max(1, Math.round(30 / t.cellM));
  for (let j = 1; j < t.rows - 1; j += step) for (let i = 1; i < t.cols - 1; i += step) {
    const k = j * t.cols + i;
    if (t.water[k] !== WATER.land || ![k - 1, k + 1, k - t.cols, k + t.cols].some((q) => t.water[q] === WATER.sea || t.water[q] === WATER.lake)) continue;
    const c: P2 = [(i + 0.5) * t.cellM, (j + 0.5) * t.cellM];
    const r = M.hypot(c[0] - cx, c[1] - cy);
    if (r > extentAt(d, M.atan2(c[1] - cy, c[0] - cx)) + 500) continue;
    let vx = 0, vy = 0;
    for (let dy = -120; dy <= 120; dy += 20) for (let dx = -120; dx <= 120; dx += 20) if (dx * dx + dy * dy <= 14_400 && open(c[0] + dx, c[1] + dy)) { vx += dx; vy += dy; }
    const l = M.hypot(vx, vy);
    if (l < 1) continue;
    const v: P2 = [vx / l, vy / l];
    cands.push({ c, v, u: [-v[1], v[0]], score: r / 900 + 0.25 * rng.next() });
  }
  cands.sort((a, b) => a.score - b.score);
  // As long as the town deserves, or what the shore has room for.
  const grown = Math.min(1, population / 80_000);
  for ([L, depth, basin] of [...(med ? [[Math.round(170 + 190 * grown), 70, Math.round(100 + 60 * grown)], [Math.round(150 + 70 * grown), 64, 95]] : []), [Math.round(130 + 110 * Math.min(1, population / 50_000)), 70, 85], [100, 48, 60], [74, 38, 46]]) for (const f of cands) {
    const at = (s: number, q: number): P2 => [f.c[0] + f.u[0] * s + f.v[0] * q, f.c[1] + f.u[1] * s + f.v[1] * q];
    if (!fits(at)) continue;
    const gate = at(0, -depth), access = street({ x: gate[0], y: gate[1] }, f);
    if (access) return layout(at, access);
  }
  return null;

  function fits(at: (s: number, q: number) => P2): boolean {
    let lo = Infinity, hi = -Infinity, wet = 0, n = 0;
    for (let s = -L / 2; s <= L / 2 + 1; s += L / 6) for (const q of [-depth, -0.7 * depth, -0.4 * depth, -12]) {
      const [x, y] = at(s, q);
      if (x < 25 || y < 25 || x > bounds.widthM - 25 || y > bounds.heightM - 25) return false;
      n++;
      if (isWater(t, x, y)) { wet++; continue; }
      if (insideOldTown(ot, x, y) || distToRing([x, y], ot.outline) < 25) return false;
      if (avoid.some((r) => distToRing([x, y], r) < 60)) return false;
      const h = heightAt(t, x, y);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    if (wet / n > 0.12 || hi - lo > 7) return false;
    let free = 0, m = 0;
    for (let s = -L / 2; s <= L / 2 + 1; s += L / 6) for (const q of [12, 25, 0.7 * basin, basin + 20]) { const [x, y] = at(s, q); m++; if (open(x, y)) free++; }
    if (free / m < 0.9) return false;
    const c = at(0, -depth / 2), R = L / 2 + depth + 20;
    if (rail.some((p) => M.hypot(p.x - c[0], p.y - c[1]) < R)) return false;
    // Clear of every road already laid, the bridges over its water too.
    for (const k of g.edgesNear(c[0] - R - 60, c[1] - R - 60, c[0] + R + 60, c[1] + R + 60)) {
      const e = g.edges[k], a = g.nodes[e.a], b = g.nodes[e.b], clear = EURO_SPECS[e.cls].rightOfWayM / 2 + 6;
      for (let s = -L / 2; s <= L / 2 + 1; s += L / 8) for (const q of [-depth, -depth / 2, 0, basin / 2, basin]) if (distToSegment(at(s, q), [a.x, a.y], [b.x, b.y]) < clear) return false;
    }
    return true;
  }

  function street(p: Pt, f: { c: P2; v: P2 }): [Pt, Pt] | null {
    const near: { q: Pt; d: number; id: number }[] = [];
    g.nodes.forEach((n, id) => {
      const dd = M.hypot(n.x - p.x, n.y - p.y);
      if (dd > ACCESS_MAX_M || dd < 30 || !joined(id) || g.adj[id].some((k) => g.edges[k].cls !== "arterial" || g.edges[k].bridge)) return;
      if ((n.x - p.x) * f.v[0] + (n.y - p.y) * f.v[1] > -0.35 * dd) return;
      near.push({ q: { x: n.x, y: n.y }, d: dd, id });
    });
    near.sort((a, b) => a.d - b.d);
    for (const { q, id, d: l } of near.slice(0, 8)) {
      // (Not so close along another road that the two would be taken for one.)
      if (med && g.adj[id].some((k) => { const e = g.edges[k], v = g.nodes[e.a === id ? e.b : e.a]; return ((v.x - q.x) * (p.x - q.x) + (v.y - q.y) * (p.y - q.y)) / (l * (M.hypot(v.x - q.x, v.y - q.y) || 1)) > 0.92; })) continue;
      if (segmentWet(t, p, q) || (med ? [0.15, 0.3, 0.5, 0.7, 0.85, 0.95] : [0.5]).some((f) => insideOldTown(ot, p.x + f * (q.x - p.x), p.y + f * (q.y - p.y)))) continue;
      if (rail.some((_, k) => k + 1 < rail.length && segIntersect(p, q, rail[k], rail[k + 1]))) continue;
      return [p, q];
    }
    return null;
  }

  function layout(at: (s: number, q: number) => P2, access: [Pt, Pt]): PortResult {
    const rect = (s0: number, s1: number, q0: number, q1: number): Ring => {
      const r: Ring = [at(s0, q0), at(s1, q0), at(s1, q1), at(s0, q1)];
      const [a, b, c] = r;
      return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0 ? r : r.reverse();
    };
    const side = rng.next() < 0.5 ? 1 : -1, h = L / 2;
    const span = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);
    // The basin lies between two moles, one of them bent across its mouth.
    const mouth = span(-side * h, -side * (h - 0.55 * L));
    const piers = [rect(...span(side * h, side * (h - 6)), 0, basin), rect(...span(-side * h, -side * (h - 6)), 0, basin), rect(...mouth, basin - 6, basin)];
    const slip = span(side * (h - 12), side * (h - 24));
    const boats: Boat[] = [];
    const heading = (s: number, q: number) => { const a = at(0, 0), b = at(s, q); return M.atan2(b[1] - a[1], b[0] - a[0]); };
    const moor = (s: number, q: number, along: number, lengthM: number, sail: boolean) => {
      const p = at(s, q);
      if (open(p[0], p[1])) boats.push({ x: p[0], y: p[1], heading: along, lengthM, beamM: lengthM * 0.32, sail });
    };
    // Docks for yachts and sailing boats on the side away from the slipway, for fishing boats the quay.
    const docks: Ring[] = [], yachts = med && L >= 140 ? Math.max(1, Math.floor((0.6 * L - 30) / 40)) : 0, upTo = yachts ? 48 + 40 * (yachts - 1) + 16 : 0;
    for (let k = 0; k < yachts; k++) {
      const s = -side * (h - 38 - 40 * k), end = basin - 30;
      docks.push(rect(...span(s - 1.2, s + 1.2), 4, end));
      for (let q = 14; q < end; q += rng.range(4.4, 5.4)) for (const way of [-1, 1]) if (rng.next() < 0.84) {
        const len = rng.range(8, 13.5);
        moor(s + way * (len / 2 + 1.8), q, heading(-way, 0), len, rng.next() < 0.6);
      }
    }
    for (let s = -h + 34; s < h - 34; s += rng.range(15, 21)) if (!(-side * s > h - upTo) && rng.next() < 0.75) moor(s, 9.5, heading(rng.next() < 0.5 ? 1 : -1, 0), rng.range(10, 14), rng.next() < 0.2);
    for (const e of [h - 6, -h + 6]) for (let q = 24; q < basin - 14; q += rng.range(6, 8)) if (rng.next() < 0.7) {
      const len = rng.range(7, 10);
      moor(e - Math.sign(e) * (len / 2 + 1), q, heading(Math.sign(e), 0), len, rng.next() < 0.55);
    }
    const sheds: Ring[] = [];
    const n = med && L > 180 ? Math.round(L / 58) : L > 180 ? 3 : L > 90 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const s = n > 1 ? -h + 20 + ((L - 40) * (k + 0.5)) / n : -side * 0.25 * L, w = rng.range(20, 30) / 2, q0 = -depth + rng.range(6, 9);
      const r = rect(s - w, s + w, q0, q0 + 13);
      // Clear of the way in from the gate.
      if (Math.abs(s) - w > 6 && r.every(([x, y]) => !isWater(t, x, y))) sheds.push(r);
    }
    // Restaurants in a row by the yachts, their tables out on the quay.
    const tables: { house: Ring; deck: Ring }[] = [];
    if (med && L >= 140) for (let s = h - 16; s > -0.1 * L; s -= rng.range(25, 33)) {
      const w = rng.range(7, 10), c = -side * s;
      if (Math.abs(c) < w + 6 || h - Math.abs(c) < w + 3) continue;
      tables.push({ house: rect(c - w, c + w, -43, -31), deck: rect(c - w, c + w, -31, -23) });
    }
    // A light at the end of the mole, and the ferry on its outer side.
    const tip = -side * (h - 0.55 * L), light = at(tip - side * 3, basin - 3), ship = Math.min(0.5 * L, 105), berth = [0, 0.25, 0.5, 0.75, 1].map((f) => at(-side * h + side * (4 + f * ship), basin + 14));
    const ferry = med && population >= FERRY_MIN_POPULATION && berth.every((p) => sea(p[0], p[1])) && berth.every((_, i) => { const p = at(-side * h + side * (4 + (i / 4) * ship), basin + 60); return sea(p[0], p[1]); })
      ? { x: berth[2][0], y: berth[2][1], heading: heading(side, 0), lengthM: ship, beamM: 0.17 * ship, sail: false } : undefined;
    return {
      port: {
        site: rect(-h, h, -depth, 0), wharf: rect(-h, h, -13, 5), piers, craneRails: [], cranes: [], stacks: [], sheds,
        quay: [at(-h, 5), at(h, 5)], harbour: { boats, slipway: rect(slip[0], slip[1], -16, 13), ...(med ? { docks, light, tables: tables.filter((r) => [...r.house, ...r.deck].every(([x, y]) => !isWater(t, x, y))), ...(ferry ? { ferry } : {}) } : {}) },
      },
      cut: new Set(), access,
    };
  }
}
