# City Generator v2

Generates realistic, to-scale North American cities (2D and 2.5D) in the browser from a set of sliders. Everything runs client-side from a seed: the same seed and settings always give the same city.

## Run

```sh
npm install
npm run dev      # local dev server
npm test         # unit tests (Vitest)
npm run build    # type-check and build the static site into dist/
```

Add `?slow=3000` to the URL to insert a 3 s blocking stage in the worker, to check the UI stays responsive and Cancel works.

## Layout

- `src/params.ts` the one typed parameter object shared by UI and worker, with slider definitions, clamping and the density warning.
- `src/gen/rng.ts` seeded PRNG (mulberry32) with a named stream per stage.
- `src/gen/pipeline.ts` ordered generation stages; `worker.ts` runs it, `client.ts` drives the worker from the page (cancel terminates and respawns it).
- `src/render/MapView.ts` Three.js orthographic map: drag to pan, wheel or pinch to zoom, double-click to fit.
- `src/ui/` slider panel and scale bar.

## Generation stages so far

1. **City limits**: a square of the requested area.
2. **Terrain** (`src/gen/terrain.ts`): fractal gradient noise on a grid of 10 m cells or coarser (never more than 600 cells per side). Total relief runs from about 5 m (roughness 0) to 150 m (roughness 1).
3. **Water** (`src/gen/water.ts`):
   - *Coast*: land tilts toward one side; 20 to 35% of the map becomes sea, all connected to the map edge.
   - *Lake*: a carved basin filled from its lowest point to 3 to 7% of the map.
   - *River*: a least-cost route along low ground from one edge to the opposite one, with meanders about 11x the channel width (as in real rivers), 40 to 130 m wide. The water surface never rises downstream, and the banks are graded down to it.

4. **Centres and density** (`src/gen/density.ts`): the main centre goes on broad flat land, preferring the waterfront and the middle of the map; sub-centres (City centres slider) sit a few km out and apart. Density follows the negative-exponential model from urban economics, D(r) = D0·e^(−b·r), summed over centres, with b from 0.15 to 0.8 per km (Density falloff slider). It is zero on water, cut back on slopes over 5% and almost nil over 25%, and scaled so the total equals the population exactly. Land value adds a waterfront premium.

5. **Highways and arterials** (`src/gen/roads/`): a planar road graph (every crossing is a node, endpoints snap within 12 m, no overlapping or sliver-angle duplicates).
   - *Highways*: one, or two above 60,000 people, cross the map on a least-cost route over terrain, passing 0.5 to 1.2 km from downtown, then smoothed into long curves without steepening the ground or straying onto water. They cross other roads on overpasses.
   - *Arterials*: at grid regularity 35% and up, a section-line lattice (one-mile lines where people live, half-mile lines in the dense core), bent into organic curves as regularity drops; below 35%, curving radial roads tied together by staggered cross streets that follow the ground (no ring roads, as in older organic towns). Each road stops at steep ground or tries a sideways detour, and bridges water up to 600 m only on main lines.
   - *Elevations*: roads follow the ground, then relax until no edge exceeds its class grade (6% highway, 8% arterial; AASHTO). Bridges sit 8 m above the water.
   - Every centre gets a road node, joined to the network; stray fragments are dropped.

