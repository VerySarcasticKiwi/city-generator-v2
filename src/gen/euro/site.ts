/** Where a European city stands and how its people are spread.
 *
 * The old town stands on the bank of a river or lake if there is one (fresh water, power for mills
 * and a moat), else by a harbour, on level ground. The city that grew round it is compact: dense
 * right out to its edge and then open country, with the villages it swallowed as centres of their
 * own. */

import { isMed, type CityParams, type EuroParams } from "../../params";
import { reachShore } from "../med/seafront";
import { raiseHill } from "../med/site";
import { slopes, slopeSuitability, distanceToWater, type Centre, type DensityField } from "../density";
import { Noise2D } from "../noise";
import type { OldTown } from "../oldtown";
import { isWater } from "../roads/field";
import type { Pt } from "../roads/graph";
import type { Rng } from "../rng";
import { distanceTransform } from "../raster";
import { WATER, type Terrain } from "../terrain";
import type { Bounds } from "../types";
import type { P2, Ring } from "../geom";
import { M } from "../dmath";

type Euro = CityParams & { euro: EuroParams };

/** Directions the city's edge is measured in. */
const SPOKES = 72;

/** People per km² of built-up land: about 5,200 in a compact city, 1,900 in a spread-out one (most
 * European cities of this size have 2,500 to 4,500). Mediterranean ones are two fifths denser. */
export function builtDensity(p: Pick<CityParams, "sprawl" | "med">): number {
  return (5_200 - 3_300 * p.sprawl) * (p.med ? 1.42 : 1);
}

/** Density from which land is part of the city, people/km². */
export function euroUrbanThreshold(sprawl: number): number {
  return 700 - 400 * sprawl;
}

/** Mean radius of the city for its people, m. */
export function cityRadius(p: Pick<CityParams, "population" | "sprawl" | "med">): number {
  return 1000 * Math.sqrt(p.population / (builtDensity(p) * Math.PI));
}

/** Mean radius of the old walls, m, and the width of the park belt outside them. */
export function wallSize(p: Euro, bounds: Bounds): { wallM: number; beltM: number } {
  const usual = Math.min(700, 200 + 1.4 * Math.sqrt(p.population));
  const wallM = Math.min(usual * (0.7 + 0.6 * p.euro.oldTown), 0.24 * Math.min(bounds.widthM, bounds.heightM));
  const beltM = p.euro.greenBelt < 0.05 ? 0 : Math.min(25 + 65 * p.euro.greenBelt, 0.3 * wallM);
  return { wallM, beltM };
}

/** Farthest from fresh water that still counts as standing by it, m. */
const BY_WATER_M = 1500;

