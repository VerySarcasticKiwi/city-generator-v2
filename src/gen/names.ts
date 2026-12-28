/** Place names in the style of a North American town: the city, its highways, arterials and
 * local streets, neighbourhoods, parks, water and landmarks. Pure and seeded, run after
 * everything else is built so names can follow what is there (a numbered grid, a street along
 * the tracks, a neighbourhood on the hill). */

import type { Interchange } from "./roads/interchanges";
import type { Rng } from "./rng";
import type { City } from "./types";
import type { RoadClass } from "./roads/classes";
import type { RoadGraph } from "./roads/graph";
import { extractFaces } from "./roads/faces";
import { cellIndex, heightAt } from "./roads/field";
import { pointInRing } from "./buildings";
import { WATER } from "./terrain";
import { ZONE } from "./zoning";
import type { P2, Ring } from "./geom";
import { ringCentroid } from "./geom";
import { M } from "./dmath";

export interface NamedStreet {
  name: string;
  cls: RoadClass;
  /** Text for a route shield (highways only), e.g. "25". */
  shield?: { kind: "interstate" | "us" | "motorway"; ref: string };
  /** Centreline through the chain of road edges, world metres. */
  path: P2[];
  lengthM: number;
}

export type PlaceKind = "district" | "downtown" | "park" | "water" | "landmark"
  /** Hotels and restaurants of a Mediterranean seafront. */
  | "venue";

export interface PlaceLabel {
  name: string;
  kind: PlaceKind;
  x: number;
  y: number;
  /** Rough size of what is named, m: labels hide when it is too small on screen. */
  sizeM: number;
}

export interface WaterLine {
  name: string;
  path: P2[];
}

export interface CityNames {
  city: string;
  streets: NamedStreet[];
  places: PlaceLabel[];
  /** Rivers, labelled along their course. */
  waterLines: WaterLine[];
  /** Exit-number tabs where off-ramps leave a highway. */
  exits?: { exit: number; x: number; y: number }[];
  /** Names of the promenades and beaches (in the order of city.waterfront) and the marina. */
  waterfront?: WaterfrontNames;
}

export interface WaterfrontNames {
  promenades: string[];
  beaches: string[];
  marina?: string;
}

/* ---------------- Name pools ---------------- */

const TREES = ["Oak", "Maple", "Elm", "Cedar", "Pine", "Birch", "Walnut", "Cherry", "Willow", "Aspen", "Spruce", "Hickory", "Magnolia", "Juniper", "Sycamore", "Poplar", "Laurel", "Chestnut", "Cottonwood", "Dogwood", "Hawthorn", "Linden", "Alder", "Locust", "Redwood", "Cypress", "Hemlock", "Larch", "Mulberry", "Pecan", "Beech", "Ash", "Holly", "Tamarack", "Catalpa", "Boxelder"];
/** What else American streets and towns are called. */
const MORE_TREES = ["Sassafras", "Buckeye", "Tupelo", "Sumac", "Persimmon", "Hackberry", "Basswood", "Sweetgum", "Tulip", "Crabapple", "Redbud", "Cherrywood", "Oakwood", "Pinewood", "Elmwood", "Maplewood", "Cedarwood", "Beechwood", "Briarwood", "Applewood", "Driftwood", "Rosewood", "Wisteria", "Lilac", "Azalea", "Primrose", "Honeysuckle", "Heather", "Ivy", "Jasmine"];
const MORE_SURNAMES = ["Allen", "Anderson", "Armstrong", "Bailey", "Barnes", "Bell", "Boone", "Brewster", "Brooks", "Bryant", "Burke", "Burnett", "Calhoun", "Cameron", "Campbell", "Carlson", "Clark", "Clinton", "Cole", "Cooper", "Custer", "Davis", "Decatur", "Douglas", "Duncan", "Dunn", "Edwards", "Elliott", "Evans", "Ferguson", "Fisher", "Garner", "Greene", "Griffin", "Hansen", "Hardin", "Harper", "Hayes", "Henderson", "Henry", "Hill", "Hoffman", "Houston", "Howard", "Jensen", "Kelley", "Kirkland", "Knox", "Lafayette", "Larson", "Lewis", "Livingston", "Lloyd", "Madden", "McDonald", "Meyer", "Mitchell", "Morris", "Olson", "Owens", "Patterson", "Payne", "Perry", "Peterson", "Phillips", "Reynolds", "Richmond", "Robinson", "Rogers", "Schultz", "Scott", "Simpson", "Stevens", "Stewart", "Sullivan", "Swanson", "Tate", "Thomas", "Thompson", "Wagner", "Wallace", "Watson", "Weaver", "Wells", "Winslow", "Woodruff", "Wright"];
const MORE_CHURCHES = ["Second Baptist Church", "Mount Zion Missionary Baptist Church", "New Hope Baptist Church", "Bethany Baptist Church", "Emmanuel Baptist Church", "Zion Lutheran Church", "Our Savior's Lutheran Church", "St. Mark's Lutheran Church",
  "Redeemer Lutheran Church", "Wesley United Methodist Church", "Asbury United Methodist Church", "Trinity United Methodist Church", "Bethel AME Church", "Westminster Presbyterian Church", "Covenant Presbyterian Church", "St. Andrew's Episcopal Church",
  "Christ Episcopal Church", "Church of the Good Shepherd", "Sacred Heart Catholic Church", "Holy Family Catholic Church", "St. Patrick's Church", "Immaculate Conception Church", "St. Anthony of Padua", "Church of the Nazarene", "First Church of God", "Church of Christ",
  "First Assembly of God", "Faith Community Church", "Cornerstone Church", "Living Water Fellowship", "New Life Church", "Harvest Bible Chapel", "Grace Bible Church", "Seventh-day Adventist Church", "Unitarian Universalist Church", "United Church of Christ",
  "First Christian Church", "Evangelical Free Church", "Christian Science Church", "Kingdom Hall", "Greek Orthodox Church of the Annunciation", "Friends Meeting House", "Mennonite Church", "Iglesia Vida Nueva"];
