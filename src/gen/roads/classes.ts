/** Road classes with real-world dimensions (metres) and design limits.
 * Sources: AASHTO "Green Book" lane and shoulder widths and maximum grades for rolling terrain;
 * typical US cross-sections for a 4-lane interstate and a 4-lane arterial with a centre turn lane. */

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

/** Cul-de-sac turnaround: 50 ft right-of-way radius, about 12 m paved (Phoenix City Code 32-27). */
export const CUL_DE_SAC_PAVED_RADIUS_M = 12;

/** Higher rank wins when two classes share a node (e.g. which grade limit anchors a junction). */
export const CLASS_RANK: Record<RoadClass, number> = { highway: 3, arterial: 2, ramp: 1.5, local: 1, lane: 0 };