function placeCentres(t: Terrain, p: Euro, bounds: Bounds, rng: Rng, slope: Float32Array, toWater: Float32Array): Centre[] {
  const { cols, rows, cellM } = t;
  const W = bounds.widthM, H = bounds.heightM, side = Math.min(W, H);
  const { wallM, beltM } = wallSize(p, bounds);
  const R = wallM + beltM, Rc = Math.min(cityRadius(p), 0.45 * side);
  const land = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && !isWater(t, x, y);
  const k = (x: number, y: number) => Math.min(rows - 1, Math.floor(y / cellM)) * cols + Math.min(cols - 1, Math.floor(x / cellM));
  /** Level dry ground within r, 0..1. */
  const level = (x: number, y: number, r: number) => {
    let s = 0, n = 0;
    for (const f of [0.35, 0.7, 1]) for (let a = 0; a < 8; a++) {
      const X = x + r * f * M.cos((a * Math.PI) / 4), Y = y + r * f * M.sin((a * Math.PI) / 4);
      s += land(X, Y) ? slopeSuitability(slope[k(X, Y)]) : 0;
      n++;
    }
    return s / n;
  };
  const best = (tries: number, score: (x: number, y: number) => number): P2 | null => {
    let at: P2 | null = null, bs = -Infinity;
    for (let i = 0; i < tries; i++) {
      const x = rng.range(0, W), y = rng.range(0, H), u = rng.next();
      if (!land(x, y)) continue;
      const s = score(x, y) + 0.05 * u;
      if (s > bs) { bs = s; at = [x, y]; }
    }
    return at;
  };
  // Close enough for the bank to be one side of the town, with the square still on dry land.
  const bank = (d: number) => (p.water === "none" ? 0 : d < 0.45 * R ? d / (0.45 * R) - 0.5 : d < 0.95 * R ? 1 : Math.max(0, 1 - (d - 0.95 * R) / (BY_WATER_M - 0.95 * R)));
  const room = Math.min(0.32 * side, Rc + 300);
  const main = best(1500, (x, y) => {
    const off = M.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2));
    const edge = Math.min(x, y, W - x, H - y);
    return level(x, y, R) + 0.7 * level(x, y, 0.8 * Rc) + 1.6 * bank(toWater[k(x, y)]) - 0.6 * off * off - 2 * Math.max(0, 1 - edge / room);
  }) ?? [W / 2, H / 2];
  const centres: Centre[] = [{ x: main[0], y: main[1], weight: 1, kind: "main" }];
  const most = Math.min(p.centres, 1 + Math.floor(p.population / 5_000));
  const ideal = Math.max(R + 700, 0.68 * Rc), apart = Math.max(900, 0.55 * Rc);
  for (let s = 1; s < most; s++) {
    const q = best(700, (x, y) => {
      const d = M.hypot(x - main[0], y - main[1]);
      if (Math.min(x, y, W - x, H - y) < 350 || d < R + 500 || centres.slice(1).some((c) => M.hypot(c.x - x, c.y - y) < apart)) return -Infinity;
      return level(x, y, 300) + (toWater[k(x, y)] < 90 ? -1 : 0) - (1.2 * Math.abs(d - ideal)) / ideal;
    });
    if (!q || M.hypot(q[0] - main[0], q[1] - main[1]) > 1.8 * ideal) break;
    centres.push({ x: q[0], y: q[1], weight: rng.range(0.4, 0.6), kind: "sub" });
  }
  return centres;
}

