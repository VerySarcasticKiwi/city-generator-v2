/**
 * Click to inspect: what lies under a point of the map, and its facts for the info panel.
 *
 * In 2.5D the click is a ray from the camera: it is walked down from above the tallest building
 * to the ground (which has hills there), and the first building it passes through is the one hit (so a click on a tall
 * building's wall picks that building, not the ground behind it). Where the ray meets no
 * building, the ground point under it is tested against the streets (within their pavement), the
 * landmarks (schools, the hospital, the golf course, the campus...), then named parks. Plain lots,
 * fields and water count as empty ground: nothing to show.
 */

import type { City } from "../gen/types";
import type { Building, BuildingKind } from "../gen/buildings";
import { pointInRing } from "../gen/buildings";
import type { Crop } from "../gen/euro/countryside";
import type { RoadVariant } from "../gen/roads/graph";
import { convexHull, distToSegment, ringArea, ringCentroid, type P2, type Ring } from "../gen/geom";
import { pavedM, rowOf, specsOf, type RoadClass } from "../gen/roads/classes";
import { SHORE, shoreAt } from "../gen/med/seafront";
import { ZONE, ZONE_LABELS, zoneLabel, type ZoneId } from "../gen/zoning";
import { isResort } from "../gen/med/venues";
import type { LandmarkKind } from "../gen/special/landmarks";

export interface InspectInfo {
  kind: "building" | "street" | "landmark" | "park";
  title: string;
  /** What it is, under the title (when the title is a name). */
  subtitle?: string;
  rows: [string, string][];
  /** Outline to highlight: a closed ring, or a street's centreline. */
  outline: { ring?: Ring; holes?: Ring[]; path?: P2[]; z: number };
}

/** Kinds people live in; the rest only show jobs. */
const HOMES = new Set<string>(["house", "apartment", "mixed", "townhouse", "tenement", "rowhouse", "farm", "dorm"]);
/** Gross floor area per job, by kind (typical planning ratios). */
const M2_PER_JOB: Partial<Record<string, number>> = { office: 25, townhall: 30, mixed: 40, retail: 50, mall: 50, industrial: 90, factory: 90, hotel: 90, restaurant: 20 };

export const BUILDING_LABEL: Record<BuildingKind, string> = {
  house: "House", apartment: "Apartment building", office: "Office building", mixed: "Shops with homes above",
  retail: "Shop", industrial: "Industrial building", farm: "Farmhouse", barn: "Barn", townhouse: "Town house", tenement: "Town block house", rowhouse: "Terraced house", townhall: "Town hall", annex: "Yard building", hotel: "Hotel", restaurant: "Restaurant", castle: "Castle", civic: "Public building", wall: "Old town wall", ruin: "Roman ruins", tomb: "Family tomb", greenhouse: "Greenhouse", church: "Church",
  mall: "Shopping mall", garage: "Parking garage", stadium: "Stadium", arena: "Arena", theatre: "Performing arts center",
  college: "University building", dorm: "Residence hall", school: "School", hospital: "Hospital", fire: "Fire station",
  watertower: "Water tower", chapel: "Cemetery chapel", clubhouse: "Golf clubhouse", plant: "Power plant",
  chimney: "Chimney", station: "Railroad station", terminal: "Airport terminal", hangar: "Hangar",
};

/** Umbrellas for hire on a Mediterranean beach. */
const umbrellas = (c: City, ring: Ring): [string, string][] => {
  const n = (c.seafront?.sunbeds ?? []).filter((s) => pointInRing([s.x, s.y], ring)).length;
  return n ? [["Umbrellas", String(n)]] : [];
};

