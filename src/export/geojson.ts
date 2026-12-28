/** GeoJSON export: the whole city as features a GIS can open (QGIS, geojson.io, Mapbox).
 *
 * GeoJSON coordinates are longitude and latitude (RFC 7946). The city is invented, so it is
 * placed with its south-west corner at 0° N, 0° E ("Null Island", in the open Atlantic), where a
 * degree is the same length both ways and a 10 km city is drawn true to scale within 0.01%.
 * Every feature also carries its plain metre coordinates' origin in the collection's `city`
 * member, so the layout can be recovered exactly. */

import type { City } from "../gen/types";
import { ringArea, type P2, type Ring } from "../gen/geom";
import { zoneLabel, type ZoneId } from "../gen/zoning";
import { specsOf } from "../gen/roads/classes";
import { PATH_WIDTH_M } from "../gen/special/parks";
import { waterPolygons } from "./water";

/** Metres per degree of latitude (and of longitude at the equator), WGS 84 mean. */
export const M_PER_DEG = 111_320;

const ll = ([x, y]: P2): [number, number] => [round(x / M_PER_DEG, 7), round(y / M_PER_DEG, 7)];
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const closed = (r: Ring): [number, number][] => {
  const c = r.map(ll);
  if (c.length && (c[0][0] !== c[c.length - 1][0] || c[0][1] !== c[c.length - 1][1])) c.push(c[0]);
  return c;
};
/** Slivers smaller than this are left out: rounded to the centimetre they can turn inside out, m². */
const HOLE_MIN_M2 = 1;

/** RFC 7946: outer rings counter-clockwise, holes clockwise. */
const orient = (r: Ring, ccw: boolean): Ring => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[i][1] - r[j][1]);
  return a > 0 === ccw ? r : [...r].reverse();
};
const polygon = (outer: Ring, holes: Ring[] = []) => ({
  type: "Polygon" as const,
  coordinates: [closed(orient(outer, true)), ...holes.filter((h) => Math.abs(ringArea(h)) >= HOLE_MIN_M2).map((h) => closed(orient(h, false)))],
});

interface Feature {
  type: "Feature";
  geometry: unknown;
  properties: Record<string, unknown>;
}