export function buildEuroDensity(t: Terrain, params: CityParams, bounds: Bounds, rng: Rng): DensityField {
  const p = params as Euro;
  const { cols, rows, cellM, water } = t;
  const n = cols * rows, cellKm2 = (cellM / 1000) ** 2;
  let slope = slopes(t);
  const toWater = distanceToWater(t);
  const centres = placeCentres(t, p, bounds, rng, slope, toWater);
  if (isMed(p)) {
    raiseHill(t, centres[0], wallSize(p, bounds).wallM, p.med, rng);
    slope = slopes(t);
  }
  const texture = new Noise2D(rng);
  const people = new Float32Array(n), landValue = new Float32Array(n);
  const urban = euroUrbanThreshold(p.sprawl) * cellKm2;
  // Density falls from the centre to a clear edge, as steeply as the slider asks: level all the way
  // out at 0, less than half as dense near the edge as in the middle at 0.5, a small part of it at 1.
  const steep = 3.7 * M.pow(p.densityFalloff, 1.8);
  const shape = (r: number, Rc: number) => M.exp((-steep * r) / Rc) / (1 + M.exp((r - 0.95 * Rc) / (0.09 * Rc)));
  // Longer one way than another, as cities are that grew along their roads and valleys.
  const lobe = new Noise2D(rng);
  const c0 = centres[0];
  const stretch = (x: number, y: number) => {
    const dx = x - c0.x, dy = y - c0.y, l = M.hypot(dx, dy) || 1;
    return 1 + 0.34 * lobe.noise((1.5 * dx) / l + 4, (1.5 * dy) / l + 4);
  };
  /** Fills the field for a city of radius Rc; returns the built-up area, km². */
  const fill = (Rc: number): number => {
    let total = 0, top = 0;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      people[k] = landValue[k] = 0;
      if (water[k] !== WATER.land) continue;
      const x = (i + 0.5) * cellM, y = (j + 0.5) * cellM;
      let d = 0;
      centres.forEach((c, m) => { d += c.weight * shape(M.hypot(x - c.x, y - c.y), m ? 0.42 * Rc : Rc * stretch(x, y)); });
      // The edge wanders: fingers along the valleys, fields reaching in between.
      const v = d * slopeSuitability(slope[k]) * (1 + 0.3 * texture.fbm(x / 900, y / 900, 2));
      people[k] = v;
      total += v;
      landValue[k] = d;
      top = Math.max(top, d);
    }
    const f = p.population / (total || 1);
    let area = 0;
    for (let k = 0; k < n; k++) {
      people[k] *= f;
      if (people[k] >= urban) area += cellKm2;
      landValue[k] /= top || 1;
    }
    return area;
  };
  // Water and hills take land from the circle: the city spreads until it has the area it needs, or
  // reaches the edge of the map.
  const want = p.population / builtDensity(p), most = 0.62 * Math.min(bounds.widthM, bounds.heightM);
  let Rc = Math.min(cityRadius(p), most);
  for (let k = 0; k < 6 && fill(Rc) < want && Rc < most; k++) Rc = Math.min(most, Rc * 1.1);
  tidyEdge(people, urban, t, centres[0]);
  const shore = isMed(p) && reachShore(people, urban, t, slope, p.med.resort);
  // Farmland outside: a few people to the km², the rest live in the city.
  let farms = 0, inTown = 0;
  const farm = 12 * cellKm2;
  for (let k = 0; k < n; k++) {
    if (people[k] >= urban) inTown += people[k];
    else { people[k] = Math.min(people[k], farm); farms += people[k]; }
  }
  if (shore) shareTown(people, urban, p.population - farms);
  else if (inTown > 0) for (let k = 0; k < n; k++) if (people[k] >= urban) people[k] *= (p.population - farms) / inTown;

  // How far the city reaches in each direction, smoothed.
  const c = centres[0];
  const raw = Array.from({ length: SPOKES }, (_, a) => {
    const th = (a / SPOKES) * 2 * Math.PI;
    let out = 300;
    for (let r = 100; r < 1.6 * Rc + 400; r += 50) {
      const x = c.x + r * M.cos(th), y = c.y + r * M.sin(th);
      if (x < 0 || y < 0 || x >= bounds.widthM || y >= bounds.heightM) break;
      if (people[Math.min(rows - 1, Math.floor(y / cellM)) * cols + Math.min(cols - 1, Math.floor(x / cellM))] >= urban) out = r;
    }
    return out;
  });
  let extent = raw;
  for (let pass = 0; pass < 3; pass++) extent = extent.map((v, a) => (extent[(a + SPOKES - 1) % SPOKES] + 2 * v + extent[(a + 1) % SPOKES]) / 4);
  return { centres, people, landValue, gradientPerKm: 1000 / (0.42 * Rc), extent };
}

/** Spreads the people of a town over its land in proportion, but leaves none of it too empty to count as
 * the town's: a small one with a long shore would lose its edges otherwise. */
function shareTown(people: Float32Array, urban: number, total: number): void {
  const town: number[] = [];
  people.forEach((v, k) => { if (v >= urban) town.push(k); });
  const least = Math.min(1.05 * urban, (0.9 * total) / Math.max(1, town.length)), low = new Set<number>();
  for (let pass = 0; pass < 8; pass++) {
    let rest = 0;
    for (const k of town) if (!low.has(k)) rest += people[k];
    const f = (total - low.size * least) / (rest || 1), before = low.size;
    for (const k of town) if (!low.has(k) && people[k] * f < least) low.add(k);
    if (low.size > before && pass < 7) continue;
    for (const k of town) people[k] = low.has(k) ? least : people[k] * f;
    break;
  }
}

/** Streets reach into every corner of a city that they reach at all: its edge has no holes, no
 * slivers and no scraps out on their own. */