6. **Zoning** (`src/gen/zoning.ts`): one zone per land cell, allocated in the order real towns sort land. Downtown grows from the main centre over the best land values (0.2 km² for small towns up to 1 km² at 100,000 people), with a 250 m mixed-use ring and main-street nodes at sub-centres. Industry takes flat, cheaper land near highways and working water, at least 500 m from downtown, up to the Industrial share. Parks take unbuildable slopes, the steepest and lowest-lying land, and shorelines, plus neighbourhood parks, up to the Green space share. Commercial strips run one lot (90 m) deep along arterials, favouring busy intersections. The rest is housing by density: apartments above 3,000 people/km², small-lot homes above 1,200, suburbs below. The urban edge moves out with the Suburban sprawl slider; beyond it is rural. A majority filter turns speckles into coherent districts.
7. **Local streets** (`src/gen/roads/local.ts`, `faces.ts`): the areas enclosed by arterials are found as faces of the planar graph, then filled by district. Grid districts get a lattice on a shared 100 m module that follows the surrounding arterials, so streets line up across arterials and district edges: about 100 × 100 m blocks downtown, 100 × 200 m for housing and mixed use, 300 × 400 m for industry. Low Grid regularity adds a gentle wobble. Suburbs (and small-lot homes in organic cities) grow from arterial entrances 120 m or more from junctions: streets curve gently, branch every 70 to 110 m, loop back into each other or end in cul-de-sacs. Pockets more than 110 m from any street (behind commercial strips, or deep in a large superblock) get streets grown in from the nearest street. At the edge of town, streets with open land on both sides get a band of lots along them (45 m deep for housing, 90 m for shops, 150 m for industry), clipped to the map and stopping where the district ends; dead-end streets with only park, farmland or water beside them are trimmed back. Local streets meet other roads at 30° or more. Dead ends under 80 m are dropped, and the rest get a 12 m turning bulb. Arterials never stop in the middle of a neighbourhood: a loose arterial end is carried on to the next arterial ahead of it (within 60° of its heading, on dry ground within the grade limit), an overshoot of less than 300 m past a junction is removed, and longer spurs are kept as the start of a country road. Local streets are 10.4 m wide and hold a 12% grade limit.
8. **Blocks and lots** (`src/gen/blocks.ts`, `parcels.ts`): each face of the street graph becomes a block once the street right-of-way is cut away (pavement plus sidewalk and verge, with rounded corners and turning circles), using the polygon-clipping library. Blocks are divided into lots by recursive oriented-bounding-box splits with zone rules: downtown lots of about 25 m frontage, small-lot homes 14 m, suburban quarter-acre lots, strip-mall and industrial lots far bigger. A cut is only taken if every piece keeps street frontage, so every lot faces a street, and never a freeway. Lots run no deeper than the zone allows; land behind them, or too large to divide, stays vacant. Lots are drawn in muted land-use colours, with property lines when zoomed in.
9. **Buildings** (`src/gen/buildings.ts`): one footprint per lot, facing its street (corner lots face whichever street leaves room), inside zone setbacks: offices and mixed-use buildings built to the lot line downtown, apartments, detached houses, retail boxes behind their parking, and industrial sheds. Residents are shared over the residential lots in proportion to the density field, so the whole population is housed, and apartment floors follow from about 45 m² per resident. Downtown offices rise with land value, so the few towers stand at the land-value peak, never above the Max building height slider. In 2D, footprints are shaded from warm grey (houses) to dark slate (towers).
10. **Parks and trees** (`src/gen/special/parks.ts`): footpaths lead into each park from its street sides and meet at a hub; parks over 2 ha get a pond with a loop path. Trees stand in groves thinned by a noise field, clear of paths and water. Residential and downtown streets get street trees every 11 m on their verges, kept back from junctions, and house lots get one to three yard trees. Trees are canopy discs in 2D and instanced trunks with round or conical crowns in 2.5D. Retail and industrial lots are drawn paved (parking and yards), and empty downtown lots as surface parking.
11. **Railway and airport** (`src/gen/special/rail.ts`, `airport.ts`, `transport.ts`) run right after the highways and arterials (before zoning), so districts and streets form around them. The railway is one main line from map edge to map edge, routed through a station site 300 to 700 m from downtown. No curve on it is tighter than a 350 m radius (a common minimum for North American freight main lines at moderate speed): on rough terrain the routed line is eased until every bend meets that, and the station sits on the straightest stretch near its planned site, with the 200 m platform on dead-straight track and the curves eased out of it. Its vertical profile is fitted with cuts, fills and bridges so no step is steeper than 2% (the AREMA ruling-grade practice for North American main lines). Arterials cross it at grade and highways bridge it; local streets never cross. Where the town is built up beside the line, a street runs along each side of it 24 m from the track (the usual "Railroad Avenue"), so side streets meet the line at a T-junction rather than a cul-de-sac, and any cul-de-sac that remains keeps its turning circle at least 30 m from the track, fences, forecourt and yard. The line has a 30 m right-of-way, a 200 m platform with a brick depot and a 40 m deep forecourt that fronts the trackside street, and a freight yard of 3 to 5 tracks, about 600 m long on a straight, flat stretch away from downtown. Industry is drawn towards the tracks. The airport follows FAA AC 150/5300-13B: a 2,000 × 45 m runway for towns of 30,000 or more, otherwise 1,200 × 30 m, plus a parallel taxiway, apron, terminal, hangars, a car park and an access road. It is placed only where the runway grade stays within 1.5% and the field is dry and level to within 15 m, 2 to 6 km from downtown and clear of highways and the railway. Arterials that would cross the field end at its fence. Runway markings follow the FAA standard: threshold stripes, aiming points, and a centreline of 36 m dashes with 24 m gaps. Rail, airport and station land form their own zone ("Rail & airport").
12. **Port** (`src/gen/special/port.ts`): coast and lake cities get a port on flat shore land with open water in front, at least 1.2 km from downtown, near a highway, and clear of the railway and airport. Its quay is 400 to 800 m long, scaled to population. It has a marginal wharf with 2 to 4 ship-to-shore gantry cranes on 30.5 m (100 ft) gauge rails, a container yard of 40 ft boxes (12.19 × 2.44 × 2.59 m) stacked up to four high in blocks six rows wide, transit sheds, 25 m wide finger piers for general cargo, and a gate road to the arterials. In 2.5D the stacks and the steel crane frames stand at true height.
**Old town style** (`src/gen/oldtown.ts`; *Town style: Old town (European core)*): the town grew from a walled core, as in Quebec City, Old Montreal or the French Quarter. The old walls follow an irregular, stretched outline 250 to 700 m in radius (scaled to population) that bends round river banks. Inside, there is an irregular market square paved in setts, and main lanes wander from its corners to the gates. Crooked cross lanes join neighbouring main lanes at their own distances out (never in neat rings), and new main lanes branch off where neighbours draw apart. Lanes are 6 m of setts between house fronts 9 m apart (`lane` road class). Arterials stop at the walls, a ring road runs on the line of the walls (named Rampart St, Ring Rd or similar) and cut arterials are joined to it at the gates. Ordinary streets, highways and the railway stay outside, and the station stands 100 to 600 m beyond the ring, as stations came after the walls. Inside the walls everything is mixed use, on narrow medieval plots (about 8 m on the street, up to 32 m deep). Each plot's street front is filled wall to wall by a town house of 3 to 5 storeys (3.2 m each) with a steep 45° clay-tile roof and plastered walls in ochre, cream and pink, so the lanes are lined with continuous terraces and the plots' backs are yards and gardens. A stone church stands across the lane from the square's longest side: a 14 × 34 m nave with a slate roof and an 8 m square tower whose spire rises to about 46 m. Names follow suit: Old Town, Market Square, King St, Church St and trades' lanes (Baker Lane, Tanner Row), with Newtown and the Faubourg outside the walls. North American towns are unchanged by this option.

