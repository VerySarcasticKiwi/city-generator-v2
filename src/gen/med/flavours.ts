/** The five countries a Mediterranean city can lie in. A city keeps to one of them, from the name of the
 * town to the signs over the restaurants. Street and place words stay English, so that the map reads the
 * same for everybody.
 *
 * Names that start with "~" speak of the sea and are for cities on the coast only. */

export interface Flavour {
  id: "spanish" | "italian" | "french" | "greek" | "croatian";
  towns: readonly string[];
  /** Two halves of a town's name. */
  townA: readonly string[]; townB: readonly string[];
  villages: readonly string[]; villageEnds: readonly string[];
  people: readonly string[];
  /** The country's own cities, which its main roads lead to. */
  cities: readonly string[];
  /** Days that streets are named after. */
  dates: readonly string[];
  saints: readonly string[];
  rivers: readonly string[]; lakes: readonly string[]; bays: readonly string[];
  squares: readonly string[];
  walks: readonly string[];
  theatres: readonly string[];
  /** Kinds of eating place and what they are called after; kinds of cafe. */
  diners: readonly string[]; tables: readonly string[];
  cafes: readonly string[];
  hotels: readonly string[];
  /** Beach bars: what goes before and after the name, and the names. */
  bar: readonly [string, string]; bars: readonly string[];
}

