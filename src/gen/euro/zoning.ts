/** Districts of a European city.
 *
 *  1. The old town is mixed use throughout: shops and cafes below, homes above. Its park belt stays
 *     open.
 *  2. The business district, with the high-rises, stands outside the historic centre: beside a
 *     station or a big junction, at least BUSINESS_CLEAR_M from the walls.
 *  3. Mixed-use blocks fill the first ring round the old town, the middles of the swallowed villages
 *     and the main streets between them, as far as the slider asks.
 *  4. Parks follow the river and the slopes; works and warehouses go to the edge of town, by the
 *     railway and the motorway, with a retail park or two.
 *  5. The rest is homes: closed blocks inside, housing estates and terraces farther out, villas at
 *     the edge. */

import type { CityParams, EuroParams } from "../../params";
import { distanceToWater, slopes, type DensityField } from "../density";
import { MinHeap } from "../heap";
import { Noise2D } from "../noise";
import { insideOldTown, type OldTown } from "../oldtown";
import { boxBlur, distanceTransform, rasterizeRings, rasterizeSegments } from "../raster";
import type { Rng } from "../rng";
import type { Transport } from "../special/transport";
import { WATER, type Terrain } from "../terrain";
import type { RoadNetwork } from "../types";
import { ZONE, majorityFilter, type ZoneId, type Zoning } from "../zoning";
import { M } from "../dmath";
import { ESTATES_MIN_POPULATION } from "./buildings";
import { shoreDistance, zoneShore } from "../med/seafront";
import { euroUrbanThreshold, farOut, withinWalls } from "./site";

/** High-rises keep at least this far from the old walls, m. */
export const BUSINESS_CLEAR_M = 450;
/** What a seat for it must offer, from the best kind down: arms of the junction, distance from the
 * walls (m), how far out (1 = edge of the city) and the share of the full size it gets. */
const BUSINESS_SEATS = [{ arms: 3, clearM: BUSINESS_CLEAR_M, edge: 0.92, scale: 1 }, { arms: 2, clearM: BUSINESS_CLEAR_M, edge: 1, scale: 1 }, { arms: 2, clearM: 330, edge: 1, scale: 0.7 }, { arms: 1, clearM: 240, edge: 1.1, scale: 0.45 }];
/** Hotels stand within this distance of the shore, m. */
const SHORE_HOTELS_M = 210;
/** No hotels or beach this near a container port, m. */
const PORT_SHORE_M = 240;
/** Nor this near an old town with a quay, whose streets run down to the water that far inland, m. */
const QUAY_SHORE_M = 230, QUAY_DEPTH_M = 120;
/** How far a view of the sea raises the value of land, m. */
const SEA_VIEW_M = 600;
/** Fewest people for a business district of its own. */
export const BUSINESS_MIN_POPULATION = 15_000;

/** Size of the business district, km². */
export function businessAreaKm2(p: Pick<CityParams, "population">, share: number): number {
  return p.population < BUSINESS_MIN_POPULATION ? 0 : share * (0.1 + (0.5 * p.population) / 100_000);
}

