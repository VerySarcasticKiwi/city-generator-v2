/** The countryside round a European city: land that has been farmed for a thousand years.
 *
 * The open land is one patchwork of fields. It falls into tracts of some 25 hectares, each ploughed
 * its own way, and those into long narrow fields under different crops. What is steep, poor or far
 * from the villages is wood, with straight edges where it meets the fields. Near the houses lie
 * meadows, orchards and allotment gardens. Hedges run along some of the field edges, and trees line
 * the main roads out of town. */

import { boundsOf, clipHalfPlane, distToSegment, ringArea, ringCentroid, type P2, type Ring } from "../geom";
import type { Block } from "../blocks";
import { pointInRing } from "../buildings";
import type { Parcel } from "../parcels";
import { ZONE } from "../zoning";
import { difference, type MultiPolygon } from "../clip";
import { Noise2D } from "../noise";
import { distanceTransform } from "../raster";
import type { RoadGraph } from "../roads/graph";
import { EURO_SPECS } from "../roads/classes";
import type { Rng } from "../rng";
import { FOREST_CELL_M, FOREST_SPECIES, markPolygon, type Forest, type ForestTrees } from "../special/forest";
import { M } from "../dmath";

export type Crop = "wheat" | "barley" | "rapeseed" | "maize" | "beet" | "soy" | "ploughed" | "meadow" | "pasture" | "orchard" | "allotment"
  // Mediterranean country.
  | "olive" | "vineyard" | "citrus" | "almond" | "stubble" | "drygrass" | "scrub" | "greenhouse";

export interface Field {
  /** Outer ring, then holes. */
  rings: Ring[];
  crop: Crop;
  /** Direction it is ploughed in, radians. */
  angle: number;
  areaM2: number;
}

/** Mean spacing of the tracts, m. */
const TRACT_M = 500;
/** A piece of land smaller than this round an American town is no field, m². */
const US_BIT_M2 = 12_000;
/** Grass left between two fields, m on each side. */
const BAULK_M = 1.1;
/** Fields with less of their land open than this are left out (they are under the town). */
const MIN_OPEN = 0.08;
/** The least a field or a garden plot has left once streets and lots are taken out, m². */
const FIELD_MIN_M2 = 250, GARDEN_MIN_M2 = 90;
const CROPS: [Crop, number][] = [["wheat", 27], ["barley", 14], ["rapeseed", 10], ["maize", 14], ["beet", 10], ["ploughed", 9], ["meadow", 11], ["pasture", 5]];
/** Mediterranean farmland: what is planted with trees and vines, and the rest. */
const GROVES: [Crop, number][] = [["olive", 52], ["vineyard", 28], ["citrus", 11], ["almond", 9]];
const DRY_LAND: [Crop, number][] = [["stubble", 34], ["drygrass", 34], ["ploughed", 14], ["scrub", 18]];
/** Trees of the groves: distance along the row and between rows, m, and their kind. */
const PLANTED: Partial<Record<Crop, { along: number; between: number; r: [number, number]; h: [number, number]; species: (typeof FOREST_SPECIES)[number] }>> = {
  olive: { along: 7.5, between: 8, r: [2.1, 2.9], h: [4, 5.6], species: "olive" }, citrus: { along: 5, between: 6, r: [1.7, 2.1], h: [3.2, 4.2], species: "orange" },
  almond: { along: 7, between: 7, r: [1.9, 2.5], h: [4, 5.2], species: "almond" },
};
/** Share of the land under glass where it is grown so, and the width of a greenhouse, m. */
const GLASS_SHARE = 0.2, SPAN_M = 32;
/** Above this much open country the trees of the groves stand farther apart, m². */
const GROVE_AREA_M2 = 36e6;

