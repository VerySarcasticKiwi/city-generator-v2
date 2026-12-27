/** Names for a European city. The usual naming runs first, so that a street keeps one name along its
 * length and a park, a school or a station has its place; then every name is given a European one
 * of the same kind. In English, so that the map reads the same for everybody. */

import type { CityNames, NamedStreet, PlaceLabel } from "../names";
import type { City } from "../types";
import type { P2 } from "../geom";
import type { Rng } from "../rng";
import { cellIndex, heightAt } from "../roads/field";
import { ZONE } from "../zoning";
import { M } from "../dmath";
import { farOut } from "./site";
import { SHORE, shoreAt } from "../med/seafront";
import { nameVenues } from "../med/venues";
import { southernWords } from "../med/names";
import { WATER } from "../terrain";

/** The words that names are made of. */
export type NameWords = Record<"TOWN_A" | "TOWN_B" | "TOWN_WHOLE" | "VILLAGES" | "PEOPLE" | "CITIES" | "PLANTS" | "LAND" | "WORKS" | "SAINTS" | "QUARTERS" | "VILLAGE_ENDS" | "RIVERS" | "LAKES" | "BAYS" | "BEACHES" | "SQUARES", readonly string[]>;

const EURO_WORDS: NameWords = {
  TOWN_A: ["Alten", "Brenn", "Dorn", "Eber", "Falken", "Grün", "Hohen", "Linden", "Marien", "Neuen", "Rosen", "Silber", "Stein", "Wald", "Weiden", "Burg", "Falk", "Lauter", "Kron", "Winter"],
  TOWN_B: ["berg", "burg", "stadt", "feld", "au", "bach", "brück", "hafen", "tal", "stein"],
  TOWN_WHOLE: ["Montclair", "Valmont", "Beauvallon", "Castelnuovo", "Roccaverde", "Villaluz", "Sankt Florin", "Santa Verena", "Dobrowa", "Kamienica", "Nowy Zamek", "Starograd", "Belgora", "Novigrad", "Lipowiec", "Brzegowo", "Vysoké", "Kaldvik", "Nyborg", "Osterholm", "Sandvika", "Veldhoven", "Zuiderdam", "Aldmere", "Corvina", "Tarnova", "Rivalta", "Pontevara", "Marbourg", "Saint-Aubin"],
  VILLAGES: ["Altdorf", "Ostrov", "Lipa", "Beaulieu", "Neudorf", "Olszyna", "Borgo", "Vela", "Podgora", "Ulmen", "Zabrze", "Marnes", "Kirchau", "Sadova", "Lunde", "Molina", "Brod", "Hagen", "Celina", "Wierzby", "Rudna", "Zelena", "Hradec", "Weiler", "Obernau", "Niederau", "Kleinfeld", "Grosswald", "Lesna", "Dolna", "Gorna", "Brzoza", "Sosnowa", "Villers", "Fontenay", "Courcelles", "Montigny", "Campo", "Fontana", "Ponte Alto", "Rocca", "Valle", "Skov", "Holm", "Vik", "Sund", "Berghem", "Oosterwijk", "Westdorp", "Malin"],
  PEOPLE: ["Copernicus", "Chopin", "Mozart", "Beethoven", "Curie", "Kepler", "Galileo", "Newton", "Darwin", "Pasteur", "Goethe", "Schiller", "Dante", "Petrarch", "Rembrandt", "Vermeer", "Rubens", "Dürer", "Cervantes", "Ibsen", "Grieg", "Sibelius", "Dvořák", "Smetana", "Liszt", "Bartók", "Verdi", "Vivaldi", "Bach", "Handel", "Erasmus", "Descartes", "Pascal", "Voltaire", "Balzac", "Zola", "Hugo", "Molière", "Leibniz", "Gauss", "Euler", "Linnaeus", "Nobel", "Volta", "Marconi", "Gutenberg", "Shakespeare", "Byron", "Kant", "Mendel", "Matejko", "Mickiewicz", "Andersen", "Monet", "Cézanne", "Klimt", "Schubert", "Haydn", "Brahms", "Schumann", "Mendelssohn", "Wagner", "Strauss", "Mahler", "Debussy", "Ravel", "Berlioz", "Bizet", "Puccini", "Rossini", "Janáček", "Nielsen", "Heine", "Lessing", "Herder", "Hölderlin", "Rilke", "Tolstoy", "Chekhov", "Pushkin", "Słowacki", "Sienkiewicz", "Prus", "Reymont", "Čapek", "Němcová", "Andrić", "Prešeren", "Petőfi", "Camões", "Pessoa", "Lorca", "Machado", "Goya", "Velázquez", "Murillo", "Titian", "Raphael", "Donatello", "Botticelli", "Caravaggio", "Tiepolo", "Van Dyck", "Van Gogh", "Renoir", "Degas", "Rodin", "Munch", "Holbein", "Cranach", "Humboldt", "Röntgen", "Siemens", "Ampère", "Fermat", "Laplace", "Lavoisier", "Tycho Brahe", "Ørsted", "Torricelli", "Hevelius", "Comenius", "Montaigne", "Rousseau", "Spinoza", "Hegel", "Fontane", "Lagerlöf", "Strindberg", "Tetmajer", "Kossak", "Moniuszko", "Paderewski", "Skłodowska", "Dickens", "Milton", "Yeats", "Joyce", "Swift", "Burns"],
  CITIES: ["Vienna", "Prague", "Kraków", "Lisbon", "Porto", "Seville", "Turin", "Verona", "Geneva", "Basel", "Munich", "Dresden", "Leipzig", "Hamburg", "Bremen", "Ghent", "Bruges", "Antwerp", "Utrecht", "Delft", "Copenhagen", "Oslo", "Bergen", "Stockholm", "Helsinki", "Riga", "Tallinn", "Vilnius", "Warsaw", "Gdańsk", "Lviv", "Budapest", "Ljubljana", "Zagreb", "Trieste", "Graz", "Salzburg", "Lyon", "Nantes", "Strasbourg", "Rouen", "Reims", "Dijon", "Bordeaux", "Toulouse", "Avignon", "Cologne", "Mainz", "Trier", "Nuremberg", "Augsburg", "Erfurt", "Weimar", "Lübeck", "Rostock", "Szczecin", "Poznań", "Wrocław", "Toruń", "Lublin", "Brno", "Olomouc", "Bratislava", "Košice", "Győr", "Pécs", "Maribor", "Rijeka", "Split", "Padua", "Bologna", "Siena", "Pisa", "Parma", "Mantua", "Genoa", "Ravenna", "Coimbra", "Braga", "Salamanca", "Toledo", "Granada", "Córdoba", "Bilbao", "Leuven", "Mechelen", "Haarlem", "Leiden", "Groningen", "Aarhus", "Odense", "Malmö", "Uppsala", "Turku", "Tartu", "Kaunas", "Bern", "Zurich", "Lucerne", "Innsbruck", "Linz"],
  PLANTS: ["Linden", "Chestnut", "Maple", "Oak", "Birch", "Poplar", "Willow", "Ash", "Elm", "Beech", "Hazel", "Rowan", "Acacia", "Juniper", "Lilac", "Rose", "Tulip", "Violet", "Lavender", "Jasmine", "Heather", "Cherry", "Apple", "Pear", "Plum", "Walnut", "Hawthorn", "Fern", "Ivy", "Clover", "Larch", "Spruce", "Pine", "Hornbeam", "Sycamore", "Mulberry", "Peach", "Apricot", "Hop", "Barberry", "Dogwood", "Elder", "Honeysuckle", "Peony", "Poppy", "Cornflower", "Daisy", "Iris", "Lily", "Magnolia", "Mint", "Sorrel", "Thyme", "Camomile", "Sunflower"],
  LAND: ["Meadow", "Garden", "Orchard", "Vineyard", "Mill", "Chapel", "Brook", "Hill", "Field", "Forest", "Spring", "Bridge", "Convent", "Tower", "Well", "Pond", "Quarry", "Windmill", "Shepherd", "Sunny", "Quiet", "Green", "Long", "Short", "Upper", "Lower", "Old School", "Station", "Barracks", "Brewery", "Brickworks", "Post", "Customs", "Artisan", "Gardener", "Miller", "Weaver", "Potter", "Baker", "Fisherman", "Forester", "Swallow", "Nightingale", "Stork", "Lark", "Skylark", "Falcon", "Deer", "Fox", "Hare", "Rampart", "Moat", "Bastion", "Watchtower", "Toll", "Ferry", "Harvest", "Granary", "Barn", "Smithy", "Bell Tower", "Fountain", "Lime Kiln", "Saltworks", "Clay Pit", "Gravel", "Sand", "Heath", "Marsh", "Reed", "Alder", "Birchwood", "Oakwood", "Cloister", "Priory", "Parish", "Hospital Hill", "School", "Library", "Theatre", "Museum", "Cavalry", "Artillery", "Carpenter", "Locksmith", "Saddler", "Cooper", "Bookbinder", "Clockmaker", "Glassblower", "Beekeeper", "Shepherdess", "Raftsman", "Boatman", "Blackbird", "Robin", "Finch", "Kingfisher", "Heron", "Crane", "Squirrel", "Hedgehog", "Badger"],
  WORKS: ["Foundry", "Factory", "Steelworks", "Warehouse", "Textile", "Engine", "Turbine", "Cable", "Glassworks", "Papermill", "Tannery", "Goods Yard", "Industry", "Workshop", "Assembly", "Freight", "Machine", "Gasworks", "Cement", "Copper"],
  SAINTS: ["St. Nicholas", "St. Anne", "St. Martin", "St. Catherine", "St. Florian", "St. Barbara", "St. James", "St. Michael", "St. Mary", "St. Peter", "St. Stephen", "St. Lawrence", "St. George", "St. Adalbert", "St. Hedwig", "St. Francis", "St. Clare", "St. Roch", "St. Ursula", "Holy Cross", "Holy Trinity", "All Saints", "Sacred Heart", "Corpus Christi"],
  QUARTERS: ["Vineyards", "Mill Quarter", "Upper Town", "Gardens", "St. Anne", "St. Martin", "New Town", "Weavers' Quarter", "Castle Hill", "Orchards", "King's Meadow", "Linden Quarter", "Brewery Quarter", "St. Barbara", "Windmills", "Hillside", "Stone Bridge", "Abbey Fields", "Bastion", "Northern Quarter", "Rosengarten", "Belvedere", "Green Hills", "Long Meadow", "Birch Estate", "Sun Estate", "Garden City", "Old Brickworks", "Copernicus Estate", "Forest Edge", "Three Oaks", "Bird Estate"],
  VILLAGE_ENDS: ["dorf", "hof", "feld", "au"],
  RIVERS: ["Alba", "Vela", "Morava", "Lahn", "Sava", "Dora", "Isara", "Nida", "Warta", "Lys", "Aare", "Elda"],
  LAKES: ["Selene", "Marien", "Orta", "Balta", "Verena", "Mira"],
  BAYS: ["Amber", "Northern", "St. Olaf's", "Silver"],
  BEACHES: [],
  SQUARES: ["Cathedral", "Castle", "Flower", "Corn", "Theatre", "Fountain", "Old Mint", "Abbey", "Poets'", "Grain", "Fish", "Wool"],
};

