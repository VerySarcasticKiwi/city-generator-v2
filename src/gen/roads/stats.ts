/** Street network statistics used to compare generated cities with real ones.
 *
 * The same code measures generated networks and OpenStreetMap extracts, so both go through the
 * planar RoadGraph first (crossings become nodes, as in OSMnx's simplified graphs). Measures
 * follow Boeing's street network studies (2017, 2019):
 *  - junction mix: shares of dead ends, 3-way and 4-way+ among street nodes (degree ≠ 2);
 *  - densities per km² of the built-up area (land within 150 m of a street);
 *  - block areas from the faces of the planar graph;
 *  - orientation entropy over 36 bearing bins of 10°, length-weighted, and orientation order
 *    φ = 1 − ((H − Hgrid) / (Hmax − Hgrid))², where 1 is a perfect grid and 0 no order. */

import { extractFaces } from "./faces";
import type { Pt, RoadGraph } from "./graph";
import { M } from "../dmath";
import type { BuildingStats } from "../buildingStats";

export interface NetworkStats {
  /** Street nodes: junctions and dead ends (degree ≠ 2). */
  streetNodes: number;
  deadEndShare: number;
  threeWayShare: number;
  fourWayShare: number;
  /** Mean degree of street nodes. */
  meanDegree: number;
  /** Built-up area, km²: land within BUILT_BUFFER_M of a street. */
  builtKm2: number;
  /** Junctions (degree ≥ 3) per km² of built-up area. */
  intersectionDensity: number;
  /** Street centreline km per km² of built-up area. */
  streetDensity: number;
  /** Mean street segment length between street nodes, m. */
  meanSegmentM: number;
  blockMedianM2: number;
  blockP25M2: number;
  blockP75M2: number;
  orientationEntropy: number;
  orientationOrder: number;
}

export type MetricKey = Exclude<keyof NetworkStats, "streetNodes" | "builtKm2">;

/** Metrics compared against the reference cities, with how to show them. */
export const METRICS: { key: MetricKey; label: string; digits: number }[] = [
  { key: "deadEndShare", label: "Dead-end share", digits: 3 },
  { key: "threeWayShare", label: "3-way share", digits: 3 },
  { key: "fourWayShare", label: "4-way share", digits: 3 },
  { key: "meanDegree", label: "Mean degree", digits: 2 },
  { key: "intersectionDensity", label: "Junctions / km²", digits: 0 },
  { key: "streetDensity", label: "Street km / km²", digits: 1 },
  { key: "meanSegmentM", label: "Mean segment, m", digits: 0 },
  { key: "blockMedianM2", label: "Median block, m²", digits: 0 },
  { key: "orientationEntropy", label: "Orientation entropy", digits: 3 },
  { key: "orientationOrder", label: "Orientation order φ", digits: 3 },
];

export const BUILT_BUFFER_M = 150;
/** Faces larger than this are open land enclosed by roads, not blocks. */
export const MAX_BLOCK_M2 = 500_000;
/** Street nodes this close to the edge of the measured area are left out of the junction mix,
 * since their streets were cut by the frame. */
export const FRAME_MARGIN_M = 50;
const BINS = 36;
const H_MAX = M.log(BINS);
const H_GRID = M.log(4);