const SPANISH: Flavour = {
  id: "spanish",
  towns: ["Alcazora", "Benicala", "Torrevella", "Almadora", "Villaluz", "Montesol", "Santa Oliva", "Calafría", "Arroyo Blanco", "Puentealta", "Los Almendros", "Valdemora", "~Villamar", "~Cala Dorada", "~San Telmo", "~Puerto Luna", "~Salinas del Rey", "~Punta Serena"],
  townA: ["Villa", "Torre", "Monte", "Castel", "Campo", "Fuente", "Alba", "Valde"], townB: ["dorada", "nueva", "clara", "verde", "blanca", "luz", "real", "mora"],
  villages: ["Alquería", "Benimar", "La Vega", "Los Olivos", "El Pinar", "Las Palmas", "Puebla", "La Torre", "Almazara", "Els Pins", "Vilanova", "El Molino", "Fuensanta", "La Encina", "Las Eras", "Benirrama", "Los Llanos", "Alcudia Vieja", "El Romeral", "La Ermita", "~Cala Blanca", "~La Marina", "~El Faro"],
  villageEnds: [" Alta", " Baja", " Vieja", " Nueva"],
  people: ["Cervantes", "Lope de Vega", "Calderón", "Quevedo", "Góngora", "Garcilaso", "Lorca", "Machado", "Alberti", "Unamuno", "Galdós", "Clarín", "Baroja", "Azorín", "Bécquer", "Rosalía de Castro", "Pardo Bazán", "Zorrilla", "Espronceda", "Goya", "Velázquez", "Murillo", "Zurbarán", "Ribera", "El Greco", "Picasso", "Miró", "Dalí", "Gris", "Sorolla", "Fortuny", "Gaudí", "Albéniz", "Falla", "Granados", "Turina", "Rodrigo", "Casals", "Segovia", "Tárrega", "Ramon Llull", "Verdaguer", "Ausiàs March", "Maimonides", "Averroes", "Seneca", "Trajan", "Hadrian", "Columbus", "Magellan", "Elcano", "Blas de Otero", "Ramón y Cajal", "Servet", "Mutis", "Jovellanos", "Isabel la Católica", "Alfonso the Wise", "El Cid", "Teresa of Ávila", "Juan de la Cruz", "Blasco Ibáñez", "Miguel Hernández", "Clara Campoamor", "Concepción Arenal", "Juan Ramón Jiménez", "Severo Ochoa", "Pau Claris"],
  cities: ["Madrid", "Barcelona", "Valencia", "Seville", "Zaragoza", "Málaga", "Murcia", "Alicante", "Córdoba", "Granada", "Cartagena", "Almería", "Cádiz", "Jaén", "Huelva", "Tarragona", "Girona", "Lleida", "Castellón", "Teruel", "Albacete", "Cuenca", "Toledo", "Ronda", "Elche", "Lorca", "Palma", "Mahón", "Badajoz", "Mérida", "Salamanca", "Burgos", "Lisbon", "Perpignan"],
  dates: ["Second of May", "Twelfth of October", "First of May", "Corpus Christi", "Constitution"],
  saints: ["St. James", "St. George", "St. Vincent", "St. Anthony", "St. Michael", "St. Lucy", "St. Agatha", "St. Anne", "St. Mary", "St. Peter", "St. Paul", "St. Joseph", "St. Raphael", "St. Roch", "St. Isidore", "St. Teresa", "St. Eulalia", "St. Francis", "St. Clare", "Holy Cross", "Holy Trinity", "Our Lady of the Pillar", "Our Lady of Mercy", "~St. Elmo", "~Our Lady of the Sea"],
  rivers: ["Segra", "Turia", "Almora", "Guadamar", "Jara", "Verdejo"], lakes: ["Laguna Azul", "Laguna de las Garzas", "Lago Serena"], bays: ["Bahía Azul", "Bahía Dorada", "Bahía de San Telmo", "Ensenada de los Pinos"],
  squares: ["Plaza de la Catedral", "Plaza del Castillo", "Plaza de las Flores", "Plaza de los Naranjos", "Plaza del Teatro", "Plaza de la Fuente", "Plaza de la Constitución", "Plaza de los Poetas", "Plaza del Olivo", "Plaza de la Merced", "Plaza del Carmen", "Plaza de Santa Ana", "Plaza de Abastos", "~Plaza de la Marina"],
  walks: ["Paseo Marítimo", "Paseo de las Palmeras", "Paseo del Mar", "Paseo de Poniente", "Paseo de Levante", "Paseo de la Playa"],
  theatres: ["Teatro Principal", "Teatro Cervantes", "Gran Teatro", "Teatro Romea"],
  diners: ["Restaurante", "Casa", "Bodega", "Mesón", "Taberna", "Bar", "Asador", "Tapas"],
  tables: ["Pepe", "Carmen", "Paco", "Lola", "Rafael", "Manolo", "Los Arcos", "Remedios", "Julián", "El Patio", "La Parra", "El Rincón", "Antonio", "Miguel", "Pilar", "Curro", "La Bodeguita", "El Candil", "Las Tinajas", "El Olivo", "La Plazuela", "Los Naranjos", "Dolores", "Vicente", "Ramón", "El Pozo", "La Abuela", "Joselito", "Amparo", "El Limonero", "La Tertulia", "Don Quijote", "La Espiga", "El Farol", "Consuelo", "Los Hermanos", "~Marinero", "~El Pescador", "~La Lonja", "~El Timón", "~Las Gaviotas"],
  cafes: ["Café", "Cafetería", "Heladería", "Churrería"],
  hotels: ["Alhambra", "Don Juan", "Los Naranjos", "Victoria", "La Giralda", "El Patio", "Reina Isabel", "Las Palmas", "Bahía", "Costa Dorada", "Playa Azul", "Sol y Mar", "Andalucía", "Levante", "Poniente", "Marbella", "Las Dunas", "Doña Elvira", "Los Pinos", "El Mirador", "La Perla", "Triana"],
  bar: ["Chiringuito ", ""], bars: ["La Ola", "El Delfín", "Siesta", "La Concha", "Pirata", "Palapa", "El Pulpo", "La Sardina", "Tropicana", "Brisa", "Marejada", "Coco", "La Barca", "El Ancla", "Medusa", "Sirena", "Salitre", "La Caracola", "Bora Bora", "Poniente", "Los Remos", "Arena"],
};

