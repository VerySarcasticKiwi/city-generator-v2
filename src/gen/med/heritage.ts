/** What two thousand years left in the middle of a Mediterranean town: the ruins of a Roman theatre or
 * temple, a fortress against the pirates, and public buildings in palaces and cloisters. */

import type { Block } from "../blocks";
import { pointInRing, type Building } from "../buildings";
import { distToLine, ringArea, ringCentroid, strip, type P2, type Ring } from "../geom";
import type { Rng } from "../rng";
import { fits, frame, type Landmark, type Plan, type SiteApi } from "../special/landmarks";
import { ccw, rect } from "../special/sitepack";
import { M } from "../dmath";
import { ZONE } from "../zoning";

type Part = Plan["parts"][number];
type Local = (a: number, c: number) => P2;

/** Smallest town with ruins to show, and how many of them do. */
const RUINS_MIN_POPULATION = 6_000, RUINS_CHANCE = 0.45;

const away = (p: P2, q: P2) => M.hypot(p[0] - q[0], p[1] - q[1]);
const round = (L: Local, a: number, c: number, r: number, n = 10): Ring => ccw(Array.from({ length: n }, (_, k) => L(a + r * M.cos((k / n) * 2 * Math.PI), c + r * M.sin((k / n) * 2 * Math.PI))));

/** The ruins, on open ground in or beside the old town. */
export function siteRuins(api: SiteApi, population: number, ot: { centre: P2; radiusM: number }, rng: Rng): void {
  const here = rng.next() < RUINS_CHANCE, first = rng.int(0, 2);
  if (!here || population < RUINS_MIN_POPULATION) return;
  const cands = api.blocksFor(1_900, 9_000, new Set([ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.park]), 0.6, true)
    .map((b) => ({ b, d: away(ringCentroid(b.outer), ot.centre) }))
    .filter((q) => q.d > 100 && q.d < ot.radiusM + 260)
    .map((q) => ({ ...q, score: Math.abs(q.d - 0.7 * ot.radiusM) / ot.radiusM + rng.next() }))
    .sort((a, b) => a.score - b.score || a.b.id - b.b.id);
  const kinds = [theatre, temple, foundations];
  for (let k = 0; k < 3; k++) for (const { b } of cands.slice(0, 20)) for (const which of [0, 1, 2]) {
    const f = frame(b, which), laid = f && kinds[(first + k) % 3](b, f, rng);
    if (!laid) continue;
    api.claim(b, { kind: "ruins", zone: api.zoneOf(b), dir: f.u, parking: [], label: laid.label, ground: [{ ring: ccw(b.outer), kind: "lawn" }, { ring: laid.floor, kind: "yard" }], parts: laid.parts });
    return;
  }
}

interface Laid { parts: Part[]; floor: Ring; label: P2 }
type Frame = NonNullable<ReturnType<typeof frame>>;
const stone = (ring: Ring, heightM: number, extra?: Part["extra"]): Part => ({ ring, heightM, floors: 1, kind: "ruin", extra: { roofHex: 0xd9ceb4, ...extra } });

