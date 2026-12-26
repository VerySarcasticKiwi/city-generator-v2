import { describe, expect, it } from "vitest";
import { defaultsFor, normalizeParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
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
    expect(c.buildings.filter((b) => b.residents > 0 && b.footprintM2 < 36).length).toBeLessThan(5);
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

  it("has only a small harbour in a smaller city", () => {
    const town = make({ seed: 501095241, population: 30_000, areaKm2: 17, water: "coast" });
    expect(town.transport.port?.harbour).toBeTruthy();
  });
});
