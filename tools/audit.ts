/** City audit: looks for the layout faults K's 5-city review found (2026-12-18). It checks for:
 *  - built-up zones left without streets;
 *  - highways running out over open sea;
 *  - roads through rail stations, and buildings on roads or in water;
 *  - cul-de-sacs ending right beside a street they do not join;
 *  - downtowns out of scale with the population, or a downtown label away from the centre;
 *  - highways meeting without an interchange;
 *  - bare industrial parks;
 *  - big towns missing the landmarks they should have.
 * And, from the full review of 2026-12-22:
 *  - towns without homes for their people, or with houses or flats packed far beyond their size;
 *  - skyscrapers in small towns, extra centres with nothing built up round them, or on top of
 *    each other;
 *  - streets running along inside a highway's lanes, beaches under roads, highways through town
 *    without an exit, and arterials that stop in open land.
 * For European cities, from their review of 2026-12-23:
 *  - road junctions on the railway, main roads crossing it at grade, ports no road reaches, lots
 *    under fields, cities without the business district asked for, villages without a church.
 * `auditCity` returns findings; tests/audit.test.ts fails on any. `npx tsx tools/audit.ts` runs it
 * over many seeds (SEEDS=30) and prints a tally. */

import type { City } from "../src/gen/types";
import { pointInRing } from "../src/gen/buildings";
import { distToSegment, type P2 } from "../src/gen/geom";
import { pavedM, specsOf } from "../src/gen/roads/classes";
import { waterPolygons } from "../src/gen/waterOutline";
import { ZONE } from "../src/gen/zoning";
import { WATER } from "../src/gen/terrain";
import { MALL_MIN_POPULATION } from "../src/gen/special/landmarks";
import { BUSINESS_MIN_POPULATION } from "../src/gen/euro/zoning";
import { allows, DEFAULT_PARAMS, normalizeParams } from "../src/params";
import { generateCity } from "../src/gen/pipeline";

export interface Finding {
  kind: FindingKind;
  at: [number, number];
  detail: string;
}

export type FindingKind =
  | "emptyPocket" | "highwayOverSea" | "roadThroughStation" | "buildingOnRoad" | "buildingInWater"
  | "deadEndNearMiss" | "downtownTooBig" | "downtownLabelOff" | "highwayJunction" | "bareIndustry" | "missingMall"
  | "noHomes" | "crowdedHouse" | "crowdedFlat" | "towerTooTall" | "deadCentre" | "centresTooClose"
  | "roadUnderHighway" | "railOnRoad" | "beachOnRoad" | "noInterchange" | "looseArterials" | "sameName"
  | "junctionOnTrack" | "levelMainRoad" | "portWithoutRoad" | "lotUnderField" | "noBusinessDistrict" | "noVillageChurch"
  | "parkInWater" | "roadThroughYard" | "portOnLake" | "idleStreet" | "needleTower" | "narrowHouse";

/** Built-up zones every part of which should be laid out in blocks. */
const BUILT = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial, ZONE.industrial]);
/** An unbuilt hole this big inside a built-up zone is a fault (4 ha). */
export const POCKET_MAX_M2 = 40_000;
/** Highway over sea farther than this from any land counts as open sea, m. */
const OPEN_SEA_M = 150;
/** Downtown (CBD zone) area allowed: a floor plus so much per 10,000 people, km². */
export const DOWNTOWN_KM2_PER_10K = 0.11;
export const DOWNTOWN_MIN_KM2 = 0.05;
/** Building footprint share of industrial lots below which an industrial park looks bare. */
export const INDUSTRY_MIN_COVERAGE = 0.18;

/** Most people in one house, and least floor area per person in flats, m². */
export const HOUSE_MAX = 12, FLAT_MIN_M2 = 14;
/** Tallest building in a town of up to 15,000 people, floors. */
export const SMALL_TOWN_MAX_FLOORS = 20;
/** Extra centres at least this far apart, m, with a tall-enough core within CORE_M. */
export const CENTRE_APART_M = 600;
const CORE_M = 250;
/** Arterial dead ends allowed away from the map edge, centres and gates. */
export const LOOSE_ARTERIALS_MAX = 3;

type Pt = [number, number];

/** Rules a European city need not follow: it does without a mall where none fits, and its other
 * centres are low villages. */
const AMERICAN_ONLY = new Set<FindingKind>(["missingMall", "deadCentre", "parkInWater", "roadThroughYard", "portOnLake", "idleStreet", "needleTower", "narrowHouse"]);
/** Rules only European cities are built to. */
const EUROPEAN_ONLY = new Set<FindingKind>(["junctionOnTrack", "levelMainRoad", "portWithoutRoad", "lotUnderField", "noBusinessDistrict", "noVillageChurch"]);
/** A village has its church within this of its middle, m. */
const CHURCH_WITHIN_M = 300;

