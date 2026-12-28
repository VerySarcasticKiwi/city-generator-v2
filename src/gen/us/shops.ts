/** What stands on the commercial strips of an American town: gas stations with their canopies on the
 * corners, drive-through restaurants, banks, drugstores, motels, car dealers and strip malls, each
 * with the size and colours of its kind and a name of its own. */

import { frontEdges, insideWithMargin, type Building } from "../buildings";
import { ringArea, type P2, type Ring } from "../geom";
import type { Parcel } from "../parcels";
import type { Rng } from "../rng";
import { ZONE } from "../zoning";
import { M } from "../dmath";

interface Kind {
  use: string;
  /** One for this many people. */
  per: number;
  /** Width along the street and depth, m, and how far back it stands. */
  w: [number, number];
  d: [number, number];
  back: [number, number];
  lot: [number, number];
  height: number;
  floors?: number;
  walls: number[];
  facade?: string;
  roofHex?: number;
  corner?: true;
  names: string[];
}

const KINDS: Kind[] = [
  { use: "Gas station", per: 3_000, w: [18, 24], d: [9, 12], back: [24, 30], lot: [900, 4_200], height: 4.4, walls: [0xe8e4da, 0xdcd8cf], corner: true, names: ["Pit Stop", "Star Fuel", "Roadrunner Gas", "Blue Ridge Fuels", "QuickFill", "Prairie Oil", "Sunrise Gas & Go", "Eagle Fuel"] },
  { use: "Fast food restaurant", per: 2_400, w: [11, 14], d: [20, 26], back: [12, 20], lot: [700, 4_200], height: 5, walls: [0xb5543c, 0xd9c7a6, 0x8d5a41, 0xc99a5a], names: ["Burger Barn", "Taco Loco", "Chicken Shack", "Big Top Burgers", "Pizza Depot", "Frosty's Drive-In", "Golden Wok", "Sub Station", "Donut Hole", "Smokehouse Grill", "Bean There Coffee"] },
  { use: "Bank", per: 6_000, w: [18, 24], d: [14, 18], back: [10, 18], lot: [800, 4_200], height: 6, walls: [0xb27a5e, 0xd8cdb8], facade: "facade-stone", names: ["First National Bank", "Community Savings", "Farmers State Bank", "Heritage Credit Union", "Pioneer Trust"] },
  { use: "Drugstore", per: 8_000, w: [34, 40], d: [30, 38], back: [16, 24], lot: [2_600, 9_000], height: 6.5, walls: [0xb0705a, 0xd3c5ae], names: ["Corner Drug", "Family Pharmacy", "CareWell Drugs", "Main Street Pharmacy"] },
  { use: "Motel", per: 7_000, w: [44, 62], d: [12, 13], back: [18, 26], lot: [2_200, 9_000], height: 6.4, floors: 2, walls: [0xe3d3b4, 0xd8b08c, 0xcfd6d8], facade: "facade-balcony", names: ["Starlite Motel", "Travelers Inn", "Sunset Motor Lodge", "Budget Rest Inn", "Pines Motel", "Route Inn"] },
  { use: "Car dealer", per: 9_000, w: [36, 48], d: [22, 30], back: [28, 40], lot: [3_600, 20_000], height: 7, walls: [0xe9e9e6, 0xcdd3d8], facade: "facade-office", names: ["Valley Motors", "Hometown Auto Sales", "Crossroads Truck Center", "Liberty Auto Plaza", "Summit Cars"] },
  { use: "Tire and auto service", per: 7_000, w: [24, 32], d: [13, 17], back: [14, 20], lot: [900, 4_200], height: 5.5, walls: [0xc9c9c4, 0xb8543f], names: ["Speedy Lube", "Tire Town", "Ace Auto Repair", "Precision Brakes"] },
];
/** What the rest of the shops are. */
const REST = ["Strip mall", "Strip mall", "Restaurant", "Hardware store", "Furniture store", "Fitness center", "Dentist", "Thrift store", "Liquor store", "Hair salon", "Pet store", "Laundromat"];