export function buildEuroZoning(
  t: Terrain, d: DensityField, roads: RoadNetwork, params: CityParams, rng: Rng, transport: Transport, ot: OldTown,
): Zoning {
  const euro = params.euro as EuroParams;
  const { cols, rows, cellM, water } = t;
  const n = cols * rows, cellKm2 = (cellM / 1000) ** 2;
  const slope = slopes(t), toWater = distanceToWater(t);
  const noise = new Noise2D(rng);
  const zone = new Uint8Array(n);
  const urban = euroUrbanThreshold(params.sprawl) * cellKm2;
  const X = (k: number) => ((k % cols) + 0.5) * cellM, Y = (k: number) => (((k / cols) | 0) + 0.5) * cellM;
  const at = (x: number, y: number) => Math.min(rows - 1, Math.max(0, Math.floor(y / cellM))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x / cellM)));
  const sample = (f: (k: number, x: number, y: number) => number) => {
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) out[k] = f(k, X(k), Y(k));
    return out;
  };
  const lines = (cls: string) => {
    const seg = rasterizeSegments(roads.edges.filter((e) => e.cls === cls).map((e): [{ x: number; y: number }, { x: number; y: number }] => [roads.nodes[e.a], roads.nodes[e.b]]), cols, rows, cellM);
    return distanceTransform((k) => seg[k] === 1, cols, rows, cellM);
  };
  const dHwy = lines("highway"), dArt = lines("arterial");
  const track = rasterizeSegments(transport.barriers, cols, rows, cellM);
  const dRail = distanceTransform((k) => track[k] === 1, cols, rows, cellM);
  const held = rasterizeRings(transport.reserved, cols, rows, cellM);
  const inOutline = rasterizeRings([ot.outline], cols, rows, cellM);
  const dOld = distanceTransform((k) => inOutline[k] === 1, cols, rows, cellM);
  const walls = withinWalls(ot);
  // The shore of a Mediterranean city is for its beaches and hotels, not for parks or works.
  const toShore = params.med ? shoreDistance(t) : null;
  // Round a container port stand its works and warehouses instead.
  const quays = params.med && transport.port && !transport.port.harbour ? rasterizeRings([transport.port.site], cols, rows, cellM) : null;
  const dPort = quays ? distanceTransform((k) => quays[k] === 1, cols, rows, cellM) : null;
  const byPort = (k: number) => dPort !== null && dPort[k] < PORT_SHORE_M;
  const byShore = (k: number) => (toShore && toShore[k] < SHORE_HOTELS_M + 60 && !byPort(k) ? 1 : 0);

  // The city, and what is fixed in it.
  let cityCells = 0;
  for (let k = 0; k < n; k++) {
    if (water[k] !== WATER.land) { zone[k] = ZONE.none; continue; }
    if (inOutline[k]) { cityCells++; zone[k] = insideOldTown(walls, X(k), Y(k)) ? ZONE.mixed : ZONE.park; }
    else if (d.people[k] < urban) zone[k] = ZONE.rural;
    else cityCells++;
    if (held[k]) zone[k] = ZONE.transport;
  }
  const free = (k: number) => zone[k] === 0 && water[k] === WATER.land;
  const far = sample((_, x, y) => farOut(d, x, y));

  // The business district.
  const size = businessAreaKm2(params, euro.business);
  if (size > 0) {
    const degree = new Map<number, number>();
    for (const e of roads.edges) if (e.cls === "arterial") for (const v of [e.a, e.b]) degree.set(v, (degree.get(v) ?? 0) + 1);
    const station = transport.rail?.station;
    const sx = station ? station.plaza.reduce((s, p) => s + p[0], 0) / station.plaza.length : 0;
    const sy = station ? station.plaza.reduce((s, p) => s + p[1], 0) / station.plaza.length : 0;
    // First by a big junction well clear of the walls and with room round it. Where the ring roads or
    // a tight map leave no such place, on any main road, a little closer or smaller.
    for (const { arms, clearM, edge, scale } of BUSINESS_SEATS) {
      const reach = Math.sqrt((scale * size * 1e6) / Math.PI);
      let best = -Infinity, seat: { x: number; y: number } | null = null;
      for (const [v, deg] of degree) {
        const q = roads.nodes[v], k = at(q.x, q.y), u = rng.next();
        if (deg < arms || q.x < reach || q.y < reach || q.x > cols * cellM - reach || q.y > rows * cellM - reach) continue;
        const clear = dOld[k] - clearM - reach;
        if (clear < -0.5 * reach || far[k] > edge || d.people[k] < urban) continue;
        // Room round it, on land of its own, inside the built-up area.
        let room = 0;
        for (let a = 0; a < 16; a++) for (const f of [0.5, 1]) {
          const c = at(q.x + reach * f * M.cos((a * Math.PI) / 8), q.y + reach * f * M.sin((a * Math.PI) / 8));
          if (free(c) && slope[c] < 0.12 && dOld[c] >= clearM) room++;
        }
        if (room < 14) continue;
        const village = Math.min(Infinity, ...d.centres.slice(1).map((c) => M.hypot(c.x - q.x, c.y - q.y)));
        const s = 2.5 * (room / 32) + (station ? 1.8 * M.exp(-M.hypot(sx - q.x, sy - q.y) / 550) : 0)
          - Math.max(0, clear) / 900 - 2 * Math.max(0, far[k] - 0.72) - (village < 350 ? 0.8 : 0) - (clear < 0 ? 0.6 : 0) + 0.4 * u;
        if (s > best) { best = s; seat = { x: q.x, y: q.y }; }
      }
      if (!seat) continue;
      const at0 = seat;
      d.business = at0;
      flood(at(at0.x, at0.y), Math.round((scale * size) / cellKm2), ZONE.cbd, (k) => M.hypot(X(k) - at0.x, Y(k) - at0.y) * (1 + 0.35 * noise.noise(X(k) / 250, Y(k) / 250)), (k) => dOld[k] >= clearM);
      // The towers gather at its middle: land there is worth as much as in the old town.
      for (let k = 0; k < n; k++) {
        const r = M.hypot(X(k) - at0.x, Y(k) - at0.y);
        if (r < 1.6 * reach) d.landValue[k] = Math.max(d.landValue[k], M.exp(-r / reach));
      }
      break;
    }
  }

  // Parks: too steep to build, then the banks, the slopes and here and there between the houses.
  // The belt round the old town counts towards the share.
  let green = 0;
  for (let k = 0; k < n; k++) {
    if (free(k) && slope[k] > 0.25) zone[k] = ZONE.park;
    if (zone[k] === ZONE.park) green++;
  }
  const village = sample((_, x, y) => d.centres.slice(1).reduce((s, c) => Math.max(s, 1 - M.hypot(x - c.x, y - c.y) / 350), 0));
  // The villages outside have houses along their streets, and shops only by the church.
  const outside = (d.villages ?? []).map((v) => ({ ...v, core: 70 }));
  for (let k = 0; k < n; k++) if (free(k)) for (const v of outside) {
    const r = M.hypot(X(k) - v.x, Y(k) - v.y);
    if (r < v.radiusM + 60) { zone[k] = r < v.core ? ZONE.mixed : r < (params.med ? 0.72 : 0.42) * v.radiusM ? ZONE.resLow : ZONE.suburban; break; }
  }
  const parkScore = boxBlur(sample((k, x, y) =>
    8 * slope[k] + (params.med ? 0.5 : 1.3) * M.exp(-toWater[k] / 90) + 1.6 * Math.max(0, noise.fbm(x / 420 + 50, y / 420 - 30, 3)) - 3 * village[k] - 9 * byShore(k)), cols, rows, Math.max(1, Math.round(50 / cellM)));
  claim(Math.round(params.greenShare * cityCells) - green, ZONE.park, parkScore);

  // Works and warehouses at the edge of town.
  const worksScore = boxBlur(sample((k, x, y) =>
    (far[k] < 0.62 && !byPort(k)) || byShore(k) ? -9 : (dPort ? 1.6 * M.exp(-dPort[k] / 260) : 0) + 1.3 * far[k] + 1.2 * M.exp(-dRail[k] / 300) + 1.1 * M.exp(-dHwy[k] / 500) - 8 * slope[k] - 2 * village[k] + 0.9 * noise.fbm(x / 1300, y / 1300, 2)), cols, rows, Math.max(1, Math.round(160 / cellM)));
  // (In a very crowded city homes come first.)
  const room = Math.min(1, Math.max(0.3, 1.7 - params.population / params.areaKm2 / 12_000));
  claim(Math.round(params.industrialShare * room * cityCells), ZONE.industrial, worksScore, -2);

  // A retail park or two on the main roads in, near the motorway if there is one.
  if (params.population >= 20_000) {
    const count = params.population >= 60_000 ? 2 : 1;
    const seats: number[] = [];
    for (let s = 0; s < count; s++) {
      let best = 0.3, seat = -1;
      for (let k = 0; k < n; k++) {
        if (!free(k) || dArt[k] > 60 || far[k] < 0.7) continue;
        if (seats.some((q) => M.hypot(X(q) - X(k), Y(q) - Y(k)) < 1500)) continue;
        const v = far[k] + 0.8 * M.exp(-dHwy[k] / 700) - 4 * slope[k] - 2 * village[k] + 0.3 * noise.noise(X(k) / 300, Y(k) / 300);
        if (v > best) { best = v; seat = k; }
      }
      if (seat < 0) break;
      seats.push(seat);
      flood(seat, Math.round(0.07 / cellKm2), ZONE.commercial, (k) => M.hypot(X(k) - X(seat), Y(k) - Y(seat)), () => true);
    }
  }

  // Shops below, homes above.
  const mixedScore = sample((k, x, y) =>
    1.6 * M.exp(-dOld[k] / 420) + 1.5 * Math.max(0, village[k]) + (dArt[k] < 55 ? 0.75 * Math.max(0, 1.15 - far[k]) : 0) + 0.18 * noise.fbm(x / 500, y / 500, 2) - (far[k] > 0.97 ? 1 : 0));
  let homes = 0;
  for (let k = 0; k < n; k++) if (free(k)) homes++;
  // A small town has few streets of shops and flats, a crowded city more of both than a roomy one.
  const crowd = Math.min(1.7, Math.max(0.65, params.population / Math.max(0.1, homes * cellKm2) / 4500));
  const urbane = crowd * Math.min(1.15, Math.max(0.5, M.pow(params.population / 50_000, 0.3)));
  claim(Math.round(Math.min(0.75, (0.04 + 0.32 * euro.mixedUse) * urbane) * homes), ZONE.mixed, mixedScore, 0.12);

  // Homes, from closed blocks to villas.
  const rank = sample((k, x, y) => far[k] + 0.22 * noise.fbm(x / 700 - 20, y / 700 + 40, 2) - 0.25 * Math.max(0, village[k]));
  const left: number[] = [];
  for (let k = 0; k < n; k++) if (free(k)) left.push(k);
  left.sort((a, b) => rank[a] - rank[b] || a - b);
  // Where density falls off steeply there are more closed blocks inside and more villas outside, and
  // little in between.
  const steep = params.densityFalloff - 0.5;
  const dense = Math.min(0.6, (0.2 - 0.16 * params.sprawl) * urbane * (params.med ? 0.8 + 0.9 * params.med.flats : 1)) + 0.08 * steep, terraces = dense + 0.3 - 0.2 * params.sprawl - 0.3 * steep;
  const estates = params.population < ESTATES_MIN_POPULATION ? 0 : 0.05 + 0.04 * Math.min(1, params.population / 60_000);
  left.forEach((k, i) => {
    const f = i / left.length;
    zone[k] = f < dense ? ZONE.resHigh : f < terraces ? ZONE.resLow : ZONE.suburban;
  });
  // Housing estates stand on open ground outside the older blocks: patches of flats among the terraces.
  const outer = left.filter((k) => zone[k] !== ZONE.resHigh && far[k] < 0.97);
  const patch = boxBlur(sample((_, x, y) => noise.noise(x / 900 + 9, y / 900 - 13)), cols, rows, Math.max(1, Math.round(60 / cellM)));
  outer.sort((a, b) => patch[b] - patch[a] || a - b);
  for (const k of outer.slice(0, Math.round(estates * left.length))) zone[k] = ZONE.resHigh;

  const inOld = (k: number) => inOutline[k] === 1;
  const before = zone.slice();
  const fixed = (z: number) => z === ZONE.none || z === ZONE.rural || z === ZONE.cbd || z === ZONE.transport;
  for (let pass = 0; pass < 2; pass++) majorityFilter(zone, cols, rows, 2, fixed);
  for (let k = 0; k < n; k++) if (inOld(k)) zone[k] = before[k];
  // Old harbour quarters: shops and houses down to the quay.
  const byQuay = (k: number) => ot.quay === true && dOld[k] < QUAY_SHORE_M;
  if (toShore) for (let k = 0; k < n; k++) if (byQuay(k) && toShore[k] < QUAY_DEPTH_M && (zone[k] === ZONE.resHigh || zone[k] === ZONE.resLow || zone[k] === ZONE.suburban || zone[k] === ZONE.commercial)) zone[k] = ZONE.mixed;
  // The beach, and hotels behind it.
  if (params.med) d.resort = zoneShore(zone, t, inOutline, (k) => dArt[k] < 0.8 * cellM, params.med.resort, (x, y) => 0.5 + 0.8 * noise.noise(x / 520 + 70, y / 520 - 40), SHORE_HOTELS_M, (k) => byPort(k) || byQuay(k));
  // By the sea land is worth more, the nearer the more.
  if (toShore && d.resort) for (let k = 0; k < n; k++) if (toShore[k] < SEA_VIEW_M && zone[k] !== ZONE.none && zone[k] !== ZONE.industrial && (zone[k] !== ZONE.rural || d.resort.on[k])) d.landValue[k] = Math.min(1, d.landValue[k] + 0.42 * M.exp(-toShore[k] / 170));
  let urbanKm2 = 0;
  for (let k = 0; k < n; k++) if (zone[k] !== ZONE.none && zone[k] !== ZONE.rural) urbanKm2 += cellKm2;
  return { zone, urbanKm2 };

  function claim(count: number, z: ZoneId, score: Float32Array, least = -Infinity): void {
    if (count <= 0) return;
    const cand: number[] = [];
    for (let k = 0; k < n; k++) if (free(k) && score[k] > least) cand.push(k);
    cand.sort((a, b) => score[b] - score[a] || a - b);
    for (const k of cand.slice(0, count)) zone[k] = z;
  }

  /** Spreads from a cell over the free land with the lowest key. */
  function flood(start: number, target: number, z: ZoneId, key: (k: number) => number, ok: (k: number) => boolean): void {
    // A seat on the railway's or a park's ground starts from the nearest land that is free.
    if (!free(start) || !ok(start)) {
      let best = 300;
      const seat = start;
      for (let k = 0; k < n; k++) {
        const r = M.hypot(X(k) - X(seat), Y(k) - Y(seat));
        if (r < best && free(k) && ok(k)) { best = r; start = k; }
      }
    }
    const heap = new MinHeap(), seen = new Uint8Array(n);
    heap.push(start, 0);
    seen[start] = 1;
    let count = 0;
    while (heap.size && count < target) {
      const k = heap.pop()!;
      if (free(k) && ok(k)) { zone[k] = z; count++; }
      else if (k !== start) continue;
      const i = k % cols, j = (k / cols) | 0;
      for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
        const q = b * cols + a;
        if (a >= 0 && b >= 0 && a < cols && b < rows && !seen[q] && free(q)) { seen[q] = 1; heap.push(q, key(q)); }
      }
    }
  }
}