/** Rows of seats in a half circle round the orchestra, and what is left of the stage wall. */
function theatre(b: Block, f: Frame, rng: Rng): Laid | null {
  for (const R of [38, 32, 27, 23, 19]) for (const at of [0.5, 0.35, 0.65]) {
    const s0 = f.s0 + at * (f.s1 - f.s0), t0 = 0.5 * (f.depth - R - 9), L: Local = (a, c) => f.at(s0 + a, t0 + c);
    if (t0 < 3 || !fits(b, rect(L, -R - 1, R + 1, -1, R + 9), 2)) continue;
    const parts: Part[] = [], rows = 5, in0 = 0.36 * R, step = (R - in0) / rows, N = 14;
    // The top rows have crumbled on one side.
    const gone = rng.int(2, 6), left = rng.next() < 0.5;
    for (let r = 0; r < rows; r++) for (let k = 0; k < N; k++) {
      const from = left ? k : N - 1 - k;
      if (from < gone && r > 1 + (from % 3)) continue;
      const p = (q: number, w: number): P2 => { const th = (w / N) * Math.PI; return L(q * M.cos(th), 8 + q * M.sin(th)); };
      const r0 = in0 + r * step, r1 = r0 + step;
      parts.push(stone(ccw([p(r0, k), p(r1, k), p(r1, k + 1), p(r0, k + 1)]), 0.9 + 1.25 * r));
    }
    for (const [a, w, h] of [[-0.62, 0.3, 4.5], [-0.2, 0.34, 7.5], [0.3, 0.24, 3]]) parts.push(stone(rect(L, a * R, (a + w) * R, 0, 1.6), h));
    return { parts, floor: ccw([...Array.from({ length: 13 }, (_, k): P2 => { const th = (k / 12) * Math.PI; return L(in0 * M.cos(th), 8 + in0 * M.sin(th)); }), L(-in0, 1.7), L(in0, 1.7)]), label: L(0, 0.5 * R) };
  }
  return null;
}

/** A temple on its steps: columns all round, some of them fallen, and the walls of the room inside. */
function temple(b: Block, f: Frame, rng: Rng): Laid | null {
  for (const [nx, ny, gap] of [[11, 6, 3.4], [9, 6, 3.2], [8, 5, 3.1]]) for (const at of [0.5, 0.35, 0.65]) {
    const w = (nx - 1) * gap, d = (ny - 1) * gap, s0 = f.s0 + at * (f.s1 - f.s0) - w / 2, t0 = (f.depth - d) / 2, L: Local = (a, c) => f.at(s0 + a, t0 + c);
    if (t0 < 6 || !fits(b, rect(L, -5, w + 5, -5, d + 5), 1)) continue;
    const base = 1.4, parts: Part[] = [stone(rect(L, -3, w + 3, -3, d + 3), 0.7), stone(rect(L, -1.6, w + 1.6, -1.6, d + 1.6), base, { baseM: 0.7 })];
    const standing = rng.range(0.55, 0.85), from = rng.next();
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      if (i > 0 && j > 0 && i < nx - 1 && j < ny - 1) continue;
      const u = rng.next(), stump = Math.abs(i / (nx - 1) - from) > standing;
      if (stump && u < 0.5) continue;
      parts.push(stone(round(L, i * gap, j * gap, 0.62, 8), base + (stump ? 1 + 2 * u : 8.2), { baseM: base }));
    }
    parts.push(stone(rect(L, 2 * gap, w - 2 * gap, 1.5 * gap, 1.5 * gap + 0.9), base + 2.2, { baseM: base }), stone(rect(L, 2 * gap, 2 * gap + 0.9, 1.5 * gap + 0.95, d - 1.5 * gap), base + 3.4, { baseM: base }));
    return { parts, floor: rect(L, -5, w + 5, -5, d + 5), label: L(w / 2, d / 2) };
  }
  return null;
}

/** Streets and rooms laid bare, their walls knee-high. */
function foundations(b: Block, f: Frame, rng: Rng): Laid | null {
  for (const [w, d] of [[70, 48], [56, 40], [44, 32], [34, 26]]) for (const at of [0.5, 0.3, 0.7]) {
    const s0 = f.s0 + at * (f.s1 - f.s0 - w), t0 = (f.depth - d) / 2, L: Local = (a, c) => f.at(s0 + a, t0 + c);
    if (t0 < 3 || !fits(b, rect(L, 0, w, 0, d), 2)) continue;
    const parts: Part[] = [];
    for (let a = 2; a + 9 < w; a += 12) for (let c = 2; c + 7 < d; c += 10) {
      const x = a + rng.range(7, 10), y = c + rng.range(5, 8), h = rng.range(0.6, 1.9), u = rng.next();
      if (u < 0.12) continue;
      parts.push(stone(rect(L, a, x, c, c + 0.7), h), stone(rect(L, a, a + 0.7, c + 0.75, y), h + 0.3));
      if (u < 0.75) parts.push(stone(rect(L, a + 0.75, x, y - 0.7, y), 0.8 * h));
      if (u > 0.4) parts.push(stone(rect(L, x - 0.7, x, c + 0.75, y - 0.75), 0.7 * h));
    }
    return { parts, floor: rect(L, 0, w, 0, d), label: L(w / 2, d / 2) };
  }
  return null;
}

