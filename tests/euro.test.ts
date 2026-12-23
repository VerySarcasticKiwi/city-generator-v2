import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS, defaultsFor, normalizeParams, withStyle, type CityParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";
import { cityFingerprint } from "../src/gen/fingerprint";
import { farOut, withinWalls } from "../src/gen/euro/site";
import { pointInRing } from "../src/gen/buildings";
import { isWater } from "../src/gen/roads/field";
import { distToSegment, isConvex, ringCentroid, type P2 } from "../src/gen/geom";
import { extractFaces } from "../src/gen/roads/faces";
import { RoadGraph } from "../src/gen/roads/graph";
import { ZONE } from "../src/gen/zoning";
import { decodeShare, encodeShare } from "../src/share";
import { buildRoadGeometry } from "../src/render/roads/geometry";
import { Inspector } from "../src/render/inspect";
import { auditCity } from "../tools/audit";
import type { City } from "../src/gen/types";

type Raw = Partial<Omit<CityParams, "euro">> & { euro?: Partial<NonNullable<CityParams["euro"]>> };
const euro = (raw: Raw): CityParams => normalizeParams({ style: "euro-city", ...raw } as Partial<CityParams>);

const CASES: Raw[] = [
  { seed: 100, population: 60_000, water: "river" },
  { seed: 101, population: 100_000, areaKm2: 40, water: "coast", terrainRoughness: 0.2 },
  { seed: 102, population: 25_000, areaKm2: 16, water: "lake", terrainRoughness: 0.5 },
  { seed: 103, population: 8_000, areaKm2: 9, water: "none", terrainRoughness: 0.1 },
  { seed: 105, population: 75_000, areaKm2: 50, water: "river", terrainRoughness: 0.4 },
];
const cities = CASES.map((raw): [string, City] => [`seed ${raw.seed}, ${raw.population} people, ${raw.water}`, generateCity(euro(raw))]);
const TOWERS = new Set(["church", "townhall"]);