13. **Names** (`src/gen/names.ts`): road edges are joined into streets the way a driver reads them (at each junction the two edges of the same class that run most nearly straight continue one street). The highway gets an Interstate number, or a US route for a second highway, even when it runs east-west and odd when it runs north-south, as in the real numbering. The arterial through downtown is Main Street; other arterials are named for what they pass (Airport Rd, River Rd, Lakeshore Dr, Harbor Blvd), County Road numbers out in farmland, or classic names (Broadway, Central Ave). Straight streets on the old grid within 2 km of downtown are numbered one way (1st, 2nd, 3rd, counted by position across the grid so neighbours differ by one) and named in a run the other way (presidents in order, or trees A to Z). Other streets are named by shape and setting: Ct and Pl for short dead ends, Dr, Way and Ln for curving ones, Railroad Ave and Front St along the tracks, Summit and Ridge on high ground, two-word subdivision names in the suburbs, industry words in industrial parks. Neighbourhoods are the land between arterials: Downtown, a few inner districts (Old Town, Midtown), Riverside or Lakeside by water, Heights on high ground, Village at a sub-centre, Industrial Park, and names like Willow Meadows in the suburbs. Parks of a hectare or more, rivers, lakes, the bay, the station, airport and port are named too, and so is the city.

The map shows elevation tint plus hillshade (drawn 2x steeper so gentle city slopes are visible) and a 1 km grid. The *Map overlay* menu shows population density or land value on an orange ramp, or zoning in US planning colours (APA LBCS), each with a legend, and dots mark the centres. Roads are drawn to scale from their cross-sections (`src/render/roads/`): 35 m highways (two 2-lane carriageways with shoulders either side of a grass median, inside a 90 m right-of-way drawn as grass embankments), 18 m arterials (4 lanes and a centre turn lane, grass verges and 2.5 m sidewalks) and 10.4 m local streets (verges and 1.8 m sidewalks). Edges are joined into ways that run through plain nodes and highway overpasses; each junction is one pavement polygon with curved kerbs that meets its trimmed arms edge to edge, with concrete corner aprons, zebra crosswalks and stop bars on arterials. Lane lines follow US standards (10 ft dashes, 30 ft gaps, yellow centre lines) and appear only when zoomed in close. Cul-de-sacs get a 12 m turning circle; bridges get dark parapets.