export function networkStats(g: RoadGraph, frame: { widthM: number; heightM: number }): NetworkStats {
  const deg = new Uint16Array(g.nodes.length);
  for (const e of g.edges) { deg[e.a]++; deg[e.b]++; }

  const inner = (p: Pt) =>
    p.x > FRAME_MARGIN_M && p.y > FRAME_MARGIN_M && p.x < frame.widthM - FRAME_MARGIN_M && p.y < frame.heightM - FRAME_MARGIN_M;
  let n = 0, d1 = 0, d3 = 0, d4 = 0, degSum = 0, junctions = 0;
  g.nodes.forEach((p, k) => {
    if (deg[k] === 2 || deg[k] === 0) return;
    if (deg[k] >= 3) junctions++;
    if (!inner(p)) return;
    n++;
    degSum += deg[k];
    if (deg[k] === 1) d1++;
    else if (deg[k] === 3) d3++;
    else d4++;
  });

  let lengthM = 0;
  const hist = new Float64Array(BINS);
  for (const e of g.edges) {
    const A = g.nodes[e.a], B = g.nodes[e.b];
    const len = M.hypot(B.x - A.x, B.y - A.y);
    lengthM += len;
    // Each street counts in both directions, as in Boeing (2019). Bins are centred on 0°, 10°, ….
    const bearing = ((M.atan2(B.x - A.x, B.y - A.y) * 180) / Math.PI + 360) % 360;
    for (const b of [bearing, (bearing + 180) % 360]) hist[Math.round(b / 10) % BINS] += len;
  }
  let H = 0;
  const total = hist.reduce((s, v) => s + v, 0);
  for (const v of hist) if (v > 0) H -= (v / total) * M.log(v / total);
  const order = 1 - ((Math.max(H, H_GRID) - H_GRID) / (H_MAX - H_GRID)) ** 2;

  const builtKm2 = builtArea(g, frame);
  const blocks = extractFaces(g)
    .map((f) => f.area)
    .filter((a) => a > 0 && a < MAX_BLOCK_M2)
    .sort((a, b) => a - b);
  const q = (t: number) => (blocks.length ? blocks[Math.min(blocks.length - 1, Math.floor(t * blocks.length))] : NaN);

  // Segments between street nodes: every edge chain broken at degree ≠ 2 nodes.
  const streetEnds = deg.reduce((s, d) => s + (d !== 2 ? d : 0), 0);
  const segments = Math.max(1, streetEnds / 2);

  return {
    streetNodes: n,
    deadEndShare: n ? d1 / n : NaN,
    threeWayShare: n ? d3 / n : NaN,
    fourWayShare: n ? d4 / n : NaN,
    meanDegree: n ? degSum / n : NaN,
    builtKm2,
    intersectionDensity: junctions / builtKm2,
    streetDensity: lengthM / 1000 / builtKm2,
    meanSegmentM: lengthM / segments,
    blockMedianM2: q(0.5),
    blockP25M2: q(0.25),
    blockP75M2: q(0.75),
    orientationEntropy: H,
    orientationOrder: order,
  };
}

/** Land within BUILT_BUFFER_M of a street, km², on a 25 m raster clipped to the frame. */
function builtArea(g: RoadGraph, frame: { widthM: number; heightM: number }): number {
  const cell = 25;
  const cols = Math.ceil(frame.widthM / cell), rows = Math.ceil(frame.heightM / cell);
  const hit = new Uint8Array(cols * rows);
  const r = BUILT_BUFFER_M;
  for (const e of g.edges) {
    const A = g.nodes[e.a], B = g.nodes[e.b];
    const i0 = Math.max(0, Math.floor((Math.min(A.x, B.x) - r) / cell)), i1 = Math.min(cols - 1, Math.floor((Math.max(A.x, B.x) + r) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(A.y, B.y) - r) / cell)), j1 = Math.min(rows - 1, Math.floor((Math.max(A.y, B.y) + r) / cell));
    const dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy || 1;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * cols + i;
        if (hit[k]) continue;
        const px = (i + 0.5) * cell, py = (j + 0.5) * cell;
        const t = Math.max(0, Math.min(1, ((px - A.x) * dx + (py - A.y) * dy) / L2));
        if (M.hypot(px - A.x - t * dx, py - A.y - t * dy) <= r) hit[k] = 1;
      }
    }
  }
  let n = 0;
  for (const v of hit) n += v;
  return Math.max(1e-6, (n * cell * cell) / 1e6);
}

/* ---------------- Comparison with reference cities ---------------- */

export interface ReferenceCity {
  name: string;
  /** Where the extract came from: bbox (south, west, north, east), date, query. */
  source: { bbox: [number, number, number, number]; fetched: string; overpassQuery: string };
  stats: NetworkStats;
  /** Building footprint statistics (Task 36), with where they came from. */
  buildings?: BuildingStats;
  buildingsSource?: { fetched: string; overpassQuery: string };
}

export interface MetricCheck {
  key: MetricKey;
  value: number;
  min: number;
  max: number;
  pass: boolean;
}

/** The agreed rule: a metric passes when it falls within the range the reference cities span. */
export function compareToReference(stats: NetworkStats, refs: ReferenceCity[]): { pass: boolean; checks: MetricCheck[] } {
  if (!refs.length) throw new Error("no reference data: run `npm run fetch-reference` first");
  const checks = METRICS.map(({ key }) => {
    const vals = refs.map((r) => r.stats[key]);
    const min = Math.min(...vals), max = Math.max(...vals);
    const value = stats[key];
    return { key, value, min, max, pass: value >= min && value <= max };
  });
  return { pass: checks.every((c) => c.pass), checks };
}

/** Median of each metric over several cities, used to summarise a batch of seeds. */
export function medianStats(list: NetworkStats[]): NetworkStats {
  const out = {} as Record<keyof NetworkStats, number>;
  for (const key of Object.keys(list[0]) as (keyof NetworkStats)[]) {
    const v = list.map((s) => s[key]).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    out[key] = v.length ? v[v.length >> 1] : NaN;
  }
  return out as NetworkStats;
}
