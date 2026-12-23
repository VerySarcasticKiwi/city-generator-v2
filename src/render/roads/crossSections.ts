/** Road cross-sections: what lies at each distance from the centreline, in metres. Widths add up
 * to the pavement and right-of-way widths in ROAD_SPECS, so roads are drawn to scale.
 *
 * - Highway (35 m paved incl. median): 12.2 m grass median, then on each side a 1.2 m inner
 *   shoulder, two 3.66 m lanes and a 3 m outer shoulder. Yellow edge line on the median side,
 *   white edge line outside, dashed white between lanes.
 * - Arterial (18 m): 3.6 m two-way left-turn lane between solid-and-dashed yellow pairs, two
 *   3.4 m lanes each way with a dashed white line between them. Grass verge and 2.5 m sidewalk
 *   within the 30 m right-of-way.
 * - Local (10.4 m): two travel lanes with parking, unmarked as on most US residential streets.
 *   Grass verge and 1.8 m sidewalk within the 18 m right-of-way.
 * - Old-town lane (6 m): stone setts, unmarked, and a 1.5 m pavement each side up to the house
 *   fronts.
 * - Ramp (7.3 m): one 3.66 m lane between solid white edge lines, shoulders either side, grass
 *   beyond. */

import { ROAD_SPECS, type RoadClass } from "../../gen/roads/classes";
import type { RoadVariant } from "../../gen/roads/graph";

export type Surface = "asphalt" | "sidewalk" | "verge" | "median" | "bike" | "tram" | "rail" | "paving";

export interface Band {
  surface: Surface;
  /** Distance from the centreline, inner and outer edge (both ≥ 0; mirrored on both sides). */
  from: number;
  to: number;
}

export interface MarkingLine {
  /** Signed offset from the centreline (positive = left of travel direction). */
  offset: number;
  color: "white" | "yellow";
  dashed: boolean;
}

export interface CrossSection {
  /** Half the paved width, kerb to kerb. */
  halfPavement: number;
  /** Outer edge of the sidewalk (or of the shoulder on highways). */
  halfOuter: number;
  bands: Band[];
  markings: MarkingLine[];
}

const both = (offset: number, color: "white" | "yellow", dashed: boolean): MarkingLine[] => [
  { offset, color, dashed },
  { offset: -offset, color, dashed },
];

const HW = ROAD_SPECS.highway.pavementM / 2; // 17.5
const MEDIAN = 6.1;
const AH = ROAD_SPECS.arterial.pavementM / 2; // 9
const LH = ROAD_SPECS.local.pavementM / 2; // 5.2
const NH = ROAD_SPECS.lane.pavementM / 2; // 3
const RH = ROAD_SPECS.ramp.pavementM / 2; // 3.65

export const CROSS_SECTIONS: Record<RoadClass, CrossSection> = {
  highway: {
    halfPavement: HW,
    halfOuter: HW,
    bands: [
      { surface: "median", from: 0, to: MEDIAN },
      { surface: "asphalt", from: MEDIAN, to: HW },
    ],
    markings: [
      ...both(MEDIAN + 1.2, "yellow", false),
      ...both(MEDIAN + 1.2 + 3.66, "white", true),
      ...both(MEDIAN + 1.2 + 7.32, "white", false),
    ],
  },
  ramp: {
    halfPavement: RH,
    halfOuter: RH + 2.5,
    bands: [
      { surface: "asphalt", from: 0, to: RH },
      { surface: "verge", from: RH, to: RH + 2.5 },
    ],
    markings: both(1.83, "white", false),
  },
  arterial: {
    halfPavement: AH,
    halfOuter: ROAD_SPECS.arterial.rightOfWayM / 2 - 1,
    bands: [
      { surface: "asphalt", from: 0, to: AH },
      { surface: "verge", from: AH, to: 11.5 },
      { surface: "sidewalk", from: 11.5, to: 14 },
    ],
    markings: [
      ...both(1.65, "yellow", true),
      ...both(1.95, "yellow", false),
      ...both(1.8 + 3.4, "white", true),
    ],
  },
  local: {
    halfPavement: LH,
    halfOuter: ROAD_SPECS.local.rightOfWayM / 2 - 0.5,
    bands: [
      { surface: "asphalt", from: 0, to: LH },
      { surface: "verge", from: LH, to: 6.7 },
      { surface: "sidewalk", from: 6.7, to: 8.5 },
    ],
    markings: [],
  },
  lane: {
    halfPavement: NH,
    halfOuter: ROAD_SPECS.lane.rightOfWayM / 2,
    bands: [
      { surface: "asphalt", from: 0, to: NH },
      { surface: "sidewalk", from: NH, to: ROAD_SPECS.lane.rightOfWayM / 2 },
    ],
    markings: [],
  },
};

