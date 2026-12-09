/** Road classes with real-world dimensions (metres) and design limits.
 * Sources: AASHTO "Green Book" lane and shoulder widths and maximum grades for rolling terrain;
 * typical US cross-sections for a 4-lane interstate and a 4-lane arterial with a centre turn lane. */

export type RoadClass = "highway" | "arterial";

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
  // 4 lanes of 3.4 m + 3.6 m centre turn lane + gutters.
  arterial: { label: "Arterial", lanes: 5, pavementM: 18, rightOfWayM: 30, maxGrade: 0.08 },
};

/** Higher rank wins when two classes share a node (e.g. which grade limit anchors a junction). */
export const CLASS_RANK: Record<RoadClass, number> = { highway: 2, arterial: 1 };
