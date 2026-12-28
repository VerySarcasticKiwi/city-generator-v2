/** SVG export: the whole city as a vector map, 1 unit = 1 metre, so it can be zoomed without
 * limit or opened in Illustrator or Inkscape. Layers (groups with ids): land, water, fields, forest, lots,
 * grounds (parks, beaches, playing fields, golf), roads (to scale, with kerbs), railway,
 * buildings, trees, bus stops and labels. */

import type { City } from "../gen/types";
import type { Crop } from "../gen/euro/countryside";
import type { P2, Ring } from "../gen/geom";
import type { Boat } from "../gen/special/waterfront";
import { pavedM, specsOf, type RoadClass } from "../gen/roads/classes";
import { PARCEL_FILL } from "../render/ParcelLayer";
import { PATH_WIDTH_M } from "../gen/special/parks";
import { SPECIES_COLOR } from "../render/NatureLayer";
import { UMBRELLAS } from "../render/SeafrontLayer";
import { waterPolygons } from "./water";

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const BUILDING: Record<string, string> = {
  house: "#c9bfae", apartment: "#a99c8a", office: "#6f7f8f", mixed: "#9a7d6a", retail: "#b8b2a6",
  industrial: "#9aa3ab", farm: "#a3876b", barn: "#8f6a50", station: "#8f5f4a", terminal: "#8da0b0", hangar: "#a9b1b8",
  townhouse: "#b0715a", tenement: "#b98468", rowhouse: "#c4a084", townhall: "#a8623f", annex: "#a98d76", castle: "#a39676", civic: "#b3a27e", wall: "#8f8266", ruin: "#b9ab88", tomb: "#cfc6b2", greenhouse: "#e3ebea", church: "#8c8578", mall: "#b5a993", garage: "#9b9890", stadium: "#a7a49c", arena: "#8e98a3", theatre: "#b09a7c", college: "#a8705c", dorm: "#b2a08c", plant: "#a9aaa8", chimney: "#9a6a5a",
  hotel: "#d9c3a0", restaurant: "#cf9a6e", school: "#b98a5e", hospital: "#b7a3a8", fire: "#b5564a", watertower: "#9db3c4", chapel: "#8c8578", clubhouse: "#a98f6d",
};
/** Fills for the open ground of parks, schools, landmarks, the campus and the golf course. */
const GROUND: Record<string, string> = {
  field: "#5f9e4b", plaza: "#d8d2c6", yard: "#b9b6ad", coal: "#4a4845", lawn: "#9cc283", blacktop: "#7d8185", track: "#b0553d",
  pitch: "#5f9e4b", diamond: "#c49a6c", courts: "#4a7f6c", apron: "#b5b7b8", helipad: "#8f9296", graves: "#a9c492",
  quad: "#8fbf74", walk: "#e4dfd4", parking: "#c3c5c6",
  rough: "#86ad66", range: "#a3cf7a", fairway: "#9dcf6f", tee: "#93cc6a", fringe: "#8ac463", green: "#6cbd55", bunker: "#e9ddb3", water: "#7fb2d9",
};
const BED = { red: "#d8343f", yellow: "#f2c230", purple: "#8a4fc0", pink: "#f08bb8", white: "#f7f4ea", orange: "#f08a2c" };
const ROAD: Record<RoadClass, { fill: string; casing: string }> = {
  highway: { fill: "#f2c46b", casing: "#a8833a" },
  ramp: { fill: "#f7d99a", casing: "#a8833a" },
  arterial: { fill: "#ffffff", casing: "#9a958c" },
  local: { fill: "#ffffff", casing: "#b9b2a6" },
  lane: { fill: "#efe6d6", casing: "#b3a58e" },
};
/** Crowns in a 40 m tile of woodland (none crosses its edge): centre, radius and colour. */
const CROWNS: [number, number, number, string][] = [
  [6, 7, 5.2, "#4b7334"], [17, 5, 4.4, "#2c5338"], [28, 7, 5.6, "#5a8a3c"], [36, 14, 3.6, "#34603c"], [8, 18, 4.8, "#34603c"], [19, 16, 5.4, "#5a8a3c"], [29, 19, 4.6, "#2c5338"],
  [5, 30, 4.4, "#5a8a3c"], [15, 28, 5, "#4b7334"], [25, 30, 5.2, "#34603c"], [35, 27, 4.8, "#4b7334"], [12, 36, 3.4, "#2c5338"], [34, 36, 3.6, "#6d9a46"],
];
const ORDER: RoadClass[] = ["lane", "local", "arterial", "ramp", "highway"];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