/** Street classes and layouts of European cities. */
const EURO_STREET: Partial<Record<RoadClass, string>> = { highway: "Motorway", ramp: "Slip road", arterial: "Main road", local: "Residential street" };
const VARIANT_NOTE: Partial<Record<RoadVariant, string>> = {
  tram: "Tram tracks in the middle", bike: "Protected bike lanes", "tram-bike": "Tram tracks and protected bike lanes", ped: "Closed to cars",
  wide: "Two lanes each way",
};
const AMERICAN_CROP: Partial<Record<Crop, string>> = { maize: "Corn field", drygrass: "Prairie", stubble: "Winter wheat", meadow: "Hay meadow" };
const CROP_LABEL: Record<Crop, string> = {
  wheat: "Wheat field", barley: "Barley field", rapeseed: "Rapeseed field", maize: "Maize field", beet: "Beet field", soy: "Soybean field", ploughed: "Ploughed field",
  meadow: "Meadow", pasture: "Pasture", orchard: "Orchard", allotment: "Allotment garden",
  olive: "Olive grove", vineyard: "Vineyard", citrus: "Orange grove", almond: "Almond grove", stubble: "Wheat stubble", drygrass: "Dry pasture", scrub: "Scrub", greenhouse: "Greenhouses",
};
const SQUARE_NOTE = { market: "Market square", village: "Village square", town: "Town square" } as const;

export const LANDMARK_LABEL: Record<LandmarkKind, string> = {
  mall: "Shopping mall", stadium: "Stadium", arena: "Arena", theatre: "Performing arts center", plant: "Power plant",
  elementary: "Elementary school", middle: "Middle school", high: "High school", hospital: "Hospital",
  fire: "Fire station", watertower: "Water tower", cemetery: "Cemetery",
  supermarket: "Supermarket", retailpark: "Retail park", petrol: "Petrol station", castle: "Castle", civic: "Public building", ruins: "Roman ruins",
};

/** What American towns call some of them. */
const US_LANDMARK_LABEL: Partial<Record<LandmarkKind, string>> = { retailpark: "Shopping center", petrol: "Gas station" };

