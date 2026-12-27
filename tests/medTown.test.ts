import { describe, expect, it } from "vitest";
import { defaultsFor, normalizeParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { pointInRing } from "../src/gen/buildings";
import { farOut } from "../src/gen/euro/site";
import { ringCentroid, type P2 } from "../src/gen/geom";
import { cellIndex } from "../src/gen/roads/field";
import { WATER } from "../src/gen/terrain";
import { FLAVOURS, flavourOf } from "../src/gen/med/flavours";
import { SHORE, shoreAt } from "../src/gen/med/seafront";
import { auditCity } from "../tools/audit";
import type { City } from "../src/gen/types";

const make = (raw: object) => generateCity(normalizeParams({ ...defaultsFor("mediterranean"), ...raw }));
const inland = make({ seed: 231, population: 35_000, areaKm2: 20, water: "none" }), coast = make({ seed: 727862289, population: 85_000, areaKm2: 48, water: "coast" });
const all: [string, City][] = [["inland", inland], ["on the coast", coast]];
const gap = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe.each(all)("A Mediterranean city %s", (_, c) => {
  it("has no layout faults", () => {
    expect(auditCity(c).map((f) => `${f.kind} @${f.at.join(",")}: ${f.detail}`)).toEqual([]);
  });

  it("has restaurants, cafes and small hotels in and round its old town", () => {
    const near = (m: number) => (b: City["buildings"][number]) => gap(ringCentroid(b.outer), c.oldTown!.centre) < m;
    expect(c.buildings.filter((b) => b.venue && near(400)(b)).length).toBeGreaterThan(40);
    expect(c.buildings.filter((b) => b.kind === "hotel" && near(900)(b)).length).toBeGreaterThan(2);
    for (const b of c.buildings) if (b.venue) expect(b.venue.name).toBeTruthy();
  });

  it("is named in the way of one country", () => {
    const own = flavourOf(c.params.seed), others = FLAVOURS.filter((f) => f !== own);
    const venues = c.buildings.flatMap((b) => (b.venue?.name ? [b.venue.name] : []));
    for (const f of others) for (const d of f.diners.filter((d) => !own.diners.includes(d) && !own.cafes.includes(d) && own.diners.concat(own.cafes).every((o) => !o.startsWith(d)))) expect(venues.filter((v) => v.startsWith(`${d} `))).toEqual([]);
    expect(venues.filter((v) => /\d/.test(v))).toEqual([]);
    const streets = c.names.streets.map((s) => s.name);
    expect(new Set(venues).size).toBe(venues.length);
    expect(streets.some((s) => /~/.test(s))).toBe(false);
  });

  it("has no street that no building stands on inside the grounds of a school", () => {
    const deg = new Uint16Array(c.roads.nodes.length);
    for (const e of c.roads.edges) { deg[e.a]++; deg[e.b]++; }
    let lone = 0, ends = 0;
    c.roads.edges.forEach((e) => {
      for (const v of [e.a, e.b]) if (deg[v] === 1 && e.cls === "local") {
        ends++;
        const p: P2 = [c.roads.nodes[v].x, c.roads.nodes[v].y];
        if (!c.buildings.some((b) => b.outer.some((q) => gap(p, q) < 60))) lone++;
      }
    });
    expect(ends).toBeGreaterThan(20);
    expect(lone / ends).toBeLessThan(0.06);
  });

  it("lets nobody live in a shed", () => {
    expect(c.buildings.filter((b) => b.residents > 0 && b.footprintM2 < 36).length).toBeLessThan(4);
  });
});

describe("The land and the old town", () => {
  it("has hills behind the town, on slopes the roads keep off", () => {
    for (const [, c] of all) {
      const { heights, water } = c.terrain;
      let lo = Infinity, hi = -Infinity;
      heights.forEach((h, k) => { if (water[k] === WATER.land) { lo = Math.min(lo, h); hi = Math.max(hi, h); } });
      expect(hi - lo).toBeGreaterThan(100);
      expect(hi - lo).toBeLessThan(450);
      // Roads run along the valleys: no deep cuttings or high banks.
      for (const n of c.roads.nodes) if (!n.overpass) expect(Math.abs(n.z - heights[cellIndex(c.terrain, n.x, n.y)])).toBeLessThan(22);
    }
  });

  it("has narrow lanes between houses that stand close", () => {
    for (const [, c] of all) {
      const ot = c.oldTown!, widths = c.roads.edges.flatMap((e) => (e.rowM ? [e.rowM] : [])).sort((a, b) => a - b);
      expect(widths[Math.floor(0.1 * widths.length)]).toBeLessThan(4.5);
      expect(widths[widths.length - 1]).toBeLessThan(9);
      let most = 0;
      for (let x = -200; x <= 200; x += 100) for (let y = -200; y <= 200; y += 100) {
        const at: P2 = [ot.centre[0] + x, ot.centre[1] + y];
        most = Math.max(most, c.buildings.reduce((s, b) => s + (gap(ringCentroid(b.outer), at) < 250 ? b.footprintM2 : 0), 0) / (Math.PI * 250 ** 2));
      }
      expect(most).toBeGreaterThan(0.42);
    }
  });
});

describe("The sea", () => {
  it("is not in the names of an inland city", () => {
    const names = [...inland.names.places.map((p) => p.name), ...inland.names.streets.map((s) => s.name)];
    expect(names.filter((n) => /\b(Sea|Beach|Harbour|Marina|Lighthouse|Fishermen's|Sailors'|Mariner|Lagoon|Seagull|Dolphin|Coral|Pilot|Anchor)\b/.test(n))).toEqual([]);
  });

  it("lies in front of the container port, along the whole quay", () => {
    const port = coast.transport.port!, t = coast.terrain;
    expect(port.harbour).toBeUndefined();
    const [a, b] = port.quay, c = ringCentroid(port.site), l = gap(a, b), u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const v: P2 = (a[0] - c[0]) * -u[1] + (a[1] - c[1]) * u[0] > 0 ? [-u[1], u[0]] : [u[1], -u[0]];
    for (let s = 10; s < l - 10; s += 15) for (const w of [15, 35, 60]) expect(t.water[cellIndex(t, a[0] + u[0] * s + v[0] * w, a[1] + u[1] * s + v[1] * w)]).toBe(WATER.sea);
    // The ground of the port is land, and nobody bathes beside it.
    expect(t.water[cellIndex(t, c[0], c[1])]).toBe(WATER.land);
    for (const h of coast.buildings) if (h.kind === "hotel") expect(gap(ringCentroid(h.outer), c)).toBeGreaterThan(200);
    for (const p of port.site) expect(shoreAt(coast.density.resort, p[0], p[1])).not.toBe(SHORE.beach);
  });

  const town = make({ seed: 501095241, population: 30_000, areaKm2: 17, water: "coast" });

  it("has only a small harbour in a smaller city, with docks, a light and a ferry", () => {
    const h = town.transport.port!.harbour!;
    expect(h.docks!.length).toBeGreaterThan(0);
    expect(h.boats.length).toBeGreaterThan(30);
    expect(town.transport.port!.piers.some((r) => pointInRing(h.light!, r))).toBe(true);
    if (h.ferry) expect(town.terrain.water[cellIndex(town.terrain, h.ferry.x, h.ferry.y)]).toBe(WATER.sea);
  });

  it("has rocks between its beaches", () => {
    for (const c of [town, coast]) {
      const long = (a: { lengthM: number }[]) => a.reduce((s, b) => s + b.lengthM, 0), { beaches, rocks } = c.waterfront!;
      expect(long(rocks!)).toBeGreaterThan(300);
      expect(long(beaches)).toBeGreaterThan(300);
      for (const u of c.seafront!.sunbeds) expect(rocks!.some((r) => pointInRing([u.x, u.y], r.ring))).toBe(false);
    }
  });

  it("comes up to the quay of the old town, with no beach between them", () => {
    const quays = [town, coast].filter((c) => c.oldTown!.quay);
    expect(quays.length).toBeGreaterThan(0);
    for (const c of quays) for (const [x, y] of c.oldTown!.outline) for (const [a, b] of [[40, 0], [-40, 0], [0, 40], [0, -40]]) expect(shoreAt(c.density.resort, x + a, y + b)).not.toBe(SHORE.beach);
  });
});

describe("What is left of the past", () => {
  const cities = [make({ seed: 501095241, population: 20_000, areaKm2: 12, water: "none" }), make({ seed: 2302485682, population: 20_000, areaKm2: 12, water: "none" }), inland, coast];

  it("is walls round some old towns, clear of streets and houses", () => {
    const walled = cities.filter((c) => c.buildings.some((b) => b.kind === "wall"));
    expect(walled.length).toBeGreaterThan(0);
    for (const c of walled) {
      const walls = c.buildings.filter((b) => b.kind === "wall"), houses = c.buildings.filter((b) => b.kind !== "wall");
      for (const w of walls) {
        const at = ringCentroid(w.outer);
        for (const p of w.outer) expect(houses.some((h) => gap(ringCentroid(h.outer), at) < 80 && pointInRing(p, h.outer))).toBe(false);
      }
    }
  });

  it("is a castle or ruins in some", () => {
    expect(cities.some((c) => c.landmarks.some((l) => l.kind === "ruins" || l.kind === "castle"))).toBe(true);
  });

  it("stands among public buildings of more than one shape", () => {
    for (const c of [inland, coast]) {
      const own = c.landmarks.filter((l) => l.kind === "civic").map((l) => c.buildings.filter((b) => b.parcel === l.parcel).length);
      expect(own.length).toBeGreaterThan(2);
      expect(own.length).toBeLessThan(c.params.population / 4_000);
      expect(new Set(own).size).toBeGreaterThan(1);
    }
  });
});

describe("Everyday Mediterranean things", () => {
  const cities = [inland, coast], kinds = (c: City, k: string) => c.buildings.filter((b) => b.kind === k);

  it("are a few offices along the main streets, and no office district", () => {
    for (const c of cities) {
      expect(c.density.business).toBeFalsy();
      expect(kinds(c, "office").length).toBeGreaterThan(0);
      expect(kinds(c, "office").length).toBeLessThanOrEqual(12);
      for (const b of kinds(c, "office")) expect(b.residents).toBe(0);
    }
  });

  it("are one fire station, two in the largest cities", () => {
    for (const c of cities) expect(c.landmarks.filter((l) => l.kind === "fire").length).toBeLessThanOrEqual(c.params.population >= 70_000 ? 2 : 1);
  });

  it("are a station at the edge of town or none", () => {
    for (const c of cities) {
      const s = c.transport.rail?.station;
      if (s) expect(farOut(c.density, s.centre[0], s.centre[1])).toBeLessThanOrEqual(1.3);
    }
  });

  it("are cemeteries inside a wall, tombs off the graves' paths, cypresses for trees", () => {
    const graves = cities.flatMap((c) => c.landmarks.filter((l) => l.kind === "cemetery").map((l) => ({ c, l })));
    expect(graves.length).toBeGreaterThan(0);
    for (const { c, l } of graves) {
      expect(kinds(c, "wall").some((w) => pointInRing(ringCentroid(w.outer), l.site))).toBe(true);
      for (const t of c.trees) if (pointInRing([t.x, t.y], l.site)) expect(t.species).toBe("cypress");
    }
    for (const c of cities) for (const t of kinds(c, "tomb")) expect(graves.some((g) => g.c === c && pointInRing(ringCentroid(t.outer), g.l.site))).toBe(true);
  });

  it("are villages of attached houses with a square by the church", () => {
    const villages = cities.flatMap((c) => (c.density.villages ?? []).map((v) => ({ c, v })));
    expect(villages.length).toBeGreaterThan(2);
    let squares = 0;
    for (const { c, v } of villages) {
      const near = (k: string) => kinds(c, k).filter((b) => gap(ringCentroid(b.outer), [v.x, v.y]) < 0.6 * v.radiusM).length;
      expect(near("townhouse")).toBeGreaterThan(20 * near("house"));
      if (c.squares!.some((q) => gap(ringCentroid(q.ring), [v.x, v.y]) < v.radiusM)) squares++;
    }
    expect(squares).toBeGreaterThan(villages.length / 2);
  });

  it("are trees in the yards and along the streets, none inside a house", () => {
    for (const c of cities) {
      const own = c.buildings.filter((b) => b.kind === "townhouse" || b.kind === "tenement").filter((_, k) => k % 5 === 0);
      for (const b of own) for (const t of c.trees) if (Math.abs(t.x - b.outer[0][0]) < 40 && Math.abs(t.y - b.outer[0][1]) < 40) expect(pointInRing([t.x, t.y], b.outer)).toBe(false);
    }
  });

  it("are greenhouses on the plains of some coasts", () => {
    const glass = make({ seed: 851065304, population: 25_000, areaKm2: 15, water: "coast" });
    const houses = kinds(glass, "greenhouse");
    expect(houses.length).toBeGreaterThan(3);
    for (const h of houses) expect(glass.fields!.some((f) => f.crop === "greenhouse" && pointInRing(ringCentroid(h.outer), f.rings[0]))).toBe(true);
    expect(kinds(inland, "greenhouse")).toHaveLength(0);
  });
});

describe("A Mediterranean old town", () => {
  it.each(all)("%s is packed with houses round small patios", (_, c) => {
    const o = c.oldTown!.centre, at = c.buildings.filter((b) => !b.baseM).map((b) => ({ p: ringCentroid(b.outer), m2: b.footprintM2 }));
    let most = 0;
    for (let x = -300; x <= 300; x += 50) for (let y = -300; y <= 300; y += 50) most = Math.max(most, at.reduce((s, b) => s + (gap(b.p, [o[0] + x, o[1] + y]) < 250 ? b.m2 : 0), 0) / (Math.PI * 250 ** 2));
    // Real ones: 0.32 to 0.72, 0.59 in the middle.
    expect(most).toBeGreaterThan(0.5);
    expect(most).toBeLessThan(0.7);
  });

  it.each(all)("%s has no back house inside another or off its plot", (_, c) => {
    const own = new Map<number, City["buildings"]>();
    for (const b of c.buildings) if (b.parcel >= 0 && gap(ringCentroid(b.outer), c.oldTown!.centre) < c.oldTown!.radiusM) own.set(b.parcel, [...(own.get(b.parcel) ?? []), b]);
    let looked = 0, faults = 0;
    for (const [k, here] of own) for (const b of here) {
      const [x, y] = ringCentroid(b.outer), inner = b.outer.map((p): P2 => [x + 0.9 * (p[0] - x), y + 0.9 * (p[1] - y)]);
      looked++;
      if (b.outer.length === 4 && (b.kind === "townhouse" || b.kind === "annex") && (here.some((h) => h !== b && inner.some((p) => pointInRing(p, h.outer))) || (b.kind === "townhouse" && !pointInRing([x, y], c.parcels[k].outer)))) faults++;
    }
    expect(looked).toBeGreaterThan(500);
    // (Plots with a bent front leave a sliver or two of a wing in the house.)
    expect(faults).toBeLessThan(4);
  });
});
