/** What Mediterranean buildings look like: whitewashed or in ochres and pinks, with roof terraces or low
 * roofs of sun-bleached clay tiles, and churches with a dome and a bell tower without a spire. */

import type { MedParams } from "../../params";
import type { Building, BuildingKind } from "../buildings";
import { ringArea, ringCentroid, type P2, type Ring } from "../geom";
import type { Parcel } from "../parcels";
import { M } from "../dmath";

const WHITE = [0xf8f6f0, 0xf4f2eb, 0xfbf9f5, 0xf1f2f0, 0xf6f1e6];
const OCHRE = [0xe9c58a, 0xe3b277, 0xdf9f78, 0xeed9b0, 0xd98f6b, 0xf0dcc0, 0xe6c9a0, 0xe2ab92, 0xecd3a4, 0xf0e2c8, 0xdcb98c];
const FLATS = [0xefe5d6, 0xf4efe6, 0xe8d6bc, 0xe5c7a6, 0xf1e3c8, 0xe9e4da, 0xe3bd9f];
const STONE = [0xdccba6, 0xd6c39b, 0xe3d4b2, 0xcdb88f];
const TILES = [0xc07a52, 0xb86c45, 0xc98a5f, 0xae6644, 0xcb9468, 0xb87d5c, 0xc4835a];
/** Paving of the roof terraces: clay, plaster and gravel; plaster alone on the white houses. */
const TERRACE = [0xc89a78, 0xd9cbb4, 0xcfc3b0, 0xbfb6a8, 0xd3b698, 0xc2b8a8], PLASTER = [0xeeebe3, 0xe6e2d8, 0xf2efe8, 0xdfdad0];
const DOME_BLUE = 0x3f77ad;
/** The gun deck of a fortress. */
const DECK = 0xc9bb98;

/** Kinds that are painted and roofed like the houses round them. */
const HOUSES = new Set<BuildingKind>(["house", "townhouse", "rowhouse", "tenement", "apartment", "hotel", "restaurant", "farm", "barn", "annex", "mixed", "office", "station"]);
const BLOCKS_OF_FLATS = new Set<BuildingKind>(["tenement", "apartment", "hotel", "office"]);
const OLD_STONE = new Set<BuildingKind>(["church", "castle", "civic", "townhall", "chapel"]);
/** Rise of a low tiled roof over half its span. */
const LOW_PITCH = 0.36;
/** Share of a street's houses that follow the street's fashion rather than their owner's. */
const ALIKE = 0.7;

/** A whole-number hash to 0..1, the same in every engine. */
function hash(k: number, salt: number): number {
  let h = Math.imul(k + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
const pick = <T>(xs: readonly T[], u: number): T => xs[Math.min(xs.length - 1, Math.floor(u * xs.length))];

export function southernLook(buildings: Building[], parcels: Parcel[], med: MedParams, seed: number): Building[] {
  const out: Building[] = [];
  buildings.forEach((b, i) => {
    const own = (salt: number) => hash(i, salt + (seed % 65_536)), street = parcels[b.parcel]?.block ?? -1 - i;
    const like = (salt: number) => (own(salt) < ALIKE ? hash(street, salt + 40 + (seed % 65_536)) : own(salt + 20));
    const flats = BLOCKS_OF_FLATS.has(b.kind);
    // Blocks of flats are seldom whitewashed or tiled, whatever the houses are.
    const white = b.kind === "hotel" ? own(1) < 0.45 + 0.5 * med.whitewash : like(1) < med.whitewash * (flats ? 0.8 : 1);
    if (HOUSES.has(b.kind)) {
      const wallHex = pick(white ? WHITE : flats ? FLATS : OCHRE, own(2));
      const terrace = b.outer.length !== 4 || like(3) < (flats ? 0.45 + 0.55 * med.flatRoofs : med.flatRoofs);
      out.push(terrace
        ? { ...b, wallHex, roof: "terrace", roofHex: pick(white ? PLASTER : TERRACE, own(4)) }
        : { ...b, wallHex, roof: b.roof === "flat" ? "hip" : b.roof, roofHex: pick(TILES, own(4)), pitch: LOW_PITCH });
      return;
    }
    if (!OLD_STONE.has(b.kind)) { out.push(b); return; }
    const wallHex = b.kind === "church" && white ? pick(WHITE, own(2)) : pick(STONE, own(2));
    const tower = b.kind === "church" && b.roof === "hip";
    out.push({ ...b, wallHex, roofHex: pick(TILES, own(4)), ...(b.kind === "castle" && b.roof === "flat" ? { roofHex: DECK } : b.roof === "flat" ? { roof: "terrace" as const } : { pitch: tower ? 0.6 : LOW_PITCH }) });
    // A dome over the crossing of every church with room for one.
    if (b.kind === "church" && b.roof === "gable" && b.outer.length === 4) {
      const d = dome(b, white && med.whitewash > 0.35 ? DOME_BLUE : pick(TILES, own(5)), wallHex);
      if (d) out.push(d);
    }
  });
  return out;
}

/** A drum with a dome, towards the far end of a nave. */
function dome(nave: Building, roofHex: number, wallHex: number): Building | null {
  const r = nave.outer, a = M.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]), b = M.hypot(r[2][0] - r[1][0], r[2][1] - r[1][1]);
  const wide = Math.min(a, b), long = Math.max(a, b);
  if (wide < 8 || long < 1.4 * wide) return null;
  const c = ringCentroid(r), R = 0.36 * wide, u: P2 = a > b ? [(r[1][0] - r[0][0]) / a, (r[1][1] - r[0][1]) / a] : [(r[2][0] - r[1][0]) / b, (r[2][1] - r[1][1]) / b];
  const at: P2 = [c[0] + 0.14 * long * u[0], c[1] + 0.14 * long * u[1]];
  const outer: Ring = Array.from({ length: 12 }, (_, k): P2 => [at[0] + R * M.cos((k * Math.PI) / 6), at[1] + R * M.sin((k * Math.PI) / 6)]);
  const baseM = nave.heightM - 0.5;
  return { ...nave, outer, roof: "dome", floors: 1, baseM, heightM: baseM + 0.5 * LOW_PITCH * wide + 2.2, residents: 0, footprintM2: Math.abs(ringArea(outer)), roofHex, wallHex };
}
