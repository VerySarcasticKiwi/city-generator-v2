/** SVG export: the whole city as a vector map, 1 unit = 1 metre, so it can be zoomed without
 * limit or opened in Illustrator or Inkscape. Layers (groups with ids): land, water, lots,
 * parks, roads (to scale, with kerbs), railway, buildings and labels. */

import type { City } from "../gen/types";
import type { P2, Ring } from "../gen/geom";
import { ROAD_SPECS, type RoadClass } from "../gen/roads/classes";
import { PARCEL_FILL } from "../render/ParcelLayer";
import { waterPolygons } from "./water";

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const BUILDING: Record<string, string> = {
  house: "#c9bfae", apartment: "#a99c8a", office: "#6f7f8f", mixed: "#9a7d6a", retail: "#b8b2a6",
  industrial: "#9aa3ab", farm: "#a3876b", station: "#8f5f4a", terminal: "#8da0b0", hangar: "#a9b1b8",
  townhouse: "#b0715a", church: "#8c8578", mall: "#b5a993", garage: "#9b9890", stadium: "#a7a49c", arena: "#8e98a3", theatre: "#b09a7c", college: "#a8705c", dorm: "#b2a08c", plant: "#a9aaa8", chimney: "#9a6a5a",
};
const ROAD: Record<RoadClass, { fill: string; casing: string }> = {
  highway: { fill: "#f2c46b", casing: "#a8833a" },
  ramp: { fill: "#f7d99a", casing: "#a8833a" },
  arterial: { fill: "#ffffff", casing: "#9a958c" },
  local: { fill: "#ffffff", casing: "#b9b2a6" },
  lane: { fill: "#efe6d6", casing: "#b3a58e" },
};
const ORDER: RoadClass[] = ["lane", "local", "arterial", "ramp", "highway"];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