/** A fortress: thick low ranges round a yard, a round tower at each corner. */
export function layOutFort(b: Block, zone: number): Plan | null {
  for (const which of [0, 1, 2]) {
    const f = frame(b, which);
    if (!f) continue;
    for (const [w, d] of [[64, 64], [54, 54], [46, 46], [40, 36], [34, 32]]) for (const t of [9, 7, 5]) for (const shift of [0.5, 0.3, 0.7]) {
      const s0 = f.s0 + shift * (f.s1 - f.s0 - w), thick = 8.5, R = 5.8, L: Local = (a, c) => f.at(s0 + a, t + c);
      if (!fits(b, rect(L, -R, w + R, -R, d + R), 0.5)) continue;
      const range = (ring: Ring): Part => ({ ring, heightM: 9, floors: 2, kind: "castle", roof: "flat" });
      return {
        kind: "castle", zone, dir: f.u, parking: [], label: L(w / 2, d / 2),
        ground: [{ ring: ccw(b.outer), kind: "lawn" }, { ring: rect(L, thick, w - thick, thick, d - thick), kind: "yard" }],
        parts: [
          range(rect(L, thick, w - thick, 0, thick)), range(rect(L, thick, w - thick, d - thick, d)), range(rect(L, 0, thick, 0, d)), range(rect(L, w - thick, w, 0, d)),
          ...([[0, 0], [w, 0], [w, d], [0, d]] as P2[]).map(([a, c]): Part => ({ ring: round(L, a, c, R, 16), heightM: 13, floors: 2, kind: "castle", roof: "flat" })),
        ],
      };
    }
  }
  return null;
}

/** A public building on a spot of w by d metres, in one of the shapes such buildings have. */
export function publicBuilding(L: Local, w: number, d: number, floors: number, u: number): { parts: Part[]; yard?: Ring } {
  const top = 4.4 * floors + 1, hall = 9.5;
  const part = (ring: Ring, roof: Part["roof"], heightM = top, f = floors): Part => ({ ring, heightM, floors: f, kind: "civic", roof });
  const around = Math.min(w, d) >= 2 * hall + 7;
  // A palace or a convent round its courtyard.
  if (around && u < 0.45) {
    const parts = [part(rect(L, 0, w, 0, hall), "hip"), part(rect(L, 0, w, d - hall, d), "hip"), part(rect(L, 0, hall, hall, d - hall), "gable"), part(rect(L, w - hall, w, hall, d - hall), "gable")];
    if (u < 0.18) parts.push(part(rect(L, w - 6.6, w - 0.6, 0.6, 6.6), "hip", top + 9));
    return { parts, yard: rect(L, hall, w - hall, hall, d - hall) };
  }
  // Two wings round a forecourt.
  if (d >= 2 * hall && w >= 3 * hall && u < 0.62) return { parts: [part(rect(L, 0, w, d - hall, d), "hip"), part(rect(L, 0, hall, 0, d - hall), "hip"), part(rect(L, w - hall, w, 0, d - hall), "hip")] };
  // A market hall of iron and glass, or a storehouse of old: long naves side by side.
  if (u < 0.8) {
    const n = Math.max(2, Math.round(d / 11));
    return { parts: Array.from({ length: n }, (_, k) => part(rect(L, 0, w, (k * d) / n, ((k + 1) * d) / n), "gable", 8.5 + (n % 2 && k === (n - 1) / 2 ? 2.5 : 0), 1)) };
  }
  // A plain front with a columned porch in the middle.
  return { parts: [part(rect(L, 0, w, 4, d), "hip"), part(rect(L, 0.32 * w, 0.68 * w, 0, 4), "flat", 0.72 * top)] };
}