export function auditCity(c: City): Finding[] {
  const out: Finding[] = [];
  const add = (kind: FindingKind, at: Pt, detail: string) => {
    if ((c.params.euro ? AMERICAN_ONLY : EUROPEAN_ONLY).has(kind)) return;
    out.push({ kind, at: [Math.round(at[0]), Math.round(at[1])], detail });
  };
  const N = c.roads.nodes, E = c.roads.edges;
  const W = c.bounds.widthM, H = c.bounds.heightM;
  const P = (n: number): Pt => [N[n].x, N[n].y];
  const half = (k: number) => pavedM(E[k], !!c.params.euro) / 2;

  // Edge index on a 100 m grid.
  const G = 100;
  const grid = new Map<number, number[]>();
  const key = (gx: number, gy: number) => gy * 10_000 + gx;
  E.forEach((e, k) => {
    const a = P(e.a), b = P(e.b);
    for (let gx = Math.floor(Math.min(a[0], b[0]) / G) - 1; gx <= Math.floor(Math.max(a[0], b[0]) / G) + 1; gx++)
      for (let gy = Math.floor(Math.min(a[1], b[1]) / G) - 1; gy <= Math.floor(Math.max(a[1], b[1]) / G) + 1; gy++) {
        const kk = key(gx, gy);
        const l = grid.get(kk);
        if (l) l.push(k); else grid.set(kk, [k]);
      }
  });
  const near = (x: number, y: number) => grid.get(key(Math.floor(x / G), Math.floor(y / G))) ?? [];
  const deg = new Array<number>(N.length).fill(0);
  const adj: number[][] = N.map(() => []);
  E.forEach((e, k) => { deg[e.a]++; deg[e.b]++; adj[e.a].push(k); adj[e.b].push(k); });

  const water = waterPolygons(c.terrain, W, H);
  const inWater = (q: Pt) => water.some((w) => pointInRing(q, w.rings[0]) && !w.rings.slice(1).some((h) => pointInRing(q, h)));

  // --- Built-up zones with no blocks ---
  {
    const cell = 20, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
    const t = c.terrain;
    const covered = new Uint8Array(cols * rows);
    const fill = (ring: P2[], holes: P2[][] = []) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      for (let j = Math.max(0, Math.floor(y0 / cell)); j <= Math.min(rows - 1, Math.floor(y1 / cell)); j++)
        for (let i = Math.max(0, Math.floor(x0 / cell)); i <= Math.min(cols - 1, Math.floor(x1 / cell)); i++) {
          const p: P2 = [(i + 0.5) * cell, (j + 0.5) * cell];
          if (pointInRing(p, ring) && !holes.some((h) => pointInRing(p, h))) covered[j * cols + i] = 1;
        }
    };
    for (const b of c.blocks) fill(b.outer);
    for (const r of c.transport.reserved) fill(r);
    for (const l of c.landmarks) fill(l.site);
    if (c.campus) fill(c.campus.site);
    if (c.golf) fill(c.golf.site);
    for (const p of c.waterfront.promenades) fill(p.ring);
    for (const b of [...c.waterfront.beaches, ...(c.waterfront.rocks ?? [])]) fill(b.ring);
    if (c.transport.port) fill(c.transport.port.site);
    // Road rights-of-way.
    E.forEach((e, k) => {
      const a = P(e.a), b = P(e.b), r = specsOf(c.roads)[e.cls].rightOfWayM / 2 + 10;
      for (let j = Math.max(0, Math.floor((Math.min(a[1], b[1]) - r) / cell)); j <= Math.min(rows - 1, Math.floor((Math.max(a[1], b[1]) + r) / cell)); j++)
        for (let i = Math.max(0, Math.floor((Math.min(a[0], b[0]) - r) / cell)); i <= Math.min(cols - 1, Math.floor((Math.max(a[0], b[0]) + r) / cell)); i++) {
          if (covered[j * cols + i]) continue;
          if (distToSegment([(i + 0.5) * cell, (j + 0.5) * cell], a, b) <= r) covered[j * cols + i] = 1;
        }
      void k;
    });
    const open = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const x = (i + 0.5) * cell, y = (j + 0.5) * cell;
      const ti = Math.min(t.cols - 1, Math.floor(x / t.cellM)), tj = Math.min(t.rows - 1, Math.floor(y / t.cellM));
      const k = tj * t.cols + ti;
      if (!covered[j * cols + i] && BUILT.has(c.zoning.zone[k]) && t.water[k] === WATER.land) open[j * cols + i] = 1;
    }
    const seen = new Uint8Array(cols * rows);
    for (let s = 0; s < open.length; s++) {
      if (!open[s] || seen[s]) continue;
      const st = [s];
      seen[s] = 1;
      let n = 0, sx = 0, sy = 0, edge = false;
      while (st.length) {
        const u = st.pop()!;
        n++;
        const i = u % cols, j = (u / cols) | 0;
        sx += i; sy += j;
        if (i === 0 || j === 0 || i === cols - 1 || j === rows - 1) edge = true;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
          const v = nj * cols + ni;
          if (open[v] && !seen[v]) { seen[v] = 1; st.push(v); }
        }
      }
      // Land cut off by the map edge is the edge of the world, not a hole in the town.
      if (n * cell * cell > POCKET_MAX_M2 && !edge) add("emptyPocket", [(sx / n + 0.5) * cell, (sy / n + 0.5) * cell], `${Math.round((n * cell * cell) / 10_000)} ha of built-up zoning with no streets or lots`);
    }
  }

  // --- Highways over open sea ---
  {
    const t = c.terrain;
    const r = Math.ceil(OPEN_SEA_M / t.cellM);
    const seaAt = (x: number, y: number) => {
      const i = Math.floor(x / t.cellM), j = Math.floor(y / t.cellM);
      if (i < 0 || j < 0 || i >= t.cols || j >= t.rows) return true;
      return t.water[j * t.cols + i] === WATER.sea;
    };
    const openSea = (x: number, y: number) => {
      for (let dj = -r; dj <= r; dj += Math.max(1, r >> 2)) for (let di = -r; di <= r; di += Math.max(1, r >> 2)) if (!seaAt(x + di * t.cellM, y + dj * t.cellM)) return false;
      return true;
    };
    let len = 0, at: Pt | null = null;
    for (const e of E) {
      if (e.cls !== "highway") continue;
      const a = P(e.a), b = P(e.b), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let s = 5; s < L; s += 10) {
        const x = a[0] + ((b[0] - a[0]) * s) / L, y = a[1] + ((b[1] - a[1]) * s) / L;
        if (openSea(x, y)) { len += 10; at ??= [x, y]; }
      }
    }
    if (at && len > 200) add("highwayOverSea", at, `${Math.round(len)} m of highway over open sea`);
  }

  // --- Roads through the station; buildings on roads or in water ---
  const st = c.transport.rail?.station;
  if (st) {
    for (const ring of [st.building, st.platform]) {
      for (const k of new Set(ring.flatMap((v) => near(v[0], v[1])))) {
        const e = E[k];
        if (e.bridge) continue;
        const a = P(e.a), b = P(e.b);
        const d = Math.min(...ring.map((v) => distToSegment(v, a, b)));
        if (d < half(k) - 0.5 || pointInRing(a, ring) || pointInRing(b, ring) || crossesRing(a, b, ring)) { add("roadThroughStation", st.centre as Pt, `${e.cls} through the station`); break; }
      }
    }
  }
  for (const b of c.buildings) {
    const r = b.outer as Pt[];
    const cx = r.reduce((s, v) => s + v[0], 0) / r.length, cy = r.reduce((s, v) => s + v[1], 0) / r.length;
    // (A quayside house may stand right on the water's edge.)
    if (r.some((v) => inWater(v) && !water.some((w) => w.rings.some((q) => q.some((p, i) => distToSegment(v, p, q[(i + 1) % q.length]) < 0.3))))) add("buildingInWater", [cx, cy], `${b.kind} over water`);
    for (const k of new Set(r.flatMap((v) => near(v[0], v[1])))) {
      const e = E[k];
      if (e.bridge) continue;
      const a = P(e.a), q = P(e.b);
      const d = Math.min(...r.map((v) => distToSegment(v, a, q)));
      if (d < half(k) - 0.5 || pointInRing(a, r) || pointInRing(q, r) || crossesRing(a, q, r)) { add("buildingOnRoad", [cx, cy], `${b.kind} on a ${e.cls}`); break; }
    }
  }

  if (c.params.euro) {
    // --- Junctions on the railway, and main roads across it at grade ---
    const main = c.transport.rail?.main ?? [];
    for (let k = 0; k + 1 < main.length; k++) {
      const a: Pt = [main[k].x, main[k].y], b: Pt = [main[k + 1].x, main[k + 1].y];
      const at = new Set([...near(a[0], a[1]), ...near(b[0], b[1])].flatMap((e) => [E[e].a, E[e].b]));
      for (const v of at) if (deg[v] >= 3 && distToSegment(P(v), a, b) < 12) add("junctionOnTrack", P(v), `${deg[v]} streets meet on the railway`);
    }
    for (const x of c.transport.rail?.crossings ?? []) {
      const e = near(x.x, x.y).find((k) => distToSegment([x.x, x.y], P(E[k].a), P(E[k].b)) < 1);
      if (e !== undefined && E[e].cls === "arterial" && x.kind === "level") add("levelMainRoad", [x.x, x.y], "main road crosses the railway at grade");
    }
    // --- Ports and harbours on a road ---
    const port = c.transport.port;
    if (port && !E.some((e) => port.site.some((p, i) => { const q = port.site[(i + 1) % 4]; return distToSegment(P(e.a), p, q) < 2 || distToSegment(P(e.b), p, q) < 2; }))) add("portWithoutRoad", port.site[0] as Pt, "no road ends at the port");
    // --- Fields that run on under the houses ---
    const boxes = (c.fields ?? []).map((f) => ({ f, x0: Math.min(...f.rings[0].map((p) => p[0])), x1: Math.max(...f.rings[0].map((p) => p[0])), y0: Math.min(...f.rings[0].map((p) => p[1])), y1: Math.max(...f.rings[0].map((p) => p[1])) }));
    let under = 0, first: Pt | null = null;
    for (const b of c.buildings) {
      if (b.kind === "greenhouse") continue;
      const [x, y] = [b.outer.reduce((s, p) => s + p[0], 0) / b.outer.length, b.outer.reduce((s, p) => s + p[1], 0) / b.outer.length];
      if (boxes.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1 && pointInRing([x, y], q.f.rings[0]) && !q.f.rings.slice(1).some((h) => pointInRing([x, y], h)))) { under++; first ??= [x, y]; }
    }
    if (first) add("lotUnderField", first, `${under} buildings stand on a field`);
    // --- A business district where one was asked for, a church in every village ---
    if (c.params.euro.business > 0.05 && c.params.population >= BUSINESS_MIN_POPULATION && !c.density.business) add("noBusinessDistrict", [c.density.centres[0].x, c.density.centres[0].y], "no business district");
    if (allows(c.params, "churches")) for (const v of c.density.villages ?? []) {
      if (!c.buildings.some((b) => b.kind === "church" && Math.hypot(b.outer[0][0] - v.x, b.outer[0][1] - v.y) < CHURCH_WITHIN_M)) add("noVillageChurch", [v.x, v.y], "village without a church");
    }
  }

  // --- What the check of the American cities found (28 December 2026) ---
  if (!c.params.euro) {
    const wet = (q: P2) => inWater(q as Pt) && !water.some((w) => w.rings.some((r) => r.some((p, i) => distToSegment(q, p, r[(i + 1) % r.length]) < 3)));
    const drowned = [...c.parks.paths, ...c.parks.meadows ?? [], ...c.parks.plazas ?? []].filter((r) => r.some(wet));
    if (drowned.length) add("parkInWater", drowned[0].find(wet)! as Pt, `${drowned.length} paths, lawns or squares of a park lie in the water`);
    const yard = c.transport.rail?.yard;
    const over = yard ? E.filter((e) => pointInRing(P(e.a), yard) || pointInRing(P(e.b), yard) || crossesRing(P(e.a), P(e.b), yard)) : [];
    if (over.length) add("roadThroughYard", P(over[0].a), `${over[0].cls} through the freight yard`);
    if (c.transport.port && !c.terrain.water.includes(WATER.sea)) add("portOnLake", c.transport.port.site[0] as Pt, "container port with no way to the sea");
    // Dead ends no building stands on.
    const taken = c.buildings.map((b) => b.outer.flatMap((p, i) => { const q = b.outer[(i + 1) % b.outer.length]; return [0, 0.25, 0.5, 0.75].map((u): P2 => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]); })), gates: P2[] = [...c.transport.gates.map((g): P2 => [g.x, g.y]), ...(c.campus?.drive ?? []), ...(c.oldTown?.outline ?? [])];
    const cells = new Set<string>(), R = 25;
    for (const r of [...taken, gates]) for (const q of r) cells.add(`${Math.floor(q[0] / R)},${Math.floor(q[1] / R)}`);
    const used = (q: P2) => { for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (cells.has(`${Math.floor(q[0] / R) + i},${Math.floor(q[1] / R) + j}`)) return true; return false; };
    N.forEach((_, n) => {
      const q = P(n);
      if (deg[n] !== 1 || E[adj[n][0]].cls !== "local" || E[adj[n][0]].bridge || Math.min(q[0], q[1], W - q[0], H - q[1]) < 60) return;
      if (!used(q)) add("idleStreet", q, "a dead end no building stands on");
    });
    for (const b of c.buildings) {
      if (b.outer.length !== 4 || b.baseM) continue;
      const w = Math.min(...[0, 1].map((k) => Math.hypot(b.outer[k + 1][0] - b.outer[k][0], b.outer[k + 1][1] - b.outer[k][1])));
      // (Where land is this scarce, narrow towers are what gets built.)
      if (c.params.population / c.params.areaKm2 < 20_000 && b.floors >= 6 && w < 13 && ["office", "mixed", "apartment"].includes(b.kind)) add("needleTower", b.outer[0] as Pt, `${b.floors} floors, ${w.toFixed(1)} m wide`);
      if (b.kind === "house" && w < 6) add("narrowHouse", b.outer[0] as Pt, `a house ${w.toFixed(1)} m wide`);
    }
  }

  // --- Cul-de-sacs ending beside a street ---
  N.forEach((_, n) => {
    if (deg[n] !== 1) return;
    const q = P(n);
    if (q[0] < 60 || q[1] < 60 || q[0] > W - 60 || q[1] > H - 60) return;
    const own = E[adj[n][0]];
    if (own.cls === "ramp" || own.cls === "highway") return;
    const nb = new Set<number>([n]);
    for (const k of adj[n]) { nb.add(E[k].a); nb.add(E[k].b); }
    // (Nor does it end beside itself where its last bend is made of many short pieces.)
    for (let at = n, came = -1, left = 70; left > 0; ) {
      const k = adj[at].find((e) => e !== came);
      if (k === undefined || (at !== n && deg[at] !== 2)) break;
      const to = E[k].a === at ? E[k].b : E[k].a;
      left -= Math.hypot(P(to)[0] - P(at)[0], P(to)[1] - P(at)[1]);
      nb.add(to);
      at = to;
      came = k;
    }
    for (const k of near(q[0], q[1])) {
      const f = E[k];
      if (nb.has(f.a) || nb.has(f.b) || f.cls === "highway" || f.cls === "ramp" || f.bridge) continue;
      const d = distToSegment(q, P(f.a), P(f.b));
      if (d < half(k) + 10) { add("deadEndNearMiss", q, `${own.cls} ends ${d.toFixed(1)} m from a ${f.cls} centreline without joining it`); break; }
    }
  });

  // --- Downtown size and label ---
  {
    const t = c.terrain;
    let cbd = 0;
    for (let k = 0; k < c.zoning.zone.length; k++) if (c.zoning.zone[k] === ZONE.cbd) cbd++;
    const km2 = (cbd * t.cellM * t.cellM) / 1e6;
    const max = DOWNTOWN_MIN_KM2 + (DOWNTOWN_KM2_PER_10K * c.params.population) / 10_000;
    const cen = c.density.centres[0];
    if (km2 > max * 1.0001) add("downtownTooBig", [cen.x, cen.y], `downtown zoning ${km2.toFixed(2)} km² for ${c.params.population.toLocaleString("en-US")} people (at most ${max.toFixed(2)})`);
    const label = c.names.places.find((p) => p.kind === "downtown");
    // The label belongs on the business district, or near the centre in a town with little of one.
    const onCbd = label && c.zoning.zone[Math.min(t.rows - 1, Math.floor(label.y / t.cellM)) * t.cols + Math.min(t.cols - 1, Math.floor(label.x / t.cellM))] === ZONE.cbd;
    if (label && !onCbd && Math.hypot(label.x - cen.x, label.y - cen.y) > 300) add("downtownLabelOff", [label.x, label.y], `downtown label ${Math.round(Math.hypot(label.x - cen.x, label.y - cen.y))} m from the centre, off the business district`);
  }

  // --- Highways meeting without an interchange ---
  N.forEach((_, n) => {
    const hw = adj[n].filter((k) => E[k].cls === "highway");
    if (hw.length < 3 || c.interchanges.some((ic) => Math.hypot(ic.x - N[n].x, ic.y - N[n].y) < 60)) return;
    add("highwayJunction", P(n), `${hw.length} highways meet with no interchange`);
  });

  // --- Bare industrial parks ---
  {
    let lot = 0, built = 0;
    const lots = new Set<number>();
    // A power plant is mostly open yard, and its lot can outweigh the rest of a small park.
    const plants = new Set(c.buildings.filter((b) => b.kind === "plant").map((b) => b.parcel));
    c.parcels.forEach((p, i) => { if (p.zone === ZONE.industrial && !plants.has(i)) { lot += p.areaM2; lots.add(i); } });
    for (const b of c.buildings) if (lots.has(b.parcel) && !b.baseM) built += b.footprintM2;
    if (lot > 100_000 && built / lot < INDUSTRY_MIN_COVERAGE) {
      const first = c.parcels.find((p) => p.zone === ZONE.industrial)!;
      add("bareIndustry", first.outer[0] as Pt, `industrial lots ${Math.round((100 * built) / lot)}% built over (at least ${Math.round(INDUSTRY_MIN_COVERAGE * 100)}%)`);
    }
  }

  // --- Landmarks a big town should have ---
  // (A town just past the mall threshold may have no block big enough; from 35,000 one is expected.
  // Where more than 10,000 people live on every km², as in Manhattan, there is no room for one.)
  if (c.params.population >= MALL_MIN_POPULATION + 10_000 && c.params.population / c.params.areaKm2 <= 10_000 && allows(c.params, "mall") && !c.landmarks.some((l) => l.kind === "mall")) {
    const cen = c.density.centres[0];
    add("missingMall", [cen.x, cen.y], `no mall for ${c.params.population.toLocaleString("en-US")} people`);
  }

  // --- Homes for everyone, none packed ---
  {
    const cen = c.density.centres[0], pop = c.params.population;
    const homes = c.buildings.filter((b) => b.residents > 0);
    const housed = homes.reduce((s, b) => s + b.residents, 0);
    if (housed < 0.99 * pop || homes.length < pop / 400) add("noHomes", [cen.x, cen.y], `${homes.length} homes for ${pop.toLocaleString("en-US")} people, ${Math.round(housed).toLocaleString("en-US")} housed`);
    for (const b of homes) {
      const share = b.zone === ZONE.mixed ? 0.7 : b.zone === ZONE.cbd ? 0.15 : 1;
      if ((b.kind === "house" || b.kind === "farm") && b.residents > HOUSE_MAX) add("crowdedHouse", b.outer[0] as Pt, `${b.residents.toFixed(0)} people in one house`);
      else if ((b.kind === "apartment" || b.kind === "mixed" || b.kind === "townhouse") && (b.footprintM2 * b.floors * (b.kind === "townhouse" ? 1 : share)) / b.residents < FLAT_MIN_M2) add("crowdedFlat", b.outer[0] as Pt, `${b.residents.toFixed(0)} people in ${b.floors} floors of ${b.footprintM2.toFixed(0)} m²`);
    }
  }

  // --- Heights that suit the town; extra centres worth the name ---
  {
    const cs = c.density.centres;
    if (c.params.population <= 15_000) for (const b of c.buildings) {
      if (b.kind === "office" && b.floors > SMALL_TOWN_MAX_FLOORS) { add("towerTooTall", b.outer[0] as Pt, `${b.floors} floors in a town of ${c.params.population.toLocaleString("en-US")}`); break; }
    }
    cs.slice(1).forEach((s, i) => {
      const d = Math.min(...cs.slice(0, i + 1).map((q) => Math.hypot(q.x - s.x, q.y - s.y)));
      if (d < CENTRE_APART_M) add("centresTooClose", [s.x, s.y], `two centres ${Math.round(d)} m apart`);
      const near = c.buildings.filter((b) => Math.hypot(b.outer[0][0] - s.x, b.outer[0][1] - s.y) < CORE_M);
      const want = Math.min(c.params.population > 20_000 ? 4 : 3, c.params.maxFloors);
      if (near.filter((b) => b.floors >= want).length < (c.params.population > 20_000 ? 3 : 1)) add("deadCentre", [s.x, s.y], `extra centre with ${near.length} buildings round it, the tallest ${Math.max(0, ...near.map((b) => b.floors))} floors`);
    });
  }

  // --- Neighbouring parallel streets with one name ---
  {
    const straight = c.names.streets.filter((s) => (s.cls === "local" || s.cls === "lane") && s.lengthM > 100 && Math.hypot(s.path[s.path.length - 1][0] - s.path[0][0], s.path[s.path.length - 1][1] - s.path[0][1]) > 0.95 * s.lengthM);
    const byName = new Map<string, typeof straight>();
    for (const s of straight) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
    for (const [name, list] of byName) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const A = list[i].path[0], B = list[i].path[list[i].path.length - 1], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const m = list[j].path[list[j].path.length >> 1];
      const along = ((m[0] - A[0]) * (B[0] - A[0]) + (m[1] - A[1]) * (B[1] - A[1])) / L, off = Math.abs((m[0] - A[0]) * (B[1] - A[1]) - (m[1] - A[1]) * (B[0] - A[0])) / L;
      if (along > 0 && along < L && off > 40 && off < 200) add("sameName", m as Pt, `two streets called ${name}, ${off.toFixed(0)} m apart`);
    }
  }

  // --- Streets inside a highway's lanes ---
  E.forEach((e, k) => {
    if (e.cls === "ramp" || e.cls === "highway") return;
    const a = P(e.a), b = P(e.b), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 15) return;
    const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    for (const q of near(m[0], m[1])) {
      const f = E[q];
      if (f.cls !== "highway") continue;
      const p = P(f.a), r = P(f.b), M = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1;
      if (Math.abs((b[0] - a[0]) * (r[0] - p[0]) + (b[1] - a[1]) * (r[1] - p[1])) / (L * M) < 0.94) continue;
      const d = distToSegment(m, p, r);
      if (d < half(k) + half(q)) { add("roadUnderHighway", m, `${e.cls} running along a highway, ${d.toFixed(0)} m from its middle`); break; }
    }
  });

  // --- Railway laid along a street (a skewed crossing of a highway is up to 100 m long) ---
  if (c.transport.rail) {
    const m = c.transport.rail.main;
    let run = 0;
    for (let i = 0; i + 1 < m.length; i++) {
      const a: Pt = [m[i].x, m[i].y], b: Pt = [m[i + 1].x, m[i + 1].y], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const on = near(mid[0], mid[1]).some((k) => {
        const p = P(E[k].a), q = P(E[k].b), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        return !E[k].bridge && Math.abs((b[0] - a[0]) * (q[0] - p[0]) + (b[1] - a[1]) * (q[1] - p[1])) / (L * l) > 0.9 && distToSegment(mid, p, q) < half(k) + 2;
      });
      run = on ? run + L : 0;
      if (run > 120) { add("railOnRoad", mid, "the railway runs along a road"); break; }
    }
  }

  // --- Beaches under roads ---
  for (const beach of [...c.waterfront.beaches, ...(c.waterfront.rocks ?? [])]) {
    const r = beach.ring as Pt[];
    for (const k of new Set(r.flatMap((v) => near(v[0], v[1])))) {
      const e = E[k], a = P(e.a), b = P(e.b);
      if (e.bridge) continue;
      if (r.some((v) => distToSegment(v, a, b) < half(k)) || pointInRing(a, r) || pointInRing(b, r) || crossesRing(a, b, r)) { add("beachOnRoad", r[0], `beach on a ${e.cls}`); break; }
    }
  }

  // --- Highways with a way off, arterials that lead somewhere ---
  // (On a map under 1.8 km across the nearest exit may well lie beyond its edge.)
  if (E.some((e) => e.cls === "highway") && !c.interchanges.length && Math.min(W, H) >= 1800) {
    const cen = c.density.centres[0];
    add("noInterchange", [cen.x, cen.y], "a highway through town with no exit");
  }
  {
    const ends = N.map((_, n) => n).filter((n) => deg[n] === 1 && E[adj[n][0]].cls === "arterial" && N[n].x > 110 && N[n].y > 110 && N[n].x < W - 110 && N[n].y < H - 110)
      // A road may end at a city centre or at the gate of the airport or port.
      .filter((n) => ![...c.density.centres, ...(c.transport?.gates ?? [])].some((q) => Math.hypot(q.x - N[n].x, q.y - N[n].y) < 15));
    if (ends.length > LOOSE_ARTERIALS_MAX) add("looseArterials", P(ends[0]), `${ends.length} arterials stop in open land`);
  }
  return out;
}