export interface CountryInput {
  /** Cells of a FOREST_CELL_M grid in use for anything else. */
  taken: Uint8Array;
  cols: number;
  rows: number;
  w: number;
  h: number;
  roads: RoadGraph;
  water: Ring[][];
  /** Streets with their verges, lots, the railway and everything else no field reaches into. */
  used: Ring[];
  /** How far out a place lies: 1 at the edge of the city. */
  farOut: (x: number, y: number) => number;
  /** Distance to the nearest village, m. */
  toVillage: (x: number, y: number) => number;
  slope: (x: number, y: number) => number;
  /** Share of the countryside that is woodland. */
  woods: number;
  /** Vegetables are grown under glass and plastic here. */
  glass?: boolean;
  /** Country round an American town (src/gen/us/country.ts). */
  america?: { crops: [Crop, number][]; fieldM2: [number, number]; square: boolean; treeLines: number };
  /** Mediterranean country, with this share of the farmland under groves and vines. */
  groves?: number;
}

export interface Countryside {
  fields: Field[];
  /** Outlines of the greenhouses. */
  glass: Ring[];
  /** `taken` with everything marked that is not to be wooded. */
  noWood: Uint8Array;
  /** Hedgerow, orchard and roadside trees. */
  trees: ForestTrees;
}

/** A block larger than this may be open country with roads all round it, m². */
const OPEN_BLOCK_M2 = 40_000;

/** The land of the blocks that fields keep off: all of a block in town, but only the lots of a large
 * one, which may be a piece of country between the motorway and the main roads. */
export function builtLand(blocks: Block[], parcels: Parcel[], fillMiddles = false): Ring[] {
  const large = blocks.map((b) => b.areaM2 > OPEN_BLOCK_M2);
  if (fillMiddles) {
    // Also those with land behind the lots that belongs to none of them.
    const lots = new Float64Array(blocks.length);
    for (const p of parcels) lots[p.block] += p.areaM2;
    blocks.forEach((b, k) => { if (b.areaM2 - lots[k] > 250) large[k] = true; });
  }
  return [...blocks.filter((_, k) => !large[k]).map((b) => b.outer), ...parcels.filter((p) => large[p.block]).map((p) => p.outer)];
}

/** Whether a park lot is one, and not country that a park only touches. */
export function mostlyPark(p: Parcel, zoneAt: (x: number, y: number) => number): boolean {
  if (p.areaM2 < OPEN_BLOCK_M2) return true;
  const [x0, y0, x1, y1] = boundsOf(p.outer);
  let n = 0, park = 0;
  for (let y = y0 + 10; y < y1; y += 20) for (let x = x0 + 10; x < x1; x += 20) {
    if (!pointInRing([x, y], p.outer)) continue;
    n++;
    if (zoneAt(x, y) === ZONE.park) park++;
  }
  return park >= 0.5 * n;
}