/** "St. Anne's", "St. Nicholas'", "Holy Cross". */
const ofSaint = (s: string): string => (/^St\./.test(s) ? (s.endsWith("s") ? `${s}'` : `${s}'s`) : s);

/** Streets and promenades along a Mediterranean beach. */
const SEA_STREETS = ["Seafront Boulevard", "Beach Road", "Lido Street", "Marine Parade", "Coral Coast Road", "Sea Street", "Bathers' Street", "Sandy Road", "Shore Road", "Bay Street"];
const LAKE_STREETS = ["Lakeside Boulevard", "Beach Road", "Shore Road", "Bathers' Street", "Sandy Road", "Boathouse Street", "Reed Street", "Lake Street"];

/** Draws names, each only once. */
class Pool {
  private used = new Set<string>();
  constructor(private rng: Rng) {}
  claim(name: string): boolean {
    if (this.used.has(name)) return false;
    this.used.add(name);
    return true;
  }
  take(make: () => string, tries = 30): string | null {
    for (let k = 0; k < tries; k++) { const n = make(); if (this.claim(n)) return n; }
    return null;
  }
  pick<T>(xs: readonly T[]): T { return this.rng.pick(xs); }
}

export function euroNames(city: City, base: CityNames, rng: Rng): CityNames {
  const south = city.params.med ? southernWords(city.params.seed, city.terrain.water.includes(WATER.sea)) : null, words: NameWords = south ?? EURO_WORDS;
  const { TOWN_A, TOWN_B, TOWN_WHOLE, VILLAGES, PEOPLE, CITIES, PLANTS, LAND, WORKS, SAINTS, QUARTERS, VILLAGE_ENDS, RIVERS, LAKES, BAYS, BEACHES, SQUARES } = words;
  const nm = new Pool(rng), sea = city.terrain.water.includes(WATER.sea);
  const t = city.terrain, d = city.density, ot = city.oldTown!;
  const old = base.city;
  const name = rng.next() < 0.5 ? nm.pick(TOWN_A) + nm.pick(TOWN_B) : nm.pick(TOWN_WHOLE);
  const zoneAt = (p: P2) => city.zoning.zone[cellIndex(t, p[0], p[1])];

  // Streets.
  const renamed = new Map<string, string>();
  const middle = (s: NamedStreet): P2 => s.path[s.path.length >> 1];
  const local = (s: NamedStreet): string => {
    if (d.resort && byBeach(s)) { const n = nm.take(() => nm.pick(sea ? SEA_STREETS : LAKE_STREETS), 12); if (n) return n; }
    const p = middle(s), zone = zoneAt(p), f = farOut(d, p[0], p[1]);
    const suffix = s.lengthM < 130 ? ["Lane", "Lane", "Close", "Row"] : f > 0.75 ? ["Street", "Street", "Lane", "Road", "Way"] : ["Street", "Street", "Street", "Street", "Lane"];
    if (/^(Railroad|Rail|Track|Depot|Front)/.test(s.name)) { const n = nm.take(() => nm.pick(["Station Street", "Railway Street", "Locomotive Street", "Platform Street", "Signal Street", "Junction Street"]), 8); if (n) return n; }
    const pools = zone === ZONE.industrial ? [WORKS] : south && f < 0.55 ? [PEOPLE, PEOPLE, PEOPLE, SAINTS, LAND, CITIES, south.DATES, PLANTS] : f < 0.55 ? [PEOPLE, PEOPLE, CITIES, LAND, SAINTS] : [PLANTS, LAND, PLANTS, PEOPLE, CITIES];
    return nm.take(() => { const pool = nm.pick(pools), w = nm.pick(pool); return `${ofSaint(w)} ${nm.pick(suffix)}`; }, 40)
      ?? nm.take(() => `${nm.pick(["Upper", "Lower", "New", "Old", "Little", "Great", "North", "South", "East", "West"])} ${nm.pick([...PLANTS, ...LAND, ...PEOPLE, ...CITIES])} ${nm.pick(["Street", "Lane", "Road"])}`, 200)
      ?? `Street ${renamed.size + lanes.size + 1}`;
  };
  /** Whether a street runs along the beach. */
  const byBeach = (s: NamedStreet): boolean => {
    const on = s.path.filter(([x, y]) => [[18, 0], [-18, 0], [0, 18], [0, -18]].some(([a, b]) => shoreAt(d.resort, x + a, y + b) === SHORE.beach)).length;
    return s.lengthM > 150 && on > 0.6 * s.path.length;
  };
  const motorway = `A${rng.int(1, 9)}`;
  const arterial = (s: NamedStreet): string => {
    const ringR = s.path.map((p) => M.hypot(p[0] - ot.centre[0], p[1] - ot.centre[1]));
    const lo = Math.min(...ringR), hi = Math.max(...ringR);
    let turn = 0;
    for (let k = 1; k < s.path.length; k++) {
      const a = M.atan2(s.path[k - 1][1] - ot.centre[1], s.path[k - 1][0] - ot.centre[0]), b = M.atan2(s.path[k][1] - ot.centre[1], s.path[k][0] - ot.centre[0]);
      turn += M.atan2(M.sin(b - a), M.cos(b - a));
    }
    if (/^Airport/.test(s.name) && nm.claim("Airport Road")) return "Airport Road";
    if (/^Harbor/.test(s.name) && nm.claim("Harbour Street")) return "Harbour Street";
    if (hi < 1.7 * ot.radiusM && hi - lo < 0.9 * ot.radiusM && Math.abs(turn) > 0.5) return "Ring Boulevard";
    // Round the city rather than out of it.
    if (Math.abs(turn) > 0.45 && hi - lo < 0.5 * hi) {
      const f = farOut(d, middle(s)[0], middle(s)[1]);
      return city.params.euro!.rings > 2 && f < 0.55 ? "Middle Ring" : "Outer Ring";
    }
    return nm.take(() => `${nm.pick(CITIES)} ${nm.pick(["Avenue", "Road", "Road"])}`, 30) ?? nm.take(() => `${nm.pick(PEOPLE)} Avenue`, 60) ?? `Route ${rng.int(200, 990)}`;
  };
  /** A lane of a Mediterranean old town; one that climbs is a flight of steps. */
  const laneWords = south ? [...south.LANES, ...south.SAINTS.map(ofSaint)] : [];
  let laneCount = 0;
  const lane = (s: NamedStreet): string => {
    const a = s.path[0], b = s.path[s.path.length - 1], rise = Math.abs(heightAt(t, a[0], a[1]) - heightAt(t, b[0], b[1])) / Math.max(20, M.hypot(a[0] - b[0], a[1] - b[1]));
    // Every word once before any comes back.
    for (let k = laneWords.length - 1; laneCount % laneWords.length === 0 && k > 0; k--) { const m = Math.floor(rng.next() * (k + 1)); [laneWords[k], laneWords[m]] = [laneWords[m], laneWords[k]]; }
    for (let k = 0; k < 40; k++) {
      const n = `${laneWords[laneCount++ % laneWords.length]} ${rise > 0.085 ? "Steps" : nm.pick(["Lane", "Lane", "Alley", "Street", "Passage"])}`;
      if (nm.claim(n)) return n;
    }
    return local(s);
  };
  const longest = [...base.streets].sort((a, b) => b.lengthM - a.lengthM);
  // Lanes keep their old-town names, one to each: pieces of one lane share it, and a lane elsewhere that
  // drew the same name gets another.
  const lanes = new Map<NamedStreet, string>();
  const touch = (a: NamedStreet, b: NamedStreet) => a.path.some((p) => b.path.some((q) => M.hypot(p[0] - q[0], p[1] - q[1]) < 25));
  for (const s of longest) {
    if (s.cls === "lane") {
      const same = [...lanes].find(([o]) => o.name === s.name && touch(o, s));
      if (south) { lanes.set(s, same ? same[1] : lane(s)); continue; }
      const n = s.name.replace(/ St$/, " Street").replace(/^Saint (\w+)/, (_, w: string) => ofSaint(`St. ${w}`));
      lanes.set(s, same ? same[1] : nm.claim(n) ? n : local(s));
      continue;
    }
    const key = `${s.cls}|${s.name}`;
    if (renamed.has(key)) continue;
    if (s.cls === "highway") renamed.set(key, motorway);
    else if (s.cls === "ramp") renamed.set(key, s.name.replace(/^(I-|US )\d+/, motorway));
    else if (s.cls === "arterial") renamed.set(key, arterial(s));
    else renamed.set(key, local(s));
  }
  const streets = base.streets.map((s): NamedStreet => ({
    ...s, name: lanes.get(s) ?? renamed.get(`${s.cls}|${s.name}`)!, ...(s.shield ? { shield: { kind: "motorway", ref: motorway } } : {}),
  }));

  // Places.
  const parks = new Pool(rng);
  let schools = 0, high = 0, church = 0, fire = 0;
  const first = rng.int(0, PEOPLE.length - 1);
  const saints = [...SAINTS];
  for (let k = saints.length - 1; k > 0; k--) { const m = Math.floor(rng.next() * (k + 1)); [saints[k], saints[m]] = [saints[m], saints[k]]; }
  const at = (p: PlaceLabel, q: { x: number; y: number } | null | undefined) => !!q && M.hypot(p.x - q.x, p.y - q.y) < 1;
  const station = city.transport.rail?.station?.centre, field = city.transport.airport;
  const landmark = (p: PlaceLabel) => (city.landmarks ?? []).find((l) => at(p, l))?.kind;
  const place = (p: PlaceLabel): string => {
    const n = p.name;
    if (p.kind === "landmark") {
      // What stands there says more than what it was called.
      if (station && at(p, { x: station[0], y: station[1] })) return `${name} ${d.centres.length > 1 && city.params.population >= 20_000 ? "Main Station" : "Station"}`;
      if (field && at(p, { x: (field.axis[0][0] + field.axis[1][0]) / 2, y: (field.axis[0][1] + field.axis[1][1]) / 2 })) return `${name} ${field.lengthM >= 2000 ? "Airport" : "Airfield"}`;
      const kind = landmark(p);
      if (kind === "high") return `${PEOPLE[(high++ * 7 + first) % PEOPLE.length]} ${high % 3 === 2 ? "Lyceum" : "Secondary School"}`;
      if (kind === "theatre" && south) return nm.take(() => nm.pick(south.own.theatres)) ?? `${name} Theatre`;
      if (kind === "mall") return nm.take(() => `Galeria ${nm.pick(["Nova", "Europa", "Victoria", "Centrum", "Solaris"])}`) ?? `Galeria ${name}`;
      if (/(Marina|Yacht Club)$/.test(n)) return `${name} Marina`;
      if (kind === "hospital") return city.campus ? "University Hospital" : nm.take(() => nm.pick([`${name} Hospital`, "City Hospital", "Regional Hospital", `${ofSaint(nm.pick(SAINTS.filter((x) => /^St\./.test(x))))} Hospital`])) ?? `${name} Hospital`;
    }
    if (p.kind === "downtown") return "Old Town";
    if (p.kind === "water") return n.replace(/^Lake .*$/, () => waters("Lake")).replace(/^.* (River|Lake|Bay|Sound|Creek)$/, (_, w: string) => waters(w));
    if (p.kind === "park") {
      const own = shoreNames?.get(`${p.x},${p.y}`);
      if (own) return own;
      const what = /Playground/.test(n) ? "Playground" : /Regional|Open Space/.test(n) ? "City Forest" : null;
      return parks.take(() => `${nm.pick([...PLANTS, ...LAND, ...PEOPLE])} ${what ?? nm.pick(["Park", "Park", "Gardens", "Green"])}`, 60) ?? n;
    }
    if (p.kind === "district") {
      const c = d.centres.slice(1).find((s) => M.hypot(s.x - p.x, s.y - p.y) < 700);
      if (c && !villages.has(c)) { const v = nm.take(() => nm.pick(VILLAGES)); if (v) { villages.set(c, v); return v; } }
      if (/Industrial|Business Park|Warehouse|Rail Yards|Foundry/.test(n)) return nm.take(() => `${nm.pick(WORKS)} ${nm.pick(["Quarter", "Industrial Estate"])}`) ?? n;
      if (/^(Riverside|Lakeside)$/.test(n) && nm.claim(n)) return n;
      return nm.take(() => nm.pick(QUARTERS), 40) ?? nm.take(() => `${nm.pick(PLANTS)} Estate`, 40) ?? n;
    }
    // Landmarks: by what they are.
    if (/Elementary/.test(n)) return `Primary School No. ${++schools}`;
    if (/(Middle|High) School|Academy/.test(n)) return `${PEOPLE[(high++ * 7 + first) % PEOPLE.length]} Secondary School`;
    if (/Church|Chapel|Our Lady|Episcopal|Baptist|Methodist|Cathedral|Tabernacle|Presbyterian|Lutheran|Temple|St\. /.test(n) && !/Hospital|Cemetery/.test(n)) {
      const own = ofSaint(saints[church++ % saints.length]);
      return church === 1 ? `${own} Cathedral` : `${own} Church`;
    }
    if (/Fire Station/.test(n)) return `Fire Station ${++fire}`;
    if (/Cemetery|Memorial|Gardens of|Lawn/.test(n)) return nm.take(() => `${nm.pick([...PLANTS, ...LAND])} Cemetery`) ?? n;
    if (/Mall|Galleria|Shopping|Town Center|Plaza/.test(n)) return nm.take(() => `Galeria ${nm.pick(["Nova", "Europa", "Victoria", "Centrum", "Solaris"])}`) ?? n;
    if (/University|College/.test(n)) return `University of ${name}`;
    if (/Opera|Performing|Theat|Concert/.test(n)) return `${name} Opera`;
    if (/Power|Generating|Energy/.test(n)) return `${name} Power Station`;
    if (/Airport|Airfield/.test(n) || /Field$/.test(n) && airfield(p)) return `${name} Airport`;
    if (city.transport.port?.harbour && n.startsWith("Port of ")) return `${name} Harbour`;
    if (/Port|Harbor|Terminal|Marina|Dock/.test(n) && !/Fort|Newport/.test(n.replace(old, ""))) return n.replace(old, name).replace(/Harbor/g, "Harbour");
    if (/Field|Stadium|Arena|Park|Coliseum|Center/.test(n)) return nm.take(() => nm.pick(["City Stadium", "Olympia Arena", "Municipal Arena"])) ?? n;
    return n.replace(old, name);
  };
  const villages = new Map<object, string>();
  const airfield = (p: PlaceLabel) => { const a = city.transport.airport?.site; return !!a && M.hypot(a[0][0] - p.x, a[0][1] - p.y) < 3000 && a.some((q) => M.hypot(q[0] - p.x, q[1] - p.y) < 1600); };
  const water = new Map<string, string>();
  const waters = (kind: string): string => {
    let w = water.get(kind);
    if (!w) water.set(kind, (w = kind === "River" || kind === "Creek" ? `River ${nm.pick(RIVERS)}`
      : kind === "Lake" ? (south ? nm.pick(LAKES) : `Lake ${nm.pick(LAKES)}`) : south ? nm.pick(BAYS) : `${nm.pick(BAYS)} Bay`));
    return w;
  };
  // Promenades and beaches of a Mediterranean city keep their own names on the map.
  const walks = city.params.med ? (base.waterfront?.promenades ?? []).map(() => nm.take(() => nm.pick(south!.WALKS), 24) ?? `${nm.take(() => nm.pick(PLANTS)) ?? name} Promenade`) : [];
  const sands = city.params.med ? (base.waterfront?.beaches ?? []).map((_, i) => nm.take(() => `${nm.pick(BEACHES)} Beach`, 30) ?? nm.take(() => `${nm.pick(PLANTS)} Beach`, 60) ?? `Beach ${i + 1}`) : [];
  const shoreNames = city.params.med ? new Map<string, string>() : null;
  if (shoreNames && base.waterfront) {
    const { promenades, beaches } = base.waterfront;
    for (const p of base.places) if (p.kind === "park") {
      const i = promenades.indexOf(p.name), k = beaches.indexOf(p.name);
      if (i >= 0) shoreNames.set(`${p.x},${p.y}`, walks[i]);
      else if (k >= 0) shoreNames.set(`${p.x},${p.y}`, sands[k]);
    }
  }
  // The church on the market square is the cathedral, so it is named first.
  const rank = (p: PlaceLabel) => (p.kind === "landmark" ? 1 + M.hypot(p.x - ot.centre[0], p.y - ot.centre[1]) / 1e6 : 0);
  const order = base.places.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i);
  const places = [...base.places];
  for (const { p, i } of order) places[i] = { ...p, name: place(p), ...(p.kind === "downtown" ? { x: ot.centre[0], y: ot.centre[1] } : {}) };
  // The villages outside go by their own names, whatever their streets were counted under.
  for (const v of d.villages ?? []) {
    for (let k = places.length - 1; k >= 0; k--) if (places[k].kind === "district" && M.hypot(places[k].x - v.x, places[k].y - v.y) < v.radiusM + 150) places.splice(k, 1);
    const own = nm.take(() => nm.pick(VILLAGES), 60) ?? nm.take(() => nm.pick(TOWN_A) + nm.pick(VILLAGE_ENDS), 60);
    if (own) places.push({ name: own, kind: "district", x: v.x, y: v.y, sizeM: 3 * v.radiusM });
  }
  if (d.business) places.push({ name: "Business District", kind: "district", x: d.business.x, y: d.business.y, sizeM: 450 });
  const hall = city.buildings.find((b) => b.kind === "townhall");
  const RUINS = ["Roman Ruins", "Archaeological Park", "Ancient Ruins", "Old Forum"];
  const PUBLIC = ["City Museum", "Public Library", "District Court", "Covered Market", "Music School", "Savings Bank", "Main Post Office", "City Baths", "Concert Hall", "Art Gallery", "Land Registry", "College of Commerce", "Academy of Fine Arts", "Customs House", "Chamber of Trade", "Archive", "County Hall", "Science Museum", "Polytechnic", "Natural History Museum"];
  for (const l of city.landmarks ?? []) {
    if (l.kind === "civic") { const n = PUBLIC.find((q) => nm.claim(q)); if (n) places.push({ name: n, kind: "landmark", x: l.x, y: l.y, sizeM: 45 }); }
    if (l.kind === "ruins") places.push({ name: RUINS[l.parcel % RUINS.length], kind: "landmark", x: l.x, y: l.y, sizeM: 50 });
    if (l.kind === "castle") places.push({ name: `${name} Castle`, kind: "landmark", x: l.x, y: l.y, sizeM: 90 });
    if (l.kind === "retailpark") places.push({ name: nm.take(() => `${nm.pick([...LAND, "North", "South", "East", "West"])} Retail Park`) ?? "Retail Park", kind: "landmark", x: l.x, y: l.y, sizeM: 90 });
  }
  if (hall) places.push({ name: "Town Hall", kind: "landmark", x: ot.centre[0], y: ot.centre[1], sizeM: 40 });
  (city.squares ?? []).forEach((s, i) => {
    if (s.kind === "market") return;
    const c = s.kind === "village" ? d.centres.slice(1).find((q) => M.hypot(q.x - s.centre[0], q.y - s.centre[1]) < 320) : undefined;
    const v = c && villages.get(c);
    s.name = v ? `${v} Market` : nm.take(() => (south ? nm.pick(SQUARES) : `${nm.pick(SQUARES)} Square`)) ?? `Square ${i}`;
    places.push({ name: s.name, kind: "landmark", x: s.centre[0], y: s.centre[1], sizeM: 45 });
  });
  if (city.params.med) places.push(...nameVenues(city, south!.own, rng));
  return {
    ...base, city: name, streets, places,
    waterLines: base.waterLines.map((w) => ({ ...w, name: waters("River") })),
    ...(base.waterfront ? { waterfront: { promenades: city.params.med ? walks : base.waterfront.promenades.map((_, i) => (i ? `Promenade ${i + 1}` : "Promenade")), beaches: city.params.med ? sands : base.waterfront.beaches.map((_, i) => (i ? `Beach ${i + 1}` : "City Beach")), ...(base.waterfront.marina ? { marina: `${name} Marina` } : {}) } } : {}),
  };
}