function crossesRing(a: Pt, b: Pt, r: P2[]): boolean {
  const o = (p: P2, q: P2, s: P2) => (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]);
  for (let i = 0; i < r.length; i++) {
    const c = r[i], d = r[(i + 1) % r.length];
    if (o(c, d, a) * o(c, d, b) < 0 && o(a, b, c) * o(a, b, d) < 0) return true;
  }
  return false;
}

/** Varied settings for the audit: each water mode, style, size and shape. */
export const AUDIT_CASES = [
  { seed: 8123, water: "coast", population: 90_000, areaKm2: 40, centres: 2, gridRegularity: 0.6, maxFloors: 50 },
  { seed: 3407, water: "lake", population: 15_000, areaKm2: 12, terrainRoughness: 0.6, gridRegularity: 0.2, greenShare: 0.25, maxFloors: 10 },
  { seed: 55, water: "none", population: 5_000, areaKm2: 4, gridRegularity: 0.95, sprawl: 0.2, maxFloors: 6, terrainRoughness: 0.05 },
  { seed: 9901, water: "river", population: 60_000, areaKm2: 30, terrainRoughness: 0.9, industrialShare: 0.2, sprawl: 0.9, style: "european", maxFloors: 20 },
  { seed: 27182, water: "coast", population: 35_000, areaKm2: 20, densityFalloff: 0.9, centres: 3, greenShare: 0.05, gridRegularity: 0.4, maxFloors: 30 },
] as const;

