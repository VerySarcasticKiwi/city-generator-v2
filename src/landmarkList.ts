/** The landmark checklist: what each entry is called, how it is grouped, and when a town can have
 * it. Thresholds come from the generator, so the checklist and the cities always agree. */

import { allows, type CityParams, type LandmarkId, type WaterMode } from "./params";
import type { City } from "./gen/types";
import { PORT_MIN_POPULATION } from "./gen/special/port";
import { BIG_STORE_MIN_POPULATION } from "./gen/us/civic";
import { AIRPORT_MIN_POPULATION } from "./gen/special/airport";
import { CAMPUS_MIN_POPULATION } from "./gen/special/campus";
import { CEMETERY_MIN_POPULATION } from "./gen/special/cemetery";
import { GOLF_9_MIN_POPULATION } from "./gen/special/golf";
import { ARENA_MIN_POPULATION, GARAGE_MIN_POPULATION, MALL_MIN_POPULATION, PLANT_MIN_POPULATION, THEATRE_MIN_POPULATION } from "./gen/special/landmarks";
import { HOSPITAL_MIN_POPULATION, WATER_TOWER_MIN_POPULATION } from "./gen/special/services";
import { MARINA_MIN_POPULATION } from "./gen/special/waterfront";
import { BUS_MIN_POPULATION } from "./gen/special/buses";

export interface LandmarkEntry {
  id: LandmarkId;
  label: string;
  group: string;
  /** Smallest town that gets one. */
  minPopulation?: number;
  /** Water the town must have. */
  water?: WaterMode[];
  /** What is different in American towns. */
  american?: Pick<LandmarkEntry, "minPopulation" | "water">;
  /** Only American towns can leave it out; others have their own. */
  americanOnly?: true;
  /** Shown as a tooltip: what else it needs. */
  note?: string;
}

export const LANDMARKS: readonly LandmarkEntry[] = [
  { id: "airport", label: "Airport", group: "Transport", minPopulation: AIRPORT_MIN_POPULATION, note: "Needs about 2.5 km of dry land clear of highways and the railway, 1 to 6 km from downtown. Hilly towns get a graded field, and a smaller general-aviation field where a regional one does not fit. European cities below 90,000 people get a small airfield." },
  { id: "buses", label: "Bus routes and stops", group: "Transport", minPopulation: BUS_MIN_POPULATION },
  { id: "port", label: "Port", group: "Transport", water: ["coast", "lake"], american: { minPopulation: PORT_MIN_POPULATION, water: ["coast"] }, note: "Needs flat shore land. American towns have one from 25,000 people, on the sea." },
  { id: "schools", label: "Schools", group: "Public services", note: "Elementary schools in every town; a high school from 4,000 people, middle schools from 12,000." },
  { id: "hospital", label: "Hospital", group: "Public services", minPopulation: HOSPITAL_MIN_POPULATION },
  { id: "fireStations", label: "Fire stations", group: "Public services" },
  { id: "waterTowers", label: "Water towers", group: "Public services", minPopulation: WATER_TOWER_MIN_POPULATION },
  { id: "cemeteries", label: "Cemeteries", group: "Public services", minPopulation: CEMETERY_MIN_POPULATION },
  { id: "churches", label: "Churches", group: "Public services" },
  { id: "civic", label: "Courthouse and city hall", group: "Public services", americanOnly: true, note: "City hall, library and post office; a courthouse from 6,000 people, a convention center from 60,000." },
  { id: "campus", label: "University campus", group: "Culture and sport", minPopulation: CAMPUS_MIN_POPULATION },
  { id: "stadium", label: "Stadium or arena", group: "Culture and sport", minPopulation: ARENA_MIN_POPULATION, note: "An arena from 25,000 people, a stadium from 60,000." },
  { id: "theatre", label: "Performing arts centre", group: "Culture and sport", minPopulation: THEATRE_MIN_POPULATION },
  { id: "golf", label: "Golf course", group: "Culture and sport", minPopulation: GOLF_9_MIN_POPULATION, note: "9 holes from 7,000 people, 18 from 20,000." },
  { id: "mall", label: "Shopping mall", group: "Shops and industry", minPopulation: MALL_MIN_POPULATION, note: "By a highway exit; in a European city by the station or the ring road." },
  { id: "bigStores", label: "Big stores", group: "Shops and industry", minPopulation: BIG_STORE_MIN_POPULATION, americanOnly: true, note: "Supermarkets, supercenters and warehouse stores on the main roads." },
  { id: "garages", label: "Parking garages", group: "Shops and industry", minPopulation: GARAGE_MIN_POPULATION },
  { id: "powerPlant", label: "Power plant", group: "Shops and industry", minPopulation: PLANT_MIN_POPULATION },
  { id: "factories", label: "Factories", group: "Shops and industry", note: "Sawtooth-roofed factories on industrial land." },
  { id: "playgrounds", label: "Playgrounds", group: "Parks" },
  { id: "ponds", label: "Ponds", group: "Parks", note: "In parks over 2 ha." },
  { id: "flowerBeds", label: "Flower beds", group: "Parks" },
  { id: "riversidePaths", label: "Riverside paths", group: "Waterfront", water: ["river", "coast", "lake"], note: "A footpath along the bank in parks that reach the water." },
  { id: "promenade", label: "Waterfront promenade", group: "Waterfront", water: ["river", "coast", "lake"], note: "Where downtown meets the water." },
  { id: "beaches", label: "Beaches", group: "Waterfront", water: ["coast", "lake"], note: "On open shore outside the built-up area." },
  { id: "marina", label: "Marina", group: "Waterfront", minPopulation: MARINA_MIN_POPULATION, water: ["coast", "lake"] },
];

/** Whether a town with these settings can have the landmark, and if not, why. */
export function landmarkFits(p: Pick<CityParams, "population" | "water" | "euro">, entry: LandmarkEntry): { ok: boolean; why?: string } {
  if (entry.americanOnly && p.euro) return { ok: false, why: "American towns" };
  const e = p.euro ? entry : { ...entry, ...entry.american };
  if (e.minPopulation && p.population < e.minPopulation) {
    const n = e.minPopulation;
    return { ok: false, why: `${n % 1000 === 0 ? `${n / 1000}k` : n.toLocaleString("en-US")}+ people` };
  }
  if (e.water && !e.water.includes(p.water)) return { ok: false, why: `needs ${e.water.join(" or ")}` };
  return { ok: true };
}

/** Big landmarks that are easy to miss when absent, and how to tell whether a city has one. */
const PRESENT: Partial<Record<LandmarkId, (c: City) => boolean>> = {
  airport: (c) => !!c.transport.airport,
  port: (c) => !!c.transport.port,
  campus: (c) => !!c.campus,
  golf: (c) => !!c.golf,
  hospital: (c) => c.buildings.some((b) => b.kind === "hospital"),
  stadium: (c) => c.buildings.some((b) => b.kind === "stadium" || b.kind === "arena"),
  theatre: (c) => c.buildings.some((b) => b.kind === "theatre"),
  mall: (c) => c.buildings.some((b) => b.kind === "mall"),
  powerPlant: (c) => c.buildings.some((b) => b.kind === "plant"),
};

/** Landmarks the user left on, that this town is big enough for, but that found no site on this
 * map, so the checklist can say so instead of leaving the user to wonder. */
export function missingLandmarks(c: City): LandmarkId[] {
  return LANDMARKS.filter((e) => {
    const has = PRESENT[e.id];
    return has && allows(c.params, e.id) && landmarkFits(c.params, e).ok && !has(c);
  }).map((e) => e.id);
}
