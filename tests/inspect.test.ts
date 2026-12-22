import { describe, expect, it } from "vitest";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS } from "../src/params";
import { Inspector } from "../src/render/inspect";
import { ringCentroid, type P2 } from "../src/gen/geom";
import { pointInRing } from "../src/gen/buildings";
import { ZONE } from "../src/gen/zoning";

const city = generateCity(DEFAULT_PARAMS);
const inspector = new Inspector(city);
const down = (p: P2) => inspector.at([p[0], p[1], 1000], [0, 0, -1]);
const row = (info: ReturnType<typeof down>, k: string) => info?.rows.find((r) => r[0] === k)?.[1];

describe("click to inspect", () => {
  it("picks a house from above, with its facts and street", () => {
    const house = city.buildings.find((b) => b.kind === "house" && b.residents > 1)!;
    const info = down(ringCentroid(house.outer));
    expect(info?.kind).toBe("building");
    expect(info?.title).toBe("House");
    expect(row(info, "Floors")).toBe(String(house.floors));
    expect(row(info, "Residents")).toMatch(/^about \d+/);
    expect(row(info, "Street")).toBeTruthy();
    expect(info?.outline.ring).toBe(house.outer);
  });

  it("in 2.5D picks the building the ray passes through, not the ground behind it", () => {
    const tall = [...city.buildings].sort((a, b) => b.heightM - a.heightM)[0];
    const c = ringCentroid(tall.outer);
    // Look at it from each side in turn: a neighbouring tower can stand in front of it on one
    // side, and then that tower is the right answer, so at least one side must show the tallest.
    const views = [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].map(([dx, dy]) => {
      const d: [number, number, number] = [dx, dy, -Math.sqrt(0.75)];
      // Aim near the top of the building; the ray meets the ground well beyond it.
      const P = [c[0], c[1], tall.heightM * 0.9];
      const info = inspector.at([P[0] - d[0] * 2000, P[1] - d[1] * 2000, P[2] - d[2] * 2000], d);
      expect(info?.kind).toBe("building");
      const ground: P2 = [P[0] + d[0] * (P[2] / -d[2]), P[1] + d[1] * (P[2] / -d[2])];
      expect(pointInRing(ground, tall.outer)).toBe(false);
      return info?.outline.ring;
    });
    expect(views).toContain(tall.outer);
  });

  it("names a landmark's building after the landmark", () => {
    const school = city.landmarks.find((l) => l.kind === "high")!;
    const b = city.buildings.find((q) => q.parcel === school.parcel && q.kind === "school")!;
    const info = down(ringCentroid(b.outer));
    expect(info?.title).toMatch(/High School/);
    expect(info?.subtitle).toBe("School");
  });

  it("picks a street with its name, class and rank", () => {
    const named = city.names.streets.find((s) => s.cls === "arterial" && s.path.length > 3)!;
    const a = named.path[1], b = named.path[2];
    const info = down([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    expect(info?.kind).toBe("street");
    expect(row(info, "Type")).toBe("Arterial");
    expect(row(info, "Rank")).toMatch(/^3 of 5/);
    expect(row(info, "Lanes")).toBe("5");
    expect(info?.title).toBe(named.name);
  });

  it("picks landmarks on open ground: a cemetery and the golf course", () => {
    const cem = city.landmarks.find((l) => l.kind === "cemetery")!;
    const section = cem.ground.find((g) => g.kind === "graves")!;
    const info = down(ringCentroid(section.ring));
    expect(info?.kind).toBe("landmark");
    expect(info?.subtitle ?? info?.title).toBe("Cemetery");
    expect(Number(row(info, "Burial sections"))).toBeGreaterThan(0);
    const g = city.golf!;
    const fairway = g.ground.find((q) => q.kind === "fairway")!;
    const gi = down(ringCentroid(fairway.ring));
    expect(gi?.subtitle ?? gi?.title).toBe("Golf course");
    expect(row(gi, "Type")).toBe(`${g.holes.length}-hole golf course`);
    expect(Number(row(gi, "Par"))).toBe(g.holes.reduce((s, h) => s + h.par, 0));
  });

  it("finds nothing on empty ground (a field or an empty lot)", () => {
    const built = new Set([...city.buildings.map((b) => b.parcel), ...city.landmarks.map((l) => l.parcel)]);
    const lot = city.parcels.find((p, i) => p.zone !== ZONE.park && !built.has(i) && p.areaM2 > 2000)!;
    // A point well inside the lot, clear of its street.
    const c = ringCentroid(lot.outer);
    const info = down(c);
    if (info) expect(info.kind).not.toBe("building");
    expect(info === null || info.kind === "park").toBe(true);
  });

  it("names the forest outside town and leaves its clearings out", () => {
    const woods = city.forest.patches[0];
    const t = city.forest.trees;
    // A tree well inside the biggest wood.
    const k = t.x.findIndex((x, i) => pointInRing([x, t.y[i]], woods.rings[0]) && !woods.rings.slice(1).some((h) => pointInRing([x, t.y[i]], h)));
    const info = down([t.x[k], t.y[k]]);
    expect(info?.title).toBe("Forest");
    expect(info?.outline.holes?.length ?? 0).toBe(woods.rings.length - 1);
  });
});