describe.each(cities)("European city: %s", (_, c) => {
  const ot = c.oldTown!, walls = withinWalls(ot).outline;
  const N = c.roads.nodes;

  it("has no layout faults", () => {
    expect(auditCity(c).map((f) => `${f.kind} @${f.at.join(",")}: ${f.detail}`)).toEqual([]);
  });

  it("keeps the old town low", () => {
    const old = c.buildings.filter((b) => pointInRing(ringCentroid(b.outer), walls));
    expect(old.length).toBeGreaterThan(80);
    for (const b of old) if (!TOWERS.has(b.kind)) expect(b.floors, b.kind).toBeLessThanOrEqual(c.params.euro!.coreFloors);
  });

  it("puts the tallest offices and homes in the business district", () => {
    const b = c.density.business;
    if (c.params.population < 15_000) { expect(b).toBeFalsy(); return; }
    expect(farOut(c.density, b!.x, b!.y)).toBeGreaterThan(0.1);
    expect(pointInRing([b!.x, b!.y], ot.outline)).toBe(false);
    const tall = c.buildings.filter((x) => ["office", "apartment", "mixed", "tenement"].includes(x.kind)).sort((x, y) => y.heightM - x.heightM)[0];
    const [x, y] = ringCentroid(tall.outer);
    expect(Math.hypot(x - b!.x, y - b!.y)).toBeLessThan(500);
  });

  it("keeps motorways and their exits outside the city", () => {
    for (const e of c.roads.edges) {
      if (e.cls !== "highway" && e.cls !== "ramp") continue;
      expect(farOut(c.density, N[e.a].x, N[e.a].y)).toBeGreaterThan(1);
    }
  });

  it("keeps main roads out of the old town", () => {
    const n = ot.outline.length;
    for (const e of c.roads.edges) {
      if (e.cls !== "arterial") continue;
      const p: P2 = [(N[e.a].x + N[e.b].x) / 2, (N[e.a].y + N[e.b].y) / 2];
      if (!pointInRing(p, ot.outline)) continue;
      expect(Math.min(...ot.outline.map((q, i) => distToSegment(p, q, ot.outline[(i + 1) % n])))).toBeLessThan(12);
    }
  });

  it("fills the blocks of the old town up", () => {
    const [cx, cy] = ot.centre, near = (r: P2[]) => { const [x, y] = ringCentroid(r); return Math.hypot(x - cx, y - cy) < 200 && pointInRing([x, y], walls); };
    const lots = c.parcels.filter((p) => p.zone === ZONE.mixed && near(p.outer));
    const built = c.buildings.filter((b) => near(b.outer)).reduce((s, b) => s + b.footprintM2, 0);
    expect(built / lots.reduce((s, p) => s + p.areaM2, 0)).toBeGreaterThan(0.45);
  });

  it("has some dead ends, and few crossroads outside the old town", () => {
    const ways = new Uint8Array(N.length);
    for (const e of c.roads.edges) if (e.cls !== "highway" && e.cls !== "ramp") { ways[e.a]++; ways[e.b]++; }
    const outside = N.map((q) => !pointInRing([q.x, q.y], ot.outline));
    const count = (f: (n: number) => boolean) => ways.reduce((s, n, i) => s + (outside[i] && f(n) ? 1 : 0), 0);
    const all = count((n) => n === 1 || n >= 3);
    expect(count((n) => n === 1) / all).toBeGreaterThan(0.12);
    expect(count((n) => n === 1) / all).toBeLessThan(0.32);
    expect(count((n) => n >= 4) / all).toBeLessThan(0.15);
  });

  it("has homes of a usual size, few of them above three floors", () => {
    const homes = c.buildings.filter((b) => b.residents > 0);
    expect(homes.filter((b) => b.floors >= 4).length / homes.length).toBeLessThan(0.33);
    const houses = homes.filter((b) => b.kind === "house" || b.kind === "rowhouse");
    const each = houses.reduce((s, b) => s + b.residents, 0) / houses.length;
    expect(each).toBeGreaterThan(1.9);
    expect(each).toBeLessThan(3.2);
  });

  it("has the shops, schools and services of a town its size", () => {
    const people = c.params.population, count = (kind: string) => (c.landmarks ?? []).filter((l) => l.kind === kind).length;
    expect(count("supermarket")).toBeGreaterThanOrEqual(Math.floor(people / 13_000));
    expect(count("supermarket")).toBeGreaterThan(0);
    expect(count("petrol")).toBeGreaterThan(0);
    expect(count("high")).toBeGreaterThan(0);
    if (people >= 25_000) {
      const mall = c.buildings.find((b) => b.kind === "mall")!;
      expect(mall.floors).toBeGreaterThanOrEqual(3);
      const [x, y] = ringCentroid(mall.outer), st = c.transport.rail!.station;
      const ring = Math.min(...ot.outline.map((p, i) => distToSegment([x, y], p, ot.outline[(i + 1) % ot.outline.length])));
      expect(Math.min(ring, st ? Math.hypot(st.centre[0] - x, st.centre[1] - y) : Infinity)).toBeLessThan(900);
    }
  });

  it("keeps big airports for big cities, and stops buses at the station", () => {
    const a = c.transport.airport, st = c.transport.rail?.station;
    if (a && c.params.population < 90_000) expect(a.lengthM).toBeLessThan(2000);
    if (st && c.buses.routes.length) expect(Math.min(...c.buses.stops.map((s) => Math.hypot(s.x - st.centre[0], s.y - st.centre[1])))).toBeLessThan(160);
  });

  it("has names that fit what they stand for", () => {
    const names = c.names.places.map((p) => p.name);
    expect(names.filter((n) => /Depot|Mall|Regional Airport|Medical Center|High School|Elementary/.test(n))).toEqual([]);
    expect(names.includes("University Hospital")).toBe(!!c.campus && c.buildings.some((b) => b.kind === "hospital"));
  });

  it("houses everybody", () => {
    const housed = c.buildings.reduce((s, b) => s + b.residents, 0);
    expect(Math.abs(housed - c.params.population) / c.params.population).toBeLessThan(0.02);
  });

  it("has a market square clear of buildings, and draws without broken numbers", () => {
    const market = c.squares!.find((s) => s.kind === "market")!;
    expect(market).toBeTruthy();
    for (const b of c.buildings) if (!TOWERS.has(b.kind)) expect(pointInRing(ringCentroid(b.outer), market.ring)).toBe(false);
    const g = buildRoadGeometry(c.roads, { euro: true, roundabouts: c.roundabouts });
    for (const tris of Object.values(g.tris)) expect((tris as number[]).every(Number.isFinite)).toBe(true);
  });

  it("lies in farmland with villages and some woods, not in a forest", () => {
    const { widthM: W, heightM: H } = c.bounds;
    const fields = c.fields!.reduce((s, f) => s + f.areaM2, 0);
    expect(fields).toBeGreaterThan(1.2 * c.forest.areaM2);
    expect(c.forest.areaM2).toBeLessThan(0.25 * W * H);
    for (const v of c.density.villages!) {
      expect(farOut(c.density, v.x, v.y)).toBeGreaterThan(1);
      expect(c.buildings.filter((b) => ["house", "rowhouse", "tenement"].includes(b.kind) && Math.hypot(b.outer[0][0] - v.x, b.outer[0][1] - v.y) < v.radiusM + 80).length).toBeGreaterThan(15);
    }
    for (const f of c.fields!) for (const r of f.rings) expect(r.flat().every(Number.isFinite)).toBe(true);
  });

  it("says what a square, a roundabout and a tram stop are", () => {
    const at = (x: number, y: number) => new Inspector(c).at([x, y, 1000], [0, 0, -1]);
    const r = c.roundabouts![0];
    if (r) expect(at(r.x, r.y)?.title).toBe("Roundabout");
    const st = c.trams?.stops[0];
    if (st) expect(at(st.x, st.y)?.subtitle).toBe("Tram stop");
  });
});