export function layCountryside(o: CountryInput, rng: Rng): Countryside {
  const us = o.america;
  const { taken, cols, rows, w, h } = o, cell = FOREST_CELL_M, south = o.groves !== undefined;
  const lie = new Noise2D(rng), wild = new Noise2D(rng);
  type Plot = { ring: Ring; angle: number; u: number; v: number; tract: number };
  const plots: Plot[] = [];

  // Tracts: the land nearest to each of a loose grid of points.
  const nx = Math.max(1, Math.round(w / TRACT_M)), ny = Math.max(1, Math.round(h / TRACT_M));
  const seeds: P2[] = [];
  for (let j = -1; j <= ny; j++) for (let i = -1; i <= nx; i++) seeds.push([((i + rng.range(0.1, 0.9)) * w) / nx, ((j + rng.range(0.1, 0.9)) * h) / ny]);
  seeds.forEach((s, k) => {
    const turn = rng.range(-0.35, 0.35), size = rng.range(...(us?.fieldM2 ?? [9_000, 34_000] as [number, number])) * (south ? 0.55 : 1), narrow = rng.range(us ? 1.2 : 2, us ? 2.4 : 4.5) * (south ? 0.62 : 1);
    let ring: Ring = [[0, 0], [w, 0], [w, h], [0, h]];
    for (let m = 0; m < seeds.length && ring.length > 2; m++) {
      const q = seeds[m];
      if (m === k || M.hypot(q[0] - s[0], q[1] - s[1]) > 4 * TRACT_M) continue;
      ring = clipHalfPlane(ring, [(s[0] + q[0]) / 2, (s[1] + q[1]) / 2], [s[0] - q[0], s[1] - q[1]]);
    }
    if (ring.length < 3) return;
    const angle = us?.square ? 0 : Math.PI * lie.noise(s[0] / 2200, s[1] / 2200) + turn;
    const ax: P2 = [M.cos(angle), M.sin(angle)], ay: P2 = [-ax[1], ax[0]];
    const split = (r: Ring, target: number, depth: number): void => {
      const area = Math.abs(ringArea(r));
      if (area < 250) return;
      if (area < target || depth > 12) { plots.push({ ring: r, angle, u: rng.next(), v: rng.next(), tract: k }); return; }
      const along = r.map((p) => p[0] * ax[0] + p[1] * ax[1]), across = r.map((p) => p[0] * ay[0] + p[1] * ay[1]);
      const a0 = Math.min(...along), a1 = Math.max(...along), c0 = Math.min(...across), c1 = Math.max(...across);
      const t = rng.range(0.38, 0.62), lengthwise = (a1 - a0) < narrow * (c1 - c0);
      const [d, at] = lengthwise ? [ay, c0 + t * (c1 - c0)] : [ax, a0 + t * (a1 - a0)];
      const on: P2 = [d[0] * at, d[1] * at];
      for (const n of [d, [-d[0], -d[1]] as P2]) { const half = clipHalfPlane(r, on, n); if (half.length > 2) split(half, target * rng.range(0.8, 1.25), depth + 1); }
    };
    split(ring, size, 0);
  });

  // What each has of open land.
  const id = new Uint32Array(cols * rows), one = new Uint8Array(cols * rows);
  const open = new Float64Array(plots.length), whole = new Float64Array(plots.length);
  plots.forEach((p, k) => {
    markPolygon(one, [p.ring], cols, rows);
    const [x0, y0, x1, y1] = boundsOf(p.ring);
    for (let j = Math.max(0, Math.floor(y0 / cell)); j <= Math.min(rows - 1, Math.floor(y1 / cell)); j++) for (let i = Math.max(0, Math.floor(x0 / cell)); i <= Math.min(cols - 1, Math.floor(x1 / cell)); i++) {
      const c = j * cols + i;
      if (!one[c]) continue;
      one[c] = 0;
      id[c] = k + 1;
      whole[k]++;
      if (!taken[c]) open[k]++;
    }
  });

  // Woods where the land is steep, poor and far from the houses, whole fields at a time.
  const mid = plots.map((p) => ringCentroid(p.ring));
  const out = mid.map((p) => o.farOut(p[0], p[1]));
  const score = plots.map((p, k) => {
    const [x, y] = mid[k], near = o.toVillage(x, y);
    if (out[k] < 1.08 || near < 380 || !open[k]) return -Infinity;
    return 1.5 * wild.fbm(x / 1300, y / 1300, 2) + 5 * o.slope(x, y) + 0.35 * Math.min(1, out[k] - 1) + 0.25 * Math.min(1, near / 1500) + 0.1 * p.v;
  });
  const order = plots.map((_, k) => k).filter((k) => score[k] > -Infinity).sort((a, b) => score[b] - score[a] || a - b);
  let total = 0;
  for (const v of open) total += v;
  const isWood = new Uint8Array(plots.length);
  // The fashions of a tract: neighbours grow the same.
  const alike = (tract: number, salt: number) => ((Math.imul(tract + salt, 0x9e3779b1) >>> 4) % 1009) / 1009;
  const sparse = Math.max(1, Math.sqrt((total * cell * cell) / GROVE_AREA_M2));
  let left = o.woods * total;
  for (const k of order) { if (left <= 0) break; isWood[k] = 1; left -= open[k]; }

  const noWood = taken.slice();
  for (let c = 0; c < noWood.length; c++) if (id[c] === 0 || !isWood[id[c] - 1]) noWood[c] = 1;

  // Crops, meadows and gardens.
  const fields: Field[] = [], glass: Ring[] = [];
  const tx: number[] = [], ty: number[] = [], tr: number[] = [], th: number[] = [], ts: number[] = [];
  const clear = distanceTransform((c) => taken[c] === 1, cols, rows, cell);
  const plant = (x: number, y: number, r: number, height: number, species: (typeof FOREST_SPECIES)[number], room: number) => {
    if (x < 3 || y < 3 || x > w - 3 || y > h - 3) return;
    const c = Math.min(rows - 1, Math.floor(y / cell)) * cols + Math.min(cols - 1, Math.floor(x / cell));
    if (taken[c] || clear[c] < room || !noWood[c]) return;
    tx.push(x); ty.push(y); tr.push(r); th.push(height); ts.push(FOREST_SPECIES.indexOf(species));
  };
  const used = boxIndex(o.used, w, h);
  const add = (ring: Ring, crop: Crop, angle: number, wet: boolean): number => {
    const cut = used(boundsOf(ring)).map((r) => [r] as Ring[]);
    let parts: MultiPolygon = [[ring]];
    try {
      if (wet) parts = difference([ring], o.water as MultiPolygon);
      if (cut.length && parts.length) {
        const land = parts;
        parts = difference(land, ...(cut as MultiPolygon));
        // Many lots side by side can confuse the clipper, which then misses some: one at a time.
        const missed = () => cut.some(([r]) => { const c = ringCentroid(r); return pointInRing(c, r) && parts.some((q) => pointInRing(c, q[0]) && !q.slice(1).some((x) => pointInRing(c, x))); });
        if (missed()) {
          parts = land;
          for (const r of cut) if (parts.length) parts = difference(parts, [r] as MultiPolygon);
          if (missed()) return 0;
        }
      }
    } catch { return 0; } // numerical trouble in the clipper: left as rough grass
    let got = 0;
    for (const rings of parts) {
      const areaM2 = Math.abs(ringArea(rings[0])) - rings.slice(1).reduce((s, r) => s + Math.abs(ringArea(r)), 0);
      if (areaM2 < (us ? 120 : crop === "allotment" ? GARDEN_MIN_M2 : FIELD_MIN_M2)) continue;
      // The odd bits of land an American town leaves over are rough grass with a few trees.
      const at = ringCentroid(rings[0]), bit = us && (areaM2 < US_BIT_M2 || (areaM2 < 5 * US_BIT_M2 && o.farOut(at[0], at[1]) < 1.06));
      fields.push({ rings, crop: bit ? "meadow" : crop, angle, areaM2 });
      if (bit) {
        const [bx, by, cx, cy] = boundsOf(rings[0]), n = Math.round(((cx - bx) * (cy - by)) / 420);
        for (let k = 0; k < n; k++) {
          const q: P2 = [rng.range(bx, cx), rng.range(by, cy)], big = rng.next(), kind = rng.next();
          if (pointInRing(q, rings[0]) && !rings.slice(1).some((r) => pointInRing(q, r))) plant(q[0], q[1], 1.8 + 2.4 * big, 5 + 7 * big, kind < 0.4 ? "oak" : kind < 0.7 ? "maple" : "birch", 5);
        }
      }
      got += areaM2;
    }
    return got;
  };
  const waterBoxes = o.water.map((r) => ({ r, box: boundsOf(r[0]) }));
  plots.forEach((p, k) => {
    if (isWood[k] || !whole[k] || open[k] / whole[k] < (us ? 0 : MIN_OPEN)) return;
    const [x0, y0, x1, y1] = boundsOf(p.ring), [mx, my] = mid[k];
    const wet = waterBoxes.some(({ box: b }) => b[0] < x1 && b[2] > x0 && b[1] < y1 && b[3] > y0);
    const ring = inset(p.ring, BAULK_M);
    if (ring.length < 3) return;
    const homes = Math.min(o.toVillage(mx, my), out[k] < 1.12 ? 0 : Infinity), built = 1 - open[k] / whole[k];
    let crop: Crop;
    if (south) {
      const from = (list: [Crop, number][], u: number) => { let s = u * list.reduce((a, c) => a + c[1], 0); return list.find((c) => (s -= c[1]) < 0)?.[0] ?? list[0][0]; };
      const own = p.v * 7.3 % 1;
      crop = homes < 330 && p.u < 0.08 ? "allotment" : built > 0.45 ? (p.u < 0.5 ? "drygrass" : "scrub")
        : o.slope(mx, my) > 0.2 ? "scrub" : p.u < 0.22 * (1 - o.groves!) ? from(DRY_LAND, own)
          : alike(p.tract, 3) * 0.45 + p.v * 0.55 < o.groves! ? from(GROVES, own < 0.6 ? alike(p.tract, 11) : p.u) : from(DRY_LAND, own < 0.5 ? alike(p.tract, 17) : p.u);
      // Level fields in the hands of a few growers, a tract at a time.
      if (o.glass && crop !== "allotment" && built < 0.02 && !wet && o.slope(mx, my) < 0.07 && alike(p.tract, 29) < GLASS_SHARE && p.u < 0.82) crop = "greenhouse";
    } else if (us) {
      let s = (alike(p.tract, 5) * 0.5 + p.v * 0.5) * us.crops.reduce((a, c) => a + c[1], 0);
      crop = built > 0.45 ? "meadow" : us.crops.find((c) => (s -= c[1]) < 0)?.[0] ?? "pasture";
    } else if (homes < 330 && p.u < 0.13) crop = "allotment";
    else if (homes < 420 && p.u < 0.24) crop = "orchard";
    else if (built > 0.45 || (homes < 420 && p.u < 0.6)) crop = p.v < 0.6 ? "meadow" : "pasture";
    else if (p.u > 0.975) crop = "orchard";
    else {
      let s = p.v * CROPS.reduce((a, c) => a + c[1], 0);
      crop = CROPS.find((c) => (s -= c[1]) < 0)?.[0] ?? "wheat";
    }
    const ax: P2 = [M.cos(p.angle), M.sin(p.angle)], ay: P2 = [-ax[1], ax[0]];
    if (crop === "allotment") for (const g of gardens(ring, ax, ay)) {
      if (!add(g, "allotment", p.angle, wet)) continue;
      const c = ringCentroid(g);
      if (rng.next() < 0.7) plant(c[0] + rng.range(-3, 3), c[1] + rng.range(-3, 3), rng.range(1.3, 2.3), rng.range(3, 5), "maple", 3);
    } else add(ring, crop, p.angle, wet);
    if (crop === "greenhouse") {
      // Spans side by side, with a track between every two.
      const land = inset(p.ring, 4), across = land.map((q) => q[0] * ay[0] + q[1] * ay[1]), top = Math.max(...across);
      for (let c = Math.min(...across); land.length > 2 && c < top - 8; c += SPAN_M + 4) {
        const one = clipHalfPlane(clipHalfPlane(land, [ay[0] * c, ay[1] * c], ay), [ay[0] * (c + SPAN_M), ay[1] * (c + SPAN_M)], [-ay[0], -ay[1]]);
        if (one.length > 2 && Math.abs(ringArea(one)) > 250) glass.push(ringArea(one) < 0 ? one.reverse() : one);
      }
      return;
    }
    if (crop === "orchard") {
      const s = ring.map((q) => q[0] * ax[0] + q[1] * ax[1]), t = ring.map((q) => q[0] * ay[0] + q[1] * ay[1]);
      for (let a = Math.min(...s) + 4; a < Math.max(...s) - 3; a += 6.5) for (let b = Math.min(...t) + 4; b < Math.max(...t) - 3; b += 8) {
        const q: P2 = [ax[0] * a + ay[0] * b, ax[1] * a + ay[1] * b];
        if (within(q, ring, 2.5)) plant(q[0], q[1], rng.range(1.7, 2.2), rng.range(3.5, 4.5), "linden", 4);
      }
    }
    const grove = PLANTED[crop];
    if (grove) {
      const s = ring.map((q) => q[0] * ax[0] + q[1] * ax[1]), t = ring.map((q) => q[0] * ay[0] + q[1] * ay[1]);
      for (let a = Math.min(...s) + 4; a < Math.max(...s) - 3; a += grove.along * sparse) for (let b = Math.min(...t) + 4; b < Math.max(...t) - 3; b += grove.between * sparse) {
        // A tree is missing here and there, and none stands quite in line.
        if (rng.next() < 0.06) continue;
        const i = a + rng.range(-0.5, 0.5), j = b + rng.range(-0.5, 0.5), q: P2 = [ax[0] * i + ay[0] * j, ax[1] * i + ay[1] * j];
        if (within(q, ring, 2.5)) plant(q[0], q[1], rng.range(...grove.r), rng.range(...grove.h), grove.species, 4);
      }
    } else if (crop === "scrub" || crop === "drygrass") {
      const [bx, by, cx, cy] = boundsOf(ring), n = Math.round(((cx - bx) * (cy - by)) / ((crop === "scrub" ? 75 : 700) * sparse));
      for (let k = 0; k < n; k++) {
        const q: P2 = [rng.range(bx, cx), rng.range(by, cy)], kind = rng.next();
        if (!within(q, ring, 1.5)) continue;
        if (us) { if (kind < 0.3) plant(q[0], q[1], rng.range(1.2, 2.2), rng.range(1.4, 3), "shrub", 2); }
        else if (kind < 0.9) plant(q[0], q[1], rng.range(0.9, 1.9), rng.range(1.2, 2.6), "shrub", 2);
        else plant(q[0], q[1], rng.range(2.4, 3.8), rng.range(5, 8), kind < 0.95 ? "holm-oak" : "stone-pine", 5);
      }
    }
    if (us && rng.next() > us.treeLines) return;
    if (south) {
      // Dry walls between the fields, with a line of cypresses against the wind along a few of them.
      if (p.u * 13.7 % 1 > 0.06) return;
      const a = p.ring[0], b = p.ring[1], l = M.hypot(b[0] - a[0], b[1] - a[1]);
      for (let s = 3; s < l - 2; s += 4) plant(a[0] + ((b[0] - a[0]) * s) / l, a[1] + ((b[1] - a[1]) * s) / l, rng.range(0.9, 1.3), rng.range(8, 13), "cypress", 3);
      return;
    }
    // A hedge along one side or two, with here and there a tall tree in it.
    p.ring.forEach((a, i) => {
      const b = p.ring[(i + 1) % p.ring.length], l = M.hypot(b[0] - a[0], b[1] - a[1]);
      if (rng.next() > (crop === "pasture" || crop === "meadow" ? 0.45 : 0.2)) return;
      for (let s = rng.range(2, 6); s < l - 2; s += rng.range(4, 9)) {
        const tall = rng.next() < 0.22;
        plant(a[0] + ((b[0] - a[0]) * s) / l + rng.range(-0.8, 0.8), a[1] + ((b[1] - a[1]) * s) / l + rng.range(-0.8, 0.8),
          tall ? rng.range(3.2, 4.6) : rng.range(1.6, 2.6), tall ? rng.range(9, 14) : rng.range(3, 6), tall ? "oak" : "birch", 4);
      }
    });
  });

  // Rows of trees along the main roads in open country.
  for (const e of o.roads.edges) {
    if (us || e.cls !== "arterial" || e.bridge) continue;
    const a = o.roads.nodes[e.a], b = o.roads.nodes[e.b], l = M.hypot(b.x - a.x, b.y - a.y) || 1;
    if (o.farOut((a.x + b.x) / 2, (a.y + b.y) / 2) < 1.03) continue;
    const n: P2 = [-(b.y - a.y) / l, (b.x - a.x) / l], off = EURO_SPECS.arterial.rightOfWayM / 2 + 6;
    const kind = south ? pickRow(a.x, a.y) : "linden";
    for (const side of [1, -1]) for (let s = 7; s < l; s += 15) if (rng.next() < 0.85) {
      if (!kind) continue;
      const x = a.x + ((b.x - a.x) * s) / l + n[0] * side * off, y = a.y + ((b.y - a.y) * s) / l + n[1] * side * off;
      plant(x, y, kind === "cypress" ? rng.range(1, 1.4) : rng.range(2.8, 3.8), rng.range(9, 13), kind, 0);
    }
  }
  return { fields, glass, noWood, trees: { x: Float32Array.from(tx), y: Float32Array.from(ty), r: Float32Array.from(tr), h: Float32Array.from(th), species: Uint8Array.from(ts) } };
}