/** What closes a cemetery in and lines its avenue: a wall all round with a gate, and the tombs of the
 * better families. */
export function cemeteryWalls(landmarks: Landmark[], rng: Rng): Building[] {
  const out: Building[] = [];
  const add = (r: Ring, kind: Building["kind"], heightM: number, look: Partial<Building>) => { const outer = ccw(r); out.push({ outer, kind, roof: "flat", floors: 1, heightM, residents: 0, parcel: -1, zone: ZONE.park, footprintM2: Math.abs(ringArea(outer)), ...look }); };
  for (const l of landmarks) {
    if (l.kind !== "cemetery") continue;
    const site = ccw(l.site), avenue = l.paths?.[0]?.path ?? [], gate = avenue[0], n = site.length;
    const inner = site.map((p, i): P2 => {
      const a = site[(i + n - 1) % n], b = site[(i + 1) % n], la = away(a, p) || 1, lb = away(p, b) || 1;
      const m: P2 = [-(p[1] - a[1]) / la - (b[1] - p[1]) / lb, (p[0] - a[0]) / la + (b[0] - p[0]) / lb], k = 1.4 / Math.max(1, m[0] * m[0] + m[1] * m[1]);
      return [p[0] + m[0] * k, p[1] + m[1] * k];
    });
    for (let i = 0; i < n; i++) {
      const a = inner[i], b = inner[(i + 1) % n], len = away(a, b), u: P2 = [(b[0] - a[0]) / (len || 1), (b[1] - a[1]) / (len || 1)];
      if (len < 1.5) continue;
      // Open where the avenue comes in.
      const s = gate ? (gate[0] - a[0]) * u[0] + (gate[1] - a[1]) * u[1] : -99, off = gate ? Math.abs((gate[0] - a[0]) * -u[1] + (gate[1] - a[1]) * u[0]) : 99;
      for (const [from, to] of off < 9 && s > 0 && s < len ? [[0, s - 3.6], [s + 3.6, len]] : [[0, len]]) if (to - from > 1.5) add(strip([a[0] + u[0] * from, a[1] + u[1] * from], [a[0] + u[0] * (to - 0.3), a[1] + u[1] * (to - 0.3)], 0.25), "wall", 2.6, { wallHex: 0xf1ece0, roofHex: 0xc9b79a });
    }
    let s = 0;
    for (let i = 1; i < avenue.length; i++) {
      const a = avenue[i - 1], b = avenue[i], len = away(a, b) || 1, u: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      for (let t = 0; t < len; t += 1) {
        s += 1;
        if (s < 40 || s % 7 !== 0) continue;
        for (const side of [1, -1]) {
          const c: P2 = [a[0] + u[0] * t - u[1] * 5.2 * side, a[1] + u[1] * t + u[0] * 5.2 * side], half = rng.range(1.2, 1.8), seat = rng.next();
          const ring: Ring = [[-half, -1.6], [half, -1.6], [half, 1.6], [-half, 1.6]].map(([p, q]): P2 => [c[0] + u[0] * p - u[1] * q, c[1] + u[1] * p + u[0] * q]);
          if (seat < 0.2 || !ring.every((p) => pointInRing(p, site)) || out.some((o) => o.kind === "tomb" && away(o.outer[0], c) < 5) || (l.paths ?? []).some((d, k) => k > 0 && distToLine(c, d.path) < 5)) continue;
          add(ring, "tomb", rng.range(2.6, 3.8), { roof: seat < 0.7 ? "gable" : "flat", wallHex: rng.pick([0xf0eadd, 0xe4dccb, 0xd9cfba]), roofHex: 0xcfc4ae, pitch: 0.5 });
        }
      }
    }
  }
  return out;
}
