import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS } from "../src/params";
import { heightAt, isWater } from "../src/gen/roads/field";
import { zFor } from "../src/gen/roads/graph";
import { OVER_RAIL_M, OVERPASS_M, UNDER_RAIL_M } from "../src/gen/roads/elevation";
import { distToSegment, ringCentroid } from "../src/gen/geom";
import { buildingBases, buildSurface, surfaceFrom } from "../src/render/surface";
import { tiles } from "../src/render/relief";
import { bridgeSpans, RoadLevels } from "../src/render/structures";
import { buildRoadGeometry } from "../src/render/roads/geometry";
import { Inspector } from "../src/render/inspect";

// A hilly river town: valleys, cuttings, viaducts and bridges in one map.
const city = generateCity({ ...DEFAULT_PARAMS, seed: 7, water: "river", terrainRoughness: 0.8, areaKm2: 25, population: 40_000 });
const surface = buildSurface(city);
const { nodes, edges } = city.roads;
const wet = (x: number, y: number) => isWater(city.terrain, x, y);

describe("crossings", () => {
  it("carries every highway over the roads it crosses", () => {
    const over = nodes.filter((n, k) => n.overpass && edges.some((e) => (e.a === k || e.b === k) && e.cls !== "highway"));
    expect(over.length).toBeGreaterThan(2);
    // (Where a short steep approach leaves no room, the grade limit wins.)
    const clear = over.filter((n) => n.z - n.zMinor! > OVERPASS_M - 0.1);
    expect(clear.length / over.length).toBeGreaterThan(0.85);
    for (const n of over) expect(n.z).toBeGreaterThan(n.zMinor! + 3);
  });

  it("meets the railway at its own level, or passes well over or under it", () => {
    const kinds = new Set<string>();
    for (const c of city.transport.rail!.crossings) {
      kinds.add(c.kind);
      const e = edges.find((q) => distToSegment([c.x, c.y], [nodes[q.a].x, nodes[q.a].y], [nodes[q.b].x, nodes[q.b].y]) < 1)!;
      const A = nodes[e.a], B = nodes[e.b];
      const u = Math.hypot(c.x - A.x, c.y - A.y) / Math.hypot(B.x - A.x, B.y - A.y);
      const rise = zFor(A, e.cls) * (1 - u) + zFor(B, e.cls) * u - c.z;
      if (c.kind === "level") expect(Math.abs(rise)).toBeLessThan(0.6);
      else if (c.kind === "overpass") expect(rise).toBeGreaterThan(OVER_RAIL_M - 1);
      else expect(rise).toBeLessThan(-UNDER_RAIL_M + 1);
      if (e.cls === "highway") expect(c.kind).not.toBe("level");
    }
    expect(kinds.size).toBeGreaterThan(1);
  });
});

describe("2.5D ground", () => {
  it("reads heights off the same triangles it draws", () => {
    const small = surfaceFrom(3, 3, 10, 10, new Float32Array([0, 1, 5, 2, 8, 3, 4, 4, 9]));
    const mesh = new THREE.Mesh(tiles(small, 1)[0], new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const ray = new THREE.Raycaster();
    for (let k = 0; k < 40; k++) {
      const x = 0.3 + ((k * 7.3) % 19), y = 0.2 + ((k * 3.7) % 19);
      ray.set(new THREE.Vector3(x, y, 100), new THREE.Vector3(0, 0, -1));
      expect(small.at(x, y)).toBeCloseTo(ray.intersectObject(mesh)[0].point.z, 4);
    }
  });

  it("finds the first ground a slanting ray meets, not a hill's far side", () => {
    const n = 41, z = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) z[j * n + i] = 40 * Math.exp(-(((i - 20) / 4) ** 2));
    const hill = surfaceFrom(n, n, 10, 10, z);
    // Looking east at 45°, aimed at the ground behind the hill.
    const p = hill.hit([-780, 200, 1000], [Math.SQRT1_2, 0, -Math.SQRT1_2]);
    expect(p[0]).toBeLessThan(200);
    expect(p[2]).toBeCloseTo(hill.at(p[0], p[1]), 1);
    expect(p[2]).toBeGreaterThan(20);
  });

  it("lays streets on their own profile, and keeps the hills", () => {
    const off: number[] = [];
    for (const e of edges) {
      if (e.bridge || e.cls === "highway") continue;
      const A = nodes[e.a], B = nodes[e.b];
      off.push(Math.abs((zFor(A, e.cls) + zFor(B, e.cls)) / 2 - surface.at((A.x + B.x) / 2, (A.y + B.y) / 2)));
    }
    off.sort((a, b) => a - b);
    expect(off[Math.floor(off.length * 0.98)]).toBeLessThan(0.4);
    expect(surface.max - surface.min).toBeGreaterThan(50);
  });

  it("keeps water level from bank to bank and dry land above it", () => {
    const { terrain: t, bounds } = city;
    let seen = 0;
    for (const r of t.rivers) r.points.forEach((p, k) => {
      if (k % 5 || p.x < 50 || p.y < 50 || p.x > bounds.widthM - 50 || p.y > bounds.heightM - 50) return;
      seen++;
      expect(Math.abs(surface.at(p.x, p.y) - r.elevations[k])).toBeLessThan(1);
    });
    expect(seen).toBeGreaterThan(5);
  });

  it("stands every building on the ground, walls down to its lowest corner", () => {
    const { z, low } = buildingBases(city, surface);
    city.buildings.forEach((b, k) => {
      expect(z[k]).toBeGreaterThanOrEqual(low[k] - 1e-3);
      if (b.baseM) return;
      const c = ringCentroid(b.outer);
      expect(Math.abs(z[k] - surface.at(c[0], c[1]))).toBeLessThan(6);
    });
  });
});