function tidyEdge(people: Float32Array, urban: number, t: Terrain, c: Centre): void {
  const { cols, rows, cellM, water } = t, n = cols * rows;
  const land = (k: number) => water[k] === WATER.land;
  let town = Uint8Array.from(people, (v) => (v >= urban ? 1 : 0));
  /** Everything within r of the marked cells (or, inverted, what is farther than r from the rest). */
  const grow = (m: Uint8Array, r: number, on: 0 | 1) => {
    const far = distanceTransform((k) => m[k] === on, cols, rows, cellM);
    return m.map((v, k) => (v === on || far[k] <= r ? on : 1 - on));
  };
  town = grow(grow(town, 130, 1), 130, 0);
  town = grow(grow(town, 170, 0), 170, 1);
  const seen = new Uint8Array(n), kept: number[] = [];
  let start = -1, near = Infinity;
  for (let k = 0; k < n; k++) if (town[k]) {
    const r = M.hypot(((k % cols) + 0.5) * cellM - c.x, (((k / cols) | 0) + 0.5) * cellM - c.y);
    if (r < near) { near = r; start = k; }
  }
  if (start < 0) return;
  // Both banks of a river belong to the city, so the search crosses water.
  const wide = grow(town, 90, 1);
  seen[start] = 1;
  kept.push(start);
  for (let q = 0; q < kept.length; q++) {
    const k = kept[q], i = k % cols;
    for (const m of [i > 0 ? k - 1 : -1, i < cols - 1 ? k + 1 : -1, k - cols, k + cols]) {
      if (m < 0 || m >= n || seen[m] || !(wide[m] || !land(m))) continue;
      seen[m] = 1;
      kept.push(m);
    }
  }
  for (let k = 0; k < n; k++) {
    if (!land(k)) continue;
    if (town[k] && seen[k]) people[k] = Math.max(people[k], 1.15 * urban);
    else people[k] = Math.min(people[k], 0.5 * urban);
  }
}

/** Usual size of a village. */
export const villagePeople = (population: number): number => Math.max(420, Math.min(900, 0.012 * population));
/** Size of the smallest hamlet with a street plan of its own. */
export const HAMLET_PEOPLE = 170;

/** Gives a village on each of the sites a share of the population. */
export function settleVillages(d: DensityField, t: Terrain, params: CityParams, sites: { x: number; y: number; angle: number }[], usual: number, rng: Rng): void {
  const { cols, rows, cellM, water } = t, cellKm2 = (cellM / 1000) ** 2;
  const urban = euroUrbanThreshold(params.sprawl) * cellKm2;
  let moved = 0;
  const before = d.people.reduce((s, v) => s + v, 0);
  d.villages = sites.map((s) => {
    const people = Math.max(HAMLET_PEOPLE, usual * rng.range(0.7, 1.4));
    // Longer along the street than across it.
    const long = 1000 * Math.sqrt((people / 2_300) * (1.5 / Math.PI)), short = long / 1.5;
    const ux = M.cos(s.angle), uy = M.sin(s.angle), cells: number[] = [];
    for (let j = Math.max(0, Math.floor((s.y - long) / cellM)); j <= Math.min(rows - 1, Math.floor((s.y + long) / cellM)); j++)
      for (let i = Math.max(0, Math.floor((s.x - long) / cellM)); i <= Math.min(cols - 1, Math.floor((s.x + long) / cellM)); i++) {
        const dx = (i + 0.5) * cellM - s.x, dy = (j + 0.5) * cellM - s.y, k = j * cols + i;
        if (water[k] === WATER.land && ((dx * ux + dy * uy) / long) ** 2 + ((-dx * uy + dy * ux) / short) ** 2 < 1) cells.push(k);
      }
    for (const k of cells) d.people[k] = Math.max(1.3 * urban, people / Math.max(1, cells.length));
    moved += people;
    return { x: s.x, y: s.y, radiusM: long, angle: s.angle, people };
  });
  if (!sites.length) return;
  const inVillage = (x: number, y: number) => d.villages!.some((v) => M.hypot(v.x - x, v.y - y) <= v.radiusM);
  const f = Math.max(0.5, 1 - moved / before);
  for (let k = 0; k < d.people.length; k++) {
    if (d.people[k] >= urban && !inVillage(((k % cols) + 0.5) * cellM, (((k / cols) | 0) + 0.5) * cellM)) d.people[k] = Math.max(1.02 * urban, d.people[k] * f);
  }
  const g = params.population / d.people.reduce((s, v) => s + v, 0);
  if (g > 1) for (let k = 0; k < d.people.length; k++) d.people[k] *= g;
}

