import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, type CityParams, type WaterMode } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { WATER, gridFor, reliefFor, MAX_CELLS_PER_SIDE, MIN_CELL_M, type Terrain } from "../src/gen/terrain";
import { MinHeap } from "../src/gen/heap";
import { shadeTerrain, shadeWater } from "../src/render/terrainShading";

const SEEDS = [1, 2, 3, 4, 5];
const sameBytes = (a: ArrayBufferView, b: ArrayBufferView) => {
  const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};
const city = (water: WaterMode, seed: number, extra: Partial<CityParams> = {}) =>
  generateCity({ ...DEFAULT_PARAMS, areaKm2: 9, water, seed, ...extra }, { until: "water" });

function share(t: Terrain, kind: number): number {
  let n = 0;
  for (const w of t.water) if (w === kind) n++;
  return n / t.water.length;
}

/** Cells of `kind` reachable from `start` through 4-neighbours of the same kind. */
function component(t: Terrain, start: number, kind: number): Set<number> {
  const seen = new Set([start]);
  const q = [start];
  while (q.length) {
    const k = q.pop()!;
    const i = k % t.cols, j = (k / t.cols) | 0;
    for (const [ni, nj] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
      if (ni < 0 || nj < 0 || ni >= t.cols || nj >= t.rows) continue;
      const nk = nj * t.cols + ni;
      if (!seen.has(nk) && t.water[nk] === kind) { seen.add(nk); q.push(nk); }
    }
  }
  return seen;
}

describe("terrain grid", () => {
  it("never exceeds the cell budget and covers the city", () => {
    for (const area of [1, 25, 70]) {
      const side = Math.sqrt(area) * 1000;
      const g = gridFor({ widthM: side, heightM: side });
      expect(g.cols).toBeLessThanOrEqual(MAX_CELLS_PER_SIDE);
      expect(g.cellM).toBeGreaterThanOrEqual(MIN_CELL_M);
      expect(g.cols * g.cellM).toBeGreaterThanOrEqual(side);
    }
  });

  it("is deterministic for the same seed and differs between seeds", () => {
    for (const water of ["none", "river", "coast", "lake"] as const) {
      const a = city(water, 7).terrain, b = city(water, 7).terrain;
      expect(sameBytes(a.heights, b.heights)).toBe(true);
      expect(sameBytes(a.water, b.water)).toBe(true);
      expect(sameBytes(city(water, 8).terrain.heights, a.heights)).toBe(false);
    }
  });

  it("land relief follows the roughness slider", () => {
    for (const r of [0, 0.5, 1]) {
      const t = city("none", 3, { terrainRoughness: r }).terrain;
      let lo = Infinity, hi = -Infinity;
      for (const h of t.heights) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
      expect(hi - lo).toBeCloseTo(reliefFor(r, Math.max(t.cols, t.rows) * t.cellM, true), 0);
    }
  });
});