describe("bridges", () => {
  const levels = new RoadLevels(city.roads, surface, wet);
  const geo = buildRoadGeometry(city.roads, levels.options);

  it("spans only what is off the ground, and joins close neighbours", () => {
    expect(bridgeSpans(100, () => 0, () => false)).toEqual([]);
    const one = bridgeSpans(200, (s) => (s > 80 && s < 120 ? 6 : 0), () => false);
    expect(one).toHaveLength(1);
    expect(one[0].from).toBeLessThanOrEqual(85);
    expect(one[0].to).toBeGreaterThanOrEqual(115);
    expect(bridgeSpans(200, (s) => (Math.abs(s - 80) < 6 || Math.abs(s - 100) < 6 ? 6 : 0), () => false)).toHaveLength(1);
    expect(bridgeSpans(100, () => 0.2, (s) => s > 40 && s < 60)).toHaveLength(1);
  });

  it("ends a bridge only where both sides of the road are down", () => {
    const middle = (s: number) => (s > 90 && s < 110 ? 6 : 0), left = (s: number) => (s > 70 && s < 110 ? 6 : 0);
    const [span] = bridgeSpans(200, middle, () => false, left);
    expect(span.from).toBeLessThanOrEqual(70);
    expect(span.to).toBeLessThan(130);
    // One side alone, as beside any street on a hill, makes no bridge.
    expect(bridgeSpans(200, () => 0, () => false, left)).toEqual([]);
  });

  it("lets neither carriageway of a highway sink into the cutting of a road that passes under at an angle", () => {
    let looked = 0, sunk = 0;
    for (const w of geo.ways) {
      if (w.cls !== "highway") continue;
      const spans = levels.options.spans!(w);
      let d = 0;
      for (let k = 1; k < w.pts.length; k++) {
        const a = w.pts[k - 1], b = w.pts[k], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let q = 1; q < l; q += 4) {
          if (spans.some((s) => d + q >= s.from && d + q <= s.to)) continue;
          looked++;
          for (const off of [-16, -10, 10, 16]) {
            const x = a[0] + ((b[0] - a[0]) * q - (b[1] - a[1]) * off) / l, y = a[1] + ((b[1] - a[1]) * q + (b[0] - a[0]) * off) / l;
            if (levels.height(w, d + q) - surface.at(x, y) > 1.6) { sunk++; break; }
          }
        }
        d += l;
      }
    }
    expect(looked).toBeGreaterThan(500);
    expect(sunk).toBe(0);
  });

  it("carries roads over water and under highways on decks clear of what is below", () => {
    let overWater = 0;
    for (const w of geo.ways) for (const s of levels.options.spans!(w)) {
      expect(s.to).toBeGreaterThan(s.from);
      expect(s.to).toBeLessThanOrEqual(w.lengthM + 1e-6);
      if (w.bridge.some(Boolean)) overWater++;
    }
    expect(overWater).toBeGreaterThan(0);
    for (const n of nodes) {
      if (!n.overpass || n.z - n.zMinor! < 6) continue;
      const deck = levels.deckAt(n.x, n.y);
      expect(deck).not.toBeNull();
      expect(deck!.z - surface.at(n.x, n.y)).toBeGreaterThan(3);
    }
  });

  it("draws decks at their height, facing up, and leaves them out of the flat map", () => {
    expect(geo.decks.size).toBeGreaterThan(3);
    const asphalt = geo.decks.get("asphalt-highway")!;
    for (let k = 0; k < asphalt.length; k += 9) {
      const [ax, ay, az, bx, by, , cx, cy] = asphalt.slice(k, k + 9);
      expect((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)).toBeGreaterThan(-1e-6);
      expect(az).toBeGreaterThan(surface.min);
    }
    const flat = (g: ReturnType<typeof buildRoadGeometry>) => g.tris.get("asphalt-highway")!.length;
    expect(flat(geo)).toBeLessThan(flat(buildRoadGeometry(city.roads)));
    for (const [m, pos] of geo.decks) for (const v of pos) expect(Number.isFinite(v), m).toBe(true);
  });
});

it("inspects buildings where they stand on the hills", () => {
  const { z } = buildingBases(city, surface);
  const inspector = new Inspector(city);
  const relief = { hit: surface.hit, base: z };
  const d: [number, number, number] = [0.5, 0, -Math.sqrt(0.75)];
  let right = 0, tried = 0;
  city.buildings.forEach((b, k) => {
    if (k % 97 || b.baseM) return;
    tried++;
    const c = ringCentroid(b.outer), P = [c[0], c[1], z[k] + b.heightM * 0.9];
    const info = inspector.at([P[0] - d[0] * 2000, P[1] - d[1] * 2000, P[2] - d[2] * 2000], d, relief);
    if (info?.outline.ring === b.outer) { right++; expect(info.outline.z).toBeGreaterThan(z[k] + b.heightM); }
  });
  expect(right / tried).toBeGreaterThan(0.8);
});

it("keeps natural ground natural away from roads and buildings", () => {
  const { terrain: t, bounds } = city;
  let same = 0, all = 0;
  for (let y = 100; y < bounds.heightM - 100; y += 170) for (let x = 100; x < bounds.widthM - 100; x += 170) {
    if (wet(x, y)) continue;
    all++;
    if (Math.abs(surface.at(x, y) - heightAt(t, x, y)) < 1.5) same++;
  }
  expect(same / all).toBeGreaterThan(0.85);
});