/** Distance from the main centre to the edge of the city in direction `th`, m. */
export function extentAt(d: DensityField, th: number): number {
  const e = d.extent!, f = (((th / (2 * Math.PI)) % 1) + 1) % 1 * e.length, i = Math.floor(f) % e.length;
  return e[i] * (1 - (f - Math.floor(f))) + e[(i + 1) % e.length] * (f - Math.floor(f));
}

/** How far out a point lies: 0 at the main centre, 1 at the edge of the city. */
export function farOut(d: DensityField, x: number, y: number): number {
  const dx = x - d.centres[0].x, dy = y - d.centres[0].y;
  return M.hypot(dx, dy) / extentAt(d, M.atan2(dy, dx));
}

/** Share of the Mediterranean old towns by the sea with a quay before them instead of a beach. */
const QUAY_CHANCE = 0.65;

/** Largest town that may do without a ring road round its old centre. */
const RINGLESS_MAX_POPULATION = 15_000;

/** The old town, in one of the layouts such towns have:
 *
 *  - grown: an irregular ring where the walls stood, with lanes that spread out from the market;
 *  - long: the same, stretched along the river bank or the high street;
 *  - planned: a rounded rectangle with a grid of streets round a large square, as founded towns and
 *    Renaissance ideal cities were.
 *
 * A park belt lies outside the walls with the ring road round that; some small towns have neither.
 * `outline` is the line of the ring road, `core` the walls (left out where there is no belt between
 * them). */