/** Fields by crop (European countryside). */
const FIELD_FILL: Record<Crop, string> = {
  wheat: "#dcc987", barley: "#cdcb91", rapeseed: "#e0d052", maize: "#82a14f", beet: "#85ab5d", soy: "#98b462", ploughed: "#b0946f", meadow: "#b1cb84", pasture: "#a3bf77", orchard: "#a9c675", allotment: "#abb982",
  olive: "#c2b487", vineyard: "#b9ad7c", citrus: "#bcb882", almond: "#cbb98d", stubble: "#dfcf9c", drygrass: "#cfc797", scrub: "#b3ad7d", greenhouse: "#d9d6c4",
};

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

  if (city.fields?.length) g("fields", city.fields.map((f) => `<path d="${f.rings.map((r) => d(r)).join("")}" fill="${FIELD_FILL[f.crop]}" fill-rule="evenodd"/>`));

  // Woods are drawn as areas filled with a repeating pattern of crowns: hundreds of thousands of
  // single trees would make the file too big to open.
  if (city.forest?.patches.length) {
    out.push(`<defs><pattern id="woods" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#5b7a42"/>${CROWNS.map(([x, y, r, c]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join("")}</pattern></defs>`);
    g("forest", city.forest.patches.map((p) => `<path d="${p.rings.map((r) => d(r)).join("")}" fill="url(#woods)" fill-rule="evenodd"/>`));
  }

  const lots: string[] = [];
  for (const p of city.parcels) {
    const fill = PARCEL_FILL[p.zone];
    if (fill === undefined) continue;
    lots.push(`<path d="${[p.outer, ...p.holes].map((r) => d(r)).join("")}" fill="${hex(fill)}" fill-rule="evenodd"/>`);
  }
  g("lots", lots, ` stroke="#d6cdbd" stroke-width="0.3"`);
  const fill = (rings: Ring[], color: string) => (rings.length ? [`<path d="${rings.map((r) => d(r)).join("")}" fill="${color}"/>`] : []);
  const stroke = (paths: P2[][], color: string, w: number) => (paths.length ? [`<path d="${paths.map((p) => d(p, false)).join("")}" fill="none" stroke="${color}" stroke-width="${n1(w)}" stroke-linecap="round" stroke-linejoin="round"/>`] : []);

  const boat = (b: Boat) => {
    const c = Math.cos(b.heading), s = Math.sin(b.heading), L = b.lengthM / 2, B = b.beamM / 2;
    const at = (u: number, v: number): P2 => [b.x + u * c - v * s, b.y + u * s + v * c];
    return `<path d="${d([at(L, 0), at(L * 0.3, B), at(-L, B * 0.8), at(-L, -B * 0.8), at(L * 0.3, -B)])}" fill="#f6f6f2" stroke="#7d8892" stroke-width="0.2"/>`;
  };
  const wf = city.waterfront;
  if (wf && (wf.beaches.length || wf.rocks?.length || wf.promenades.length || wf.marina)) {
    g("waterfront", [
      ...(wf.beaches.length ? [`<path d="${wf.beaches.map((b) => [b.ring, ...b.holes].map((r) => d(r)).join("")).join("")}" fill="#eedfb0" fill-rule="evenodd"/>`] : []),
      ...(wf.rocks?.length ? [`<path d="${wf.rocks.map((b) => [b.ring, ...b.holes].map((r) => d(r)).join("")).join("")}" fill="#b8ad99" fill-rule="evenodd"/>`] : []),
      ...fill(wf.promenades.map((p) => p.ring), "#d8d0c0"),
      ...fill(wf.marina?.quay ?? [], "#d8d0c0"),
      ...fill(wf.marina?.breakwater ?? [], "#8f8b84"),
      ...fill(wf.marina?.docks ?? [], "#b99c73"),
      ...(wf.marina?.boats ?? []).map(boat),
    ]);
  }

  const port = city.transport.port;
  if (port?.harbour) g("harbour", [...fill([port.site], "#b5aa98"), ...fill([port.wharf, ...port.piers], "#c9c0ae"), ...fill([port.harbour.slipway], "#8d8a83"), ...fill(port.harbour.docks ?? [], "#b99c73"), ...[...port.harbour.boats, ...(port.harbour.ferry ? [port.harbour.ferry] : [])].map(boat)]);

  const pk = city.parks;
  g("parks", [
    ...fill(pk.meadows ?? [], "#a5c578"),
    ...fill(pk.ponds, "#7fb2d9"),
    ...stroke(pk.paths, "#ece2cc", PATH_WIDTH_M),
    ...fill(pk.plazas ?? [], "#ece2cc"),
    ...fill((pk.playgrounds ?? []).map((p) => p.ring), "#c9a06a"),
    ...(pk.beds ?? []).map((b) => `<path d="${d(b.ring)}" fill="${BED[b.color]}"/>`),
  ]);

  // Grounds in the order they are laid: lawns first, then what is marked out on them.
  const grounds: string[] = [];
  for (const site of [...(city.landmarks ?? []), ...(city.campus ? [city.campus] : []), ...(city.golf ? [city.golf] : [])]) {
    for (const r of "parking" in site ? site.parking : []) grounds.push(...fill([r], GROUND.parking));
    for (const q of site.ground) grounds.push(`<path d="${d(q.ring)}" fill="${GROUND[q.kind] ?? "#c9d6b4"}"/>`);
    for (const p of "paths" in site ? site.paths ?? [] : []) if ("widthM" in p) grounds.push(...stroke([p.path], "#d9d3c6", p.widthM));
    for (const w of "walks" in site ? site.walks : []) grounds.push(...stroke([w.path], "#e4dfd4", w.widthM));
  }
  if (grounds.length) g("grounds", grounds);

  if (city.tracks?.length) g("tracks", fill(city.tracks, "#e9dfc4"));
  if (city.yards) g("yards", [...fill(city.yards.alleys ?? [], "#b9b6ae"), ...fill(city.yards.drives, "#d3d0c8"), ...stroke(city.yards.fences, "#b39b7b", 0.2), ...stroke(city.yards.hedges, "#5f8a45", 0.9)]);
  if (city.pools?.length) g("pools", fill(city.pools, "#55bfd3"));
  const sea = city.seafront;
  if (sea && sea.sunbeds.length + sea.terraces.length) {
    const dots = (at: P2[], color: string, r: number) => (at.length ? [`<path d="${at.map(([x, y]) => `M${n1(x)} ${n1(H - y)}h0`).join("")}" fill="none" stroke="${color}" stroke-width="${n1(2 * r)}" stroke-linecap="round"/>`] : []);
    g("seafront", [
      ...fill(sea.terraces.map((t) => t.ring), "#c9a878"),
      ...dots(sea.terraces.flatMap((t) => t.parasols), "#f4efe2", 1.15),
      ...UMBRELLAS.flatMap((c, i) => dots(sea.sunbeds.filter((s) => s.hue === i).map((s): P2 => [s.x, s.y]), hex(c), 1.05)),
    ]);
  }
  if (city.oldTown) g("square", [`<path d="${d(city.oldTown.square)}" fill="#d9cfbd"/>`]);

  // Roads: casing under fill for each class, minor first so major roads cross on top.
  const roads: string[] = [];
  for (const cls of ORDER) {
    const ss = (city.names?.streets ?? []).filter((s) => s.cls === cls);
    if (!ss.length) continue;
    const path = ss.map((s) => d(s.path, false)).join("");
    // European tram streets and wide approaches are paved wider than the other main roads.
    const broad = city.roads.euro && cls === "arterial" ? city.roads.edges.filter((e) => e.cls === cls && pavedM(e, true) > 10) : [];
    const wide = broad.map((e) => d([e.a, e.b].map((n): P2 => [city.roads.nodes[n].x, city.roads.nodes[n].y]), false)).join("");
    if (wide) roads.push(
      `<path d="${wide}" fill="none" stroke="${ROAD[cls].casing}" stroke-width="${n1(pavedM(broad[0], true) + 2)}" stroke-linecap="round"/>`,
      `<path d="${wide}" fill="none" stroke="${ROAD[cls].fill}" stroke-width="${n1(pavedM(broad[0], true))}" stroke-linecap="round"/>`,
    );
    const w = specsOf(city.roads)[cls].pavementM;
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
      ...(rail.station ? [rail.station.platform, ...(rail.station.across ?? [])].map((p) => `<path d="${d(p)}" fill="#c9c3b8"/>`) : []),
    ]);
  }
  const ap = city.transport.airport;
  if (ap) g("airport", [`<path d="${d(ap.site)}" fill="#dfe3d0"/>`, `<path d="${d(ap.taxiway)}" fill="${ap.grass ? "#a9c98a" : "#b8b8b4"}"/>`, `<path d="${d(ap.runway)}" fill="${ap.grass ? "#9fc27a" : "#8f9294"}"/>`]);

  const byKind = new Map<string, string[]>();
  for (const b of city.buildings) {
    const l = byKind.get(b.kind) ?? [];
    l.push(d(b.outer));
    byKind.set(b.kind, l);
  }
  g("buildings", [...byKind].map(([k, ps]) => `<path d="${ps.join("")}" fill="${BUILDING[k] ?? "#a0a0a0"}" data-kind="${k}"/>`), ` stroke="#5e574d" stroke-width="0.25"`);

  if (city.trees.length) {
    // One path per colour, each tree a dot: a stroke with round ends and no length.
    const byColor = new Map<string, string[]>();
    for (const t of city.trees) {
      const key = `${t.kind === "conifer" ? "#37633f" : t.species ? hex(SPECIES_COLOR[t.species]) : "#5d8a44"} ${Math.round(t.r * 4) / 2}`;
      const l = byColor.get(key) ?? [];
      l.push(`M${pt([t.x, t.y])}h0`);
      byColor.set(key, l);
    }
    g("trees", [...byColor].map(([key, ds]) => { const [c, w] = key.split(" "); return `<path d="${ds.join("")}" stroke="${c}" stroke-width="${w}"/>`; }), ` fill="none" stroke-linecap="round" opacity="0.8"`);
  }
  if (city.buses?.stops.length) {
    const dots = city.buses.stops.flatMap((s) => [1, -1].map((e): P2 => [s.x + Math.sin(s.angle) * s.offsetM * e, s.y - Math.cos(s.angle) * s.offsetM * e]));
    g("bus-stops", dots.map(([x, y]) => `<circle cx="${n1(x)}" cy="${n1(H - y)}" r="1.6"/>`), ` fill="#1f6fd0" stroke="#ffffff" stroke-width="0.5"`);
  }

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