/** Built-up ground with less between its low and high places is flat, and with more it has mountains near, m. */
const FLAT_M = 22, MOUNTAINS_M = 70;
const HILLY = /\b(Hills?|Heights|Ridge|Valley|Hollow|Glen|Canyon|Mesa|Bluff|Summit|Vista|Highland|Crest|Hillcrest|Hillside|Hilltop|Skyline|Overlook|Foothill|Mount|Mountain|Seacliff|Falls)\b/;
const MOUNTAINOUS = /\b(Canyon|Mesa|Foothill|Mountain|Skyline)\b/;
/** "Lake Creek", "Spring Brook River" and the like. */
const TWO_WATERS = /\b(Lakes?|Creek|Brook|Springs?|River|Bay)\b.*\b(Lake|Creek|Brook|River|Bay|Sound|Springs)$|^Lake (Creek|Brook|Springs?|Canyon|Prairie|Hollow|Valley)$/;
const TWICE = /\b(\w{3,})\b.*\b\1\b|(Meadow|Field) (Meadow|Field)|(Grove|Wood|Timber) (Grove|Wood)|(Valley|Glen|Hollow|Canyon) (Valley|Glen|Hollow)|(Ridge|Summit|Bluff|Mesa|Hill) (Ridge|Crest|Hill)/;
/** Alphabetical, as many towns name a run of parallel streets. */
const TREES_ABC = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Grove", "Hawthorn", "Ironwood", "Juniper", "Kingswood", "Linden", "Maple", "Nutwood", "Oak", "Pine", "Quince", "Redwood", "Spruce", "Tamarack", "Umber", "Vine", "Walnut", "Yew"];
/** Presidents in order: a classic run of parallel streets. */
const PRESIDENTS = ["Washington", "Adams", "Jefferson", "Madison", "Monroe", "Jackson", "Van Buren", "Harrison", "Tyler", "Polk", "Taylor", "Fillmore", "Pierce", "Buchanan", "Lincoln", "Johnson", "Grant", "Hayes", "Garfield", "Arthur", "Cleveland", "McKinley", "Roosevelt", "Taft", "Wilson", "Harding", "Coolidge", "Hoover", "Truman"];
const SURNAMES = ["Franklin", "Hamilton", "Clay", "Webster", "Marshall", "Hancock", "Sherman", "Morgan", "Porter", "Spencer", "Bennett", "Carter", "Dawson", "Ellis", "Foster", "Gibson", "Hayden", "Irving", "Kendall", "Logan", "Mason", "Nelson", "Parker", "Quincy", "Reed", "Sutton", "Tucker", "Warren", "Wheeler", "York", "Baker", "Bishop", "Bradley", "Collins", "Crawford", "Dalton", "Fletcher", "Graham", "Hudson", "Hunter", "Keller", "Lawrence", "Miller", "Murray", "Norris", "Palmer", "Preston", "Russell", "Shelby", "Stanton", "Turner", "Walker", "Weston", "Abbott", "Barlow", "Chandler", "Draper", "Emerson", "Fairbanks", "Garrison", "Holloway", "Ingram", "Jennings", "Kimball", "Lowell", "Mercer", "Nash", "Oakley", "Pratt", "Ramsey", "Sawyer", "Thornton", "Upton", "Vaughn", "Whitman"];
const NATURE = ["Meadow", "Ridge", "Valley", "Creek", "Brook", "Spring", "Glen", "Hollow", "Grove", "Prairie", "Canyon", "Mesa", "Bluff", "Summit", "Vista", "Sunset", "Sunrise", "Highland", "Fox", "Deer", "Elk", "Hawk", "Eagle", "Quail", "Heron", "Bear", "Lark", "Robin", "Sparrow", "Wren", "Cardinal", "Bluebird", "Stone", "Clover", "Fern", "Thistle", "Sage", "Briar", "Timber", "Falcon"];
const TAILS = ["Ridge", "Hollow", "Creek", "Run", "Meadow", "Glen", "Point", "View", "Crest", "Hill", "Brook", "Bend", "Trail", "Grove", "Haven", "Field", "Wood", "Springs"];
const INDUSTRY = ["Industrial", "Commerce", "Enterprise", "Technology", "Distribution", "Freight", "Foundry", "Warehouse", "Trade", "Venture", "Progress", "Innovation", "Logistics", "Production", "Granary", "Quarry", "Ironworks", "Lumber", "Mill", "Depot", "Factory", "Kiln", "Forge", "Cannery"];
const ARTERIALS = ["Broadway", "Central Ave", "Grand Ave", "Park Ave", "College Ave", "University Blvd", "Mountain View Rd", "Foothill Blvd", "Canyon Blvd", "Valley Pkwy", "Hillside Ave", "Mill St", "Market St", "Church St", "Union St", "State St", "Commerce Blvd", "Pioneer Pkwy", "Frontier Blvd", "Sunset Blvd", "Highland Ave", "Prospect Ave", "Summit Ave", "Arapaho Ave", "Ridge Rd", "Garden Ave", "Fairview Ave", "Kingsley Blvd", "Orchard Ave", "Meridian Ave", "Western Ave", "Eastern Pkwy", "Northgate Blvd", "Southgate Ave", "Lakewood Blvd", "Greenway Pkwy"];
const ARTERIAL_SUFFIX = ["Ave", "Blvd", "Rd", "St", "Pkwy"];

/** Old-town lanes: the trades, the church and the crown, as in the colonial cores of Boston,
 * Quebec City or Charleston. Main lanes (from the square to the gates) take the first list. */
const OLD_MAIN = ["King St", "Queen St", "Church St", "High St", "Bridge St", "Water St", "Gate St", "Castle St", "Prince St", "Duke St", "Market St", "Abbey St", "Chapel St", "Hanover St", "George St", "Charlotte St", "Saint John St", "Saint Anne St", "Saint Louis St", "Saint Paul St", "Saint Peter St", "Tower St", "Cross St", "Mint St"];
const OLD_TRADES = ["Baker", "Tanner", "Cooper", "Fish", "Salt", "Weaver", "Smith", "Cloth", "Hay", "Bell", "Well", "Candle", "Butcher", "Brewer", "Potter", "Mason", "Chandler", "Glover", "Saddler", "Draper", "Mill", "Pump", "Corn", "Wool", "Silver", "Lantern", "Rope", "Sugar", "Tallow", "Dyer", "Barrel", "Oven", "Fountain", "Cloister", "Pilgrim", "Garden", "Orchard", "Vine", "Friars", "Nuns"];

const CITY_A = ["Cedar", "Pine", "Silver", "Eagle", "Bear", "Elk", "Fox", "Maple", "Spring", "Clear", "Red", "Stone", "Granite", "Willow", "Oak", "Mill", "Sun", "Grand", "Bright", "Cold", "Deer", "Iron", "Copper", "Sandy", "Rock", "Ash", "Hawk", "Lone", "Twin", "Crystal"];
const CITY_B = [" Falls", " Springs", " Creek", " Ridge", "ville", "ton", "field", "dale", "wood", " Valley", " Grove", " Point", " Hill", "brook", " Bluff", "burg"];

/** Straight streets within this distance of downtown on the dominant grid are numbered or named
 * in a run; farther out streets get ordinary names. */
const GRID_CORE_M = 2000;