const ROOF_LABEL = { flat: "Flat", gable: "Pitched (gable)", hip: "Pitched (hip)", sawtooth: "Sawtooth", terrace: "Roof terrace", dome: "Dome" } as const;
const CELL = 50;

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const metres = (n: number) => `${n < 10 ? n.toFixed(1).replace(/\.0$/, "") : fmt(n)} m`;
const area = (m2: number) => (m2 >= 10_000 ? `${(m2 / 10_000).toFixed(1)} ha` : `${fmt(m2)} m²`);
const length = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${fmt(m)} m`);

/** The 2.5D ground as the inspector needs it. */
export interface InspectRelief {
  /** Where a ray from above first meets the ground. */
  hit(origin: readonly [number, number, number], dir: readonly [number, number, number]): readonly [number, number, number];
  /** Floor height of each building. */
  base: Float32Array;
}

export class Inspector {
  private bCells = new Map<string, number[]>();
  private eCells = new Map<string, number[]>();
  private maxTop = 0;

  constructor(private city: City) {
    city.buildings.forEach((b, k) => {
      const xs = b.outer.map((p) => p[0]), ys = b.outer.map((p) => p[1]);
      this.add(this.bCells, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), k);
      this.maxTop = Math.max(this.maxTop, hitTop(b));
    });
    city.roads.edges.forEach((e, k) => {
      const A = city.roads.nodes[e.a], B = city.roads.nodes[e.b];
      const pad = pavedM(e, !!city.params.euro) / 2 + 2;
      this.add(this.eCells, Math.min(A.x, B.x) - pad, Math.min(A.y, B.y) - pad, Math.max(A.x, B.x) + pad, Math.max(A.y, B.y) + pad, k);
    });
  }

  private add(m: Map<string, number[]>, x0: number, y0: number, x1: number, y1: number, k: number): void {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        const key = `${i},${j}`;
        let l = m.get(key);
        if (!l) m.set(key, (l = []));
        l.push(k);
      }
    }
  }

  private near(m: Map<string, number[]>, x: number, y: number): number[] {
    return m.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? [];
  }

  /** What the ray from `origin` along `dir` (world metres, z up) hits first, or null for empty
   * ground. With `relief` the ground has hills (where a ray meets it) and each building its own
   * floor height; without, everything stands at 0. */
  at(origin: [number, number, number], dir: [number, number, number], relief?: InspectRelief): InspectInfo | null {
    if (dir[2] >= 0) return null;
    const tGround = -origin[2] / dir[2];
    const g = relief ? relief.hit(origin, dir) : ([origin[0] + dir[0] * tGround, origin[1] + dir[1] * tGround, 0] as const);
    const ground: P2 = [g[0], g[1]];
    const b = this.buildingOnRay(ground, g[2], dir, relief?.base);
    if (b >= 0) {
      const info = this.building(b);
      if (relief) info.outline.z += relief.base[b];
      return info;
    }
    return this.groundAt(ground);
  }

  /** The first building along the ray, walking down from above the tallest roof, or -1. */
  private buildingOnRay(ground: P2, groundZ: number, dir: [number, number, number], base?: Float32Array): number {
    const bs = this.city.buildings;
    const floor = (k: number) => (base ? base[k] : 0);
    let maxTop = this.maxTop;
    if (base) { maxTop = 0; bs.forEach((b, k) => { maxTop = Math.max(maxTop, base[k] + hitTop(b)); }); }
    // Horizontal shift of the ray per metre of height, back towards the camera (0 looking straight down).
    const sx = dir[0] / dir[2], sy = dir[1] / dir[2];
    const steep = Math.hypot(sx, sy) < 1e-6;
    if (steep) {
      // From above, the tallest building under the point.
      let best = -1;
      for (const k of this.near(this.bCells, ground[0], ground[1])) {
        if (pointInRing(ground, bs[k].outer) && (best < 0 || floor(k) + top(bs[k]) > floor(best) + top(bs[best]))) best = k;
      }
      return best;
    }
    const step = Math.max(0.5, Math.min(2, 1 / Math.hypot(sx, sy)));
    for (let z = maxTop + 1; z >= groundZ; z -= step) {
      const p: P2 = [ground[0] + sx * (z - groundZ), ground[1] + sy * (z - groundZ)];
      for (const k of this.near(this.bCells, p[0], p[1])) {
        const b = bs[k];
        const up = z - floor(k);
        if (up <= hitTop(b) && up >= (b.baseM ?? 0) && pointInRing(p, b.outer)) return k;
      }
    }
    return -1;
  }

  private groundAt(p: P2): InspectInfo | null {
    const c = this.city;
    // Streets: within the pavement (plus a metre).
    let bestE = -1, bestD = Infinity;
    for (const k of this.near(this.eCells, p[0], p[1])) {
      const e = c.roads.edges[k], A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
      const d = distToSegment(p, [A.x, A.y], [B.x, B.y]);
      if (d <= pavedM(e, !!c.params.euro) / 2 + 1 && d < bestD) { bestD = d; bestE = k; }
    }
    for (const st of c.trams?.stops ?? []) {
      const ux = Math.cos(st.angle), uy = Math.sin(st.angle);
      const along = (p[0] - st.x) * ux + (p[1] - st.y) * uy, across = (p[0] - st.x) * -uy + (p[1] - st.y) * ux;
      if (Math.abs(along) > 15 || Math.abs(across) > st.offsetM + 2.6) continue;
      const w = st.offsetM + 2.6;
      const ring = [[-15, -w], [15, -w], [15, w], [-15, w]].map(([a, b]): P2 => [st.x + ux * a - uy * b, st.y + uy * a + ux * b]);
      return { kind: "landmark", title: st.name, subtitle: "Tram stop", rows: [[st.routes.length > 1 ? "Lines" : "Line", st.routes.map((n) => { const r = c.trams!.routes.find((q) => q.number === n); return r ? `${n} (${r.name})` : String(n); }).join(", ")]], outline: { ring, z: 0.9 } };
    }
    for (const t of c.seafront?.terraces ?? []) {
      if (pointInRing(p, t.ring)) return { kind: "landmark", title: t.name ?? "Restaurant", subtitle: "Restaurant terrace", rows: [["Tables", String(t.parasols.length)]], outline: { ring: t.ring, z: 0.6 } };
    }
    for (const sq of c.squares ?? []) {
      if (!pointInRing(p, sq.ring)) continue;
      const rows: [string, string][] = [["Area", area(Math.abs(ringArea(sq.ring)))]];
      if (sq.fountain) rows.push(["Fountain", "Yes"]);
      if (sq.parasols.length) rows.push(["Cafe tables", String(sq.parasols.length)]);
      if (sq.stalls.length) rows.push(["Market stalls", String(sq.stalls.length)]);
      return { kind: "landmark", title: sq.name ?? (sq.kind === "market" ? "Market Square" : SQUARE_NOTE[sq.kind]), subtitle: SQUARE_NOTE[sq.kind], rows, outline: { ring: sq.ring, z: 0.6 } };
    }
    for (const r of c.roundabouts ?? []) {
      if (Math.hypot(r.x - p[0], r.y - p[1]) > r.r) continue;
      const ring = Array.from({ length: 32 }, (_, k): P2 => [r.x + r.r * Math.cos((k / 16) * Math.PI), r.y + r.r * Math.sin((k / 16) * Math.PI)]);
      return { kind: "street", title: "Roundabout", rows: [["Diameter", metres(2 * r.r)], ["Arms", String(c.roads.edges.filter((e) => e.a === r.node || e.b === r.node).length)]], outline: { ring, z: 0.62 } };
    }
    // Bus stops: the pair of kerbside stops either side of the street.
    for (const st of c.buses?.stops ?? []) {
      if (Math.abs(st.x - p[0]) > 30 || Math.abs(st.y - p[1]) > 30) continue;
      const ux = Math.cos(st.angle), uy = Math.sin(st.angle);
      const along = (p[0] - st.x) * ux + (p[1] - st.y) * uy, across = Math.abs((p[0] - st.x) * -uy + (p[1] - st.y) * ux);
      if (Math.abs(along) > 4.5 || across < st.offsetM - 1 || across > st.offsetM + 4.5) continue;
      const routes = st.routes.map((n) => { const r = c.buses.routes.find((q) => q.number === n); return r ? `${n} (${r.name})` : String(n); });
      const ring: Ring = [[-4.5, st.offsetM - 1], [4.5, st.offsetM - 1], [4.5, st.offsetM + 4.5], [-4.5, st.offsetM + 4.5]].map(([a, b]) => {
        const side = (p[0] - st.x) * -uy + (p[1] - st.y) * ux > 0 ? 1 : -1;
        return [st.x + ux * a - uy * b * side, st.y + uy * a + ux * b * side] as P2;
      });
      return { kind: "landmark", title: st.name, subtitle: "Bus stop", rows: [[st.routes.length > 1 ? "Routes" : "Route", routes.join(", ")], ["Shelter", st.shelter ? "Yes" : "No, sign only"]], outline: { ring, z: 0.9 } };
    }
    if (bestE >= 0) return this.street(bestE);
    for (const l of c.landmarks ?? []) if (pointInRing(p, l.site)) return this.landmark(l.parcel);
    const g = c.golf;
    if (g && pointInRing(p, g.site)) return this.golf();
    if (c.campus && pointInRing(p, c.campus.site)) return this.campus();
    const t = c.transport;
    if (t.airport && pointInRing(p, t.airport.site)) {
      const a = t.airport;
      return {
        kind: "landmark", title: this.placeIn(a.site) ?? "Airport", subtitle: a.grass ? "Grass airfield" : c.params.euro && a.lengthM < 2000 ? "Airfield" : "Regional airport",
        rows: [["Runway", `${metres(a.lengthM)} × ${metres(a.widthM)}`], ["Site", area(Math.abs(ringArea(a.site)))]],
        outline: { ring: a.site, z: 0.6 },
      };
    }
    if (t.port && pointInRing(p, t.port.site)) {
      const h = t.port.harbour, kind = h ? "Harbour" : "Port";
      return { kind: "landmark", title: this.placeIn(t.port.site) ?? kind, subtitle: kind, rows: [["Site", area(Math.abs(ringArea(t.port.site)))], ...(h ? ([["Boats", String(h.boats.length)], ...(h.ferry ? [["Ferry", metres(h.ferry.lengthM)]] : [])] as [string, string][]) : [])], outline: { ring: t.port.site, z: 0.6 } };
    }
    const wf = c.waterfront, wn = c.names.waterfront;
    if (wf?.marina) {
      const m = wf.marina;
      const hull = convexHull([...m.docks, ...m.breakwater].flat());
      if (pointInRing(p, hull)) {
        const rows: [string, string][] = [["Berths", String(m.berths)], ["Boats moored", `${m.boats.length} (${m.boats.filter((b) => b.sail).length} sailing)`]];
        return { kind: "landmark", title: wn?.marina ?? "Marina", subtitle: wn?.marina ? "Marina" : undefined, rows, outline: { ring: hull, z: 0.6 } };
      }
    }
    for (const [i, pr] of (wf?.promenades ?? []).entries()) {
      if (!pointInRing(p, pr.ring)) continue;
      const name = wn?.promenades[i];
      const len = pr.shore.slice(1).reduce((a, q, k) => a + Math.hypot(q[0] - pr.shore[k][0], q[1] - pr.shore[k][1]), 0);
      return { kind: "park", title: name ?? "Promenade", subtitle: name ? "Waterfront promenade" : undefined, rows: [["Along the water", length(len)], ["Area", area(pr.areaM2)]], outline: { ring: pr.ring, z: 0.6 } };
    }
    for (const [i, b] of (wf?.beaches ?? []).entries()) {
      if (!pointInRing(p, b.ring) || b.holes.some((h) => pointInRing(p, h))) continue;
      const name = wn?.beaches[i];
      return { kind: "park", title: name ?? "Beach", subtitle: name ? "Beach" : undefined, rows: [["Shoreline", length(b.lengthM)], ["Sand", area(b.areaM2)], ...umbrellas(c, b.ring)], outline: { ring: b.ring, z: 0.6 } };
    }
    for (const r of wf?.rocks ?? []) {
      if (!pointInRing(p, r.ring) || r.holes.some((h) => pointInRing(p, h))) continue;
      return { kind: "park", title: "Rocky shore", rows: [["Shoreline", length(r.lengthM)], ["Area", area(r.areaM2)]], outline: { ring: r.ring, z: 0.6 } };
    }
    // Parks: a park lot, named after the label nearest to it.
    for (const lot of c.parcels) {
      if (lot.zone !== ZONE.park || !pointInRing(p, lot.outer)) continue;
      const name = this.placeIn(lot.outer, "park");
      const pk = c.parks, mine = (r: Ring) => pointInRing(ringCentroid(r), lot.outer);
      const rows: [string, string][] = [["Area", area(lot.areaM2)]];
      const xs = lot.outer.map((v) => v[0]), ys = lot.outer.map((v) => v[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const trees = c.trees.filter((t) => t.x >= x0 && t.x <= x1 && t.y >= y0 && t.y <= y1 && pointInRing([t.x, t.y], lot.outer));
      if (trees.length) {
        const count = new Map<string, number>();
        for (const t of trees) if (t.species) count.set(t.species, (count.get(t.species) ?? 0) + 1);
        const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k.replace("-", " "));
        rows.push(["Trees", `${fmt(trees.length)}${top.length ? ` (mostly ${top.join(", ")})` : ""}`]);
      }
      const paths = pk.paths.filter((l) => pointInRing(l[l.length >> 1], lot.outer));
      if (paths.length) rows.push(["Footpaths", length(paths.reduce((s, l) => s + l.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - l[i][0], q[1] - l[i][1]), 0), 0))]);
      const beds = (pk.beds ?? []).filter((b) => mine(b.ring)).length;
      if (beds) rows.push(["Flower beds", String(beds)]);
      if ((pk.playgrounds ?? []).some((g) => mine(g.ring))) rows.push(["Playground", "Yes"]);
      if (pk.ponds.some(mine)) rows.push(["Pond", "Yes"]);
      return { kind: "park", title: name ?? "Park", subtitle: name ? "Park" : undefined, rows, outline: { ring: lot.outer, z: 0.6 } };
    }
    for (const f of c.fields ?? []) {
      if (!pointInRing(p, f.rings[0]) || f.rings.slice(1).some((h) => pointInRing(p, h))) continue;
      const wooded = (c.forest?.patches ?? []).some((w) => pointInRing(p, w.rings[0]) && !w.rings.slice(1).some((h) => pointInRing(p, h)));
      if (wooded) break;
      return { kind: "park", title: (!c.params.euro && AMERICAN_CROP[f.crop]) || CROP_LABEL[f.crop], rows: [["Area", area(f.areaM2)]], outline: { ring: f.rings[0], holes: f.rings.slice(1), z: 0.6 } };
    }
    // Woods: the open country between and round everything else.
    const woods = c.forest;
    for (const w of woods?.patches ?? []) {
      if (!pointInRing(p, w.rings[0]) || w.rings.slice(1).some((h) => pointInRing(p, h))) continue;
      const trees = Math.round((woods.trees.x.length * w.areaM2) / woods.areaM2);
      return { kind: "park", title: "Forest", rows: [["Area", area(w.areaM2)], ["Trees", `About ${fmt(Number(trees.toPrecision(2)))}`]], outline: { ring: w.rings[0], holes: w.rings.slice(1), z: 0.6 } };
    }
    return null;
  }

  /** The name of the place label inside a ring (the nearest to its middle). */
  private placeIn(ring: Ring, kind: "landmark" | "park" = "landmark"): string | null {
    const c = ringCentroid(ring);
    let best: string | null = null, bd = Infinity;
    for (const q of this.city.names?.places ?? []) {
      if (q.kind !== kind || !pointInRing([q.x, q.y], ring)) continue;
      const d = Math.hypot(q.x - c[0], q.y - c[1]);
      if (d < bd) { bd = d; best = q.name; }
    }
    return best;
  }

  private building(k: number): InspectInfo {
    const c = this.city, b = c.buildings[k];
    const label = b.kind === "restaurant" && b.parcel < 0 ? "Beach bar" : isResort(b) && b.zone !== ZONE.mixed ? "Resort hotel" : b.kind === "station" && c.params.euro ? "Railway station" : b.use ?? BUILDING_LABEL[b.kind];
    // A landmark's building carries the landmark's name.
    const owner = b.parcel >= 0 ? (c.landmarks ?? []).find((l) => l.parcel === b.parcel) : undefined;
    let name: string | null = b.name ?? (owner ? this.placeIn(owner.site) : null);
    if (!name && c.golf && b.kind === "clubhouse") name = this.placeIn(c.golf.site);
    if (!name && c.campus && (b.kind === "college" || b.kind === "dorm") && pointInRing(ringCentroid(b.outer), c.campus.site)) name = this.placeIn(c.campus.site);
    if (!name && b.kind === "church") name = this.placeIn(grow(b.outer, 8));
    const rows: [string, string][] = [];
    if (name) rows.push(["Type", label]);
    const stories = b.kind === "watertower" || b.kind === "chimney" ? null : b.floors;
    if (b.venue?.name) rows.push([b.venue.kind === "cafe" ? "Cafe" : "Restaurant", `${b.venue.name}, ground floor`]);
    if (stories) rows.push(["Floors", String(stories)]);
    rows.push(["Height", metres(top(b))]);
    rows.push(["Footprint", `${fmt(b.footprintM2)} m²`]);
    if (stories && stories > 1) rows.push(["Floor area", `${fmt(b.footprintM2 * stories)} m²`]);
    if (HOMES.has(b.kind) && b.residents >= 0.5) rows.push(["Residents", `about ${fmt(b.residents)}`]);
    if (b.kind === "hotel") rows.push(["Rooms", `about ${fmt(Math.max(6, (b.footprintM2 * b.floors) / 42))}`]);
    const perJob = M2_PER_JOB[b.kind];
    if (perJob && stories) rows.push(["Jobs", `about ${fmt(Math.max(1, (b.footprintM2 * stories) / perJob))}`]);
    if (b.kind !== "watertower" && b.kind !== "chimney") rows.push(["Roof", ROOF_LABEL[b.roof]]);
    const street = this.streetNear(ringCentroid(b.outer), 80);
    if (street) rows.push(["Street", street]);
    const zone = b.parcel >= 0 ? c.parcels[b.parcel]?.zone : b.zone;
    const [hx, hy] = ringCentroid(b.outer), at = b.kind === "hotel" || b.zone === ZONE.resHigh ? shoreAt(c.density.resort, hx, hy) : SHORE.none, hotels = at === SHORE.hotels || at === SHORE.front;
    if (zone !== undefined && ZONE_LABELS[zone as ZoneId]) rows.push(["District", hotels ? "Hotels" : zoneLabel(zone as ZoneId, !!c.params.euro)]);
    return { kind: "building", title: name ?? label, subtitle: name ? label : undefined, rows, outline: { ring: b.outer, z: top(b) + 0.3 } };
  }

  private street(k: number): InspectInfo {
    const c = this.city, e = c.roads.edges[k], A = c.roads.nodes[e.a], B = c.roads.nodes[e.b];
    const spec = specsOf(c.roads)[e.cls];
    const mid: P2 = [(A.x + B.x) / 2, (A.y + B.y) / 2];
    const named = this.namedStreetAt(mid, e.cls);
    const rows: [string, string][] = [];
    const euro = !!c.params.euro;
    const type = euro ? EURO_STREET[e.cls] ?? spec.label : e.variant === "collector" ? "Collector street" : spec.label;
    rows.push(["Type", type]);
    if (euro) {
      const layout = e.variant ? VARIANT_NOTE[e.variant] : null;
      if (layout) rows.push(["Layout", layout]);
      if (e.variant !== "ped") rows.push(["Speed limit", `${e.cls === "highway" ? 130 : e.cls === "ramp" ? 60 : e.cls === "arterial" ? 50 : e.cls === "local" ? 30 : 20} km/h`]);
      const trams = (c.trams?.routes ?? []).filter((r) => r.path.some((q, i) => i > 0 && [[A, B], [B, A]].some(([s, t]) => r.path[i - 1][0] === s.x && r.path[i - 1][1] === s.y && q[0] === t.x && q[1] === t.y)));
      if (trams.length) rows.push(["Tram lines", trams.map((r) => r.number).join(", ")]);
    }
    rows.push(["Rank", `${ROAD_RANK.indexOf(e.cls) + 1} of ${ROAD_RANK.length} (${RANK_NOTE[e.cls]})`]);
    if (!euro) rows.push(["Lanes", e.variant === "three" ? "3 (one is a turn lane)" : String(e.variant === "two" ? 2 : spec.lanes)]);
    rows.push(["Pavement", metres(pavedM(e, euro))]);
    rows.push(["Right-of-way", metres(rowOf(c.roads, e))]);
    if (named) rows.push(["Length", length(named.lengthM)]);
    if (named?.shield) rows.push(["Route", named.shield.kind === "motorway" ? `Motorway ${named.shield.ref}` : `${named.shield.kind === "interstate" ? "Interstate" : "US"} ${named.shield.ref}`]);
    if (e.bridge) rows.push(["Bridge", "Yes"]);
    const on = (q: P2, n: { x: number; y: number }) => q[0] === n.x && q[1] === n.y;
    const buses = (c.buses?.routes ?? []).filter((r) => r.path.some((q, i) => i > 0 && ((on(r.path[i - 1], A) && on(q, B)) || (on(r.path[i - 1], B) && on(q, A)))));
    if (buses.length) rows.push(["Bus routes", buses.map((r) => r.number).join(", ")]);
    if (e.cls === "ramp") {
      let best: number | null = null, bd = 600;
      for (const x of c.names?.exits ?? []) {
        const d = Math.hypot(x.x - mid[0], x.y - mid[1]);
        if (d < bd) { bd = d; best = x.exit; }
      }
      if (best !== null) rows.push(["Exit", String(best)]);
    }
    return {
      kind: "street", title: named?.name ?? type, subtitle: named ? type : undefined, rows,
      outline: { path: named?.path ?? [[A.x, A.y], [B.x, B.y]], z: 0.62 },
    };
  }

  private namedStreetAt(p: P2, cls: RoadClass) {
    let best = null, bd = 3;
    for (const s of this.city.names?.streets ?? []) {
      if (s.cls !== cls) continue;
      for (let i = 0; i + 1 < s.path.length; i++) {
        const d = distToSegment(p, s.path[i], s.path[i + 1]);
        if (d < bd) { bd = d; best = s; }
      }
    }
    return best;
  }

  /** Name of the nearest local street or arterial within `reach` metres. */
  private streetNear(p: P2, reach: number): string | null {
    let best: string | null = null, bd = reach;
    for (const s of this.city.names?.streets ?? []) {
      if (s.cls !== "local" && s.cls !== "arterial" && s.cls !== "lane") continue;
      for (let i = 0; i + 1 < s.path.length; i++) {
        const a = s.path[i], b = s.path[i + 1];
        if (Math.min(a[0], b[0]) > p[0] + reach || Math.max(a[0], b[0]) < p[0] - reach || Math.min(a[1], b[1]) > p[1] + reach || Math.max(a[1], b[1]) < p[1] - reach) continue;
        const d = distToSegment(p, a, b);
        if (d < bd) { bd = d; best = s.name; }
      }
    }
    return best;
  }

  private landmark(parcel: number): InspectInfo {
    const c = this.city;
    const l = (c.landmarks ?? []).find((q) => q.parcel === parcel)!;
    const label = (c.params.euro ? undefined : US_LANDMARK_LABEL[l.kind]) ?? LANDMARK_LABEL[l.kind];
    const name = this.placeIn(l.site);
    const parts = c.buildings.filter((b) => b.parcel === parcel);
    const rows: [string, string][] = [];
    if (name) rows.push(["Type", label]);
    rows.push(["Site", area(Math.abs(ringArea(l.site)))]);
    if (parts.length) rows.push(["Buildings", String(parts.length)]);
    const tallest = parts.reduce((m, b) => Math.max(m, top(b)), 0);
    if (tallest) rows.push(["Tallest", metres(tallest)]);
    const fields = l.ground.filter((g) => ["field", "pitch", "diamond", "track", "courts"].includes(g.kind)).length;
    if (fields) rows.push(["Sports grounds", String(fields)]);
    if (l.kind === "cemetery") {
      rows.push(["Burial sections", String(l.ground.filter((g) => g.kind === "graves").length)]);
      const drive = (l.paths ?? []).reduce((s, d) => s + d.path.slice(1).reduce((t, q, i) => t + Math.hypot(q[0] - d.path[i][0], q[1] - d.path[i][1]), 0), 0);
      rows.push(["Drives", length(drive)]);
    }
    if (l.parking.length) rows.push(["Car parks", area(l.parking.reduce((s, r) => s + Math.abs(ringArea(r)), 0))]);
    const street = this.streetNear(ringCentroid(l.site), 250);
    if (street) rows.push(["Street", street]);
    return { kind: "landmark", title: name ?? label, subtitle: name ? label : undefined, rows, outline: { ring: l.site, z: 0.62 } };
  }

  private golf(): InspectInfo {
    const g = this.city.golf!;
    const name = this.placeIn(g.site);
    const par = g.holes.reduce((s, h) => s + h.par, 0), len = g.holes.reduce((s, h) => s + h.lengthM, 0);
    const n = (k: string) => g.ground.filter((q) => q.kind === k).length;
    const rows: [string, string][] = [
      ["Type", `${g.holes.length}-hole golf course`],
      ["Par", String(par)],
      ["Length", `${fmt(len)} m (${fmt(len / 0.9144)} yd)`],
      ["Par 3 / 4 / 5", [3, 4, 5].map((p) => g.holes.filter((h) => h.par === p).length).join(" / ")],
      ["Bunkers", String(n("bunker"))],
      ["Ponds", String(n("water"))],
      ["Driving range", n("range") ? "Yes" : "No"],
      ["Site", area(Math.abs(ringArea(g.site)))],
    ];
    return { kind: "landmark", title: name ?? "Golf course", subtitle: name ? "Golf course" : undefined, rows, outline: { ring: g.site, z: 0.62 } };
  }

  private campus(): InspectInfo {
    const cp = this.city.campus!;
    const name = this.placeIn(cp.site);
    const rows: [string, string][] = [
      ["Type", "University campus"],
      ["Site", area(Math.abs(ringArea(cp.site)))],
      ["Buildings", String(cp.buildings.length)],
      ["Residence hall beds", fmt(cp.beds)],
    ];
    return { kind: "landmark", title: name ?? "University campus", subtitle: name ? "University campus" : undefined, rows, outline: { ring: cp.site, z: 0.62 } };
  }
}

/** Road classes from the top of the hierarchy down (see the road hierarchy overlay). */
export const ROAD_RANK: RoadClass[] = ["highway", "ramp", "arterial", "local", "lane"];
const RANK_NOTE: Record<RoadClass, string> = {
  highway: "through traffic, no frontage", ramp: "joins highway and arterials", arterial: "carries traffic across town",
  local: "access to homes and shops", lane: "old-town lane, access only",
};

/** Height of the walls' top, m (stacked parts start at baseM and reach heightM). */
function top(b: Building): number {
  return b.heightM;
}

/** Top for hit testing: a pitched roof rises a little above the walls. */
function hitTop(b: Building): number {
  return b.heightM + (b.roof === "flat" || b.roof === "terrace" ? 0 : 2);
}

function grow(r: Ring, m: number): Ring {
  const c = ringCentroid(r);
  return r.map((p) => {
    const dx = p[0] - c[0], dy = p[1] - c[1], d = Math.hypot(dx, dy) || 1;
    return [p[0] + (dx / d) * m, p[1] + (dy / d) * m] as P2;
  });
}
