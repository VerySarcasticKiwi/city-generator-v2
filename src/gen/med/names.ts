/** The words that Mediterranean places are named with: those of the city's own country (./flavours) and
 * plain ones that suit them all. How they are put together is the same as for other European cities,
 * see ../euro/names. */

import type { NameWords } from "../euro/names";
import { flavourOf, type Flavour } from "./flavours";

const PLANTS = ["Olive", "Orange", "Lemon", "Almond", "Fig", "Pomegranate", "Cypress", "Pine", "Palm", "Plane Tree", "Laurel", "Myrtle", "Oleander", "Bougainvillea", "Jasmine", "Lavender", "Rosemary", "Thyme", "Sage", "Oregano", "Basil", "Fennel", "Caper", "Carob", "Mulberry", "Pistachio", "Apricot", "Peach", "Medlar", "Quince", "Vine", "Hibiscus", "Mimosa", "Eucalyptus", "Acacia", "Tamarisk", "Juniper", "Holm Oak", "Cork Oak", "Agave", "Aloe", "Geranium", "Carnation", "Rose", "Iris", "Poppy", "Broom", "Heather", "Wisteria", "Anemone", "Cistus", "Pepper Tree", "Mandarin", "Bitter Orange", "Strawberry Tree", "Verbena"];
const LAND = ["Vineyard", "Orchard", "Olive Press", "Mill", "Windmill", "Chapel", "Hill", "Spring", "Fountain", "Cistern", "Well", "Aqueduct", "Convent", "Tower", "Watchtower", "Sunset", "Sunrise", "Sirocco", "Mistral", "Zephyr", "Levante", "Quarry", "Marble", "Lime Kiln", "Threshing Floor", "Terrace", "Garden", "Arcade", "Loggia", "Belvedere", "Amphitheatre", "Forum", "Bastion", "Rampart", "Fortress", "Customs", "Potter", "Weaver", "Silk", "Lacemaker", "Goldsmith", "Baker", "Shepherd", "Beekeeper", "Swallow", "Swift", "Falcon", "Owl", "Kingfisher", "Cicada", "Lizard", "Tortoise", "Goat", "Donkey", "Sunny", "Quiet", "Long", "Short", "Upper", "Lower", "Station", "School", "Library", "Theatre", "Museum", "Parish", "Priory", "Cloister", "Bell Tower", "Siesta", "Bridge", "Sundial", "Wine Press", "Dry Wall", "Hoopoe", "Nightingale", "Harvest", "Muleteer", "Stonecutter", "Basket Weaver",
  "~Lighthouse", "~Lagoon", "~Cape", "~Cove", "~Cliff", "~Harbour View", "~Sea View", "~Saltworks", "~Arsenal", "~Anchor", "~Mariner", "~Fisherman", "~Sponge Diver", "~Netmaker", "~Shipwright", "~Rope Walk", "~Pilot", "~Coral", "~Seagull", "~Cormorant", "~Dolphin", "~Octopus", "~Seahorse", "~Ferry"];
const WORKS = ["Foundry", "Factory", "Warehouse", "Olive Oil", "Winery", "Ceramics", "Tile Works", "Marble Works", "Cement", "Cold Store", "Citrus", "Packing House", "Goods Yard", "Industry", "Workshop", "Assembly", "Freight", "Cable", "Brickyard", "Flour Mill", "Almond Mill", "Soap Works", "~Cannery", "~Boatyard", "~Dry Dock"];
const QUARTERS = ["Vineyards", "Upper Town", "Gardens", "New Town", "Potters' Quarter", "Castle Hill", "Orange Groves", "Olive Hill", "Windmills", "Hillside", "Aqueduct", "The Pines", "Bastion", "Northern Quarter", "Belvedere", "Garden City", "Sun Estate", "The Cypresses", "Three Olives", "Almond Hill", "The Terraces", "Threshing Floors", "The Cisterns", "Fig Tree Hill", "Convent Gardens", "Tanners' Quarter", "Station Quarter", "Quarries", "South Slope", "Seven Springs", "~Fishermen's Quarter", "~Marina Quarter", "~Old Saltworks", "~Lighthouse", "~Arsenal", "~Sailors' Quarter"];
/** Beaches: colour, sand and trees. */
const BEACHES = ["Golden", "White", "Palm", "Pine", "Little", "Long", "Shell", "Pebble", "Sunset", "Tamarisk", "Old Town", "Red Rock", "~Fishermen's", "~Lighthouse", "~Coral", "~Lido", "~Dolphin", "~Saltworks"];
const LAKE_WALKS = ["Lakeside Promenade", "Lower Promenade", "Upper Promenade", "Sunset Promenade", "Swans' Walk", "Willow Walk", "Reed Walk", "Boathouse Walk"];

