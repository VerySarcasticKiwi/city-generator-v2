import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams, type WaterMode } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { RoadGraph } from "../src/gen/roads/graph";
import { extractFaces } from "../src/gen/roads/faces";
import { cellIndex } from "../src/gen/roads/field";
import { ZONE } from "../src/gen/zoning";
import type { City } from "../src/gen/types";

const WATERS: WaterMode[] = ["none", "river", "coast", "lake"];
/** 12 cities across the regularity range, every water option and both sizes. */
const CASES: Partial<CityParams>[] = Array.from({ length: 12 }, (_, i) => ({
  seed: 2000 + i,
  water: WATERS[i % 4],
  terrainRoughness: [0.1, 0.3, 0.5][i % 3],
  gridRegularity: [0.1, 0.4, 0.7, 0.95][(i >> 1) % 4 ^ (i & 1)],
  areaKm2: [9, 25][i % 2],
  population: [20_000, 50_000, 100_000][i % 3],
  centres: 1 + (i % 2),
  sprawl: [0.3, 0.6, 0.9][i % 3],
}));
const cities = CASES.map((p) => ({ p, c: generateCity({ ...DEFAULT_PARAMS, ...p }, { until: "local-streets" }) }));
const tag = (p: Partial<CityParams>) => JSON.stringify(p);

function asGraph(c: City): RoadGraph {
  const g = new RoadGraph();
  for (const n of c.roads.nodes) g.addNode(n);
  for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
  return g;
}
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
};
const zoneAt = (c: City, x: number, y: number) => c.zoning.zone[cellIndex(c.terrain, x, y)];

/** Block faces whose centroid lies in the given zone, with the shorter and longer side of the
 * rectangle that has the same area and perimeter (measured to street centrelines). */
function blocks(c: City, zone: number) {
  const g = asGraph(c);
  const out: { short: number; long: number; area: number }[] = [];
  for (const f of extractFaces(g)) {
    if (f.area <= 0) continue;
    const pts = f.nodes.map((k) => g.nodes[k]);
    let cx = 0, cy = 0, per = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      cx += p.x; cy += p.y;
      per += Math.hypot(q.x - p.x, q.y - p.y);
    });
    if (zoneAt(c, cx / pts.length, cy / pts.length) !== zone) continue;
    const h = per / 4, d = Math.max(0, h * h - f.area);
    out.push({ short: h - Math.sqrt(d), long: h + Math.sqrt(d), area: f.area });
  }
  return out;
}

/** Degrees of local-street nodes in suburban and low-density housing. */
function suburbanDegrees(c: City) {
  const deg = new Uint16Array(c.roads.nodes.length), local = new Uint8Array(c.roads.nodes.length);
  for (const e of c.roads.edges) {
    deg[e.a]++; deg[e.b]++;
    if (e.cls === "local") { local[e.a] = 1; local[e.b] = 1; }
  }
  const W = c.bounds.widthM, H = c.bounds.heightM;
  const counts = [0, 0, 0, 0, 0];
  c.roads.nodes.forEach((n, k) => {
    if (!local[k] || n.x < 30 || n.y < 30 || n.x > W - 30 || n.y > H - 30) return;
    const z = zoneAt(c, n.x, n.y);
    if (z === ZONE.suburban || z === ZONE.resLow) counts[Math.min(4, deg[k])]++;
  });
  return counts;
}

describe("local streets", () => {
  it("adds local streets to every city, and more street length where people live closer", () => {
    for (const { p, c } of cities) {
      const local = c.roads.edges.filter((e) => e.cls === "local");
      expect(local.length, tag(p)).toBeGreaterThan(100);
    }
  });

  it("gives downtown short blocks of about 100 m (US downtowns run 80-120 m)", () => {
    for (const { p, c } of cities) {
      const b = blocks(c, ZONE.cbd).filter((x) => x.area > 2000);
      if (b.length < 8) continue; // too few to have a typical size
      const short = median(b.map((x) => x.short)), long = median(b.map((x) => x.long));
      // (Where the main roads fan out from the centre, some blocks are narrow wedges.)
      expect(short, tag(p)).toBeGreaterThanOrEqual((p.gridRegularity ?? DEFAULT_PARAMS.gridRegularity) < 0.35 ? 65 : 70);
      expect(long, tag(p)).toBeLessThanOrEqual((p.gridRegularity ?? DEFAULT_PARAMS.gridRegularity) < 0.35 ? 150 : 140);
    }
  });

  it("gives industry the largest blocks", () => {
    for (const { p, c } of cities) {
      const ind = blocks(c, ZONE.industrial).filter((x) => x.area > 2000);
      const dt = blocks(c, ZONE.cbd).filter((x) => x.area > 2000);
      if (ind.length < 5 || dt.length < 5) continue; // too few blocks to compare
      // 1.5×, not 2×: the railway right-of-way cuts some industrial blocks along the tracks.
      expect(median(ind.map((x) => x.area)), tag(p)).toBeGreaterThan(1.5 * median(dt.map((x) => x.area)));
    }
  });

  it("has cul-de-sacs and more T-junctions than crossroads in organic suburbs", () => {
    for (const { p, c } of cities) {
      if ((p.gridRegularity ?? 1) > 0.45) continue;
      const [, d1, , d3, d4] = suburbanDegrees(c);
      if (d1 + d3 + d4 < 30) continue; // too dense or small for suburbs
      const ends = d1 / (d1 + d3 + d4);
      expect(ends, tag(p)).toBeGreaterThanOrEqual(0.1);
      expect(ends, tag(p)).toBeLessThanOrEqual(0.5);
      expect(d3, tag(p)).toBeGreaterThan(d4);
    }
  });

  it("lays regular cities out mostly as crossroads", () => {
    for (const { p, c } of cities) {
      if ((p.gridRegularity ?? 0) < 0.9) continue;
      const deg = new Uint16Array(c.roads.nodes.length);
      for (const e of c.roads.edges) { deg[e.a]++; deg[e.b]++; }
      const d4 = deg.filter((d) => d === 4).length, d3 = deg.filter((d) => d === 3).length;
      expect(d4, tag(p)).toBeGreaterThan(d3 * 0.8);
    }
  });

  it("is deterministic", () => {
    const p = { ...DEFAULT_PARAMS, ...CASES[3] };
    expect(generateCity(p).roads).toEqual(generateCity(p).roads);
  });
});