/** Cities a sweep of 106 random settings (22 December 2026) found faults in: extra centres among
 * farmland and in a hillside park, and a railway under the ring road of an old town. */
export const SWEEP_CASES = [
  { seed: 2674683810, water: "coast", population: 16_000, areaKm2: 12, densityFalloff: 1, centres: 2, terrainRoughness: 0.3, gridRegularity: 0.05, sprawl: 0.2, greenShare: 0.15, industrialShare: 0.07, maxFloors: 26 },
  { seed: 1590978328, water: "lake", population: 16_000, areaKm2: 7, densityFalloff: 0.3, centres: 3, terrainRoughness: 0.85, gridRegularity: 0.7, sprawl: 0.9, greenShare: 0.21, industrialShare: 0.02, maxFloors: 52 },
  { seed: 2038909728, water: "coast", population: 61_000, areaKm2: 46, densityFalloff: 0.05, centres: 2, terrainRoughness: 0.45, gridRegularity: 0.4, sprawl: 0.25, greenShare: 0.19, industrialShare: 0.13, maxFloors: 4, style: "european" },
] as const;

/** Corners of the sliders: far more people than fit, far more land than people, tiny towns. */
export const EXTREME_CASES = [
  { seed: 11, water: "none", population: 100_000, areaKm2: 1, maxFloors: 60 },
  { seed: 22, water: "coast", population: 60_000, areaKm2: 1, centres: 4, industrialShare: 0.3, greenShare: 0.4 },
  { seed: 11, water: "none", population: 1_000, areaKm2: 70, sprawl: 0 },
  { seed: 22, water: "river", population: 5_000, areaKm2: 70, densityFalloff: 0, terrainRoughness: 1 },
  { seed: 33, water: "lake", population: 1_000, areaKm2: 1, centres: 4, gridRegularity: 1 },
  { seed: 44, water: "coast", population: 20_000, areaKm2: 1, style: "european", maxFloors: 2 },
] as const;