/** European main roads and closed lanes, by variant. The widths are those of the class.
 *
 * - Plain: two lanes each way with a solid white centre line.
 * - Bike lanes: one wide lane each way, then a kerb and a red bike lane 2.1 m wide each side.
 * - Trams: two tracks of 1.435 m gauge in a grass bed 6.8 m wide in the middle.
 * - Closed to cars: paved flat from house to house. */
const KERB = { surface: "sidewalk", from: 6.6, to: 6.9 } as const, BIKE = { surface: "bike", from: 6.9, to: AH } as const;
const TRACKS: Band[] = [
  { surface: "tram", from: 0, to: 3.4 },
  ...[1.7 - 0.7175, 1.7 + 0.7175].map((c): Band => ({ surface: "rail", from: c - 0.09, to: c + 0.09 })),
];
const WALK = CROSS_SECTIONS.arterial.bands.slice(1);
const main = (bands: Band[], markings: MarkingLine[]): CrossSection => ({ ...CROSS_SECTIONS.arterial, bands: [...bands, ...WALK], markings });
const EURO_ARTERIAL: Record<RoadVariant | "plain", CrossSection> = {
  plain: main([{ surface: "asphalt", from: 0, to: AH }], [{ offset: 0, color: "white", dashed: false }, ...both(3.3, "white", true), ...both(6.7, "white", false)]),
  bike: main([{ surface: "asphalt", from: 0, to: 6.6 }, KERB, BIKE], [{ offset: 0, color: "white", dashed: true }, ...both(4.2, "white", false)]),
  tram: main([...TRACKS, { surface: "asphalt", from: 3.4, to: AH }], both(6.4, "white", true)),
  "tram-bike": main([...TRACKS, { surface: "asphalt", from: 3.4, to: 6.6 }, KERB, BIKE], []),
  ped: CROSS_SECTIONS.arterial,
};
const PED_LANE: CrossSection = { ...CROSS_SECTIONS.lane, bands: [{ surface: "paving", from: 0, to: ROAD_SPECS.lane.rightOfWayM / 2 }] };
/** European motorway: as the American one, all lines white. */
const whiteOnly = (x: CrossSection): CrossSection => ({ ...x, markings: x.markings.map((l) => ({ ...l, color: "white" })) });
const EURO: Record<RoadClass, CrossSection> = { ...CROSS_SECTIONS, highway: whiteOnly(CROSS_SECTIONS.highway), arterial: EURO_ARTERIAL.plain };

/** The cross-section of a street: American unless `euro`. */
export function sectionOf(w: { cls: RoadClass; variant?: RoadVariant }, euro: boolean): CrossSection {
  if (!euro) return CROSS_SECTIONS[w.cls];
  if (w.cls === "arterial") return EURO_ARTERIAL[w.variant ?? "plain"];
  return w.cls === "lane" && w.variant === "ped" ? PED_LANE : EURO[w.cls];
}

/** US standard broken line: 10 ft dash, 30 ft gap. */
export const DASH_M = 3;
export const GAP_M = 9;
/** Pavement marking width: 4 to 6 in. */
export const LINE_W = 0.15;
/** Kerb radius added at junction corners. */
export const CORNER_RADIUS_M = 4;