const ITALIAN: Flavour = {
  id: "italian",
  towns: ["Belvento", "Monteluce", "Rocca Serena", "Castelvento", "Acquaviva Alta", "Borgo Antico", "Montalbano", "San Rocco", "Fontechiara", "Villafiorita", "Torrescura", "Campodoro", "~Roccamare", "~Portoscuro", "~Castelmare", "~Sant'Elmo", "~Marina di Alba", "~Porto San Vito"],
  townA: ["Monte", "Castel", "Rocca", "Villa", "Torre", "Ponte", "Campo", "Fonte"], townB: ["chiaro", "nuovo", "alba", "forte", "verde", "grande", "rosso", "vecchio"],
  villages: ["San Rocco", "Masseria", "Torre Vecchia", "Casale", "Fontanelle", "Montalto", "Poggio", "Serra", "Borgo Nuovo", "Sant'Agata", "Colle Fiorito", "Le Vigne", "Pietralta", "Valle Oscura", "Castagneto", "San Donato", "Olivella", "Ponte Rotto", "Camporeale", "La Pineta", "~Borgo Mare", "~Marina Piccola", "~La Tonnara"],
  villageEnds: [" Alta", " Vecchia", " Nuova", " di Sopra"],
  people: ["Dante", "Petrarch", "Boccaccio", "Ariosto", "Tasso", "Leopardi", "Manzoni", "Carducci", "Pascoli", "Pirandello", "Verga", "Deledda", "Quasimodo", "Ungaretti", "Montale", "Calvino", "Machiavelli", "Vico", "Croce", "Galileo", "Volta", "Galvani", "Marconi", "Fermi", "Torricelli", "Meucci", "Majorana", "Verdi", "Puccini", "Bellini", "Rossini", "Donizetti", "Vivaldi", "Scarlatti", "Paganini", "Mascagni", "Leoncavallo", "Titian", "Raphael", "Michelangelo", "Leonardo", "Donatello", "Botticelli", "Caravaggio", "Tiepolo", "Giotto", "Masaccio", "Modigliani", "Bernini", "Borromini", "Palladio", "Bramante", "Garibaldi", "Mazzini", "Cavour", "Matteotti", "Gramsci", "De Gasperi", "Pertini", "Columbus", "Marco Polo", "Vespucci", "Archimedes", "Virgil", "Horace", "Ovid", "Cicero", "Augustus", "Trajan", "Frederick II", "Goldoni", "Alfieri", "Foscolo", "Matilde Serao", "Eleonora Duse", "Vittorio Emanuele", "Regina Margherita"],
  cities: ["Rome", "Naples", "Bari", "Brindisi", "Taranto", "Lecce", "Salerno", "Amalfi", "Sorrento", "Palermo", "Catania", "Syracuse", "Messina", "Trapani", "Agrigento", "Cagliari", "Sassari", "Genoa", "Savona", "Pisa", "Livorno", "Siena", "Florence", "Ancona", "Pescara", "Ravenna", "Venice", "Trieste", "Turin", "Milan", "Bologna", "Foggia", "Potenza", "Matera", "Perugia", "Cosenza"],
  dates: ["Twenty-fifth of April", "Second of June", "First of May", "Twentieth of September", "Republic"],
  saints: ["St. Nicholas", "St. Mark", "St. Lucy", "St. Agatha", "St. Catherine", "St. Mary", "St. Peter", "St. Paul", "St. Lawrence", "St. Francis", "St. Clare", "St. Rita", "St. Anthony", "St. Januarius", "St. Rosalia", "St. Roch", "St. Dominic", "St. Blaise", "St. Ambrose", "Holy Cross", "Holy Trinity", "All Saints", "Our Lady of the Snows", "~St. Elmo", "~Our Lady of the Sea"],
  rivers: ["Alba", "Dora", "Trebis", "Sangrino", "Ofena", "Lamone Vecchio"], lakes: ["Lago Azzurro", "Lago Vecchio", "Lago della Selva"], bays: ["Golfo Azzurro", "Golfo dei Pini", "Baia delle Sirene", "Baia San Vito"],
  squares: ["Piazza del Duomo", "Piazza del Castello", "Piazza dei Fiori", "Piazza delle Erbe", "Piazza del Teatro", "Piazza della Fontana", "Piazza Garibaldi", "Piazza dei Mercanti", "Piazza dell'Olmo", "Piazza San Marco", "Piazza della Libertà", "Piazza Sant'Oronzo", "Piazza del Popolo", "~Piazza della Dogana", "~Piazza del Porto"],
  walks: ["Lungomare Colombo", "Lungomare Matteotti", "Lungomare dei Pini", "Passeggiata a Mare", "Lungomare Vespucci", "Lungomare Marconi"],
  theatres: ["Teatro Verdi", "Teatro Comunale", "Teatro Massimo", "Politeama"],
  diners: ["Trattoria", "Osteria", "Ristorante", "Pizzeria", "Locanda", "Enoteca", "Taverna"],
  tables: ["da Gino", "da Rosa", "La Lanterna", "Vesuvio", "Due Sorelle", "da Enzo", "da Mario", "Il Cortile", "La Pergola", "Antica Corte", "da Peppino", "Il Forno", "La Dispensa", "da Nonna Lina", "Tre Archi", "Il Pozzo", "La Piazzetta", "da Ciro", "Al Vicoletto", "da Salvatore", "Il Fico", "La Vecchia Bottega", "da Concetta", "Al Duomo", "Il Glicine", "da Totò", "La Cantina", "Bella Napoli", "Al Pozzo", "Il Limoneto", "da Assunta", "La Tavernetta", "Quattro Mori", "da Alfredo", "~Il Pescatore", "~Al Molo", "~La Vela", "~del Porto", "~La Conchiglia", "~Lo Scoglio"],
  cafes: ["Caffè", "Gelateria", "Pasticceria", "Bar"],
  hotels: ["Miramare", "Bella Vista", "Excelsior", "Delfino", "Corallo", "Stella Maris", "Sirena", "Belvedere", "Aurora", "Splendido", "Vittoria", "Sant'Andrea", "La Pineta", "Villa Serena", "Europa", "Nettuno", "Palazzo Reale", "Tirreno", "Garden", "Gli Oleandri", "La Conchiglia", "Mediterraneo"],
  bar: ["Bagni ", ""], bars: ["Nettuno", "Aurora", "Medusa", "Italia", "Tritone", "Lido Azzurro", "Sirena", "Corallo", "Paradiso", "La Rotonda", "Arcobaleno", "Delfino", "Venere", "Stella Marina", "Il Gabbiano", "Ondina", "Miramare", "San Vito", "Baia Blu", "Tropical", "La Capannina", "Vela Bianca"],
};

