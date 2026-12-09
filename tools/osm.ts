/** Turns an Overpass API answer (ways with `out geom`) into the same planar RoadGraph the
 * generator builds, so real and generated streets are measured by the same code. */

import { RoadGraph, type Pt } from "../src/gen/roads/graph";
import type { RoadClass } from "../src/gen/roads/classes";

export interface ReferenceSpec {
  name: string;
  /** Downtown centre, degrees. */
  lat: number;
  lon: number;
  /** Side of the square extract, km. Matches the generator's default 25 km² map. */
  sideKm: number;
}

/** The four North American reference cities K agreed on (2026-12-09). */
export const REFERENCE_CITIES: ReferenceSpec[] = [
  { name: "Boulder, CO", lat: 40.0176, lon: -105.2797, sideKm: 5 },
  { name: "Santa Barbara, CA", lat: 34.4208, lon: -119.6982, sideKm: 5 },
  { name: "Burlington, VT", lat: 44.4759, lon: -73.2121, sideKm: 5 },
  { name: "Bend, OR", lat: 44.0582, lon: -121.3153, sideKm: 5 },
];

/** Public streets only, as the generator draws them: no ramps, service roads, tracks or paths. */
export const HIGHWAY_TAGS = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street"];

export function bboxFor(spec: ReferenceSpec): [number, number, number, number] {
  const half = spec.sideKm / 2;
  const dLat = half / 111.32, dLon = half / (111.32 * Math.cos((spec.lat * Math.PI) / 180));
  return [spec.lat - dLat, spec.lon - dLon, spec.lat + dLat, spec.lon + dLon];
}

export function overpassQuery(bbox: [number, number, number, number]): string {
  return `[out:json][timeout:120];way["highway"~"^(${HIGHWAY_TAGS.join("|")})$"](${bbox.map((v) => v.toFixed(5)).join(",")});out geom;`;
}

export interface OverpassWay {
  type: "way";
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

const CLASS_OF: Record<string, RoadClass> = { motorway: "highway", trunk: "highway", primary: "arterial", secondary: "arterial", tertiary: "arterial" };

/** Projects to metres in the extract's frame (equirectangular about the centre; under 0.1%
 * error over 5 km), clips to the frame and planarises through RoadGraph.addSegment. */
export function graphFromOverpass(elements: OverpassWay[], bbox: [number, number, number, number]): { g: RoadGraph; widthM: number; heightM: number } {
  const [s, w, n, e] = bbox;
  const lat0 = (s + n) / 2;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180), ky = 111_320;
  const widthM = (e - w) * kx, heightM = (n - s) * ky;
  const g = new RoadGraph();
  for (const el of elements) {
    if (el.type !== "way" || !el.geometry || !el.tags?.highway || !HIGHWAY_TAGS.includes(el.tags.highway)) continue;
    const cls = CLASS_OF[el.tags.highway] ?? "local";
    const bridge = el.tags.bridge !== undefined && el.tags.bridge !== "no";
    const pts = el.geometry.map((p) => ({ x: (p.lon - w) * kx, y: (p.lat - s) * ky }));
    for (let i = 0; i + 1 < pts.length; i++) {
      const c = clip(pts[i], pts[i + 1], widthM, heightM);
      if (c && Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) > 0.5) g.addSegment(c[0], c[1], cls, bridge);
    }
  }
  return { g, widthM, heightM };
}

/** Liang-Barsky clip of segment pq to [0,W]×[0,H]. */
export function clip(p: Pt, q: Pt, W: number, H: number): [Pt, Pt] | null {
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  const edges: [number, number][] = [[-dx, p.x], [dx, W - p.x], [-dy, p.y], [dy, H - p.y]];
  for (const [pp, qq] of edges) {
    if (pp === 0) {
      if (qq < 0) return null;
      continue;
    }
    const r = qq / pp;
    if (pp < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return [{ x: p.x + t0 * dx, y: p.y + t0 * dy }, { x: p.x + t1 * dx, y: p.y + t1 * dy }];
}

export function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
}