describe("European cities", () => {
  it("stand by fresh water where there is any", () => {
    for (const [, c] of cities) {
      if (c.params.water !== "river" && c.params.water !== "lake") continue;
      const [x, y] = c.oldTown!.centre, R = c.oldTown!.radiusM + 350;
      let wet = false;
      for (let r = 50; r <= R && !wet; r += 25) for (let k = 0; k < 48; k++) if (isWater(c.terrain, x + r * Math.cos(k * Math.PI / 24), y + r * Math.sin(k * Math.PI / 24))) { wet = true; break; }
      expect(wet).toBe(true);
    }
  });

  it("follow their sliders down to none", () => {
    const c = generateCity(euro({ seed: 100, population: 40_000, areaKm2: 20, euro: { trams: 0, roundabouts: 0, bikeLanes: 0, pedestrian: 0, business: 0, squares: 1, villages: 0, woods: 0, coreFloors: 3, greenBelt: 0 } }));
    expect(c.trams?.routes ?? []).toEqual([]);
    expect(c.roundabouts).toEqual([]);
    // The wide road in from the motorway belongs to the city's size, not to a slider.
    expect(c.roads.edges.filter((e) => e.variant && e.variant !== "wide")).toEqual([]);
    expect(c.density.business ?? null).toBeNull();
    expect(c.squares).toHaveLength(1);
    expect(c.density.villages).toEqual([]);
    expect(c.forest.areaM2).toBe(0);
    const old = c.buildings.filter((b) => pointInRing(ringCentroid(b.outer), c.oldTown!.outline) && !TOWERS.has(b.kind));
    expect(Math.max(...old.map((b) => b.floors))).toBe(3);
  });

  it("keep their business district however many ring roads they have", () => {
    for (const rings of [1, 3]) {
      const c = generateCity(euro({ seed: 3, population: 40_000, areaKm2: 26, water: "coast", euro: { rings } }), { until: "zoning" });
      const cbd = c.zoning.zone.reduce((s, z) => s + (z === ZONE.cbd ? 1 : 0), 0) * (c.terrain.cellM / 1000) ** 2;
      expect(cbd, `${rings} rings`).toBeGreaterThan(0.06);
    }
  });

  it("crowd into the middle as the falloff slider goes up", () => {
    const share = (densityFalloff: number) => {
      const p = [...generateCity(euro({ seed: 1, population: 30_000, areaKm2: 20, densityFalloff }), { until: "density" }).density.people].filter((v) => v > 0.1).sort((a, b) => b - a);
      return p.slice(0, Math.floor(p.length / 10)).reduce((s, v) => s + v, 0) / 30_000;
    };
    expect(share(1)).toBeGreaterThan(1.6 * share(0));
  });

  it("let old houses rise with a height limit above five floors", () => {
    const c = generateCity(euro({ seed: 103, population: 8_000, areaKm2: 9, euro: { coreFloors: 8 } }));
    const old = c.buildings.filter((b) => b.kind === "townhouse").map((b) => b.floors);
    expect(Math.max(...old)).toBeGreaterThan(5);
  });

  it("may do without a ring road in a small town, with the main roads still joined up", () => {
    const small = [1, 2, 3, 4, 5, 6].map((seed) => euro({ seed, population: 6_000, areaKm2: 6, water: "none" }));
    const p = small.find((q) => generateCity(q, { until: "primary-roads" }).oldTown!.ringless)!;
    expect(p).toBeDefined();
    const c = generateCity(p), ring = c.oldTown!.outline;
    const along = c.roads.edges.filter((e) => [e.a, e.b].every((v) => ring.some((q, i) => distToSegment([c.roads.nodes[v].x, c.roads.nodes[v].y], q, ring[(i + 1) % ring.length]) < 12)));
    expect(along.filter((e) => e.cls === "local").length).toBeGreaterThan(0);
    expect(auditCity(c)).toEqual([]);
  });

  it("give a small town by a lake a harbour, not a container port", () => {
    const c = cities[2][1].transport.port!;
    expect(c.harbour).toBeTruthy();
    expect(c.cranes).toEqual([]);
    expect(c.harbour!.boats.length).toBeGreaterThan(3);
  });

  it("are the same each time", () => {
    const p = euro({ seed: 103, population: 8_000, areaKm2: 9, water: "none", terrainRoughness: 0.1 });
    expect(cityFingerprint(generateCity(p)).all).toBe(cityFingerprint(cities[3][1]).all);
  });

  it("keep every setting in a share link", () => {
    const p = euro({ seed: 9, population: 33_000, water: "lake", skip: [], euro: { oldTown: 0.85, coreFloors: 7, trams: 5, rings: 3, business: 0 } });
    expect(decodeShare(encodeShare(p))!.params).toEqual(p);
    const q = defaultsFor("euro-city");
    expect(decodeShare(encodeShare(q))!.params).toEqual(q);
  });
});