/** Settings for extra seeds: a deterministic spread over the sliders. */
export function auditParams(i: number): Record<string, unknown> {
  let h = (i + 1) * 0x9e3779b1;
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  const population = pick([3_000, 5_000, 9_000, 15_000, 25_000, 40_000, 60_000, 80_000, 100_000]);
  return {
    seed: 1000 + i * 7919,
    water: pick(["none", "river", "lake", "coast"] as const),
    population,
    areaKm2: Math.max(3, Math.round((population / 2500) * (0.7 + 0.8 * next()))),
    terrainRoughness: Math.round(next() * 90) / 100,
    gridRegularity: Math.round((0.1 + next() * 0.85) * 100) / 100,
    sprawl: Math.round((0.1 + next() * 0.8) * 100) / 100,
    centres: pick([1, 1, 2, 3]),
    style: pick(["north-american", "north-american", "north-american", "european"] as const),
    maxFloors: pick([6, 12, 25, 50]),
  };
}

const isMain = typeof process !== "undefined" && process.argv[1]?.endsWith("audit.ts");
if (isMain) {
  const n = Number(process.env.SEEDS ?? 10), from = Number(process.env.FROM ?? 0);
  const tally = new Map<string, number>();
  const list = process.env.CASES === "1" ? AUDIT_CASES.map((c) => ({ ...c })) : Array.from({ length: n }, (_, k) => auditParams(from + k));
  for (const raw of list) {
    const p = normalizeParams({ ...DEFAULT_PARAMS, ...raw });
    const c = generateCity(p);
    const f = auditCity(c);
    for (const x of f) tally.set(x.kind, (tally.get(x.kind) ?? 0) + 1);
    console.log(`seed ${p.seed} ${p.water} ${p.population} ${p.areaKm2}km² ${p.style}: ${f.length ? f.map((x) => `${x.kind} @${x.at.join(",")} ${x.detail}`).join("\n   ") : "clean"}`);
  }
  console.log([...tally].map(([k, v]) => `${k}: ${v}`).join("\n") || "all clean");
}