const FRENCH: Flavour = {
  id: "french",
  towns: ["Aigues-Belles", "Castelroc", "Roquebelle", "Saint-Aurélien", "Montclar", "Villefranque", "Mas-Dieu", "Font-Vive", "Pierrelongue", "Valbonnette", "Beaucastel", "Saint-Martory", "~Cap Rousset", "~Port Mirande", "~Saint-Cyprien", "~La Calanque", "~Port-Sauvage", "~Sainte-Maxence"],
  townA: ["Castel", "Mont", "Roque", "Ville", "Font", "Aigues", "Pierre", "Beau"], townB: ["neuve", "vert", "belle", "fort", "clar", "longue", "mire", "roux"],
  villages: ["Le Mas", "Les Oliviers", "Roquebrune", "Sainte-Lucie", "La Garrigue", "Les Amandiers", "Le Castellet", "Mas Blanc", "Saint-Roch", "La Bastide", "Les Baumes", "Puylaurent", "Font Rouge", "La Crau", "Les Aires", "Le Thor", "Montfavet", "La Tuilière", "Saint-Jean", "Les Cyprès", "~Les Sablettes", "~Le Grau", "~La Pointe"],
  villageEnds: ["-le-Haut", "-le-Bas", "-le-Vieux", "-les-Pins"],
  people: ["Cézanne", "Matisse", "Van Gogh", "Renoir", "Signac", "Bonnard", "Chagall", "Braque", "Monet", "Courbet", "Mistral", "Pagnol", "Daudet", "Zola", "Giono", "Char", "Valéry", "Camus", "Hugo", "Balzac", "Dumas", "Stendhal", "Flaubert", "Baudelaire", "Rimbaud", "Verlaine", "Lamartine", "Molière", "Racine", "La Fontaine", "Voltaire", "Rousseau", "Diderot", "Montaigne", "Rabelais", "Pascal", "Descartes", "Lavoisier", "Pasteur", "Ampère", "Curie", "Lumière", "Fabre", "Bizet", "Berlioz", "Gounod", "Debussy", "Ravel", "Milhaud", "Massenet", "Gambetta", "Jean Jaurès", "Clemenceau", "Jean Moulin", "Victor Schœlcher", "Ferry", "Thiers", "Mirabeau", "Lafayette", "Foch", "Joffre", "Vauban", "Riquet", "Surcouf", "Suffren", "Nostradamus", "Raimu", "Colette", "George Sand", "Louise Michel", "Simone Veil", "Saint-Exupéry", "Prévert", "Aragon", "Éluard", "Briand", "Carnot"],
  cities: ["Marseille", "Nice", "Toulon", "Cannes", "Antibes", "Arles", "Nîmes", "Avignon", "Montpellier", "Béziers", "Narbonne", "Perpignan", "Sète", "Carcassonne", "Toulouse", "Aix", "Grasse", "Menton", "Fréjus", "Orange", "Valence", "Lyon", "Paris", "Grenoble", "Digne", "Gap", "Alès", "Albi", "Foix", "Bastia", "Ajaccio", "Calvi", "Genoa", "Girona"],
  dates: ["Fourteenth of July", "Eighth of May", "Eleventh of November", "Fourth of September", "Republic"],
  saints: ["St. Martin", "St. Roch", "St. Anne", "St. Lucy", "St. James", "St. Michael", "St. Peter", "St. Paul", "St. Victor", "St. Maximin", "St. Martha", "St. Mary Magdalene", "St. Trophimus", "St. Sernin", "St. Francis", "St. Clare", "St. Joseph", "St. Louis", "St. Blaise", "Holy Cross", "Holy Trinity", "All Saints", "Our Lady of Good Rest", "~St. Elmo", "~Our Lady of the Sea"],
  rivers: ["Argens Vieux", "Vella", "Aude Claire", "Sorguette", "Lergue", "Bléone"], lakes: ["Lac Clair", "Lac des Cygnes", "Lac de la Baume"], bays: ["Baie des Anges", "Baie du Mistral", "Baie des Pins", "Golfe Saint-Elme"],
  squares: ["Place de la Cathédrale", "Place du Château", "Place aux Fleurs", "Place aux Herbes", "Place du Théâtre", "Place de la Fontaine", "Place des Platanes", "Place de la République", "Place des Poètes", "Place de l'Olivier", "Place du Marché", "Place Saint-Roch", "Place des Tilleuls", "~Place de la Marine", "~Quai des Pêcheurs"],
  walks: ["Promenade des Bains", "Promenade de la Plage", "Promenade des Palmiers", "Corniche du Soleil", "Promenade du Large", "Promenade des Tamaris"],
  theatres: ["Théâtre Municipal", "Théâtre Molière", "Grand Théâtre", "Opéra-Comédie"],
  diners: ["Chez", "Bistrot", "Brasserie", "Restaurant", "Auberge", "Le Comptoir"],
  tables: ["Marius", "Fanny", "Marcel", "Odette", "Honoré", "Josette", "Lucien", "Mireille", "César", "Panisse", "Raymonde", "Gaston", "Ginette", "Félix", "Augustine", "Léon", "Suzette", "Jules", "Paulette", "Victor", "Simone", "Armand", "Colette", "Fernand", "Madeleine", "Émile", "Rosalie", "Antoine", "Zoé", "Barnabé", "Clémentine", "Gustave", "Noémie", "Théo", "~Escartefigue", "~Loup de Mer"],
  cafes: ["Café", "Salon de Thé", "Glacier", "Boulangerie"],
  hotels: ["Riviera", "Beau Rivage", "Bristol", "Splendid", "Les Mimosas", "Le Provençal", "Belle Époque", "Les Citronniers", "Les Palmiers", "Miramar", "Terminus", "du Midi", "de France", "Les Pins", "La Pinède", "Le Mistral", "Les Tamaris", "Royal", "Beau Séjour", "Les Flots Bleus", "La Résidence", "Azur"],
  bar: ["Plage ", ""], bars: ["Coco", "La Voile", "Les Flots", "Tahiti", "Le Galion", "Bora", "Les Dauphins", "La Paillote", "Le Lido", "Bikini", "Mistral", "Les Sirènes", "Neptune", "La Crique", "Le Goéland", "Le Ponton", "Palm", "Les Mouettes", "Azur", "Le Cabanon", "Sable d'Or", "La Bouée"],
};