describe("switching the town style", () => {
  it("leaves no European setting behind and keeps what the user changed", () => {
    const p = withStyle({ ...DEFAULT_PARAMS, population: 80_000 }, "euro-city");
    expect(p.euro).toBeTruthy();
    expect(p.population).toBe(80_000);
    expect(p.centres).toBe(3);
    const back = withStyle(p, "north-american");
    expect(back).toEqual({ ...DEFAULT_PARAMS, population: 80_000 });
    expect("euro" in back).toBe(false);
  });

  // Fields once kept off whole street blocks, and country between a motorway and the main roads is one.
  it("leaves no stretch of open country bare", () => {
    const c = generateCity(euro({ seed: 3551892835, population: 25_000, areaKm2: 15, water: "coast", terrainRoughness: 0.3 }));
    const used = [...c.parcels!.map((p) => p.outer), ...c.fields!.map((f) => f.rings[0]), ...c.forest!.patches.map((p) => p.rings[0]), ...c.transport!.reserved]
      .map((r) => ({ r, x0: Math.min(...r.map((q) => q[0])), x1: Math.max(...r.map((q) => q[0])), y0: Math.min(...r.map((q) => q[1])), y1: Math.max(...r.map((q) => q[1])) }));
    let bare = 0, all = 0;
    for (const b of c.blocks!.filter((q) => q.areaM2 > 40_000)) {
      const xs = b.outer.map((q) => q[0]), ys = b.outer.map((q) => q[1]);
      for (let x = Math.min(...xs) + 10; x < Math.max(...xs); x += 20) for (let y = Math.min(...ys) + 10; y < Math.max(...ys); y += 20) {
        if (!pointInRing([x, y], b.outer)) continue;
        all++;
        if (!used.some((u) => x >= u.x0 && x <= u.x1 && y >= u.y0 && y <= u.y1 && pointInRing([x, y], u.r))) bare++;
      }
    }
    expect(all).toBeGreaterThan(1_000);
    expect(bare / all).toBeLessThan(0.1);
  });

  // Eight real towns: 1.9 to 4.8% of buildings cover over 1,000 m², and a tenth of the blocks are under 700 to 1,700 m².
  it("has large buildings and very small blocks among the rest", () => {
    const big = cities.filter(([, c]) => c.params.population >= 20_000).map(([, c]) => {
      const all = c.buildings.filter((b) => b.footprintM2 > 30 && !b.baseM);
      return all.filter((b) => b.footprintM2 > 1_000).length / all.length;
    });
    expect(Math.min(...big)).toBeGreaterThan(0.013);
    expect(big.reduce((a, b) => a + b) / big.length).toBeGreaterThan(0.018);
    for (const [name, c] of cities) {
      const g = new RoadGraph();
      for (const n of c.roads.nodes) g.addNode(n);
      for (const e of c.roads.edges) g.addEdge(e.a, e.b, e.cls, e.bridge);
      const m2 = extractFaces(g).map((f) => f.area).filter((a) => a > 400 && a < 400_000).sort((a, b) => a - b);
      expect(m2[Math.floor(m2.length / 10)], name).toBeLessThan(2_600);
    }
  });

  it("builds round courtyards that stay open, clear of each other", () => {
    const [, c] = cities[0];
    const courts = c.buildings.filter((b) => (b.kind === "tenement" || b.kind === "apartment") && !isConvex(b.outer) && b.footprintM2 > 1_000);
    expect(courts.length).toBeGreaterThan(20);
    for (const b of courts) {
      const [x, y] = ringCentroid(b.outer);
      if (!pointInRing([x, y], b.outer)) expect(c.buildings.some((o) => o !== b && o.parcel === b.parcel && pointInRing([x, y], o.outer))).toBe(false);
    }
  });

  it("leaves no large works plot empty", () => {
    for (const [name, c] of cities) {
      const used = new Set([...c.buildings.map((b) => b.parcel), ...c.landmarks.map((l) => l.parcel)]);
      const lots = c.parcels.map((p, i) => ({ p, i })).filter(({ p }) => p.zone === ZONE.industrial && p.areaM2 > 9_000);
      expect(lots.filter(({ i }) => !used.has(i)).length, name).toBeLessThanOrEqual(0.05 * lots.length + 1);
    }
  });
});
