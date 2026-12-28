import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, naturalMaxFloors, normalizeParams, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { nearerThan } from "../src/gen/geom";
import { pointInRing } from "../src/gen/buildings";
import { nearAny } from "../src/gen/us/homes";

const make = (p: Partial<CityParams>) => generateCity(normalizeParams({ ...DEFAULT_PARAMS, ...p }));
const usual = [7100, 7101, 7102].map((seed) => make({ seed }));
const village = make({ seed: 11, population: 8_000, areaKm2: 6, centres: 1 });

describe("American towns", () => {
  it("have few buildings of five floors or more, and none taller than such a town would build", () => {
    // 14 real towns of 25,000 to 100,000 people have 2 to 44 of them.
    for (const c of usual) {
      expect(c.buildings.filter((b) => b.floors >= 5 && b.kind !== "chimney" && !b.baseM).length).toBeLessThanOrEqual(60);
      const top = naturalMaxFloors(c.params.population, c.params.maxFloors);
      for (const b of c.buildings) if (b.kind === "office" || b.kind === "mixed") expect(b.floors).toBeLessThanOrEqual(top);
    }
    expect(Math.max(...village.buildings.filter((b) => ["office", "mixed", "apartment", "hotel"].includes(b.kind)).map((b) => b.floors))).toBeLessThanOrEqual(5);
  });

  it("build Main Street wall to wall", () => {
    // About 55% of the buildings within 300 m of the centre of a real town touch a neighbour.
    const share = usual.map((c) => {
      const { x, y } = c.density.centres[0];
      const near = c.buildings.filter((b) => !b.baseM && Math.hypot(b.outer[0][0] - x, b.outer[0][1] - y) < 300);
      const touching = near.filter((b) => near.some((o) => o !== b && (b.outer.some((p) => nearerThan(p, o.outer, 0.5)) || o.outer.some((p) => nearerThan(p, b.outer, 0.5)))));
      return touching.length / near.length;
    }).sort((a, b) => a - b);
    expect(share[1]).toBeGreaterThan(0.35);
    expect(share[1]).toBeLessThan(0.85);
  });

  it("have a courthouse, a city hall and big stores, each labelled", () => {
    for (const c of usual) {
      const names = c.names.places.map((p) => p.name);
      expect(names).toContain("County Courthouse");
      expect(names.some((n) => n.endsWith("City Hall"))).toBe(true);
      const stores = c.landmarks.filter((l) => l.kind === "supermarket" || l.kind === "retailpark");
      expect(stores.length).toBeGreaterThanOrEqual(2);
      for (const l of stores) expect(c.buildings.some((b) => b.parcel === l.parcel && b.name && names.includes(b.name))).toBe(true);
      expect(Math.max(...c.buildings.map((b) => b.footprintM2))).toBeGreaterThan(12_000);
    }
  });

  it("spread further with more sprawl", () => {
    const [tight, loose] = [0, 1].map((sprawl) => make({ seed: 7103, sprawl }).zoning.urbanKm2);
    expect(loose).toBeGreaterThan(1.3 * tight);
  });

  it("have houses of every shape, two or three people in each, with a garage in one garden in ten", () => {
    for (const c of usual) {
      const houses = c.buildings.filter((b) => b.kind === "house");
      // 33 to 66% of real houses are plain rectangles.
      const plain = houses.filter((b) => b.outer.length === 4).length / houses.length;
      expect(plain).toBeGreaterThan(0.33);
      expect(plain).toBeLessThan(0.66);
      const people = houses.reduce((s, b) => s + b.residents, 0) / houses.length;
      expect(people).toBeGreaterThan(2);
      expect(people).toBeLessThan(3.2);
      const out = c.buildings.filter((b) => b.kind === "annex");
      expect(out.length / c.buildings.length).toBeGreaterThan(0.06);
      expect(out.length / c.buildings.length).toBeLessThan(0.25);
      const byLot = new Map(houses.map((b) => [b.parcel, b]));
      for (const g of out) {
        const h = byLot.get(g.parcel)!;
        expect(g.outer.some((p) => pointInRing(p, h.outer)) || h.outer.some((p) => pointInRing(p, g.outer))).toBe(false);
      }
    }
  });

  it("put no tree on a driveway, and lead every driveway to a street", () => {
    const c = usual[0], onDrive = nearAny([...c.yards!.drives, ...c.yards!.aprons], 0.2);
    expect(c.trees.filter((t) => onDrive(t.x, t.y))).toEqual([]);
    expect(c.yards!.drives.length).toBeGreaterThan(3_000);
    expect(c.yards!.aprons.length).toBe(c.yards!.drives.length);
  });

  it("curve their residential streets: less than 45% of the turning is at sharp corners", () => {
    for (const c of usual) {
      const at = c.roads.nodes.map(() => [] as number[]);
      c.roads.edges.forEach((e, k) => { at[e.a].push(k); at[e.b].push(k); });
      let sharp = 0, soft = 0;
      c.roads.nodes.forEach((p, i) => {
        if (at[i].length !== 2 || at[i].some((k) => c.roads.edges[k].cls !== "local")) return;
        const [a, b] = at[i].map((k) => c.roads.nodes[c.roads.edges[k].a === i ? c.roads.edges[k].b : c.roads.edges[k].a]);
        let turn = Math.abs(Math.atan2(p.y - a.y, p.x - a.x) - Math.atan2(b.y - p.y, b.x - p.x)) * (180 / Math.PI);
        if (turn > 180) turn = 360 - turn;
        if (turn > 40) sharp += turn; else soft += turn;
      });
      expect(sharp / (sharp + soft)).toBeLessThan(0.45);
    }
  });
});
