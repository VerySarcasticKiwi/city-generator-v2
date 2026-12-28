/** Share links: the seed and every parameter in the URL query, so opening the link rebuilds the
 * identical city (the generator is deterministic). Short keys keep links readable. An optional
 * view (2D/2.5D, centre, zoom, tilt, turn) brings the recipient to the same spot. */

import { normalizeParams, type CityParams, type EuroParams, type LandmarkId, type MedParams } from "./params";

/** Bump if the generator changes in a way that alters cities for the same parameters. Links carry
 * it, so a visitor with an older link is told why the city is not the one that was shared.
 * 1: up to December 2026. 2: town sizes, downtowns, roads, hills and rivers reworked.
 * 3: American downtowns, houses, streets, shops and land reworked. */
export const SHARE_VERSION = 3;

const KEYS: [keyof CityParams, string][] = [
  ["seed", "seed"],
  ["population", "pop"],
  ["areaKm2", "area"],
  ["densityFalloff", "falloff"],
  ["centres", "centres"],
  ["terrainRoughness", "rough"],
  ["water", "water"],
  ["gridRegularity", "grid"],
  ["sprawl", "sprawl"],
  ["greenShare", "green"],
  ["industrialShare", "ind"],
  ["maxFloors", "floors"],
  ["style", "style"],
];

/** Settings of European cities, Mediterranean ones included; only their links carry them. */
const EURO_KEYS: [keyof EuroParams, string][] = [
  ["oldTown", "old"], ["coreFloors", "core"], ["greenBelt", "belt"], ["squares", "sq"], ["business", "biz"], ["mixedUse", "mix"],
  ["rings", "rings"], ["roundabouts", "round"], ["trams", "trams"], ["bikeLanes", "bikes"], ["pedestrian", "ped"], ["villages", "vill"], ["woods", "woods"],
];

/** Settings of Mediterranean cities only. */
const MED_KEYS: [keyof MedParams, string][] = [
  ["hill", "hill"], ["whitewash", "white"], ["flatRoofs", "flat"], ["grid", "plan"], ["flats", "flats"], ["resort", "resort"], ["groves", "groves"], ["scattered", "scat"],
];

export interface SharedView {
  mode: "2d" | "3d";
  cx: number;
  cy: number;
  mpp: number;
  tilt: number;
  bearing: number;
  night?: boolean;
}

export function encodeShare(p: CityParams, view?: SharedView): string {
  const q = new URLSearchParams();
  q.set("v", String(SHARE_VERSION));
  for (const [key, short] of KEYS) {
    // The default style is left out, so links made before styles existed still match.
    if (key === "style" && p.style === "north-american") continue;
    q.set(short, String(p[key]));
  }
  if (p.euro) for (const [key, short] of EURO_KEYS) q.set(short, String(p.euro[key]));
  if (p.med) for (const [key, short] of MED_KEYS) q.set(short, String(p.med[key]));
  // Landmarks the user left out; none (the default) adds nothing, so older links still match.
  if (p.skip.length || p.euro) q.set("no", p.skip.join(","));
  if (view) {
    q.set("view", view.mode);
    q.set("at", [view.cx, view.cy].map((n) => Math.round(n)).join(","));
    q.set("mpp", String(Number(view.mpp.toPrecision(3))));
    if (view.mode === "3d") q.set("tb", [view.tilt, view.bearing].map((n) => Math.round(n)).join(","));
    if (view.night) q.set("night", "1");
  }
  return q.toString();
}

/** Parameters from a query string, or null when it carries no city. Values are normalised, so a
 * hand-edited link can never produce out-of-range input. */
export function decodeShare(search: string): { params: CityParams; view?: SharedView; version: number } | null {
  const q = new URLSearchParams(search);
  if (!q.has("seed")) return null;
  const raw: Record<string, unknown> = {};
  for (const [key, short] of KEYS) {
    const v = q.get(short);
    if (v === null) continue;
    raw[key] = key === "water" || key === "style" ? v : Number(v);
  }
  const own = raw.style === "euro-city" || raw.style === "mediterranean";
  const read = (keys: [string, string][]) => Object.fromEntries(keys.flatMap(([key, short]) => (q.has(short) ? [[key, Number(q.get(short))]] : [])));
  if (own) raw.euro = read(EURO_KEYS);
  if (raw.style === "mediterranean") raw.med = read(MED_KEYS);
  const no = q.get("no");
  if (no || (no === "" && own)) raw.skip = no.split(",") as LandmarkId[];
  const params = normalizeParams(raw as Partial<CityParams>);
  const version = Number(q.get("v")) || SHARE_VERSION; // (hand-written links carry none)
  const mode = q.get("view");
  const at = q.get("at")?.split(",").map(Number);
  const mpp = Number(q.get("mpp"));
  if ((mode === "2d" || mode === "3d") && at?.length === 2 && at.every(Number.isFinite) && mpp > 0) {
    const [tilt, bearing] = (q.get("tb") ?? "").split(",").map(Number);
    return {
      params,
      version,
      view: {
        mode, cx: at[0], cy: at[1], mpp,
        tilt: mode === "3d" && Number.isFinite(tilt) ? tilt : 0,
        bearing: mode === "3d" && Number.isFinite(bearing) ? bearing : 0,
        ...(q.get("night") === "1" ? { night: true } : {}),
      },
    };
  }
  return { params, version };
}
