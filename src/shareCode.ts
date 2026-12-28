/** The short code after the seed in a share link (`?seed=90632567-PYKGG`): every setting that is
 * not at its usual value, packed into one number and written in letters and digits.
 *
 * The number is read from its low end: the generator version, the style, then for each field of
 * that style one bit for "changed", followed by the value where it is. Fields left alone at the end
 * add nothing.
 *
 * LINKS THAT ARE OUT THERE DEPEND ON THIS TABLE, so it repeats the ranges and usual values of
 * src/params.ts instead of reading them. Never change, reorder or remove an entry. When a slider,
 * landmark or style is added, append to the end of the lists here (old codes then read it as not
 * changed); when a slider's range or default moves, leave the entry and append a second one if the
 * old range cannot hold the new values. tests/share.test.ts fails when the two no longer fit. */

import type { CityParams, CityStyle, EuroParams, LandmarkId, MedParams, WaterMode } from "./params";

/** The generator version the codes count from (the one they were introduced with). */
const FIRST_VERSION = 3;
const VERSIONS = 64;
/** Room for four more styles. */
const STYLE_SLOTS = 8;
const STYLES: readonly CityStyle[] = ["north-american", "european", "euro-city", "mediterranean"];
const WATERS: readonly WaterMode[] = ["none", "river", "coast", "lake"];
const LANDMARKS: readonly LandmarkId[] = [
  "airport", "buses", "port",
  "schools", "hospital", "fireStations", "waterTowers", "cemeteries", "churches", "civic",
  "campus", "stadium", "theatre", "golf",
  "mall", "bigStores", "garages", "powerPlant", "factories",
  "playgrounds", "ponds", "flowerBeds",
  "riversidePaths", "promenade", "beaches", "marina",
];

/** Key, least value, step, number of values, and the usual value: American, European, Mediterranean. */
type Row<K> = [key: K, min: number, step: number, count: number, us: number, euro: number, med: number];

const CITY: Row<keyof CityParams>[] = [
  ["population", 1000, 1000, 100, 50_000, 50_000, 50_000],
  ["areaKm2", 1, 1, 70, 25, 30, 28],
  ["water", 0, 1, 4, 1, 1, 2],
  ["terrainRoughness", 0, 0.05, 21, 0.3, 0.3, 0.4],
  ["centres", 1, 1, 4, 1, 3, 2],
  ["densityFalloff", 0, 0.05, 21, 0.5, 0.5, 0.5],
  ["sprawl", 0, 0.05, 21, 0.5, 0.3, 0.25],
  ["gridRegularity", 0, 0.05, 21, 0.45, 0.45, 0.45],
  ["greenShare", 0, 0.01, 41, 0.12, 0.14, 0.07],
  ["industrialShare", 0, 0.01, 31, 0.08, 0.12, 0.08],
  ["maxFloors", 2, 1, 59, 25, 25, 25],
];
const EURO: Row<keyof EuroParams>[] = [
  ["oldTown", 0, 0.05, 21, 0, 0.5, 0.5],
  ["coreFloors", 3, 1, 6, 0, 5, 5],
  ["greenBelt", 0, 0.05, 21, 0, 0.5, 0],
  ["squares", 1, 1, 8, 0, 5, 6],
  ["business", 0, 0.05, 21, 0, 0.5, 0],
  ["mixedUse", 0, 0.05, 21, 0, 0.5, 0.6],
  ["rings", 1, 1, 3, 0, 2, 2],
  ["roundabouts", 0, 0.05, 21, 0, 0.6, 0.6],
  ["trams", 0, 1, 7, 0, 3, 0],
  ["bikeLanes", 0, 0.05, 21, 0, 0.6, 0.25],
  ["pedestrian", 0, 0.05, 21, 0, 0.6, 0.7],
  ["villages", 0, 1, 11, 0, 6, 5],
  ["woods", 0, 0.05, 21, 0, 0.25, 0.2],
];
const MED: Row<keyof MedParams>[] = [
  ["hill", 0, 0.05, 21, 0, 0, 0.4],
  ["whitewash", 0, 0.05, 21, 0, 0, 0.35],
  ["flatRoofs", 0, 0.05, 21, 0, 0, 0.5],
  ["grid", 0, 0.05, 21, 0, 0, 0.5],
  ["flats", 0, 0.05, 21, 0, 0, 0.5],
  ["resort", 0, 0.05, 21, 0, 0, 0.75],
  ["groves", 0, 0.05, 21, 0, 0, 0.6],
  ["scattered", 0, 0.05, 21, 0, 0, 0.4],
];
const EURO_SKIP: readonly LandmarkId[] = ["waterTowers", "golf", "garages"];

