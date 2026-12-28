/** Road classes with real-world dimensions (metres) and design limits.
 * Sources: AASHTO "Green Book" lane and shoulder widths and maximum grades for rolling terrain;
 * typical US cross-sections for a 4-lane interstate and a 4-lane arterial with a centre turn lane. */

import type { EuroVariant, RoadVariant } from "./graph";

export type RoadClass = "highway" | "ramp" | "arterial" | "local" | "lane";

export interface RoadSpec {
  label: string;
  lanes: number;
  /** Paved width, kerb to kerb (or shoulder edge to shoulder edge). */
  pavementM: number;
  /** Right-of-way width reserved for the road. */
  rightOfWayM: number;
  /** Maximum sustained grade (rise / run). */
  maxGrade: number;
}

export const ROAD_SPECS: Record<RoadClass, RoadSpec> = {
  // 2 × 2 lanes of 3.66 m, 3 m outer and 1.2 m inner shoulders, 12 m depressed median.
  highway: { label: "Highway", lanes: 4, pavementM: 35, rightOfWayM: 90, maxGrade: 0.06 },
  // Interchange ramp: one 3.66 m lane with a 1.2 m left and 2.4 m right shoulder. Ramps may be a
  // little steeper than the main line (AASHTO allows 6–8% on ramps).
  ramp: { label: "Ramp", lanes: 1, pavementM: 7.3, rightOfWayM: 20, maxGrade: 0.07 },
  // 4 lanes of 3.4 m + 3.6 m centre turn lane + gutters.
  arterial: { label: "Arterial", lanes: 5, pavementM: 18, rightOfWayM: 30, maxGrade: 0.08 },
  // 2 travel lanes with parking both sides: 32 to 36 ft kerb to kerb in a 60 ft right of way.
  // AASHTO allows local streets up to about 12% in hilly terrain.
  local: { label: "Local street", lanes: 2, pavementM: 10.4, rightOfWayM: 18, maxGrade: 0.12 },
  // Old-town lane: 6 m of setts between house fronts 9 m apart, with narrow pavements; laid out
  // before cars, so it takes steeper ground.
  lane: { label: "Old-town lane", lanes: 2, pavementM: 6, rightOfWayM: 9, maxGrade: 0.15 },
};

/** European streets are narrower. A main road has two lanes of 3.5 m between verges or parking bays
 * and broad pavements, 22 m from front to front; only tram streets and the busiest approaches are
 * paved wider (`EURO_MAIN_PAVED_M`). A residential street is 6 m between kerbs in a 12 m street. */
export const EURO_SPECS: Record<RoadClass, RoadSpec> = {
  ...ROAD_SPECS,
  arterial: { label: "Main road", lanes: 2, pavementM: 7, rightOfWayM: 22, maxGrade: 0.08 },
  local: { label: "Residential street", lanes: 2, pavementM: 6, rightOfWayM: 12, maxGrade: 0.12 },
};

/** Paved width of a European main road by its layout, m. */
export const EURO_MAIN_PAVED_M: Record<EuroVariant | "plain", number> = { plain: 7, bike: 7, ped: 7, tram: 13.2, "tram-bike": 12.8, wide: 13.2 };

/** Paved width of an American main road with three lanes (one each way and a turn lane) or two, m. */
export const US_MAIN_PAVED_M: Partial<Record<RoadVariant, number>> = { three: 13.4, two: 11 };

/** The dimensions of a street network's roads. */
export const specsOf = (roads: { euro?: boolean }): Record<RoadClass, RoadSpec> => (roads.euro ? EURO_SPECS : ROAD_SPECS);

/** Width of one street from front to front, m. */
export const rowOf = (roads: { euro?: boolean }, e: { cls: RoadClass; rowM?: number }): number => e.rowM ?? specsOf(roads)[e.cls].rightOfWayM;

/** Paved width of one street, kerb to kerb, m. */
export function pavedM(e: { cls: RoadClass; variant?: RoadVariant; rowM?: number }, euro: boolean): number {
  if (e.rowM) return e.variant === "ped" ? e.rowM - 0.4 : Math.min(EURO_SPECS[e.cls].pavementM, Math.max(2.8, e.rowM - 1.4));
  if (!euro) return (e.cls === "arterial" && e.variant && US_MAIN_PAVED_M[e.variant]) || ROAD_SPECS[e.cls].pavementM;
  return e.cls === "arterial" ? EURO_MAIN_PAVED_M[(e.variant as EuroVariant | undefined) ?? "plain"] : EURO_SPECS[e.cls].pavementM;
}

/** The widest a street of a class is ever paved, m: before the trams are planned, a main road may still
 * turn out to be a tram street. */
export const widestM = (cls: RoadClass, euro: boolean): number => (euro && cls === "arterial" ? EURO_MAIN_PAVED_M.tram : pavedM({ cls }, euro));

/** Cul-de-sac turnaround: 50 ft right-of-way radius, about 12 m paved (Phoenix City Code 32-27). */
export const CUL_DE_SAC_PAVED_RADIUS_M = 12;
/** European turning circle: enough for a car, and for a refuse lorry that backs up once. */
export const EURO_TURNING_RADIUS_M = 7;
/** The rounded end of a street that simply stops, m. */
export const PLAIN_END_RADIUS_M = 2.7;

/** Higher rank wins when two classes share a node (e.g. which grade limit anchors a junction). */
export const CLASS_RANK: Record<RoadClass, number> = { highway: 3, arterial: 2, ramp: 1.5, local: 1, lane: 0 };