/** Rebuilds the plain shops on commercial lots. Most stay as they are and only learn what they sell. */
export function dressShops(buildings: Building[], parcels: Parcel[], population: number, onArterial: (p: P2) => boolean, rng: Rng): Building[] {
  const shops = buildings.map((b, i) => ({ b, i, r: rng.next() })).filter(({ b }) => b.kind === "retail" && b.zone === ZONE.commercial && b.parcel >= 0 && !b.use).sort((p, q) => p.r - q.r || p.i - q.i);
  const done = new Set<number>(), swap = new Map<number, Building[]>();
  for (const kind of KINDS) {
    const want = Math.max(population >= kind.per / 2 ? 1 : 0, Math.round(population / kind.per)), first = rng.int(0, kind.names.length - 1);
    const fit = shops.filter(({ b, i }) => !done.has(i) && parcels[b.parcel].areaM2 >= kind.lot[0] && parcels[b.parcel].areaM2 <= kind.lot[1]);
    if (kind.corner) fit.sort((p, q) => corners(parcels[q.b.parcel]) - corners(parcels[p.b.parcel]));
    let n = 0;
    for (const { b, i } of fit) {
      if (n >= want) break;
      const made = build(kind, b, parcels[b.parcel], onArterial, kind.names[(first + n) % kind.names.length], rng);
      if (!made) continue;
      done.add(i);
      swap.set(i, made);
      n++;
    }
  }
  for (const { b, i } of shops) if (!done.has(i)) b.use = b.footprintM2 > 420 ? REST[Math.floor(rng.next() * 2)] : REST[2 + Math.floor(rng.next() * (REST.length - 2))];
  return buildings.flatMap((b, i) => swap.get(i) ?? [b]);
}

/** Street sides of a lot that face different ways. */
function corners(lot: Parcel): number {
  const f = frontEdges(lot).filter(([, u], i, all) => all.findIndex(([, v]) => Math.abs(u[0] * v[0] + u[1] * v[1]) > 0.8) === i);
  return Math.min(2, f.length);
}

function build(k: Kind, b: Building, lot: Parcel, onArterial: (p: P2) => boolean, name: string, rng: Rng): Building[] | null {
  const w = rng.range(...k.w), d = rng.range(...k.d), back = rng.range(...k.back), wallHex = rng.pick(k.walls), off = rng.range(0.35, 0.65);
  const fronts = lot.street.map(([a, q]): { a: P2; u: P2; l: number; main: boolean } => {
    const l = M.hypot(q[0] - a[0], q[1] - a[1]) || 1;
    return { a, l, u: [(q[0] - a[0]) / l, (q[1] - a[1]) / l], main: onArterial([(a[0] + q[0]) / 2, (a[1] + q[1]) / 2]) };
  }).filter((f) => f.l > 14).sort((p, q) => Number(q.main) - Number(p.main) || q.l - p.l);
  for (const { a, u } of fronts) {
    const n: P2 = [-u[1], u[0]], ss = lot.outer.map((p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]), s0 = Math.min(...ss), s1 = Math.max(...ss);
    const box = (s: number, t: number, bw: number, bd: number): Ring => ([[-bw / 2, 0], [bw / 2, 0], [bw / 2, bd], [-bw / 2, bd]] as P2[]).map(([x, y]) => [a[0] + u[0] * (s + x) + n[0] * (t + y), a[1] + u[1] * (s + x) + n[1] * (t + y)]);
    for (const deep of [back, k.back[0], k.back[0] * 0.75]) for (const at of [off, 0.5, 0.3, 0.7]) {
      const s = s0 + at * (s1 - s0), ring = box(s, deep, w, d);
      if (!insideWithMargin(ring, lot.outer, 1.2)) continue;
      const one = (outer: Ring, extra: Partial<Building>): Building => ({ ...b, outer, wings: undefined, kind: "retail", roof: "flat", floors: k.floors ?? 1, heightM: k.height, footprintM2: Math.abs(ringArea(outer)), use: k.use, name, wallHex, facade: k.facade, ...extra });
      const out = [clean(one(ring, {}))];
      if (k.corner) {
        // The canopy over the pumps, between the store and the street.
        const roof = box(s, Math.max(4, deep - 20), 24, 13);
        if (!insideWithMargin(roof, lot.outer, 0.5)) continue;
        out.push(clean(one(roof, { kind: "annex", baseM: 4.6, heightM: 5.5, wallHex: 0xc8473a, roofHex: 0xf2f2ef, facade: "facade-industrial" })));
        for (const x of [-7, 7]) out.push(clean(one(box(s + x, Math.max(4, deep - 20) + 6.1, 0.8, 0.8), { kind: "annex", heightM: 4.6, wallHex: 0xdddddd, facade: "facade-industrial" })));
      }
      return out;
    }
  }
  return null;
}

/** Without the fields that are not set. */
const clean = (b: Building): Building => Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) as unknown as Building;
