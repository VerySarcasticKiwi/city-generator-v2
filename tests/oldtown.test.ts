import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, normalizeParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { insideOldTown } from "../src/gen/oldtown";
import { pointInRing } from "../src/gen/buildings";
import { decodeShare, encodeShare } from "../src/share";

// An old town on a river: 40,000 people on 20 km².
const params = normalizeParams({ ...DEFAULT_PARAMS, seed: 3, population: 40_000, areaKm2: 20, style: "european", water: "river", terrainRoughness: 0.4, gridRegularity: 0.3, maxFloors: 10 });
const c = generateCity(params);
const ot = c.oldTown!;
const node = (n: number) => c.roads.nodes[n];
const mid = (e: { a: number; b: number }) => ({ x: (node(e.a).x + node(e.b).x) / 2, y: (node(e.a).y + node(e.b).y) / 2 });
/** Distance from p to the walls' line. */
const toWalls = (p: { x: number; y: number }) => {
  let best = Infinity;
  const r = ot.outline;
  for (let i = 0; i < r.length; i++) {
    const A = r[i], B = r[(i + 1) % r.length];
    const dx = B[0] - A[0], dy = B[1] - A[1];
    const u = Math.max(0, Math.min(1, ((p.x - A[0]) * dx + (p.y - A[1]) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(p.x - A[0] - u * dx, p.y - A[1] - u * dy));
  }
  return best;
};
const deepInside = (p: { x: number; y: number }, m: number) => insideOldTown(ot, p.x, p.y) && toWalls(p) > m;

describe("old town style", () => {
  it("is off for North American towns and survives a share link", () => {
    expect(generateCity({ ...DEFAULT_PARAMS, seed: 5, population: 5_000, areaKm2: 4 }, { until: "density" }).oldTown).toBeNull();
    expect(encodeShare(DEFAULT_PARAMS)).not.toContain("style");
    expect(decodeShare(`?${encodeShare(params)}`)!.params.style).toBe("european");
    expect(normalizeParams({ style: "martian" as never }).style).toBe("north-american");
  });

  it("has irregular walls, not a circle", () => {
    const rs = ot.outline.map(([x, y]) => Math.hypot(x - ot.centre[0], y - ot.centre[1]));
    const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
    const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / rs.length);
    expect(sd / mean).toBeGreaterThan(0.05);
  });

  it("is laid out in narrow lanes inside the walls, with no ordinary streets or arterials crossing it", () => {
    const lanes = c.roads.edges.filter((e) => e.cls === "lane");
    expect(lanes.length).toBeGreaterThan(150);
    for (const e of lanes) expect(insideOldTown(ot, mid(e).x, mid(e).y) || toWalls(mid(e)) < 20).toBe(true);
    for (const e of c.roads.edges) {
      if (e.cls === "lane") continue;
      expect(deepInside(mid(e), e.cls === "local" ? 20 : 30), `${e.cls} inside the old town`).toBe(false);
    }
  });

  it("is ringed by a road on the line of the walls, joined to the lanes", () => {
    const art = c.roads.edges.filter((e) => e.cls === "arterial");
    const covered = ot.outline.filter(([x, y]) => art.some((e) => {
      const A = node(e.a), B = node(e.b);
      const dx = B.x - A.x, dy = B.y - A.y;
      const u = Math.max(0, Math.min(1, ((x - A.x) * dx + (y - A.y) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - A.x - u * dx, y - A.y - u * dy) < 30;
    }));
    expect(covered.length / ot.outline.length).toBeGreaterThan(0.85);
    // Every lane is reachable from the ring road.
    const adj = c.roads.nodes.map(() => [] as number[]);
    for (const e of c.roads.edges) { adj[e.a].push(e.b); adj[e.b].push(e.a); }
    const start = c.roads.edges.find((e) => e.cls === "arterial")!.a;
    const seen = new Set([start]);
    const q = [start];
    while (q.length) for (const v of adj[q.pop()!]) if (!seen.has(v)) { seen.add(v); q.push(v); }
    for (const e of c.roads.edges) if (e.cls === "lane") expect(seen.has(e.a)).toBe(true);
  });

  it("keeps the market square open and the railway and station outside the walls", () => {
    for (const p of c.parcels) {
      const [x, y] = p.outer.reduce(([sx, sy], [px, py]) => [sx + px / p.outer.length, sy + py / p.outer.length], [0, 0]);
      expect(pointInRing([x, y], ot.square)).toBe(false);
    }
    const rail = c.transport.rail!;
    for (const p of rail.main) expect(deepInside(p, 10)).toBe(false);
    const st = rail.station!;
    expect(insideOldTown(ot, st.centre[0], st.centre[1])).toBe(false);
  });

  it("names the old town, its square, its lanes and the ring road", () => {
    const names = new Set(c.names.streets.map((s) => s.name));
    expect(names.has("Market Square")).toBe(true);
    expect(["Rampart St", "Ring Rd", "Wall St", "Boulevard Ring", "Esplanade"].some((n) => names.has(n))).toBe(true);
    expect(c.names.places.find((p) => p.kind === "downtown")?.name).toBe("Old Town");
    const lanes = c.names.streets.filter((s) => s.cls === "lane");
    expect(lanes.every((s) => /(St|Lane|Row|Passage|Alley|Court|Yard|Close|Walk|Square|Place|market|Cheapside)$/.test(s.name))).toBe(true);
  });

  it("is built up in terraces of town houses, 3 to 5 storeys, inside the walls only", () => {
    const th = c.buildings.filter((b) => b.kind === "townhouse");
    expect(th.length).toBeGreaterThan(300);
    for (const b of th) {
      const [x, y] = b.outer.reduce(([sx, sy], [px, py]) => [sx + px / b.outer.length, sy + py / b.outer.length], [0, 0]);
      expect(insideOldTown(ot, x, y)).toBe(true);
      expect(b.floors).toBeGreaterThanOrEqual(3);
      expect(b.floors).toBeLessThanOrEqual(5);
      expect(b.roof).toBe("gable");
    }
    // Most plots inside the walls carry a house: the lanes are lined with buildings.
    const oldLots = c.parcels.map((p, i) => ({ p, i })).filter(({ p }) => {
      const [x, y] = p.outer.reduce(([sx, sy], [px, py]) => [sx + px / p.outer.length, sy + py / p.outer.length], [0, 0]);
      return insideOldTown(ot, x, y) && p.zone !== 8;
    });
    const built = new Set(th.map((b) => b.parcel));
    expect(oldLots.filter(({ i }) => built.has(i)).length / oldLots.length).toBeGreaterThan(0.6);
  });

  it("puts a church with a spired tower on the market square, clear of every lane", () => {
    const ch = c.buildings.filter((b) => b.kind === "church");
    expect(ch.length).toBe(2);
    const tower = ch.find((b) => b.roof === "hip")!;
    expect(tower.heightM + 4 * (tower.pitch ?? 0)).toBeGreaterThan(40);
    const [tx, ty] = tower.outer.reduce(([sx, sy], [px, py]) => [sx + px / 4, sy + py / 4], [0, 0]);
    const sq = ot.square;
    const dSq = Math.min(...sq.map((a, i) => {
      const b = sq[(i + 1) % sq.length];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const u = Math.max(0, Math.min(1, ((tx - a[0]) * dx + (ty - a[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(tx - a[0] - u * dx, ty - a[1] - u * dy);
    }));
    expect(dSq).toBeLessThan(15);
    for (const b of ch) {
      for (const e of c.roads.edges) {
        expect(pointInRing([node(e.a).x, node(e.a).y], b.outer)).toBe(false);
        expect(pointInRing([mid(e).x, mid(e).y], b.outer)).toBe(false);
      }
    }
  });
});