export function cityGeoJSON(city: City): string {
  const f: Feature[] = [];
  const add = (layer: string, geometry: unknown, props: Record<string, unknown> = {}) =>
    f.push({ type: "Feature", geometry, properties: { layer, ...props } });

  for (const w of waterPolygons(city.terrain, city.bounds.widthM, city.bounds.heightM)) add("water", polygon(w.rings[0], w.rings.slice(1)), { kind: w.kind });
  for (const r of city.names?.waterLines ?? []) add("waterway", { type: "LineString", coordinates: r.path.map(ll) }, { name: r.name });
  for (const v of city.fields ?? []) add("field", polygon(v.rings[0], v.rings.slice(1)), { crop: v.crop, area_m2: Math.round(v.areaM2) });
  for (const r of city.tracks ?? []) add("track", polygon(r));
  for (const r of city.pools ?? []) add("pool", polygon(r));
  for (const r of city.yards?.alleys ?? []) add("alley", polygon(r));
  for (const r of city.yards?.drives ?? []) add("driveway", polygon(r));
  for (const [kind, lines] of [["fence", city.yards?.fences], ["hedge", city.yards?.hedges]] as const) for (const l of lines ?? []) add(kind, { type: "LineString", coordinates: l.map(ll) });
  for (const t of city.seafront?.terraces ?? []) add("restaurant terrace", polygon(t.ring), { name: t.name, tables: t.parasols.length });
  for (const s of city.seafront?.sunbeds ?? []) add("beach umbrella", { type: "Point", coordinates: ll([s.x, s.y]) });
  // Woods as areas with a tree count; the trees in them are too many to list one by one.
  for (const p of city.forest?.patches ?? []) add("forest", polygon(p.rings[0], p.rings.slice(1)), { area_m2: Math.round(p.areaM2), trees_approx: Math.round((city.forest.trees.x.length * p.areaM2) / city.forest.areaM2) });
  city.parcels.forEach((p, i) => add("lot", polygon(p.outer, p.holes), { id: i, zone: zoneLabel(p.zone as ZoneId, !!city.params.euro) ?? String(p.zone), area_m2: Math.round(p.areaM2) }));
  for (const s of city.names?.streets ?? []) {
    add("road", { type: "LineString", coordinates: s.path.map(ll) }, {
      name: s.name, class: s.cls, ...(s.shield ? { ref: s.shield.ref, network: s.shield.kind === "motorway" ? "motorway" : s.shield.kind === "interstate" ? "US:I" : "US:US" } : {}),
      width_m: specsOf(city.roads)[s.cls].pavementM, length_m: Math.round(s.lengthM),
    });
  }
  const rail = city.transport.rail;
  if (rail) {
    add("railway", { type: "LineString", coordinates: rail.main.map((p) => ll([p.x, p.y])) }, { kind: "main line", gauge_mm: 1435 });
    for (const s of rail.sidings) add("railway", { type: "LineString", coordinates: s.map(ll) }, { kind: "siding", gauge_mm: 1435 });
    if (rail.station) for (const p of [rail.station.platform, ...(rail.station.across ?? [])]) add("transport", polygon(p), { kind: "platform" });
    if (rail.yard) add("transport", polygon(rail.yard), { kind: "rail yard" });
  }
  if (city.transport.airport) {
    const a = city.transport.airport;
    add("transport", polygon(a.site), { kind: "airport" });
    add("transport", polygon(a.runway), { kind: "runway", length_m: Math.round(a.lengthM), width_m: a.widthM, ...(a.grass ? { surface: "grass" } : {}) });
  }
  if (city.transport.port) add("transport", polygon(city.transport.port.site), { kind: city.transport.port.harbour ? "harbour" : "port" });
  for (const r of city.transport.port?.harbour?.docks ?? []) add("waterfront", polygon(r), { kind: "dock" });
  for (const l of city.landmarks ?? []) add("landmark", polygon(l.site), { kind: l.kind });
  if (city.golf) {
    add("landmark", polygon(city.golf.site), { kind: "golf", holes: city.golf.holes.length });
    for (const h of city.golf.holes) add("golf hole", { type: "LineString", coordinates: h.line.map(ll) }, { hole: h.n, par: h.par, length_m: h.lengthM });
  }
  const wf = city.waterfront;
  for (const b of wf?.beaches ?? []) add("waterfront", polygon(b.ring, b.holes), { kind: "beach", area_m2: Math.round(b.areaM2) });
  for (const b of wf?.rocks ?? []) add("waterfront", polygon(b.ring, b.holes), { kind: "rocky shore", area_m2: Math.round(b.areaM2) });
  for (const p of wf?.promenades ?? []) add("waterfront", polygon(p.ring), { kind: "promenade" });
  for (const r of wf?.marina?.docks ?? []) add("waterfront", polygon(r), { kind: "dock" });
  for (const r of wf?.marina?.breakwater ?? []) add("waterfront", polygon(r), { kind: "breakwater" });
  for (const p of city.parks.paths) add("path", { type: "LineString", coordinates: p.map(ll) }, { width_m: PATH_WIDTH_M });
  for (const r of city.parks.ponds) add("water", polygon(r), { kind: "pond" });
  for (const r of city.parks.playgrounds ?? []) add("playground", polygon(r.ring));
  for (const t of city.trees) add("tree", { type: "Point", coordinates: ll([t.x, t.y]) }, { kind: t.kind, ...(t.species ? { species: t.species } : {}), crown_m: round(2 * t.r, 1), height_m: round(t.h, 1) });
  for (const s of city.buses?.stops ?? []) add("bus stop", { type: "Point", coordinates: ll([s.x, s.y]) }, { name: s.name, routes: s.routes, shelter: s.shelter });
  for (const r of city.buses?.routes ?? []) add("bus route", { type: "LineString", coordinates: r.path.map(ll) }, { number: r.number, name: r.name, length_m: Math.round(r.lengthM) });
  for (const b of city.buildings) {
    add("building", polygon(b.outer), {
      kind: b.kind, floors: b.floors, height_m: round(b.heightM, 1), roof: b.roof,
      residents: Math.round(b.residents), footprint_m2: Math.round(b.footprintM2), ...(b.name ? { name: b.name } : {}),
    });
  }
  for (const p of city.names?.places ?? []) add("place", { type: "Point", coordinates: ll([p.x, p.y]) }, { name: p.name, kind: p.kind });

  const { widthM: W, heightM: H } = city.bounds;
  return JSON.stringify({
    type: "FeatureCollection",
    bbox: [0, 0, round(W / M_PER_DEG, 7), round(H / M_PER_DEG, 7)],
    city: {
      name: city.names?.city ?? "",
      params: city.params,
      note: "Invented city placed with its south-west corner at 0°N 0°E; x metres = longitude × 111320, y metres = latitude × 111320.",
      width_m: W, height_m: H,
    },
    features: f,
  });
}
