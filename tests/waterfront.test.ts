import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS, type CityParams } from "../src/params";
import { WATER } from "../src/gen/terrain";
import { cellIndex } from "../src/gen/roads/field";
import { pointInRing } from "../src/gen/buildings";
import { MARINA_MIN_POPULATION } from "../src/gen/special/waterfront";
import { waterPolygons } from "../src/gen/waterOutline";
import { BANK_PATH_SETBACK_M } from "../src/gen/special/parks";
import { landmarkFits, LANDMARKS } from "../src/landmarkList";
import type { City } from "../src/gen/types";
import { Inspector } from "../src/render/inspect";
import { distToSegment, type P2, type Ring } from "../src/gen/geom";
import { ROAD_SPECS } from "../src/gen/roads/classes";

const make = (p: Partial<CityParams>) => generateCity({ ...DEFAULT_PARAMS, ...p });
const coast = make({ water: "coast", seed: 7 });
const lake = make({ water: "lake", seed: 11 });
const river = make({});

const wet = (c: City, [x, y]: P2) => c.terrain.water[cellIndex(c.terrain, x, y)] !== WATER.land;
/** Points on a 4 m grid inside a ring. */
function samples(r: Ring): P2[] {
  const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
  const out: P2[] = [];
  for (let x = Math.min(...xs) + 2; x < Math.max(...xs); x += 4) for (let y = Math.min(...ys) + 2; y < Math.max(...ys); y += 4) if (pointInRing([x, y], r)) out.push([x, y]);
  return out;
}
function inLot(c: City, p: P2): boolean {
  return c.parcels.some((q) => pointInRing(p, q.outer));
}

describe("waterfronts", () => {
  it("builds a marina on the sea or a lake near downtown, all of it over open water", () => {
    for (const c of [coast, lake]) {
      const m = c.waterfront.marina!;
      expect(m).toBeTruthy();
      expect(m.boats.length).toBeGreaterThan(20);
      expect(m.boats.length).toBeLessThanOrEqual(m.berths);
      for (const b of m.boats) expect(wet(c, [b.x, b.y])).toBe(true);
      for (const d of m.docks) for (const v of d) expect(wet(c, v) || Math.hypot(v[0] - m.x, v[1] - m.y) < 60).toBe(true);
      expect(c.names.waterfront?.marina).toMatch(/Marina|Yacht Club/);
    }
    expect(river.waterfront.marina).toBeNull();
    expect(make({ water: "coast", seed: 7, population: MARINA_MIN_POPULATION - 1_000 }).waterfront.marina).toBeNull();
  });

  it("lays beaches on open shore, on dry land and clear of every lot", () => {
    expect(coast.waterfront.beaches.length).toBeGreaterThan(0);
    for (const c of [coast, lake]) {
      for (const [i, b] of c.waterfront.beaches.entries()) {
        const pts = samples(b.ring).filter((p) => !b.holes.some((h) => pointInRing(p, h)));
        // Dry against the smooth shoreline the beach was cut to (the 10 m cells are coarser).
        const water = waterPolygons(c.terrain, c.bounds.widthM, c.bounds.heightM);
        const inWater = (p: P2) => water.some((w) => pointInRing(p, w.rings[0]) && !w.rings.slice(1).some((h) => pointInRing(p, h)));
        expect(pts.filter(inWater).length / pts.length).toBeLessThan(0.01);
        // Spot-check a spread of points against the lots.
        for (let k = 0; k < pts.length; k += Math.max(1, Math.floor(pts.length / 40))) expect(inLot(c, pts[k])).toBe(false);
        expect(c.names.waterfront?.beaches[i]).toMatch(/Beach/);
      }
    }
  });

  it("keeps a promenade along downtown water with a row of trees, and no lots on it", () => {
    for (const c of [river, lake]) {
      const proms = c.waterfront.promenades;
      expect(proms.length).toBeGreaterThan(0);
      for (const pr of proms) {
        const pts = samples(pr.ring);
        for (let k = 0; k < pts.length; k += Math.max(1, Math.floor(pts.length / 40))) expect(inLot(c, pts[k])).toBe(false);
        const trees = c.trees.filter((t) => pointInRing([t.x, t.y], pr.ring));
        expect(trees.length).toBeGreaterThan(5);
      }
    }
  });

  it("runs a footpath along the bank in parks that reach the water", () => {
    const near = river.parks.paths.filter((path) => path.filter((p) => {
      for (let a = 0; a < 8; a++) {
        const q: P2 = [p[0] + Math.cos((a * Math.PI) / 4) * (BANK_PATH_SETBACK_M + 4), p[1] + Math.sin((a * Math.PI) / 4) * (BANK_PATH_SETBACK_M + 4)];
        if (wet(river, q)) return true;
      }
      return false;
    }).length > path.length * 0.6);
    expect(near.length).toBeGreaterThan(1);
    for (const path of near) for (const p of path) expect(wet(river, p)).toBe(false);
  });

  it("names the marina, a beach and a promenade when clicked", () => {
    const ins = new Inspector(coast);
    const down = (p: P2) => ins.at([p[0], p[1], 1000], [0, 0, -1]);
    const m = coast.waterfront.marina!;
    const dock = m.docks[0];
    const mid: P2 = [(dock[0][0] + dock[2][0]) / 2, (dock[0][1] + dock[2][1]) / 2];
    expect(down(mid)?.title).toBe(coast.names.waterfront!.marina);
    expect(down(mid)?.rows.find((r) => r[0] === "Berths")?.[1]).toBe(String(m.berths));
    // Away from any road surface, so the click lands on the ground feature, not a street.
    const clear = (c: City, p: P2) => !c.roads.edges.some((e) => {
      const A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
      return distToSegment(p, [A.x, A.y], [B.x, B.y]) < ROAD_SPECS[e.cls].pavementM / 2 + 3;
    });
    const b = coast.waterfront.beaches[0];
    const inside = samples(b.ring).find((p) => !b.holes.some((h) => pointInRing(p, h)) && clear(coast, p))!;
    expect(down(inside)?.subtitle).toBe("Beach");
    const pr = lake.waterfront.promenades.find((q) => samples(q.ring).some((p) => clear(lake, p)))!;
    const pp = samples(pr.ring).find((p) => clear(lake, p))!;
    const info = new Inspector(lake).at([pp[0], pp[1], 1000], [0, 0, -1]);
    expect(info?.subtitle).toBe("Waterfront promenade");
    expect(info?.title).toBe(lake.names.waterfront!.promenades[lake.waterfront.promenades.indexOf(pr)]);
  });

  it("leaves out whatever the checklist unticks", () => {
    const c = make({ water: "coast", seed: 7, skip: ["beaches", "marina", "promenade", "riversidePaths"] });
    expect(c.waterfront.beaches).toEqual([]);
    expect(c.waterfront.promenades).toEqual([]);
    expect(c.waterfront.marina).toBeNull();
    const fits = (id: string, p: Partial<CityParams>) => landmarkFits({ ...DEFAULT_PARAMS, ...p }, LANDMARKS.find((e) => e.id === id)!);
    expect(fits("marina", { water: "river" }).ok).toBe(false);
    expect(fits("marina", { water: "lake", population: 10_000 }).why).toBe("15k+ people");
    expect(fits("beaches", { water: "coast" }).ok).toBe(true);
    expect(fits("riversidePaths", { water: "none" }).ok).toBe(false);
  });
});