export function planEuroOldTown(t: Terrain, d: DensityField, bounds: Bounds, params: CityParams, rng: Rng): OldTown {
  const c = d.centres[0], euro = (params as Euro).euro;
  const kind = rng.next(), plan = kind < 0.24 ? "planned" : kind < 0.5 ? "long" : "grown";
  const ringless = rng.next() < 0.5 && params.population <= RINGLESS_MAX_POPULATION && euro.greenBelt <= 0.5;
  const size = wallSize(params as Euro, bounds), wallM = size.wallM, beltM = ringless ? 0 : size.beltM;
  const R = wallM + beltM;
  const rough = plan === "planned" ? 0.2 : 1;
  const wave = [2, 3, 4, 5].map((k) => ({ k, a: (rough * rng.range(0.03, 0.1)) / Math.sqrt(k - 1), p: rng.range(0, 2 * Math.PI) }));
  const stretch = plan === "long" ? rng.range(0.52, 0.66) : plan === "planned" ? rng.range(0.7, 0.95) : rng.range(0.76, 0.95);
  const bank = bankAlong(t, c, R * 1.6), axis = bank ?? rng.range(0, Math.PI);
  // Mediterranean towns come in more shapes, and most of those by the sea have a quay before them.
  const med = isMed(params), quay = med && rng.next() < QUAY_CHANCE && bank !== null, clear = quay ? 26 : 40;
  const bastions = med && plan !== "planned" && rng.next() < 0.6 ? cornered(rng) : null;
  const N = 64;
  let radii: number[] = [];
  for (let i = 0; i < N; i++) {
    const th = (i / N) * 2 * Math.PI, cx = M.cos(th), sy = M.sin(th);
    const u = Math.abs(M.cos(th - axis)), v = Math.abs(M.sin(th - axis)) / stretch;
    const round = plan === "planned" ? 0.93 * M.pow(M.pow(u, 5) + M.pow(v, 5), 0.2) : M.hypot(u, v);
    let r = (R * Math.sqrt(stretch) * (bastions ? bastions(th - axis) : 1 + wave.reduce((s, q) => s + q.a * M.sin(q.k * th + q.p), 0))) / round;
    // The nearest bank is as far as the town goes; down to a quay it goes a little farther than elsewhere.
    for (let s = 60; s < (quay ? Math.max(r + 40, 1.5 * R) : r + 40); s += 10) {
      const x = c.x + s * cx, y = c.y + s * sy;
      if (x < 60 || y < 60 || x > bounds.widthM - 60 || y > bounds.heightM - 60 || isWater(t, x, y)) { r = Math.max(110, s - clear); break; }
    }
    radii.push(r);
  }
  for (let pass = 0; pass < (plan === "planned" || bastions ? 1 : 4); pass++) radii = radii.map((r, i) => Math.min(r, (radii[(i + N - 1) % N] + 2 * r + radii[(i + 1) % N]) / 4));
  const at = (r: number, i: number): P2 => [c.x + r * M.cos((i / N) * 2 * Math.PI), c.y + r * M.sin((i / N) * 2 * Math.PI)];
  const outline: Ring = radii.map(at);
  const core: Ring | undefined = beltM ? radii.map((r, i) => at(Math.max(85, r - beltM), i)) : undefined;
  // Market square: four- or five-sided, 90 to 130 m across in a large town; a planned town has a
  // straight-sided one of up to 150 by 100 m.
  const inner = Math.min(...radii) - beltM;
  const usual = Math.min(72, 36 + 0.11 * Math.sqrt(params.population)) * rng.range(0.9, 1.15), square: Ring = [];
  if (plan === "planned") {
    const half = Math.min(0.42 * inner, 1.05 * usual), other = half * rng.range(0.62, 0.95), u: P2 = [M.cos(axis), M.sin(axis)];
    for (const [a, b] of [[-half, -other], [half, -other], [half, other], [-half, other]]) square.push([c.x + u[0] * a - u[1] * b, c.y + u[1] * a + u[0] * b]);
  } else {
    const n = rng.int(4, 5), rot = rng.range(0, 2 * Math.PI), sr = Math.min(0.42 * inner, usual);
    for (let i = 0; i < n; i++) {
      const th = rot + ((i + rng.range(-0.12, 0.12)) / n) * 2 * Math.PI, r = sr * rng.range(0.88, 1.12);
      square.push([c.x + r * M.cos(th), c.y + r * M.sin(th)]);
    }
  }
  return { centre: [c.x, c.y], radiusM: R, outline, square, ...(core ? { core } : {}), ...(plan === "planned" ? { gridAxis: axis } : {}), ...(ringless ? { ringless: true as const } : {}), ...(quay ? { quay: true as const } : {}) };
}

/** An outline of straight walls from corner to corner: its distance from the middle in each direction, in
 * mean radii. Some reach out to one side, as towns on a headland or up a slope do. */
