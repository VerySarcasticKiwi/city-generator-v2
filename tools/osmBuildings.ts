/** Turns an Overpass answer of building ways (`way["building"]…;out geom;`) into footprint
 * areas in square metres, for the building realism metrics (src/gen/buildingStats.ts). */

import { OSM_SKIP_BUILDINGS, ringArea } from "../src/gen/buildingStats";
import type { OverpassWay } from "./osm";

export function buildingQuery(bbox: [number, number, number, number]): string {
  return `[out:json][timeout:180];way["building"](${bbox.map((v) => v.toFixed(5)).join(",")});out geom;`;
}

/** Footprint areas of closed building ways whose centroid lies in the extract. */
export function footprintsFromOverpass(elements: OverpassWay[], bbox: [number, number, number, number]): number[] {
  const [s, w, n, e] = bbox;
  const lat0 = (s + n) / 2;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180), ky = 111_320;
  const W = (e - w) * kx, H = (n - s) * ky;
  const out: number[] = [];
  for (const el of elements) {
    const tag = el.tags?.building;
    if (el.type !== "way" || !el.geometry || el.geometry.length < 4 || !tag || OSM_SKIP_BUILDINGS.has(tag)) continue;
    const pts = el.geometry.map((p) => ({ x: (p.lon - w) * kx, y: (p.lat - s) * ky }));
    const first = pts[0], last = pts[pts.length - 1];
    if (first.x !== last.x || first.y !== last.y) continue;
    pts.pop();
    const cx = pts.reduce((t, p) => t + p.x, 0) / pts.length, cy = pts.reduce((t, p) => t + p.y, 0) / pts.length;
    if (cx < 0 || cy < 0 || cx > W || cy > H) continue;
    out.push(ringArea(pts));
  }
  return out;
}
