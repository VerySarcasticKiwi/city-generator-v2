/** Names of the hotels, restaurants and beach bars by the sea. */

import type { City } from "../types";
import type { Building } from "../buildings";
import { ringCentroid, type P2 } from "../geom";
import type { PlaceLabel } from "../names";
import type { Rng } from "../rng";

const HOTELS = ["Miramar", "Bella Vista", "Riviera", "Belvedere", "Neptune", "Poseidon", "Playa Azul", "Costa Dorada", "Sirena", "Las Palmas", "Mediterráneo", "Excelsior", "Astoria", "Bristol", "Continental", "Splendid", "Aurora", "Calypso", "Nausicaa", "Ulysses", "Delfino", "Corallo", "Stella Maris", "Sol y Mar", "Bahía", "Levante", "Poniente", "Regina", "Flamingo", "Jasmine", "Olympia", "Athena", "Apollo", "Thalassa", "Kyma", "Meltemi", "Adriatic", "Lido", "Baia Blu", "Panorama", "Mirador", "Paradiso", "Smeraldo", "Perla", "Bougainvillea", "Mimosa", "Azzurro", "Terramar", "Galini", "Ariadne", "Triton", "Alba", "Tramontana", "Ambra", "Oasis", "Santa Lucia", "Gabbiano", "Horizon", "Belle Plage", "Les Pins", "Eden", "Jadran", "Galeb", "Zefiro", "Amfora", "Pinos", "Marbella Sol", "Nereid", "Almirante", "Conchiglia"];
const DINERS: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["Trattoria", "Osteria", "Ristorante", "Pizzeria"], ["da Gino", "da Rosa", "del Porto", "La Lanterna", "Il Pescatore", "Al Molo", "Vesuvio", "La Vela", "Due Sorelle", "da Enzo"]],
  [["Taverna", "Ouzeri", "Psarotaverna"], ["Kyma", "Nikos", "Eleni", "O Faros", "Glaros", "To Limani", "Dimitris", "Akrogiali", "Meltemi", "Sofia"]],
  [["Casa", "Bodega", "Mesón"], ["Pepe", "Carmen", "Paco", "Lola", "Marinero", "Rafael", "Manolo", "Los Arcos", "Remedios", "Julián"]],
  [["Chez", "Bistro"], ["Marius", "Fanny", "Marcel", "Odette", "Honoré", "Josette", "Lucien", "Mireille"]],
  [["Konoba"], ["Luka", "Mornar", "Riva", "Barba Ive", "Maslina", "Galeb", "Bura", "Sidro"]],
  [["Café", "Gelateria"], ["Central", "Marina", "Venezia", "Paradiso", "Riviera", "Aurora", "Arlecchino", "Sorrento"]],
];
const BARS = ["Sunset", "La Ola", "Bagni Nettuno", "Bagni Aurora", "El Delfín", "Coco", "Siesta", "Playa", "La Plage", "Barracuda", "Pineapple", "Mojito", "Sirocco", "Blue Wave", "Lido", "Medusa", "Tortuga", "Coral", "Pirata", "Calypso", "Salt", "La Concha", "Palapa", "Anemone"];
/** Names that every town has one of; further ones are numbered by a second word. */
const MORE = ["", " II", " Playa", " Mar", " Garden", " Beach", " Park", " Sur", " Norte"];

export function nameVenues(city: City, rng: Rng): PlaceLabel[] {
  const used = new Set<string>(), out: PlaceLabel[] = [];
  const take = (make: () => string): string => {
    for (let k = 0; k < 60; k++) { const n = make() + MORE[k < 12 ? 0 : Math.min(MORE.length - 1, 1 + Math.floor((k - 12) / 6))]; if (!used.has(n)) { used.add(n); return n; } }
    return make();
  };
  const diner = () => { const [first, last] = rng.pick(DINERS); return `${rng.pick(first)} ${rng.pick(last)}`; };
  const label = (name: string, at: P2, sizeM: number) => out.push({ name, kind: "venue", x: at[0], y: at[1], sizeM });
  for (const b of city.buildings) {
    if (b.kind === "hotel") {
      b.name = take(() => { const n = rng.pick(HOTELS), u = rng.next(); return isResort(b) ? `${n} Resort` : b.footprintM2 < 420 ? `${u < 0.5 ? "Pension" : "Hotel"} ${n}` : u < 0.12 ? `Grand Hotel ${n}` : u < 0.28 ? `${n} Apartments` : `Hotel ${n}`; });
      label(b.name, ringCentroid(b.outer), 60);
    } else if (b.kind === "restaurant") {
      b.name = b.parcel < 0 ? take(() => `${rng.pick(BARS)} Beach Bar`) : take(diner);
      label(b.name, ringCentroid(b.outer), b.parcel < 0 ? 34 : 26);
    }
  }
  const bars = city.buildings.filter((b) => b.kind === "restaurant" && b.parcel < 0);
  for (const t of city.seafront?.terraces ?? []) {
    const c = ringCentroid(t.ring), bar = bars.find((b) => { const q = ringCentroid(b.outer); return Math.abs(q[0] - c[0]) < 12 && Math.abs(q[1] - c[1]) < 12; });
    t.name = bar?.name ?? take(diner);
    if (!bar) label(t.name, c, 22);
  }
  return out;
}

/** Hotels with wings round their garden. */
export const isResort = (b: Building): boolean => b.kind === "hotel" && b.outer.length > 4;