/** What lines a Mediterranean country road, by the kilometre: plane trees, stone pines, cypresses or
 * nothing at all. */
function pickRow(x: number, y: number): "plane" | "stone-pine" | "cypress" | null {
  const h = (Math.imul(Math.floor(x / 900) + 31, 0x9e3779b1) ^ Math.imul(Math.floor(y / 900) + 57, 0x85ebca6b)) >>> 5;
  return (["plane", "stone-pine", "cypress", null, null] as const)[h % 5];
}

/** The rings whose bounds touch a box, found through a 250 m grid. */
function boxIndex(rings: Ring[], w: number, h: number): (box: readonly [number, number, number, number]) => Ring[] {
  const C = 250, nx = Math.ceil(w / C) + 1, ny = Math.ceil(h / C) + 1;
  const boxes = rings.map((r) => boundsOf(r)), grid: number[][] = Array.from({ length: nx * ny }, () => []);
  const cells = (b: readonly [number, number, number, number], fn: (c: number) => void) => {
    for (let j = Math.max(0, Math.floor(b[1] / C)); j <= Math.min(ny - 1, Math.floor(b[3] / C)); j++)
      for (let i = Math.max(0, Math.floor(b[0] / C)); i <= Math.min(nx - 1, Math.floor(b[2] / C)); i++) fn(j * nx + i);
  };
  boxes.forEach((b, k) => cells(b, (c) => grid[c].push(k)));
  return (q) => {
    const hit = new Set<number>();
    cells(q, (c) => { for (const k of grid[c]) { const b = boxes[k]; if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) hit.add(k); } });
    return [...hit].sort((a, b) => a - b).map((k) => rings[k]);
  };
}