export function citySVG(city: City, opts: { labels?: boolean } = {}): string {
  const { widthM: W, heightM: H } = city.bounds;
  // SVG y runs down; the city's y runs north (up).
  const pt = ([x, y]: P2) => `${n1(x)},${n1(H - y)}`;
  const d = (r: Ring, close = true) => `M${r.map(pt).join("L")}${close ? "Z" : ""}`;
  const out: string[] = [];
  const g = (id: string, body: string[], attrs = "") => out.push(`<g id="${id}"${attrs}>`, ...body, "</g>");

  out.push(
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W / 5)}" height="${Math.round(H / 5)}" viewBox="0 0 ${n1(W)} ${n1(H)}">`,
    `<title>${esc(city.names?.city ?? "City")}: seed ${city.params.seed}, ${city.params.population} people, ${city.params.areaKm2} km² (1 unit = 1 m)</title>`,
    `<rect id="land" x="0" y="0" width="${n1(W)}" height="${n1(H)}" fill="#ece8dc"/>`,
  );

  g("water", waterPolygons(city.terrain, W, H).map((w) => `<path d="${w.rings.map((r) => d(r)).join("")}" fill="#a9cbe6" fill-rule="evenodd"/>`));

  const lots: string[] = [];
  for (const p of city.parcels) {
    const fill = PARCEL_FILL[p.zone];
    if (fill === undefined) continue;
    lots.push(`<path d="${[p.outer, ...p.holes].map((r) => d(r)).join("")}" fill="${hex(fill)}" fill-rule="evenodd"/>`);
  }
  g("lots", lots, ` stroke="#d6cdbd" stroke-width="0.3"`);
  if (city.oldTown) g("square", [`<path d="${d(city.oldTown.square)}" fill="#d9cfbd"/>`]);

  // Roads: casing under fill for each class, minor first so major roads cross on top.
  const roads: string[] = [];
  for (const cls of ORDER) {
    const ss = (city.names?.streets ?? []).filter((s) => s.cls === cls);
    if (!ss.length) continue;
    const path = ss.map((s) => d(s.path, false)).join("");
    const w = ROAD_SPECS[cls].pavementM;
    roads.push(
      `<path d="${path}" fill="none" stroke="${ROAD[cls].casing}" stroke-width="${n1(w + 2)}" stroke-linecap="round" stroke-linejoin="round"/>`,
      `<path d="${path}" fill="none" stroke="${ROAD[cls].fill}" stroke-width="${n1(w)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }
  g("roads", roads);

  const rail = city.transport.rail;
  if (rail) {
    const lines = [rail.main.map((p): P2 => [p.x, p.y]), ...rail.sidings];
    const path = lines.map((l) => d(l, false)).join("");
    g("railway", [
      `<path d="${path}" fill="none" stroke="#6b6b6b" stroke-width="3"/>`,
      `<path d="${path}" fill="none" stroke="#ffffff" stroke-width="1.4" stroke-dasharray="12 12"/>`,
      ...(rail.station ? [`<path d="${d(rail.station.platform)}" fill="#c9c3b8"/>`] : []),
    ]);
  }
  const ap = city.transport.airport;
  if (ap) g("airport", [`<path d="${d(ap.site)}" fill="#dfe3d0"/>`, `<path d="${d(ap.taxiway)}" fill="#b8b8b4"/>`, `<path d="${d(ap.runway)}" fill="#8f9294"/>`]);

  const byKind = new Map<string, string[]>();
  for (const b of city.buildings) {
    const l = byKind.get(b.kind) ?? [];
    l.push(d(b.outer));
    byKind.set(b.kind, l);
  }
  g("buildings", [...byKind].map(([k, ps]) => `<path d="${ps.join("")}" fill="${BUILDING[k] ?? "#a0a0a0"}" data-kind="${k}"/>`), ` stroke="#5e574d" stroke-width="0.25"`);

  if (opts.labels !== false && city.names) {
    const defs: string[] = [], text: string[] = [];
    const size: Partial<Record<RoadClass, number>> = { highway: 0, arterial: 11, local: 6, lane: 4.5 };
    city.names.streets.forEach((s, i) => {
      const fs = size[s.cls];
      if (!fs || s.lengthM < s.name.length * fs * 0.7) return;
      // Text reads left to right: run the path west to east.
      const a = s.path[0], b = s.path[s.path.length - 1];
      const p = b[0] < a[0] ? [...s.path].reverse() : s.path;
      defs.push(`<path id="st${i}" d="${d(p, false)}"/>`);
      text.push(`<text font-size="${fs}" dy="${n1(fs * 0.35)}"><textPath href="#st${i}" startOffset="50%" text-anchor="middle">${esc(s.name)}</textPath></text>`);
    });
    for (const p of city.names.places) {
      const fs = p.kind === "downtown" || p.kind === "district" ? 32 : p.kind === "water" ? 36 : 12;
      const name = p.kind === "district" || p.kind === "downtown" ? p.name.toUpperCase() : p.name;
      const fill = p.kind === "water" ? "#2b66a0" : p.kind === "park" ? "#2e6a34" : "#3b4048";
      // Keep names near the edge (a bay, a lake) inside the page.
      const half = Math.min(W / 2, name.length * fs * 0.33);
      const x = Math.min(W - half, Math.max(half, p.x)), y = Math.min(H - fs * 0.4, Math.max(fs * 1.1, H - p.y));
      text.push(`<text x="${n1(x)}" y="${n1(y)}" font-size="${fs}" fill="${fill}" text-anchor="middle"${p.kind === "district" || p.kind === "downtown" ? ` letter-spacing="${fs * 0.12}" font-weight="600"` : ""}>${esc(name)}</text>`);
    }
    out.push(`<defs>${defs.join("")}</defs>`);
    g("labels", text, ` font-family="system-ui, sans-serif" fill="#2f343b" stroke="#ffffff" stroke-width="0.6" paint-order="stroke"`);
  }
  out.push("</svg>");
  return out.join("\n");
}