const GREEK: Flavour = {
  id: "greek",
  towns: ["Nea Kalliste", "Palaiochora", "Asprochori", "Megalopetra", "Agios Lefteris", "Chrysopigi", "Kastropoli", "Platania", "Drosero", "Anavryti", "Mavrovouni", "Eleonas", "~Limenaria", "~Agia Thalassa", "~Porto Lefko", "~Paralia Kalliste", "~Skala Neas Polis", "~Akrogiali"],
  townA: ["Nea ", "Palaia ", "Megali ", "Agia ", "Ano ", "Kato "], townB: ["Polichni", "Kalliste", "Petra", "Rodia", "Varvara", "Chrysi", "Vrysoula", "Elaia"],
  villages: ["Kato Chora", "Ano Chora", "Neochori", "Platanos", "Elia", "Kastro", "Vrysi", "Agios Pavlos", "Lefka", "Agia Marina", "Mesochori", "Sykia", "Kerasia", "Petrokefali", "Kalyvia", "Agios Dimitrios", "Pigi", "Amygdalia", "Kamares", "Stavros", "~Ammos", "~Psarades", "~Limnaki", "~Skala"],
  villageEnds: ["chori", "polis", "vouni", "lithos"],
  people: ["Homer", "Plato", "Aristotle", "Socrates", "Pythagoras", "Archimedes", "Euclid", "Sappho", "Sophocles", "Euripides", "Aeschylus", "Aristophanes", "Herodotus", "Thucydides", "Xenophon", "Hippocrates", "Pericles", "Solon", "Themistocles", "Miltiades", "Leonidas", "Lycurgus", "Demosthenes", "Hesiod", "Pindar", "Aesop", "Diogenes", "Democritus", "Heraclitus", "Thales", "Epicurus", "Phidias", "Praxiteles", "Alexander the Great", "Philip II", "Achilles", "Odysseus", "Hector", "Athena", "Artemis", "Apollo", "Hermes", "Hera", "Demeter", "Dionysus", "Ariadne", "Theseus", "Kazantzakis", "Cavafy", "Seferis", "Elytis", "Ritsos", "Palamas", "Solomos", "Papadiamantis", "Theotokopoulos", "Theodorakis", "Hatzidakis", "Callas", "Venizelos", "Kolokotronis", "Kapodistrias", "Rigas Feraios", "Makriyannis", "Kanaris", "Miaoulis", "Bouboulina", "Karaiskakis", "Botsaris", "Ypsilantis", "Papanikolaou", "Korais", "Constantine", "Justinian", "Byron"],
  cities: ["Athens", "Corinth", "Patras", "Thessaloniki", "Heraklion", "Rhodes", "Corfu", "Nafplio", "Kavala", "Larissa", "Volos", "Ioannina", "Kalamata", "Tripoli", "Sparta", "Argos", "Chania", "Rethymno", "Olympia", "Delphi", "Thebes", "Lamia", "Preveza", "Arta", "Drama", "Serres", "Xanthi", "Piraeus", "Mytilene", "Chios", "Samos", "Kozani", "Nicosia", "Limassol"],
  dates: ["Twenty-fifth of March", "Twenty-eighth of October", "First of May", "Third of September", "Independence"],
  saints: ["St. Nicholas", "St. Spyridon", "St. Demetrius", "St. George", "St. Catherine", "St. Marina", "St. Irene", "St. Paraskevi", "St. Barbara", "St. Theodore", "St. Andrew", "St. Titus", "St. Minas", "St. Constantine", "St. Helen", "St. John", "St. Paul", "St. Basil", "St. Sophia", "Holy Apostles", "Holy Trinity", "All Saints", "Prophet Elias", "Archangels", "~Our Lady of the Sea"],
  rivers: ["Neda", "Asopos", "Kalamos", "Ladon", "Evenos", "Mornos"], lakes: ["Limni Kalliste", "Limni Selene", "Limni Mira"], bays: ["Galazios Kolpos", "Chrysos Kolpos", "Ormos Agiou Nikolaou", "Ormos Delfini"],
  squares: ["Plateia Mitropoleos", "Plateia Eleftherias", "Plateia Agoras", "Plateia Platanou", "Plateia Syntagmatos", "Plateia Kastrou", "Plateia Iroon", "Plateia Agiou Georgiou", "Plateia Vrysis", "Plateia Theatrou", "Plateia Elias", "Plateia Taxiarchon", "Plateia Omonias", "~Plateia Limaniou"],
  walks: ["Paralia Walk", "Poseidon Promenade", "Akti Miaouli", "Aktaia Walk", "Akti Kanari", "Paraliaki"],
  theatres: ["Municipal Theatre", "Apollo Theatre", "Olympia Theatre", "Rex Theatre"],
  diners: ["Taverna", "Ouzeri", "Estiatorio", "Mezedopoleio", "Souvlaki", "Kafeneio", "Psistaria"],
  tables: ["Nikos", "Eleni", "Dimitris", "Sofia", "Yiannis", "Maria", "Kostas", "Katerina", "To Steki", "O Platanos", "I Avli", "Giorgos", "To Kastro", "I Gonia", "Vasilis", "Anna", "To Petrino", "Stelios", "O Mylos", "Irini", "To Kyma", "Manolis", "I Elia", "Takis", "Despina", "To Pigadi", "Spyros", "I Kamara", "Christos", "Olympos", "To Balkoni", "Aristos", "Petros", "Alexandra", "~O Faros", "~Glaros", "~To Limani", "~Akrogiali", "~Meltemi", "~I Psaropoula"],
  cafes: ["Café", "Zacharoplasteio", "Bar", "Bougatsa"],
  hotels: ["Poseidon", "Calypso", "Nausicaa", "Ulysses", "Apollo", "Olympia", "Aphrodite", "Athena", "Electra", "Minos", "Ariadne", "Galini", "Akti", "Ilios", "Delfini", "Kyma", "Alexandros", "Artemis", "Meltemi", "Porto Bello", "Irini", "Lato"],
  bar: ["", " Beach Bar"], bars: ["Kyma", "Meltemi", "Ammos", "Almyra", "Galazio", "Thalassa", "Helios", "Alati", "Nisos", "Ammoudia", "Aqua", "Vythos", "Salty Lemon", "Triton", "Okeanos", "Ostria", "Karavi", "Sorokos", "Ippokampos", "Achinos", "Votsalo", "Kochyli"],
};