function cornered(rng: Rng): (th: number) => number {
  const n = rng.int(4, 7), turn = rng.range(0, 2 * Math.PI), out = rng.range(0, 0.3), to = rng.range(0, 2 * Math.PI);
  const corners = Array.from({ length: n }, (_, i): P2 => {
    const th = turn + ((i + rng.range(-0.24, 0.24)) / n) * 2 * Math.PI, r = rng.range(0.98, 1.3) * (1 + out * M.cos(th - to));
    return [r * M.cos(th), r * M.sin(th)];
  });
  return (th) => {
    const u: P2 = [M.cos(th), M.sin(th)];
    for (let i = 0; i < n; i++) {
      const a = corners[i], b = corners[(i + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], det = u[0] * ey - u[1] * ex;
      if (Math.abs(det) < 1e-9) continue;
      const r = (a[0] * ey - a[1] * ex) / det, w = (a[0] * u[1] - a[1] * u[0]) / det;
      if (r > 0 && w >= -1e-9 && w <= 1 + 1e-9) return Math.max(0.6, Math.min(1.5, r));
    }
    return 1;
  };
}

/** Direction of the nearest bank within `reach` of a point, or null where there is no water. */
function bankAlong(t: Terrain, c: { x: number; y: number }, reach: number): number | null {
  let sx = 0, sy = 0;
  for (let i = 0; i < 32; i++) {
    const cx = M.cos((i / 32) * 2 * Math.PI), sy0 = M.sin((i / 32) * 2 * Math.PI);
    for (let s = 60; s < reach; s += 20) {
      const x = c.x + s * cx, y = c.y + s * sy0;
      if (x < 0 || y < 0 || x >= t.cols * t.cellM || y >= t.rows * t.cellM) break;
      if (isWater(t, x, y)) { sx += cx / s; sy += sy0 / s; break; }
    }
  }
  return M.hypot(sx, sy) < 1e-4 ? null : M.atan2(sy, sx) + Math.PI / 2;
}

/** The streets of a planned town: straight, square to each other, from wall to wall, those along the
 * sides of the market square first; now and then a stretch is missing. */
export function gridLanes(ot: OldTown, rng: Rng, add: (a: Pt, b: Pt) => boolean): void {
  const [cx, cy] = ot.centre, q = ot.square, N = ot.outline.length;
  const u: P2 = [M.cos(ot.gridAxis!), M.sin(ot.gridAxis!)], v: P2 = [-u[1], u[0]];
  const half = [q, [q[1], q[2]] as Ring].map(([a, b]) => M.hypot(b[0] - a[0], b[1] - a[1]) / 2);
  const reach = 2 * Math.max(...ot.outline.map((p) => M.hypot(p[0] - cx, p[1] - cy)));
  for (let i = 0; i < 4; i++) add({ x: q[i][0], y: q[i][1] }, { x: q[(i + 1) % 4][0], y: q[(i + 1) % 4][1] });
  for (const fam of [0, 1]) {
    const along = fam ? v : u, across = fam ? u : v, edge = half[1 - fam], clear = half[fam];
    const offsets: number[] = [];
    for (const side of [1, -1]) for (let o = edge; o < reach; o += fam ? rng.range(62, 100) : rng.range(46, 66)) offsets.push(side * o);
    for (const o of offsets) {
      const tilt = Math.abs(Math.abs(o) - edge) < 1 ? 0 : rng.range(-0.02, 0.02);
      const at = (s: number): Pt => ({ x: cx + along[0] * s + across[0] * (o + tilt * s), y: cy + along[1] * s + across[1] * (o + tilt * s) });
      // Where the line meets the walls.
      const a = at(-reach), b = at(reach), ts: number[] = [];
      for (let i = 0; i < N; i++) {
        const p = ot.outline[i], r = ot.outline[(i + 1) % N], ex = r[0] - p[0], ey = r[1] - p[1], dx = b.x - a.x, dy = b.y - a.y, det = dx * ey - dy * ex;
        if (Math.abs(det) < 1e-9) continue;
        const s = ((p[0] - a.x) * ey - (p[1] - a.y) * ex) / det, w = ((p[0] - a.x) * dy - (p[1] - a.y) * dx) / det;
        if (w >= 0 && w < 1 && s > 0 && s < 1) ts.push((2 * s - 1) * reach);
      }
      if (ts.length < 2) continue;
      const s0 = Math.min(...ts), s1 = Math.max(...ts);
      if (s1 - s0 < 60) continue;
      // From the middle outwards, so that both ends reach the walls.
      const gap = Math.abs(o) < edge + 1 && Math.abs(o) > edge - 1 ? 0 : rng.next() < 0.3 ? rng.range(0.25, 0.75) : 0;
      for (const [from, to] of [[0.5 * (s0 + s1), s1], [0.5 * (s0 + s1), s0]]) {
        const n = Math.max(1, Math.round(Math.abs(to - from) / 25));
        for (let i = 0; i < n; i++) {
          const f = from + ((to - from) * i) / n, g = from + ((to - from) * (i + 1)) / n, m = (f + g) / 2;
          // Not across the square, whose sides are laid already.
          if (Math.abs(o) < edge + 1 && Math.abs(m) < clear) continue;
          if (gap && Math.abs((m - s0) / (s1 - s0) - gap) < 0.09) continue;
          if (!add(at(f), at(g))) break;
        }
      }
    }
  }
}

/** The part of an old town inside its walls (everything within the ring road where there is no belt). */
export function withinWalls(ot: OldTown): OldTown {
  return ot.core ? { ...ot, outline: ot.core } : ot;
}