## 2D and 2.5D views

The buttons at the top right switch between the flat map and a 2.5D view without regenerating. In 2.5D buildings rise to their true height (houses 3 m a floor with 6:12 gable or hip roofs, offices 3.8 m a floor, sheds 8 m), lit by an afternoon sun from the west-south-west that casts shadows. Drag to pan, scroll to zoom (both keep the ground under the pointer fixed), and Shift-drag or right-drag to turn and tilt (up to 60°), or use the turn and tilt buttons. 

**Street and place names** (`src/render/labels.ts`) are drawn on a canvas above the map and follow the zoom, as on a road map: the city's name and route shields (blue and red Interstate, white US route) when zoomed out, then neighbourhoods, then arterials, parks and landmarks, then every local street. Street names follow the street, curving with it, stay upright, repeat along long streets, and never overlap another label (higher-priority labels are placed first). The *Street and place names* checkbox hides them on screen and in PNG exports.

`npm run e2e` builds the app and drives it in headless Chromium: generate, switch views, turn, tilt, pan, and check that nothing regenerates and no errors are logged. Screenshots go to `e2e/out/`.

## Presets, share links and PNG export

- **Presets** (`src/ui/Presets.ts`): six starting cities, from an 8,000-person prairie grid town to the largest allowed coastal city. Each preset sets every parameter, including the seed.
- **Share links** (`src/share.ts`): the address bar always holds the seed and every parameter (`?v=1&seed=…&pop=…`), so reloading or sending the page rebuilds the identical city. **Copy link** also stores the view: 2D or 2.5D, centre, zoom, tilt and turn. Hand-edited values are clamped to the slider ranges. `v` is the link format version.
- **PNG export** (`src/export/png.ts`): **Save PNG** re-renders the current view off screen at 1×, 2× or 4× the map size, limited by the GPU's largest texture. Detail such as markings and rails is chosen for the finer resolution. A scale bar and a caption with the city's name, seed, population and area are added in the corner, and street and place names are drawn at the export resolution.

## CI and deployment