/* ---------------- Helpers ---------------- */

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${s}`;
}

class Namer {
  used = new Set<string>();
  readonly trees: readonly string[];
  readonly surnames: readonly string[];
  /** `reliefM` of an American town's ground: no Hillcrest on the plain, no Canyon without mountains. */
  constructor(private rng: Rng, private reliefM?: number) {
    this.trees = reliefM === undefined ? TREES : [...TREES, ...MORE_TREES];
    this.surnames = reliefM === undefined ? SURNAMES : [...SURNAMES, ...MORE_SURNAMES];
  }
  /** Whether an American name suits the place and says nothing twice. */
  private fits(name: string): boolean {
    const m = this.reliefM;
    return m === undefined || !((m < FLAT_M && HILLY.test(name)) || (m < MOUNTAINS_M && MOUNTAINOUS.test(name)) || TWO_WATERS.test(name) || TWICE.test(name));
  }
  /** First unused name from `make`, tried a few times; null if every try was taken. */
  take(make: () => string, tries = 12): string | null {
    for (let k = 0; k < tries; k++) {
      const n = make();
      if (!this.used.has(n) && this.fits(n)) { this.used.add(n); return n; }
    }
    return null;
  }
  pick<T>(xs: readonly T[]): T {
    if (this.reliefM === undefined || typeof xs[0] !== "string") return this.rng.pick(xs);
    const good = xs.filter((x) => this.fits(x as string));
    return this.rng.pick(good.length ? good : xs);
  }
  chance(p: number): boolean { return this.rng.next() < p; }
}

interface Chain {
  cls: RoadClass;
  nodes: number[];
  path: P2[];
  lengthM: number;
  loop: boolean;
  /** Either end is a dead end (degree 1). */
  deadEnd: boolean;
}

/** Joins road edges into streets: at each junction the two edges of the same class that run on
 * most nearly straight are one street, as a driver would read it. */
export function streetChains(net: City["roads"]): Chain[] {
  const { nodes, edges } = net;
  const inc: number[][] = nodes.map(() => []);
  edges.forEach((e, k) => { inc[e.a].push(k); inc[e.b].push(k); });
  const other = (e: number, n: number) => (edges[e].a === n ? edges[e].b : edges[e].a);
  const pair = new Map<string, number>(); // `${edge}:${node}` -> partner edge
  const LIMIT: Record<RoadClass, number> = { highway: 60, ramp: 60, arterial: 45, local: 35, lane: 40 };
  nodes.forEach((p, n) => {
    const list = inc[n];
    if (list.length < 2) return;
    const cand: [number, number, number][] = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const e1 = list[i], e2 = list[j];
      if (edges[e1].cls !== edges[e2].cls) continue;
      const a = nodes[other(e1, n)], b = nodes[other(e2, n)];
      const a1 = M.atan2(a.y - p.y, a.x - p.x), a2 = M.atan2(b.y - p.y, b.x - p.x);
      let d = Math.abs(a1 - a2) % (2 * Math.PI);
      if (d > Math.PI) d = 2 * Math.PI - d;
      const dev = ((Math.PI - d) * 180) / Math.PI;
      if (dev <= LIMIT[edges[e1].cls]) cand.push([dev, e1, e2]);
    }
    cand.sort((x, y) => x[0] - y[0]);
    const taken = new Set<number>();
    for (const [, e1, e2] of cand) {
      if (taken.has(e1) || taken.has(e2)) continue;
      taken.add(e1); taken.add(e2);
      pair.set(`${e1}:${n}`, e2);
      pair.set(`${e2}:${n}`, e1);
    }
  });
  const next = (e: number, n: number) => pair.get(`${e}:${n}`) ?? -1;
  const seen = new Uint8Array(edges.length);
  const chains: Chain[] = [];
  for (let e0 = 0; e0 < edges.length; e0++) {
    if (seen[e0]) continue;
    // Walk back to the start of the street (or round a loop to where we began).
    let cur = e0, at = edges[e0].a, guard = 0;
    for (;;) {
      const p = next(cur, at);
      if (p < 0 || p === e0 || ++guard > edges.length) break;
      at = other(p, at);
      cur = p;
    }
    const ns = [at];
    let e = cur, n = at;
    while (e >= 0 && !seen[e]) {
      seen[e] = 1;
      n = other(e, n);
      ns.push(n);
      e = next(e, n);
    }
    const path: P2[] = ns.map((k) => [nodes[k].x, nodes[k].y]);
    let len = 0;
    for (let k = 1; k < path.length; k++) len += M.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
    const loop = ns[0] === ns[ns.length - 1];
    chains.push({
      cls: edges[e0].cls, nodes: ns, path, lengthM: len, loop,
      deadEnd: !loop && (inc[ns[0]].length === 1 || inc[ns[ns.length - 1]].length === 1),
    });
  }
  return chains;
}

/** True if path b runs beside path a rather than carrying it on: some point of b lies 25 to 250 m
 * off the middle of a. */
function sideBySide(a: P2[], b: P2[]): boolean {
  const A = a[0], B = a[a.length - 1];
  return b.some((p) => {
    const d = distToPath(p, a);
    return d > 25 && d < 250 && d < Math.min(M.hypot(p[0] - A[0], p[1] - A[1]), M.hypot(p[0] - B[0], p[1] - B[1])) - 10;
  });
}

const chord = (c: Chain) => M.hypot(c.path[c.path.length - 1][0] - c.path[0][0], c.path[c.path.length - 1][1] - c.path[0][1]);
const mid = (c: Chain): P2 => {
  let s = c.lengthM / 2;
  for (let k = 1; k < c.path.length; k++) {
    const a = c.path[k - 1], b = c.path[k];
    const l = M.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= l) { const u = l ? s / l : 0; return [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])]; }
    s -= l;
  }
  return c.path[c.path.length - 1];
};
function distToPath(p: P2, path: P2[]): number {
  let best = Infinity;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1], b = path[k];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    best = Math.min(best, M.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy));
  }
  return best;
}

/** Grid orientation of the local streets (radians, 0 to π/2): the length-weighted mode of
 * their bearings folded into a quarter turn. */
function gridAngle(net: City["roads"]): number {
  const bins = new Float64Array(90);
  for (const e of net.edges) {
    if (e.cls !== "local") continue;
    const A = net.nodes[e.a], B = net.nodes[e.b];
    const l = M.hypot(B.x - A.x, B.y - A.y);
    let deg = (M.atan2(B.y - A.y, B.x - A.x) * 180) / Math.PI;
    deg = ((deg % 90) + 90) % 90;
    bins[Math.floor(deg) % 90] += l;
  }
  let best = 0, bv = -1;
  for (let i = 0; i < 90; i++) {
    let v = 0;
    for (let d = -2; d <= 2; d++) v += bins[(i + d + 90) % 90];
    if (v > bv) { bv = v; best = i; }
  }
  return ((best + 0.5) * Math.PI) / 180;
}

/* ---------------- Naming ---------------- */

export function nameCity(city: City, rng: Rng): CityNames {
  const t = city.terrain;
  const nm = new Namer(rng, city.params.euro ? undefined : builtRelief(city));
  const z = city.zoning.zone;
  const zoneAt = (p: P2) => z[cellIndex(t, p[0], p[1])];
  const centre = city.density.centres[0];
  const hasRiver = t.rivers.length > 0;
  const hasSea = t.water.some((w) => w === WATER.sea);
  const hasLake = t.water.some((w) => w === WATER.lake);

  // The city.
  const cityName = nm.chance(0.25)
    ? `${nm.pick(hasSea ? ["Port", "Fort"] : ["Fort", "Mount"])} ${nm.pick(nm.surnames)}`
    : nm.pick(CITY_A) + nm.pick(hasRiver ? [...CITY_B, " Rapids", "ford"] : hasLake ? [...CITY_B, " Lake"] : hasSea ? [...CITY_B, " Harbor", " Bay"] : CITY_B);

  const chains = streetChains(city.roads);
  const streets: NamedStreet[] = [];
  const push = (c: Chain, name: string, shield?: NamedStreet["shield"]) =>
    streets.push({ name, cls: c.cls, path: c.path, lengthM: c.lengthM, ...(shield ? { shield } : {}) });

  // Highways: the longest chain of each route gets a route number, the rest of the route (split
  // where interchanges break the chain) follows the route it touches.
  const hw = chains.filter((c) => c.cls === "highway").sort((a, b) => b.lengthM - a.lengthM);
  const routes: { name: string; shield: NamedStreet["shield"]; nodes: Set<number>; bearing: number }[] = [];
  const bearingOf = (c: Chain) => M.atan2(c.path[c.path.length - 1][1] - c.path[0][1], c.path[c.path.length - 1][0] - c.path[0][0]);
  const usedRefs = new Set<string>();
  for (const c of hw) {
    // Same route: touches it and runs the same way (two highways crossing share a node too).
    const b0 = bearingOf(c);
    let r = routes.find((q) => Math.abs(M.cos(b0 - q.bearing)) > 0.8 && c.nodes.some((n) => q.nodes.has(n)));
    if (!r) {
      const b = b0;
      const eastWest = Math.abs(M.cos(b)) > Math.abs(M.sin(b));
      let ref = "";
      const interstate = routes.length === 0;
      for (let k = 0; k < 20 && (!ref || usedRefs.has(ref)); k++) {
        // Interstates: even numbers run east-west, odd north-south. US routes likewise.
        const n = interstate ? 2 * rng.int(2, 49) + (eastWest ? 0 : -1) : 2 * rng.int(10, 199) + (eastWest ? 0 : -1);
        ref = String(n);
      }
      usedRefs.add(ref);
      r = interstate
        ? { name: `I-${ref}`, shield: { kind: "interstate", ref }, nodes: new Set(), bearing: b }
        : { name: `US ${ref}`, shield: { kind: "us", ref }, nodes: new Set(), bearing: b };
      routes.push(r);
    }
    c.nodes.forEach((n) => r!.nodes.add(n));
    push(c, r.name, r.shield);
  }

  // Ramps take the exit they serve: "I-84 Exit 214".
  for (const c of chains.filter((q) => q.cls === "ramp")) {
    const mid = c.path[Math.floor(c.path.length / 2)];
    let ic: Interchange | null = null, bd = Infinity;
    for (const q of city.interchanges ?? []) {
      const d = M.hypot(q.x - mid[0], q.y - mid[1]);
      if (d < bd) { bd = d; ic = q; }
    }
    const route = routes.find((r) => r.nodes.has(c.nodes[0]) || r.nodes.has(c.nodes[c.nodes.length - 1]));
    push(c, `${route ? `${route.name} ` : ""}Exit ${ic?.exit ?? ""}`.trim());
  }

  // Arterials: Main Street through downtown, then names by what each passes.
  const art = chains.filter((c) => c.cls === "arterial").sort((a, b) => b.lengthM - a.lengthM);
  const rail = city.transport.rail?.main.map((p): P2 => [p.x, p.y]) ?? null;
  const airport = city.transport.airport?.site ?? null;
  const port = city.transport.port?.site ?? null;
  const nearRing = (p: P2, r: Ring | null, d: number) => !!r && distToPath(p, [...r, r[0]]) < d;
  let main: Chain | null = null, md = 250;
  for (const c of art) {
    if (c.lengthM < 600) continue;
    const d = distToPath([centre.x, centre.y], c.path);
    if (d < md) { md = d; main = c; }
  }
  if (main) { nm.used.add("Main St"); push(main, "Main St"); }
  // The ring road on the line of the old walls (New Orleans' Rampart Street, Vienna's Ring).
  const ot = city.oldTown;
  const ringPath: P2[] | null = ot ? [...ot.outline, ot.outline[0]] : null;
  const onRing = new Set<Chain>();
  if (ringPath) {
    const ringName = nm.pick(["Rampart St", "Ring Rd", "Wall St", "Boulevard Ring", "Esplanade"]);
    nm.used.add(ringName);
    for (const c of art) {
      if (c === main) continue;
      if (c.path.filter((p) => distToPath(p, ringPath) < 30).length / c.path.length >= 0.7) { push(c, ringName); onRing.add(c); }
    }
  }
  const waterNear = (p: P2, kind: number, d: number) => {
    for (let a = 0; a < 8; a++) {
      const x = p[0] + M.cos((a * Math.PI) / 4) * d, y = p[1] + M.sin((a * Math.PI) / 4) * d;
      if (x < 0 || y < 0 || x >= city.bounds.widthM || y >= city.bounds.heightM) continue;
      if (t.water[cellIndex(t, x, y)] === kind) return true;
    }
    return false;
  };
  let county = rng.int(3, 20);
  for (const c of art) {
    if (c === main || onRing.has(c)) continue;
    const m = mid(c);
    const zone = zoneAt(m);
    let name: string | null = null;
    if (c.lengthM > 400) {
      if (airport && (nearRing(c.path[0], airport, 300) || nearRing(c.path[c.path.length - 1], airport, 300))) name = nm.take(() => "Airport Rd", 1);
      if (!name && port && nearRing(m, port, 600)) name = nm.take(() => "Harbor Blvd", 1);
      if (!name && waterNear(m, WATER.river, 150)) name = nm.take(() => "River Rd", 1);
      if (!name && waterNear(m, WATER.lake, 150)) name = nm.take(() => "Lakeshore Dr", 1);
      if (!name && waterNear(m, WATER.sea, 150)) name = nm.take(() => nm.pick(["Ocean Ave", "Beach Blvd", "Shoreline Dr"]), 3);
    }
    if (!name && (zone === ZONE.rural || zone === ZONE.none) && c.lengthM > 300) name = `County Road ${county++}`;
    name ??= nm.take(() => nm.pick(ARTERIALS), 6)
      ?? nm.take(() => `${nm.pick([...nm.surnames, ...nm.trees])} ${nm.pick(ARTERIAL_SUFFIX)}`, 40)
      ?? `${nm.pick(nm.surnames)} ${nm.pick(ARTERIAL_SUFFIX)}`;
    nm.used.add(name);
    push(c, name);
  }

  // Local streets. Straight streets on the town grid are numbered one way and named in a run the
  // other way; collinear pieces split by a park or the tracks keep one name, as real grids do.
  const theta = gridAngle(city.roads);
  const loc = chains.filter((c) => c.cls === "local");
  const fam: [Chain[], Chain[]] = [[], []];
  for (const c of loc) {
    if (c.lengthM < 150 || c.loop || chord(c) / c.lengthM < 0.97) continue;
    // The numbered and lettered runs belong to the old town grid around downtown.
    const m = mid(c);
    if (M.hypot(m[0] - centre.x, m[1] - centre.y) > GRID_CORE_M) continue;
    if (city.campus && pointInRing(m, city.campus.site)) continue; // the campus drive has its own name
    const b = bearingOf(c);
    let d = (((b - theta) * 180) / Math.PI) % 180;
    if (d < 0) d += 180;
    if (d < 8 || d > 172) fam[0].push(c);
    else if (Math.abs(d - 90) < 8) fam[1].push(c);
  }
  const buckets = (cs: Chain[], ang: number) => {
    const nx = -M.sin(ang), ny = M.cos(ang);
    const off = cs.map((c) => { const m = mid(c); return { c, o: m[0] * nx + m[1] * ny }; }).sort((a, b) => a.o - b.o);
    const out: { o: number; cs: Chain[] }[] = [];
    for (const x of off) {
      const last = out[out.length - 1];
      if (last && x.o - last.o < 25) last.cs.push(x.c);
      else out.push({ o: x.o, cs: [x.c] });
    }
    return out;
  };
  const B0 = buckets(fam[0], theta), B1 = buckets(fam[1], theta + Math.PI / 2);
  const [numbered, named] = B0.length >= B1.length ? [B0, B1] : [B1, B0];
  const swap = nm.chance(0.4);
  const numSuffix = swap ? "Ave" : "St", nameSuffix = swap ? "St" : "Ave";
  const gridNamed = new Set<Chain>();
  /** Position of each bucket across the grid: its offset from the first over the typical spacing
   * between neighbouring parallel streets. Neighbours differ by one, and streets on the same grid
   * line across town share a position, as in a platted town. */
  const positions = (bs: typeof B0, ang: number): number[] => {
    const ux = M.cos(ang), uy = M.sin(ang);
    const info = bs.flatMap((b) => b.cs.map((c) => {
      const a = c.path[0], e = c.path[c.path.length - 1];
      const s0 = a[0] * ux + a[1] * uy, s1 = e[0] * ux + e[1] * uy;
      return { o: b.o, lo: Math.min(s0, s1), hi: Math.max(s0, s1) };
    }));
    const gaps: number[] = [];
    for (const x of info) {
      let best = Infinity;
      for (const y of info) {
        const d = Math.abs(y.o - x.o);
        if (d > 40 && d < best && y.lo < x.hi && y.hi > x.lo) best = d;
      }
      if (best < 400) gaps.push(best);
    }
    gaps.sort((p, q) => p - q);
    const spacing = gaps.length ? Math.max(60, gaps[Math.floor(gaps.length / 2)]) : 100;
    // Streets side by side never share a position, however unevenly they are spaced.
    const span = bs.map((b) => b.cs.map((c) => {
      const a = c.path[0], e = c.path[c.path.length - 1];
      const s0 = a[0] * ux + a[1] * uy, s1 = e[0] * ux + e[1] * uy;
      return [Math.min(s0, s1) - 60, Math.max(s0, s1) + 60];
    }));
    const pos: number[] = [];
    bs.forEach((b, i) => {
      let p = Math.round((b.o - bs[0].o) / spacing);
      for (let j = i - 1; j >= 0 && b.o - bs[j].o < 4 * spacing; j--) {
        if (pos[j] >= p && span[i].some(([l, h]) => span[j].some(([m, k]) => l < k && h > m))) p = pos[j] + 1;
      }
      pos.push(p);
    });
    return pos;
  };
  /** Names the streets on one grid line. Where the line bends, two of them can run side by side:
   * then the longer keeps the name, and the other gets one of its own below. */
  const give = (cs: Chain[], name: string) => {
    const done: Chain[] = [];
    for (const c of [...cs].sort((a, b) => b.lengthM - a.lengthM)) {
      if (done.some((q) => sideBySide(q.path, c.path))) continue;
      done.push(c);
      push(c, name);
      gridNamed.add(c);
    }
  };
  const angOf = (bs: typeof B0) => (bs === B0 ? theta : theta + Math.PI / 2);
  // A town that grew from a walled core never numbered its streets: both ways take names.
  const themes = [PRESIDENTS, TREES_ABC, TREES];
  const theme1 = nm.pick(themes);
  const runs: [typeof B0, string[], string][] = [[named, theme1, nameSuffix]];
  if (ot) runs.push([numbered, SURNAMES, numSuffix]);
  else if (numbered.length >= 3) {
    positions(numbered, angOf(numbered)).forEach((n, i) => {
      const name = `${ordinal(n + 1)} ${numSuffix}`;
      nm.used.add(name);
      give(numbered[i].cs, name);
    });
  }
  for (const [run, theme, suffix] of runs) {
    if (run.length < 3) continue;
    const pos = positions(run, angOf(run));
    const byPos = new Map<number, string>();
    run.forEach((b, i) => {
      let name = byPos.get(pos[i]) ?? null;
      if (!name) {
        const base = theme[pos[i]];
        name = (base && !nm.used.has(`${base} ${suffix}`) ? `${base} ${suffix}` : null)
          ?? nm.take(() => `${nm.pick(nm.surnames)} ${suffix}`, 40);
        if (!name) return;
        nm.used.add(name);
        byPos.set(pos[i], name);
      }
      give(b.cs, name);
    });
  }

  // Old-town lanes: the square, the main lanes from it to the gates, and the trades' lanes.
  if (ot) {
    const sq: P2[] = [...ot.square, ot.square[0]];
    // The lanes along the square's sides: the first is the square itself, the others its rows.
    const SIDES = ["Market Square", "Market Place", "Market Row", "Cornmarket", "Cheapside", "Buttermarket", "Haymarket"];
    for (const c of chains.filter((q) => q.cls === "lane")) {
      let name: string | null = null;
      if (c.path.every((p) => distToPath(p, sq) < 6)) name = nm.take(() => SIDES.find((n) => !nm.used.has(n)) ?? "Market Square", 1);
      if (!name) {
        const r0 = M.hypot(c.path[0][0] - ot.centre[0], c.path[0][1] - ot.centre[1]);
        const r1 = M.hypot(c.path[c.path.length - 1][0] - ot.centre[0], c.path[c.path.length - 1][1] - ot.centre[1]);
        const radial = Math.abs(r1 - r0) > 0.6 * c.lengthM;
        if (radial && c.lengthM > 150) name = nm.take(() => nm.pick(OLD_MAIN), 30);
        name ??= nm.take(() => `${nm.pick(OLD_TRADES)} ${c.deadEnd && c.lengthM < 120 ? nm.pick(["Alley", "Court", "Yard"]) : nm.pick(["Lane", "Lane", "St", "Row", "Passage"])}`, 60)
          ?? `${nm.pick(OLD_TRADES)} ${nm.pick(["Lane", "Row", "Passage", "Close", "Walk"])}`;
      }
      nm.used.add(name);
      push(c, name);
    }
  }

  // Everything else by its shape and setting.
  const railNames = ["Railroad Ave", "Front St", "Depot St", "Rail Ave", "Track St"];
  const heights = t.heights;
  const sortedH = Float32Array.from(heights).sort();
  const highGround = sortedH[Math.floor(sortedH.length * 0.8)];
  for (const c of loc) {
    if (gridNamed.has(c)) continue;
    const m = mid(c);
    const zone = zoneAt(m);
    const curvy = chord(c) / Math.max(1, c.lengthM) < 0.85;
    let name: string | null = null;
    if (rail && c.lengthM >= 100) {
      const near = c.path.filter((p) => distToPath(p, rail) < 45).length;
      if (near / c.path.length > 0.8) name = nm.take(() => railNames.find((n) => !nm.used.has(n)) ?? "", 1);
      if (name === "") name = null;
    }
    const suffix = c.loop ? nm.pick(["Cir", "Loop"])
      : c.deadEnd && c.lengthM < 260 ? nm.pick(["Ct", "Ct", "Pl", "Cir"])
      : curvy ? nm.pick(["Dr", "Dr", "Way", "Ln", "Trl"])
      : zone === ZONE.rural ? nm.pick(["Rd", "Ln"])
      : nm.pick(["St", "St", "Ave", "Ln", "Dr", "Way"]);
    if (!name && city.campus && pointInRing(m, city.campus.site)) name = nm.take(() => nm.pick(["University Dr", "Campus Dr", "College Ave", "University Ave"]), 8);
    if (!name && zone === ZONE.industrial) name = nm.take(() => `${nm.pick(INDUSTRY)} ${suffix}`);
    if (!name && heightAt(t, m[0], m[1]) > highGround && nm.chance(0.5)) {
      name = nm.take(() => `${nm.pick(["Summit", "Ridge", "Vista", "Hilltop", "Skyline", "Overlook", "Crest", "Highland"])} ${suffix}`);
    }
    if (!name && (zone === ZONE.suburban || zone === ZONE.resLow) && nm.chance(0.5)) {
      name = nm.take(() => `${nm.pick([...nm.trees, ...NATURE])} ${nm.pick(TAILS)} ${suffix}`);
    }
    name ??= nm.take(() => `${nm.pick([...nm.trees, ...nm.surnames, ...NATURE])} ${suffix}`, 30)
      ?? nm.take(() => `${nm.pick([...nm.trees, ...NATURE, ...nm.surnames])} ${nm.pick(TAILS)} ${suffix}`, 60)
      ?? `${nm.pick(nm.surnames)} ${nm.pick(TAILS)} ${suffix}`;
    push(c, name);
  }

  const places: PlaceLabel[] = [];
  const waterLines: WaterLine[] = [];
  nameWater(city, nm, places, waterLines);
  nameDistricts(city, nm, places, highGround);
  nameParks(city, nm, places);
  const st = city.transport.rail?.station;
  if (st) places.push({ name: nm.pick(["Union Station", `${cityName} Station`, `${cityName} Depot`]), kind: "landmark", x: st.centre[0], y: st.centre[1], sizeM: 200 });
  if (airport) {
    const [a, b] = city.transport.airport!.axis;
    places.push({ name: nm.pick([`${cityName} Municipal Airport`, `${cityName} Regional Airport`, `${nm.pick(nm.surnames)} Field`]), kind: "landmark", x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, sizeM: city.transport.airport!.lengthM });
  }
  if (port) {
    const [a, b] = city.transport.port!.quay;
    places.push({ name: `Port of ${cityName}`, kind: "landmark", x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, sizeM: M.hypot(b[0] - a[0], b[1] - a[1]) });
  }
  for (const l of city.landmarks ?? []) {
    if (l.kind === "mall") {
      // Named for where it sits (Northgate Mall), the town, or a developer's favourite words.
      const dx = l.x - centre.x, dy = l.y - centre.y;
      const compass = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "East" : "West") : dy > 0 ? "North" : "South";
      const name = nm.pick([
        `${compass}gate Mall`, `${cityName} Mall`, `${nm.pick(NATURE)} ${nm.pick(["Crossing", "Square", "Commons"])}`,
        `${nm.pick(["Valley", "Crossroads", "Pioneer", "Heritage", "Gateway", "Parkway"])} Mall`, `${compass} ${cityName} Plaza`,
      ]);
      places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 400 });
    } else if (l.kind === "stadium") {
      const name = nm.pick([`${cityName} Memorial Stadium`, `${nm.pick(nm.surnames)} Field`, `${nm.pick(nm.surnames)} Stadium`, `${cityName} Stadium`]);
      places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 300 });
    } else if (l.kind === "arena") {
      const name = nm.pick([`${cityName} Arena`, `${cityName} Civic Center`, `${nm.pick(nm.surnames)} Center`, `${cityName} Events Center`]);
      places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 200 });
    } else if (l.kind === "plant") {
      const name = nm.pick([`${cityName} Generating Station`, `${nm.pick(nm.surnames)} Power Plant`, `${nm.pick(NATURE)} Energy Center`, `${cityName} Power Station`]);
      places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 250 });
    } else if (l.kind === "theatre") {
      const name = nm.pick([`${cityName} Performing Arts Center`, "Orpheum Theatre", `${nm.pick(nm.surnames)} Hall`, `${cityName} Opera House`, "Paramount Theatre"]);
      places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 120 });
    }
  }
  if (city.campus) {
    const s = nm.pick(nm.surnames);
    const name = nm.pick([`${cityName} State University`, `University of ${cityName}`, `${s} University`, `${s} College`]);
    places.push({ name, kind: "landmark", x: city.campus.x, y: city.campus.y, sizeM: 500 });
  }
  // Churches: one label per building pair (nave + steeple), at the nave.
  const churchNames = ["First Baptist Church", "St. Mary's Church", "Grace Lutheran Church", "First Methodist Church",
    "St. Paul's Episcopal", "First Presbyterian Church", "Trinity Church", "St. Joseph Catholic Church", "Community Church",
    "Calvary Chapel", "Bethel Church", "St. John's Church", "First Congregational Church", "Our Lady of Peace",
    ...(city.params.euro ? [] : MORE_CHURCHES)];
  const usedChurch = new Set<string>();
  for (const b of city.buildings ?? []) {
    if (b.kind !== "church" || b.roof !== "gable") continue;
    let name = nm.pick(churchNames);
    for (let k = 0; k < 4 && usedChurch.has(name); k++) name = nm.pick(churchNames);
    if (usedChurch.has(name)) continue;
    usedChurch.add(name);
    const c = ringCentroid(b.outer);
    places.push({ name, kind: "landmark", x: c[0], y: c[1], sizeM: 60 });
  }
  nameSchools(city, nm, cityName, places);
  nameServices(city, nm, cityName, places);
  nameGreenSpaces(city, nm, cityName, places);
  if (!city.params.euro) nameTownBuildings(city, cityName, places);
  const waterfront = nameWaterfront(city, nm, cityName, places, hasRiver, hasLake);
  const exits = (city.interchanges ?? []).flatMap((ic) => ic.gores.map(([x, y]) => ({ exit: ic.exit, x, y })));
  return { city: cityName, streets, places, waterLines, exits, ...(waterfront ? { waterfront } : {}) };
}

/** Labels for the courthouse, city hall and the like, and for the big stores, from the names their
 * buildings carry. */
function nameTownBuildings(city: City, cityName: string, places: PlaceLabel[]): void {
  for (const l of city.landmarks ?? []) {
    if (l.kind !== "civic" && l.kind !== "supermarket" && l.kind !== "retailpark") continue;
    const b = (city.buildings ?? []).find((q) => q.parcel === l.parcel && q.name);
    if (!b) continue;
    const name = b.name === "City Hall" ? `${cityName} City Hall` : b.name === "Convention Center" ? `${cityName} Convention Center` : b.name!;
    // (The second store of a chain keeps its name, without a label.)
    if (!places.some((q) => q.name === name)) places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: l.kind === "civic" ? 70 : 110 });
  }
}

/** Promenades (Riverwalk, Harbor Walk), beaches and the marina. Named last, so towns without
 * them keep every other name. */
function nameWaterfront(city: City, nm: Namer, cityName: string, places: PlaceLabel[], hasRiver: boolean, hasLake: boolean): WaterfrontNames | null {
  const wf = city.waterfront;
  if (!wf || (!wf.promenades.length && !wf.beaches.length && !wf.marina)) return null;
  const out: WaterfrontNames = { promenades: [], beaches: [] };
  for (const p of wf.promenades) {
    const name = nm.take(() => nm.pick(hasRiver ? ["Riverwalk", "River Walk", "Riverfront Park", `${nm.pick(nm.surnames)} Riverwalk`] : hasLake ? ["Lakeshore Promenade", "Lakefront Walk", `${nm.pick(nm.surnames)} Lakewalk`] : ["Harbor Walk", "Bayfront Promenade", "Waterfront Park", `${nm.pick(nm.surnames)} Boardwalk`])) ?? "Waterfront Park";
    out.promenades.push(name);
    const m = p.shore[Math.floor(p.shore.length / 2)];
    if (!m) continue;
    places.push({ name, kind: "park", x: m[0], y: m[1], sizeM: Math.sqrt(p.areaM2) * 2 });
  }
  wf.beaches.forEach((b, i) => {
    const name = nm.take(() => (i === 0 ? nm.pick([`${cityName} Beach`, `${cityName} City Beach`, `${nm.pick(nm.surnames)} Beach`]) : `${nm.pick([...nm.surnames, ...NATURE])} Beach`)) ?? "Public Beach";
    out.beaches.push(name);
    const c = insidePoint(b.ring);
    places.push({ name, kind: "park", x: c[0], y: c[1], sizeM: b.lengthM });
  });
  if (wf.marina) {
    out.marina = nm.take(() => nm.pick([`${cityName} Marina`, `${cityName} Yacht Club`, `${nm.pick(nm.surnames)} Harbor Marina`, hasLake ? "Lakeside Marina" : "Bayside Marina"])) ?? `${cityName} Marina`;
    places.push({ name: out.marina, kind: "landmark", x: wf.marina.x, y: wf.marina.y, sizeM: 200 });
  }
  return out;
}

/** The centroid if it falls inside the ring, otherwise the ring's vertex closest to it. */
function insidePoint(r: Ring): P2 {
  const c = ringCentroid(r);
  if (pointInRing(c, r)) return c;
  let best = r[0], bd = Infinity;
  for (const p of r) { const d = M.hypot(p[0] - c[0], p[1] - c[1]); if (d < bd) { bd = d; best = p; } }
  return best;
}

const NAMESAKES = ["Lincoln", "Washington", "Jefferson", "Roosevelt", "Kennedy", "Franklin", "Madison", "Adams", "Garfield",
  "Wilson", "Monroe", "Hamilton", "Edison", "Whitman", "Emerson", "Longfellow", "Hawthorne", "Twain", "Audubon", "Carver"];

/** Schools: elementary schools after presidents, writers and local families or their
 * neighbourhood's trees and hills; middle schools after people; high schools after the town or
 * its side of town (the first high school takes the town's name). */
function nameSchools(city: City, nm: Namer, cityName: string, places: PlaceLabel[]): void {
  const used = new Set<string>();
  const centre = city.density.centres[0];
  // "Lincoln Elementary" and "Lincoln Elementary School" are the same name.
  const key = (name: string) => name.replace(/ School$/, "");
  const unique = (make: () => string) => {
    let name = make();
    for (let k = 0; k < 8 && used.has(key(name)); k++) name = make();
    used.add(key(name));
    return name;
  };
  let highs = 0;
  for (const l of city.landmarks ?? []) {
    let name: string;
    if (l.kind === "elementary") {
      name = unique(() => nm.pick([`${nm.pick(NAMESAKES)} Elementary`, `${nm.pick(nm.surnames)} Elementary`, `${nm.pick(NATURE)} Elementary`, `${nm.pick(NAMESAKES)} Elementary School`]));
    } else if (l.kind === "middle") {
      name = unique(() => nm.pick([`${nm.pick(NAMESAKES)} Middle School`, `${nm.pick(nm.surnames)} Middle School`, `${nm.pick(NATURE)} Middle School`]));
    } else if (l.kind === "high") {
      const dx = l.x - centre.x, dy = l.y - centre.y;
      const side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "East" : "West") : dy > 0 ? "North" : "South";
      name = unique(() => (highs === 0 ? `${cityName} High School` : nm.pick([`${cityName} ${side} High School`, `${nm.pick(NAMESAKES)} High School`, `${nm.pick(nm.surnames)} High School`])));
      highs++;
    } else continue;
    places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: l.kind === "elementary" ? 90 : l.kind === "middle" ? 120 : 160 });
  }
}

/** The hospital (a medical center, a saint's or a family's memorial hospital), fire stations
 * numbered outward from downtown (Station 1 is the central station) and water towers. */
function nameServices(city: City, nm: Namer, cityName: string, places: PlaceLabel[]): void {
  const centre = city.density.centres[0];
  const ls = city.landmarks ?? [];
  for (const l of ls.filter((q) => q.kind === "hospital")) {
    const name = nm.pick([`${cityName} Regional Medical Center`, `St. ${nm.pick(["Mary's", "Joseph's", "Luke's", "Francis", "Vincent's", "Anthony's"])} Hospital`, `${nm.pick(nm.surnames)} Memorial Hospital`, `${cityName} General Hospital`]);
    places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 200 });
  }
  const fire = ls.filter((q) => q.kind === "fire").sort((a, b) => M.hypot(a.x - centre.x, a.y - centre.y) - M.hypot(b.x - centre.x, b.y - centre.y));
  fire.forEach((l, k) => places.push({ name: `Fire Station ${k + 1}`, kind: "landmark", x: l.x, y: l.y, sizeM: 40 }));
  // The first water tower carries the town's name; others are told apart by their side of town.
  const towerNames = new Set<string>();
  ls.filter((q) => q.kind === "watertower").forEach((l, k) => {
    const dx = l.x - centre.x, dy = l.y - centre.y;
    const side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "East" : "West") : dy > 0 ? "North" : "South";
    let name = k === 0 ? `${cityName} Water Tower` : `${side} Side Water Tower`;
    if (towerNames.has(name)) name = `${name} ${k + 1}`;
    towerNames.add(name);
    places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 20 });
  });
}

/** Cemeteries (the old ones after evergreens, hills and hope; a newer one a memorial park) and
 * the golf course (a country club, or the town's municipal course when it has nine holes). */
function nameGreenSpaces(city: City, nm: Namer, cityName: string, places: PlaceLabel[]): void {
  const used = new Set<string>();
  (city.landmarks ?? []).filter((l) => l.kind === "cemetery").forEach((l, k) => {
    let name = "";
    for (let tries = 0; tries < 6 && (!name || used.has(name)); tries++) {
      name = k === 0
        ? nm.pick([`${cityName} Cemetery`, "Evergreen Cemetery", "Oak Hill Cemetery", "Mount Hope Cemetery", "Greenwood Cemetery", "Fairview Cemetery", "Riverside Cemetery", "Pioneer Cemetery", "Calvary Cemetery"])
        : nm.pick([`${nm.pick(NATURE)} Memorial Park`, `${cityName} Memorial Gardens`, "Sunset Memorial Park", "Resthaven Memorial Gardens", "Lakeview Cemetery", `${nm.pick(nm.trees)} Lawn Cemetery`]);
    }
    used.add(name);
    places.push({ name, kind: "landmark", x: l.x, y: l.y, sizeM: 250 });
  });
  const g = city.golf;
  if (g) {
    const name = g.holes.length >= 18
      ? nm.pick([`${cityName} Country Club`, `${nm.pick(NATURE)} Golf Club`, `${nm.pick(nm.trees)} Hills Country Club`, `${nm.pick(nm.surnames)} Park Golf Course`, `${nm.pick(nm.trees)} Creek Golf Club`])
      : nm.pick([`${cityName} Municipal Golf Course`, `${nm.pick(nm.surnames)} Park Golf Course`, `${nm.pick(nm.trees)} Golf Course`]);
    places.push({ name, kind: "landmark", x: g.x, y: g.y, sizeM: 600 });
  }
}

/** Height between the low and the high places of the built-up ground (the middle nine tenths of it), m. */
function builtRelief(city: City): number {
  const t = city.terrain, h: number[] = [];
  for (let k = 0; k < t.heights.length; k += 7) if (t.water[k] === WATER.land && city.zoning.zone[k] !== ZONE.none && city.zoning.zone[k] !== ZONE.rural) h.push(t.heights[k]);
  h.sort((a, b) => a - b);
  return h.length ? h[Math.floor(h.length * 0.95)] - h[Math.floor(h.length * 0.05)] : 0;
}

/** Rivers along their course; lakes and the sea at their widest point. */
function nameWater(city: City, nm: Namer, places: PlaceLabel[], lines: WaterLine[]): void {
  const t = city.terrain;
  for (const r of t.rivers) {
    const name = nm.take(() => `${nm.pick([...nm.trees, ...NATURE, ...nm.surnames])} ${r.widthM >= 30 ? "River" : "Creek"}`);
    if (name) lines.push({ name, path: r.points.map((p): P2 => [p.x, p.y]) });
  }
  // Distance (cells) from each water cell to the nearest land, by a breadth-first sweep.
  const { cols, rows } = t;
  const dist = new Int32Array(cols * rows).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < dist.length; i++) if (t.water[i] === WATER.land) { dist[i] = 0; queue.push(i); }
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h], x = i % cols, y = (i - x) / cols;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const j = ny * cols + nx;
      if (dist[j] < 0) { dist[j] = dist[i] + 1; queue.push(j); }
    }
  }
  for (const kind of [WATER.lake, WATER.sea]) {
    let best = -1, bd = 0;
    for (let i = 0; i < dist.length; i++) if (t.water[i] === kind && dist[i] > bd) { bd = dist[i]; best = i; }
    if (best < 0 || bd < 3) continue;
    const x = ((best % cols) + 0.5) * t.cellM, y = (Math.floor(best / cols) + 0.5) * t.cellM;
    const base = nm.pick([...NATURE, ...nm.surnames, ...nm.trees]);
    const name = kind === WATER.lake ? nm.take(() => nm.pick([`${base} Lake`, `Lake ${base}`])) : nm.take(() => nm.pick([`${base} Bay`, `${base} Sound`]));
    if (name) places.push({ name, kind: "water", x, y, sizeM: 2 * bd * t.cellM });
  }
}

/** Neighbourhoods: the land between arterials and highways, named for where it sits and what is
 * built there. */
function nameDistricts(city: City, nm: Namer, places: PlaceLabel[], highGround: number): void {
  const t = city.terrain;
  const net = city.roads;
  const faces = extractFaces(net as unknown as RoadGraph, (e) => net.edges[e].cls === "arterial" || net.edges[e].cls === "highway");
  const centre = city.density.centres[0];
  const subs = city.density.centres.slice(1);
  const STEP = 60;
  const BUILT = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.suburban, ZONE.commercial, ZONE.industrial]);
  const dirName = (x: number, y: number) => {
    const a = M.atan2(y - centre.y, x - centre.x);
    return a > Math.PI / 4 && a < (3 * Math.PI) / 4 ? "North" : a < -Math.PI / 4 && a > (-3 * Math.PI) / 4 ? "South" : Math.abs(a) <= Math.PI / 4 ? "East" : "West";
  };
  const DIR = { North: ["North End", "Northside", "North Hill"], South: ["South Side", "Southside", "South End"], East: ["East Side", "Eastgate", "East End"], West: ["West End", "Westside", "Westgate"] };
  // At most three named inner districts around downtown; the rest go by compass or by name.
  let coreLeft = 3;
  // Round an old town, the quarters built outside its walls.
  const CORE = city.oldTown
    ? ["Newtown", "Faubourg", "Station Quarter", "Mill District", "Market District", "Riverside Quarter"]
    : ["Old Town", "Midtown", "Uptown", "Five Points", "Arts District", "Mill District", "Market District", "Historic District"];
  // Downtown: the block of land holding the main centre, or the nearest one when the centre sits
  // right on the crossing of two arterials.
  let down: (typeof faces)[number] | null = null, dd = Infinity;
  for (const f of faces) {
    if (f.area < 150_000) continue;
    const ring: Ring = f.nodes.map((n) => [net.nodes[n].x, net.nodes[n].y]);
    const d = pointInRing([centre.x, centre.y], ring) ? 0 : distToPath([centre.x, centre.y], [...ring, ring[0]]);
    if (d < dd) { dd = d; down = f; }
  }
  for (const f of faces) {
    if (f.area < 150_000) continue; // also skips the outer face (negative area)
    const ring: Ring = f.nodes.map((n) => [net.nodes[n].x, net.nodes[n].y]);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const pts: { p: P2; zone: number; h: number }[] = [];
    for (let y = y0 + STEP / 2; y < y1; y += STEP) for (let x = x0 + STEP / 2; x < x1; x += STEP) {
      if (x < 0 || y < 0 || x >= city.bounds.widthM || y >= city.bounds.heightM || !pointInRing([x, y], ring)) continue;
      const zone = city.zoning.zone[cellIndex(t, x, y)];
      if (BUILT.has(zone)) pts.push({ p: [x, y], zone, h: heightAt(t, x, y) });
    }
    const builtM2 = pts.length * STEP * STEP;
    if (builtM2 < 120_000) continue;
    let mx = 0, my = 0;
    for (const q of pts) { mx += q.p[0]; my += q.p[1]; }
    mx /= pts.length; my /= pts.length;
    // Label on built land nearest the middle.
    let lp = pts[0].p, ld = Infinity;
    for (const q of pts) { const d = M.hypot(q.p[0] - mx, q.p[1] - my); if (d < ld) { ld = d; lp = q.p; } }
    const share = (zs: number[]) => pts.filter((q) => zs.includes(q.zone)).length / pts.length;
    const meanH = pts.reduce((s, q) => s + q.h, 0) / pts.length;
    const dc = M.hypot(mx - centre.x, my - centre.y);
    const containsMain = f === down;
    const sub = subs.find((s) => pointInRing([s.x, s.y], ring));
    const nearWater = (kind: number) => pts.filter((q) => {
      for (let a = 0; a < 4; a++) {
        const x = q.p[0] + M.cos((a * Math.PI) / 2) * 120, y = q.p[1] + M.sin((a * Math.PI) / 2) * 120;
        if (x >= 0 && y >= 0 && x < city.bounds.widthM && y < city.bounds.heightM && t.water[cellIndex(t, x, y)] === kind) return true;
      }
      return false;
    }).length / pts.length;
    const base = () => nm.pick([...nm.trees, ...nm.surnames, ...NATURE]);
    let name: string | null = null;
    let kind: PlaceKind = "district";
    const coreName = city.oldTown ? "Old Town" : "Downtown";
    if (containsMain && !nm.used.has(coreName)) {
      name = coreName; nm.used.add(name); kind = "downtown";
      // The label goes on the downtown itself (the middle of its business district), not the
      // middle of the whole area between arterials, which can lie out among the houses.
      const core = pts.filter((q) => q.zone === ZONE.cbd);
      const tx = core.length ? core.reduce((sum, q) => sum + q.p[0], 0) / core.length : centre.x;
      const ty = core.length ? core.reduce((sum, q) => sum + q.p[1], 0) / core.length : centre.y;
      let best = Infinity;
      for (const q of core.length ? core : pts) { const d = M.hypot(q.p[0] - tx, q.p[1] - ty); if (d < best) { best = d; lp = q.p; } }
      // A small town whose blocks stop short of its centre is still labelled there.
      if (!core.length && best > 200) lp = [centre.x, centre.y];
    }
    else if (sub) name = nm.take(() => `${base()} ${nm.pick(["Village", "Square", "Crossing", "Center"])}`);
    else if (share([ZONE.industrial]) > 0.5) name = nm.take(() => nm.pick(dc < 2500 ? ["Warehouse District", "Rail Yards", "Foundry District", `${base()} Industrial Park`] : [`${base()} Industrial Park`, `${base()} Business Park`]));
    else if (share([ZONE.commercial]) > 0.5) name = nm.take(() => `${base()} ${nm.pick(["Commons", "Gateway", "Crossroads", "Marketplace"])}`);
    else if (nearWater(WATER.river) > 0.25) name = nm.take(() => nm.pick(["Riverside", "Riverbend", "River Park", `${base()} Landing`]));
    else if (nearWater(WATER.lake) > 0.25) name = nm.take(() => nm.pick(["Lakeside", "Lakeview", "Lakeshore", `${base()} Shores`]));
    else if (nearWater(WATER.sea) > 0.25) name = nm.take(() => nm.pick(["Bayside", "Harborview", "Shoreline", "Seacliff", `${base()} Beach`]));
    else if (meanH > highGround) name = nm.take(() => nm.pick([`${base()} Heights`, "Hillcrest", `${base()} Hill`, "Skyline", "Summit"]));
    else if (dc < 1500 && coreLeft-- > 0) name = nm.take(() => nm.pick(CORE)) ?? nm.take(() => nm.pick(DIR[dirName(mx, my)]));
    else if (dc < 3200 && nm.chance(0.35)) name = nm.take(() => nm.pick(DIR[dirName(mx, my)]), 3);
    name ??= nm.take(() => `${base()} ${share([ZONE.suburban]) > 0.5 ? nm.pick(["Estates", "Meadows", "Acres", "Ranch", "Hills", "Glen", "Woods", "Farms"]) : nm.pick(["Park", "Heights", "Grove", "Place", "Terrace", "Gardens"])}`, 40);
    if (!name) continue;
    places.push({ name, kind, x: lp[0], y: lp[1], sizeM: Math.sqrt(builtM2) });
  }
}

/** Parks of a hectare or more. */
function nameParks(city: City, nm: Namer, places: PlaceLabel[]): void {
  for (const p of city.parcels) {
    if (p.zone !== ZONE.park || p.areaM2 < 10_000 || !p.street.length) continue; // (no names for courtyards)
    let x = 0, y = 0;
    for (const q of p.outer) { x += q[0]; y += q[1]; }
    x /= p.outer.length; y /= p.outer.length;
    if (!pointInRing([x, y], p.outer)) [x, y] = p.outer[0];
    const big = p.areaM2 > 200_000;
    const name = nm.take(() => `${nm.pick([...nm.surnames, ...nm.trees, ...NATURE])} ${big ? nm.pick(["Park", "Regional Park", "Open Space"]) : nm.pick(["Park", "Park", "Park", "Playground", "Commons", "Green"])}`, 30);
    if (name) places.push({ name, kind: "park", x, y, sizeM: Math.sqrt(p.areaM2) });
  }
}