/** What the lanes of an old town are called after: trades, things that stood there, stories. */
const LANES = ["Potters'", "Weavers'", "Coppersmiths'", "Goldsmiths'", "Tanners'", "Basket Makers'", "Bakers'", "Butchers'", "Barbers'", "Saddlers'", "Dyers'", "Silk Weavers'", "Candle Makers'", "Knife Grinders'", "Water Carriers'", "Muleteers'", "Oil Merchants'", "Wine Merchants'", "Spice Sellers'", "Perfumers'", "Cobblers'", "Hatters'", "Scribes'", "Lute Makers'", "Glassblowers'", "Lacemakers'", "Tile Makers'", "Stonecutters'", "Pilgrims'", "Canons'", "Nuns'", "Friars'", "Poets'", "Widow's", "Jewish Quarter", "Moorish Gate", "Bishop's", "Magistrate's", "Governor's", "Old Mint", "Old Prison", "Old Hospital", "Old Baths", "Old Synagogue", "Grain Store", "Bread Oven", "Olive Press", "Wine Cellar", "Three Wells", "Dry Well", "Sweet Well", "Cistern", "Fountain", "Blind Arch", "Low Arch", "Two Arches", "Twelve Arches", "Vaulted", "Covered", "Crooked", "Narrow", "Steep", "Hidden", "Elbow", "Thread", "Cats'", "Doves'", "Swallows'", "Rooster", "Black Goat", "White Horse", "Lion", "Two Lions", "Owl's", "Serpent", "Moon", "Half Moon", "Sun", "Star", "Shadow", "Silence", "Sighs", "Farewell", "Patience", "Good Air", "Bitter Orange", "Lemon Tree", "Fig Tree", "Old Vine", "Jasmine", "Basil", "Pomegranate", "Cypress", "Laurel", "Caper", "Mulberry", "Red Door", "Green Door", "Blue Door", "Iron Gate", "Marble Step", "Mosaic", "Column", "Broken Column", "Temple", "Forum", "Theatre", "Castle", "Keep", "Bastion", "Rampart", "Watchtower", "Bell Tower", "Clock Tower", "Cathedral", "Baptistery", "Cloister", "Hermit's", "Seven Steps", "Hundred Steps", "Long Stair", "Upper Market", "Lower Market", "Herb Market", "Fish Market", "Mercers'", "Lantern", "Loggia", "Balcony", "Sundial", "Relic", "Angel", "Three Kings", "Holy Ghost", "Rosary", "Bones", "Philosopher's", "Physician's", "Alchemist's", "Notary's", "Turk's", "Venetian", "Genoese", "Catalan", "Saracen", "Knights'", "Falconer's", "Captain's",
  "~Fishermen's", "~Sailors'", "~Net Menders'", "~Rope Makers'", "~Caulkers'", "~Sponge Divers'", "~Coral Workers'", "~Salt", "~Anchor", "~Mermaid", "~Corsairs'", "~Customs House", "~Harbour Gate", "~Shipwrights'", "~Pilots'", "~Oar Makers'"];

export interface SouthernWords extends NameWords {
  own: Flavour;
  LANES: readonly string[];
  WALKS: readonly string[];
  DATES: readonly string[];
}

/** The words for a city. The sea is only for cities that have one. */
export function southernWords(seed: number, sea: boolean): SouthernWords {
  const at = (xs: readonly string[]): string[] => xs.filter((x) => sea || x[0] !== "~").map((x) => x.replace("~", ""));
  const f = flavourOf(seed);
  const own: Flavour = { ...f, towns: at(f.towns), villages: at(f.villages), saints: at(f.saints), squares: at(f.squares), tables: at(f.tables) };
  return {
    own, TOWN_A: f.townA, TOWN_B: f.townB, TOWN_WHOLE: own.towns, VILLAGES: own.villages, VILLAGE_ENDS: f.villageEnds,
    PEOPLE: f.people, CITIES: f.cities, SAINTS: own.saints, RIVERS: f.rivers, LAKES: f.lakes, BAYS: f.bays, SQUARES: own.squares, DATES: f.dates,
    PLANTS, LAND: at(LAND), WORKS: at(WORKS), QUARTERS: at(QUARTERS), BEACHES: at(BEACHES), LANES: at(LANES), WALKS: sea ? f.walks : LAKE_WALKS,
  };
}