const CROATIAN: Flavour = {
  id: "croatian",
  towns: ["Starigrad", "Novigrad", "Kaštel Stari", "Biograd Gornji", "Vrana", "Kamenar", "Podstrana Nova", "Maslinica", "Vinodol", "Trnovac", "Gradina", "Velika Stijena", "~Zlatna Luka", "~Primorje", "~Sveti Vlaho", "~Bijela Uvala", "~Lučica", "~Jadranovo"],
  townA: ["Stari ", "Novi ", "Gornji ", "Donji ", "Veliki ", "Mali "], townB: ["Grad", "Kaštel", "Dolac", "Vrh", "Dub", "Zaton", "Bor", "Varoš"],
  villages: ["Donje Selo", "Gornje Selo", "Maslina", "Podgrad", "Zaton", "Bistra", "Dolina", "Vinište", "Kamenjak", "Smokvica", "Podgora", "Stari Dvori", "Radovan", "Kruševo", "Glavica", "Dračevac", "Sveti Juraj", "Lozovac", "Orah", "Borik", "~Luka", "~Sali", "~Uvala", "~Žalo"],
  villageEnds: ["ovac", "ište", " Gornji", " Donji"],
  people: ["Marulić", "Gundulić", "Držić", "Bošković", "Meštrović", "Tesla", "Zoranić", "Hektorović", "Lucić", "Kačić Miošić", "Preradović", "Šenoa", "Gaj", "Vraz", "Mažuranić", "Kranjčević", "Nazor", "Ujević", "Krleža", "Cesarić", "Matoš", "Vidrić", "Andrić", "Ivana Brlić-Mažuranić", "Marija Jurić Zagorka", "Tin", "Tomislav", "Zvonimir", "Krešimir", "Branimir", "Trpimir", "Domagoj", "Držislav", "Bribir", "Šubić", "Frankopan", "Zrinski", "Jelačić", "Strossmayer", "Starčević", "Radić", "Supilo", "Trumbić", "Bulić", "Vrančić", "Penkala", "Ruđer", "Getaldić", "Mohorovičić", "Ružička", "Prelog", "Bukovac", "Vidović", "Job", "Medulić", "Klović", "Juraj Dalmatinac", "Radovan", "Buvina", "Nikola Firentinac", "Hatze", "Gotovac", "Lisinski", "Zajc", "Diocletian", "St. Jerome", "Marco Polo", "Petar Hektorović", "Ivan Goran Kovačić", "Kavanjin", "Palmotić", "Vetranović"],
  cities: ["Zagreb", "Split", "Zadar", "Rijeka", "Dubrovnik", "Šibenik", "Pula", "Trogir", "Makarska", "Omiš", "Knin", "Sinj", "Imotski", "Metković", "Rovinj", "Poreč", "Opatija", "Senj", "Karlovac", "Gospić", "Varaždin", "Osijek", "Hvar", "Korčula", "Kotor", "Budva", "Mostar", "Trebinje", "Koper", "Trieste", "Sisak", "Drniš", "Benkovac", "Labin"],
  dates: ["Thirtieth of May", "First of May", "Fifth of August", "Eighth of October", "Statehood"],
  saints: ["St. Blaise", "St. Domnius", "St. Anastasia", "St. Chrysogonus", "St. Donatus", "St. Simeon", "St. Euphemia", "St. Mark", "St. James", "St. Nicholas", "St. George", "St. Michael", "St. Lucy", "St. Anthony", "St. Francis", "St. Dominic", "St. Jerome", "St. Roch", "St. Lawrence", "St. Catherine", "Holy Cross", "Holy Trinity", "All Saints", "Our Lady of Health", "~Our Lady of the Sea"],
  rivers: ["Cetina", "Jadro", "Zrmanja", "Čikola", "Rječina", "Žrnovac"], lakes: ["Vransko Jezero", "Modro Jezero", "Bistro Jezero"], bays: ["Uvala Svetog Nikole", "Plava Uvala", "Zlatni Zaljev", "Bijela Uvala"],
  squares: ["Trg Katedrale", "Narodni Trg", "Trg Svetog Marka", "Trg Kralja Tomislava", "Cvjetni Trg", "Trg Pet Bunara", "Trg Voća", "Trg Svetog Vlaha", "Gradska Loža", "Trg Zelenog Stabla", "Trg Slobode", "Trg Palmi", "Trg Kaštela", "~Trg na Rivi", "~Ribarski Trg"],
  walks: ["Riva", "Nova Riva", "Obala Kralja Krešimira", "Lungomare", "Obala Hrvatskih Pomoraca", "Šetalište Palmi"],
  theatres: ["Croatian National Theatre", "Municipal Theatre", "Theatre of Marin Držić", "Summer Stage"],
  diners: ["Konoba", "Restoran", "Gostionica", "Bistro", "Taverna", "Pizzeria"],
  tables: ["Luka", "Barba Ive", "Maslina", "Bura", "Kod Marina", "Dalmatino", "Stari Grad", "Kamin", "Ante", "Dida", "Kod Sime", "Loza", "Varoš", "Nono", "Trs", "Kod Tone", "Pjaca", "Kala", "Teta Mare", "Smokva", "Kod Jure", "Dvor", "Bota", "Šime", "Kantun", "Stara Uljara", "Peka", "Kod Nikole", "Lavanda", "Ruzmarin", "Kadulja", "Marenda", "Vinogradar", "Kod Joze", "~Mornar", "~Galeb", "~Sidro", "~Riva", "~Brodet", "~Porat"],
  cafes: ["Caffe Bar", "Kavana", "Slastičarnica", "Pekara"],
  hotels: ["Adriatic", "Jadran", "Marjan", "Palace", "Bellevue", "Park", "Dalmacija", "Zora", "Galeb", "Kaštel", "Slavija", "Imperial", "Bristol", "Riva", "Lavanda", "Medena", "Plaza", "Borik", "Kornati", "Zagreb", "Osejava", "Laguna"],
  bar: ["", " Beach Bar"], bars: ["Bura", "Jugo", "Galeb", "Maestral", "Plavi", "Školjka", "Sidro", "Žalo", "Hula", "Delfin", "Morska Zvijezda", "Barka", "Korta", "Mornar", "Tramuntana", "Kampanel", "Zlatni Val", "Lanterna", "Punta", "Valovi", "Ribar", "Porporela"],
};

export const FLAVOURS: readonly Flavour[] = [SPANISH, ITALIAN, FRENCH, GREEK, CROATIAN];

/** The country a city lies in: always the same one for a seed. */
export function flavourOf(seed: number): Flavour {
  let h = Math.imul((seed >>> 0) + 0x51ed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return FLAVOURS[((h ^ (h >>> 13)) >>> 0) % FLAVOURS.length];
}