type Values = Record<string, unknown>;
/** One setting as a whole number from 0 to count - 1. */
interface Field { count: number; usual: number; get: (p: CityParams) => number; set: (raw: Values, n: number) => void }

const maskOf = (ids: readonly LandmarkId[]) => ids.reduce((m, id) => m + 2 ** LANDMARKS.indexOf(id), 0);

/** The settings a style has, in the order the code holds them. */
function fieldsOf(style: CityStyle): Field[] {
  const own = style === "euro-city" || style === "mediterranean";
  const column = style === "mediterranean" ? 6 : own ? 5 : 4;
  const slider = (row: Row<string>, of: (p: CityParams) => Values, into: (raw: Values) => Values): Field => {
    const [key, min, step, count] = row;
    const index = (v: number) => Math.round((v - min) / step);
    return {
      count, usual: index(row[column] as number),
      get: (p) => index(of(p)[key] as number),
      set: (raw, n) => { into(raw)[key] = Number((min + n * step).toFixed(6)); },
    };
  };
  const group = (name: "euro" | "med") => (raw: Values) => (raw[name] ??= {}) as Values;
  const fields = CITY.map((row) => row[0] !== "water" ? slider(row, (p) => p as unknown as Values, (raw) => raw) : {
    count: row[3], usual: row[column] as number,
    get: (p: CityParams) => WATERS.indexOf(p.water),
    set: (raw: Values, n: number) => { raw.water = WATERS[n]; },
  });
  if (own) fields.push(...EURO.map((row) => slider(row, (p) => p.euro as unknown as Values, group("euro"))));
  if (style === "mediterranean") fields.push(...MED.map((row) => slider(row, (p) => p.med as unknown as Values, group("med"))));
  // The landmarks left out, one bit each.
  fields.push({
    count: 2 ** LANDMARKS.length, usual: own ? maskOf(EURO_SKIP) : 0,
    get: (p) => maskOf(p.skip),
    set: (raw, n) => { raw.skip = LANDMARKS.filter((_, k) => Math.floor(n / 2 ** k) % 2 === 1); },
  });
  return fields;
}

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = BigInt(DIGITS.length);
/** More than any code needs; keeps a damaged link from costing time. */
const MAX_LENGTH = 80;

/** The code for the settings, or "" when the seed alone rebuilds the city: an American city with
 * everything at its usual value. */
export function encodeSettings(p: CityParams, version: number): string {
  const digits: [value: number, radix: number][] = [[version - FIRST_VERSION, VERSIONS], [STYLES.indexOf(p.style), STYLE_SLOTS]];
  let plain = p.style === "north-american";
  for (const f of fieldsOf(p.style)) {
    const n = f.get(p);
    if (n === f.usual) digits.push([0, 2]);
    else {
      digits.push([1, 2], [n, f.count]);
      plain = false;
    }
  }
  if (plain) return "";
  let total = 0n;
  for (const [value, radix] of digits.reverse()) total = total * BigInt(radix) + BigInt(value);
  let code = "";
  for (; total > 0n; total /= BASE) code = DIGITS[Number(total % BASE)] + code;
  return code;
}

/** The settings in a code, with every usual value filled in, or null when it is not one. */
export function decodeSettings(code: string): { raw: Partial<CityParams>; version: number } | null {
  if (!/^[0-9A-Za-z]+$/.test(code) || code.length > MAX_LENGTH) return null;
  let total = 0n;
  for (const c of code) total = total * BASE + BigInt(DIGITS.indexOf(c));
  const take = (radix: number): number => {
    const n = Number(total % BigInt(radix));
    total /= BigInt(radix);
    return n;
  };
  const version = take(VERSIONS) + FIRST_VERSION;
  const style = STYLES[take(STYLE_SLOTS)];
  if (!style) return null;
  const raw: Values = { style };
  for (const f of fieldsOf(style)) f.set(raw, take(2) ? take(f.count) : f.usual);
  // Something left over: damaged, or made by a later version of the app than this one.
  return total === 0n ? { raw: raw as Partial<CityParams>, version } : null;
}