/** Woods with the trees of the fields added, so that they are all drawn alike. */
export function withFieldTrees(f: Forest, more: ForestTrees): Forest {
  const join = (a: Float32Array, b: Float32Array) => { const c = new Float32Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };
  const species = new Uint8Array(f.trees.species.length + more.species.length);
  species.set(f.trees.species);
  species.set(more.species, f.trees.species.length);
  return { ...f, trees: { x: join(f.trees.x, more.x), y: join(f.trees.y, more.y), r: join(f.trees.r, more.r), h: join(f.trees.h, more.h), species } };
}

/** A convex ring drawn in by m on every side. */
function inset(r: Ring, m: number): Ring {
  const ccw = ringArea(r) > 0;
  let out = r;
  for (let i = 0; i < r.length && out.length > 2; i++) {
    const a = r[i], b = r[(i + 1) % r.length], l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.01) continue;
    const n: P2 = ccw ? [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] : [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    out = clipHalfPlane(out, [a[0] + n[0] * m, a[1] + n[1] * m], n);
  }
  return out;
}

/** Whether a point lies in a convex ring, at least m from its edge. */
function within(p: P2, r: Ring, m: number): boolean {
  let sign = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c) || sign;
    if (distToSegment(p, a, b) < m) return false;
  }
  return true;
}

/** Allotment gardens: plots of about 12 × 24 m in double rows, with a path between the rows. */
function gardens(r: Ring, ax: P2, ay: P2): Ring[] {
  const s = r.map((q) => q[0] * ax[0] + q[1] * ax[1]), t = r.map((q) => q[0] * ay[0] + q[1] * ay[1]);
  const out: Ring[] = [];
  const s1 = Math.max(...s), t1 = Math.max(...t);
  let row = 0;
  for (let b = Math.min(...t); b < t1; b += row++ % 2 ? 27 : 24.6) for (let a = Math.min(...s); a < s1; a += 12.6) {
    let g = r;
    const at = (x: number, y: number): P2 => [ax[0] * x + ay[0] * y, ax[1] * x + ay[1] * y];
    for (const [o, n] of [[at(a, b), ax], [at(a + 12, b), [-ax[0], -ax[1]]], [at(a, b), ay], [at(a, b + 24), [-ay[0], -ay[1]]]] as [P2, P2][]) if (g.length > 2) g = clipHalfPlane(g, o, n);
    if (g.length > 2 && Math.abs(ringArea(g)) > 90) out.push(g);
  }
  return out;
}