- **CI** (`.github/workflows/ci.yml`) runs on every pull request and every push to main. It runs a type check, the unit tests and the production build, then the end-to-end browser test: views, share-link round trip and PNG export. Its screenshots and PNGs are uploaded as an artifact.
- **Deploy** (`.github/workflows/deploy.yml`) publishes `dist/` to GitHub Pages after CI passes on main. The site is static and client-only (`base: "./"`), so it works at any path. Two one-time settings are needed:
  1. **Pages:** in Settings > Pages, set Source to "GitHub Actions".
  2. **Block failing merges:** in Settings > Branches, add a rule for `main` that requires the "CI / test" check.

  GitHub only offers both on public repositories or with GitHub Pro. While the repository is private on the free plan, the deploy job skips itself.

## Performance

Measured on the largest allowed city (100,000 people, 70 km², coast: 31,000 buildings, 109,000 trees):

| View | Triangles per frame | Draw calls |
|---|---|---|
| 2D, whole city | 1.75 M | 310 |
| 2D, zoomed in (0.5 m/px) | 0.25 M | 52 |
| 2.5D, whole city | 2.1 M (was 22 M) | 660 |
| 2.5D, zoomed in (0.5 m/px) | 2.4 M | 170 |

- **Spatial tiles** (`src/render/tiles.ts`): roads, lots, buildings and rail are split into 1.5 km tiles, and trees into 750 m tiles. A zoomed-in view only draws the tiles on screen.
- **Level of detail for trees** (`NatureLayer.ts`): crowns have 80 faces close up and 20 at mid zoom. Beyond 2.5 m per pixel they have 8 faces, with no trunks and no shadows. Each level is built the first time it is needed.
- **Shadows:** the shadow camera follows the view, plus 300 m for long tower shadows. Shadows are sharp when zoomed in, and the shadow pass skips tiles that are off screen.
- **Memory:** the generator finishes the largest city inside a 192 MB heap, and the page holds about 215 MB in 2.5D, within the 512 MB budget (`src/gen/budget.ts`). On a device that reports little memory (`navigator.deviceMemory`), large sizes show a warning under the sliders. An allocation failure in the worker reads "Ran out of memory… try a smaller area" rather than a raw error.

## Textures

All textures are procedural (`src/render/textures.ts`, listed in `ASSETS_LICENSES.md`): facades for each building type (siding and windows on houses, render on apartments, glass curtain walls on offices, brick on mixed-use, tilt-up panels and storefronts on retail, corrugated metal on industry), shingle and gravel roofs, asphalt, concrete sidewalk slabs and grass. Each is a tile of known real size and every mesh carries UVs in metres over that size, so window rows match storeys and nothing is stretched, from cottages to towers. Mesh colours tint the textures, so buildings vary.

## Realism metrics

`npm run metrics` generates cities over several seeds (`SEEDS=10` by default) at default, grid and organic settings and prints street network statistics next to the reference cities: junction mix (dead ends, 3-way, 4-way), mean degree, junction and street density per km² of built-up land, mean segment length, median block area, and street orientation entropy and order (Boeing 2019). The agreed rule is that a city passes when every metric falls within the range the reference cities span; the command exits non-zero when the default settings fail. Since 2026-12-10 the default settings (45% grid regularity: a grid downtown and in the denser districts, curving streets in the low-density housing) pass all ten metrics over 10 seeds.

The reference cities are 5 × 5 km extracts around downtown Boulder CO, Santa Barbara CA, Burlington VT and Bend OR. `npm run fetch-reference` downloads them from the OpenStreetMap Overpass API (needs network access to overpass-api.de) and stores only the derived statistics in `tools/reference/`. Set `OVERPASS_URL` to use another Overpass server, or `OSM_CACHE_DIR` to read raw answers saved earlier (one `<city-slug>.json` per city); the script retries when a public server's backend answers with an error page. The committed data was fetched on 2026-12-10 from overpass.kumi.systems. OSM ways go through the same planar graph code as generated roads, so both are measured identically. Street data © OpenStreetMap contributors, ODbL.

## Units

1 world unit = 1 metre. x grows east, y grows north, origin at the south-west corner of the city.

## Plan

See `tasks/plan.md` and `tasks/todo.md`.