describe("water options", () => {
  it("none: no water at all", () => {
    for (const seed of SEEDS) expect(share(city("none", seed).terrain, WATER.land)).toBe(1);
  });

  it("coast: 15 to 40% sea, all connected to the map edge, land above sea level", () => {
    for (const seed of SEEDS) {
      const t = city("coast", seed).terrain;
      const s = share(t, WATER.sea);
      expect(s).toBeGreaterThan(0.15);
      expect(s).toBeLessThan(0.4);
      // Every sea cell connects to the map edge (open water continues beyond the map).
      const reached = new Set<number>();
      for (let k = 0; k < t.water.length; k++) {
        const i = k % t.cols, j = (k / t.cols) | 0;
        const edge = i === 0 || j === 0 || i === t.cols - 1 || j === t.rows - 1;
        if (edge && t.water[k] === WATER.sea && !reached.has(k)) for (const c of component(t, k, WATER.sea)) reached.add(c);
      }
      expect(reached.size).toBeGreaterThan(0);
      expect(reached.size).toBe(Math.round(s * t.water.length));
      for (let k = 0; k < t.heights.length; k++) {
        if (t.water[k] === WATER.land) expect(t.heights[k]).toBeGreaterThan(t.seaLevel);
        else expect(t.heights[k]).toBeLessThan(t.seaLevel);
      }
    }
  });

  it("lake: one inland lake of 2 to 10% of the map, below the shore", () => {
    for (const seed of SEEDS) {
      const t = city("lake", seed).terrain;
      const s = share(t, WATER.lake);
      expect(s).toBeGreaterThan(0.02);
      expect(s).toBeLessThan(0.1);
      expect(share(t, WATER.sea)).toBe(0);
      const first = t.water.indexOf(WATER.lake);
      expect(component(t, first, WATER.lake).size).toBe(Math.round(s * t.water.length));
      for (let k = 0; k < t.heights.length; k++) {
        const i = k % t.cols, j = (k / t.cols) | 0;
        if (t.water[k] === WATER.lake) {
          expect(i > 0 && j > 0 && i < t.cols - 1 && j < t.rows - 1).toBe(true);
          expect(t.heights[k]).toBeLessThan(t.lakeLevel!);
        } else {
          expect(t.heights[k]).toBeGreaterThan(t.lakeLevel!);
        }
      }
    }
  });

  it("river: crosses the map edge to edge and its surface never rises downstream", () => {
    for (const seed of [...SEEDS, 6, 7, 8, 9, 10]) {
      for (const terrainRoughness of [0, 1]) {
        const c = city("river", seed, { terrainRoughness });
        const t = c.terrain;
        expect(t.rivers).toHaveLength(1);
        const r = t.rivers[0];
        const { widthM: W, heightM: H } = c.bounds;
        const onEdge = (p: { x: number; y: number }) => p.x <= 1e-6 || p.y <= 1e-6 || p.x >= W - 1e-6 || p.y >= H - 1e-6;
        expect(onEdge(r.points[0])).toBe(true);
        expect(onEdge(r.points.at(-1)!)).toBe(true);
        expect(r.elevations).toHaveLength(r.points.length);
        for (let k = 1; k < r.elevations.length; k++) expect(r.elevations[k]).toBeLessThanOrEqual(r.elevations[k - 1]);
        // Realistic small-city river width, and water cells under its surface.
        expect(r.widthM).toBeGreaterThanOrEqual(25);
        expect(r.widthM).toBeLessThanOrEqual(130);
        expect(share(t, WATER.river)).toBeGreaterThan(0.005);
        for (let k = 0; k < t.heights.length; k++) if (t.water[k] === WATER.river) expect(t.heights[k]).toBeLessThan(r.elevations[0]);
        // Points are inside the map.
        for (const p of r.points) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThanOrEqual(W);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeLessThanOrEqual(H);
        }
      }
    }
  });
});

describe("MinHeap", () => {
  it("pops in key order", () => {
    const h = new MinHeap();
    const keys = [5, 1, 9, 3, 3, 7, 0, 2];
    keys.forEach((k, i) => h.push(i, k));
    const out: number[] = [];
    while (h.size) out.push(keys[h.pop()!]);
    expect(out).toEqual([...keys].sort((a, b) => a - b));
  });
});

describe("shadeTerrain", () => {
  it("produces one opaque RGBA pixel per cell, with water colours in a texture of their own", () => {
    const t = city("lake", 2).terrain;
    const px = shadeTerrain(t), wx = shadeWater(t);
    expect(px.length).toBe(t.cols * t.rows * 4);
    expect(wx.length).toBe(t.cols * t.rows * 4);
    const k = t.water.indexOf(WATER.lake);
    expect(wx[k * 4 + 2]).toBeGreaterThan(wx[k * 4]); // water is blue: blue > red
    // The ground under the water's edge is land-coloured, so the smooth shoreline drawn on top
    // never shows the cell staircase.
    expect(px[k * 4 + 2]).toBeLessThan(px[k * 4 + 1]); // green > blue
    for (let o = 3; o < px.length; o += 4) if (px[o] !== 255) throw new Error("transparent pixel");
  });
});
