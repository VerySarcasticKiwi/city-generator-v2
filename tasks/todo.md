# City Generator: Task List

Plan: `tasks/plan.md`. Commands assume Vite + Vitest + Playwright (to confirm once the repo exists):
`npm test` (Vitest), `npm run build`, `npm run e2e` (Playwright).

---

## Phase 1: Foundation

## Task 1: App shell with sliders, seeded generation in a worker, and empty to-scale map

**Description:** Scaffold the Vite + TypeScript app with a slider panel, a Three.js orthographic map view with pan and zoom, a scale bar in metres, a seeded PRNG, and a Web Worker that runs a placeholder pipeline with progress and cancel. Parameters are one typed object shared by UI and worker.

**Acceptance criteria:**
- [ ] Moving sliders and pressing Generate runs the worker, shows staged progress, and can be cancelled
- [ ] The same seed and parameters give byte-identical output
- [ ] Scale bar stays correct in metres at every zoom level

**Verification:**
- [ ] Tests pass: `npm test` (PRNG determinism, params validation)
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: UI stays responsive during a deliberately slow placeholder stage

**Dependencies:** None

**Files likely touched:** `src/main.ts`, `src/ui/Sliders.ts`, `src/params.ts`, `src/gen/worker.ts`, `src/gen/rng.ts`, `src/render/MapView.ts`

**Estimated scope:** Medium

## Task 2: Terrain and water generation, rendered top-down

**Description:** Generate a heightmap (multi-octave noise shaped by the terrain slider), sea level and coastline, rivers following downhill flow, and lakes. Render as a shaded relief with water.

**Acceptance criteria:**
- [ ] Water slider produces none / river / coast / lake as chosen
- [ ] Rivers always flow downhill and reach the sea, a lake or the map edge
- [ ] Terrain output is a typed grid at a fixed metres-per-cell resolution

**Verification:**
- [ ] Tests pass: `npm test` (river monotonic descent, determinism)
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: 5 seeds per water option look plausible

**Dependencies:** Task 1

**Files likely touched:** `src/gen/terrain.ts`, `src/gen/water.ts`, `src/render/TerrainLayer.ts`, `tests/terrain.test.ts`

**Estimated scope:** Medium

## Checkpoint 1: Foundation
- [ ] All tests pass, build clean
- [ ] Generate, progress, cancel and determinism work end to end
- [ ] Review with K

---

## Phase 2: Road network

## Task 3: Population density field and city centres

**Description:** Place a main centre (biased toward flat land and waterfront) and sub-centres from the polycentric slider, then compute population density and land-value fields with realistic falloff, masked by water and steep slopes. Show as a heat overlay.

**Acceptance criteria:**
- [ ] Total population of the field matches the population slider within 1%
- [ ] Density is zero on water and reduced on steep slopes
- [ ] Number of centres matches the slider

**Verification:**
- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: overlay toggle shows sensible gradients

**Dependencies:** Task 2

**Files likely touched:** `src/gen/density.ts`, `src/render/OverlayLayer.ts`, `tests/density.test.ts`

**Estimated scope:** Small

## Task 4: Highways and arterials grown over terrain

**Description:** Implement the road graph data structure (nodes, edges with class, width and lanes) and grow highways and arterials with a priority-queue agent approach guided by the density field. Local constraints snap to nearby nodes, split edges at crossings, avoid steep grades and create bridges where crossing water is worth it.

**Acceptance criteria:**
- [ ] Graph is planar: every crossing is a node, no overlapping edges
- [ ] No road grade exceeds the class limit (e.g. 6% highway, 10% arterial)
- [ ] All centres are connected by arterials or highways

**Verification:**
- [ ] Tests pass: `npm test` (planarity, connectivity, grade invariants over 50 seeds)
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: major roads follow valleys and coastlines rather than cutting over ridges

**Dependencies:** Task 3

**Files likely touched:** `src/gen/roads/graph.ts`, `src/gen/roads/primary.ts`, `src/gen/roads/constraints.ts`, `tests/roads.test.ts`

**Estimated scope:** Medium

## Task 5: District and zoning map

**Description:** Assign zones from density, land value, distance to centres and placement rules (industry near highways, rail or water; CBD at the core; suburbs at the fringe). Render as a coloured, colour-blind-safe overlay with a legend.

**Acceptance criteria:**
- [ ] Every land cell has exactly one zone from the agreed district list
- [ ] Zone shares follow the green space and industrial sliders within 5 points
- [ ] Placement rules hold (checked by rule tests)

**Verification:**
- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: legend and overlay match

**Dependencies:** Tasks 3, 4

**Files likely touched:** `src/gen/zoning.ts`, `src/gen/zoning.rules.ts`, `src/render/ZoneLayer.ts`, `tests/zoning.test.ts`

**Estimated scope:** Medium

## Task 6: Local streets in district-specific styles

**Description:** Fill the space between arterials with local streets whose pattern depends on zone and the grid regularity slider: orthogonal grid downtown, curvilinear loops and cul-de-sacs in suburbs, sparse large blocks in industrial areas. Streets join the planar graph.

**Acceptance criteria:**
- [x] Downtown block sides fall within 80–120 m (or the agreed style table)
- [x] Suburbs contain cul-de-sacs and T-junctions at realistic rates
- [x] Graph stays planar and fully connected

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run build`
- [x] Manual check: each district style is recognisable at a glance

**Dependencies:** Tasks 4, 5

**Files likely touched:** `src/gen/roads/local.ts`, `src/gen/roads/styles.ts`, `tests/local-roads.test.ts`

**Estimated scope:** Medium

## Task 7: Realism metrics harness for road networks

**Description:** A script that computes network statistics (intersection degree mix, dead-end ratio, block area distribution, street orientation entropy, road density per km²) for generated cities and for reference extracts of real cities from OpenStreetMap, and reports the gap.

**Acceptance criteria:**
- [x] Runs over N seeds and outputs a comparison table
- [ ] Reference stats from OSM for the agreed North American cities (proposed: Boulder, Santa Barbara, Burlington, Bend) are stored in the repo (blocked 2026-12-09: overpass-api.de not reachable from the build session; `npm run fetch-reference` is ready)
- [x] Thresholds agreed with K are encoded as a pass/fail check

**Verification:**
- [x] Tests pass: `npm test`
- [x] Manual check: `npm run metrics` prints the report

**Dependencies:** Task 6

**Files likely touched:** `tools/metrics.ts`, `tools/reference/*.json`, `src/gen/roads/stats.ts`

**Estimated scope:** Medium

## Checkpoint 2: Road network realism review
- [ ] All tests pass, build clean
- [ ] Metrics within agreed thresholds
- [ ] K reviews road networks across presets before buildings start

---

## Phase 3: Blocks and buildings

## Task 8: Blocks from the road graph and parcel subdivision

**Description:** Extract block polygons as faces of the planar graph, inset by half each road's width, then subdivide into parcels with recursive OBB splitting using zone-specific frontage and depth rules. Every parcel must touch a street.

**Acceptance criteria:**
- [x] Blocks never overlap road surfaces
- [x] Every parcel has street frontage
- [x] Parcel sizes fall within the zone's range

**Verification:**
- [x] Tests pass: `npm test` (overlap, frontage, size invariants)
- [x] Build succeeds: `npm run build`
- [x] Manual check: parcel outlines look like real cadastral maps

**Dependencies:** Task 6

**Files likely touched:** `src/gen/blocks.ts`, `src/gen/parcels.ts`, `src/render/ParcelLayer.ts`, `tests/parcels.test.ts`

**Estimated scope:** Medium

## Task 9: Building footprints and heights by zone (2D)

**Description:** Place footprints inside parcels with setbacks and coverage ratios per zone, choose footprint shapes, and assign floor counts from zone and land value. Render footprints in 2D shaded by height.

**Acceptance criteria:**
- [x] No footprint crosses its parcel or another building
- [x] Tallest buildings cluster in the CBD; max height obeys the slider
- [x] Building count and floor area are consistent with the population slider

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run build`
- [x] Manual check: downtown dense and tall, suburbs detached houses

**Dependencies:** Task 8

**Files likely touched:** `src/gen/buildings.ts`, `src/gen/buildings.rules.ts`, `src/render/BuildingLayer.ts`, `tests/buildings.test.ts`

**Estimated scope:** Medium

## Task 10: 2.5D extruded view and camera controls

**Description:** Extrude footprints to height with roof types, add a 2D / 2.5D toggle, tilt and rotate controls, and basic lighting and shadows.

**Acceptance criteria:**
- [x] Toggle switches views without regenerating
- [x] Heights are true to scale (a 10-floor building is about 30–40 m)
- [ ] Keeps 30+ fps on a 100k-person city on a mid-range laptop (not measured on real hardware yet; one draw call, under 1M triangles)

**Verification:**
- [x] Build succeeds: `npm run build`
- [x] E2E: `npm run e2e` (toggle and camera smoke test)
- [x] Manual check: skyline looks right from several angles

**Dependencies:** Task 9

**Files likely touched:** `src/render/Extrusion.ts`, `src/render/Camera.ts`, `src/ui/ViewToggle.ts`

**Estimated scope:** Medium

## Checkpoint 3: Full city end to end
- [ ] Sliders to finished 2D and 2.5D city works
- [ ] All invariant tests pass over 50 seeds
- [ ] Review with K

---

## Phase 4: Realism and textures

## Task 11: Roads rendered to scale with lanes, sidewalks and markings

**Description:** Build road meshes from the graph at real widths: lanes, centre and lane markings, sidewalks, curbs, intersection polygons with fillets and crosswalks, and bridges over water.

**Acceptance criteria:**
- [x] Measured road widths match the scale table
- [x] Intersections have no gaps or overlaps between road meshes
- [x] Markings appear only at close zoom (LOD)

**Verification:**
- [x] Tests pass: `npm test` (width and intersection geometry)
- [x] Manual check: close-up screenshots of 4-way, T and multi-lane junctions

**Dependencies:** Checkpoint 3

**Files likely touched:** `src/render/roads/RoadMesh.ts`, `src/render/roads/Intersections.ts`, `src/render/roads/Markings.ts`

**Estimated scope:** Medium

## Task 12: Building, roof and ground textures

**Description:** Texture atlas from CC0 sources for facades, roofs, grass, asphalt, concrete and water, with per-building variation and world-space UVs so textures stay to scale. Licence file for every asset.

**Acceptance criteria:**
- [x] Texel density is consistent (no stretched textures) across building sizes
- [x] Facade style varies by zone
- [x] `ASSETS_LICENSES.md` lists every asset

**Verification:**
- [x] Build succeeds: `npm run build`
- [x] Manual check: visual review at 3 zoom levels

**Dependencies:** Task 10

**Files likely touched:** `src/render/materials.ts`, `public/textures/*`, `ASSETS_LICENSES.md`

**Estimated scope:** Medium

## Task 13: Special districts: parks, industrial, port, airport, rail

**Description:** Dedicated generators for parks (paths, trees, ponds), industrial (warehouses, yards), port (docks, cranes), airport (runways at real dimensions on flat land) and railway lines with stations and yards.

**Split:** 13a parks and trees (PR #13), 13b railway, station, yard and airport (PR #14), 13c port (done).

**Acceptance criteria:**
- [x] Airport only placed when enough flat land exists; runway to real scale
- [x] Rail grades stay under 2%; rail crosses roads at nodes or bridges
- [x] Each special district is visually distinct

**Verification:**
- [x] Tests pass: `npm test`
- [x] Manual check: each district over 5 seeds

**Dependencies:** Tasks 11, 12 (split into smaller tasks when started)

**Files likely touched:** `src/gen/special/*.ts`, `src/render/special/*.ts`

**Estimated scope:** Large (to be split)

## Checkpoint 4: Visual quality review
- [x] All tests pass, build clean
- [ ] K signs off on the look (self-reviewed per K's auto-merge instruction; screenshots in project files screenshots/task-11 to task-13c)

---

## Phase 5: Polish and ship

## Task 14: Large-city performance

**Description:** Instanced meshes, LOD and spatial tiling so the largest allowed city renders smoothly, plus worker memory limits and a clear message when a size is too large.

**Acceptance criteria:**
- [ ] A 100k-person city stays above 30 fps when panning (triangles cut from 22 M to at most 2.4 M per frame and draw calls to at most 660; fps not yet measured on real GPU hardware, only in a software renderer)
- [x] Peak memory stays under the agreed budget (512 MB: worker < 192 MB, page about 215 MB)

**Verification:**
- [x] Manual check: performance profile on the biggest preset (render stats table in README)

**Dependencies:** Checkpoint 4

**Files likely touched:** `src/render/Instancing.ts`, `src/render/Tiles.ts`, `src/render/LOD.ts`

**Estimated scope:** Medium

## Task 15: Presets, share links and PNG export

**Description:** Preset buttons, seed + parameters encoded in the URL, and high-resolution PNG export.

**Acceptance criteria:**
- [x] Opening a share link reproduces the identical city
- [x] PNG export works in both views at up to 4x screen resolution

**Verification:**
- [x] E2E: `npm run e2e` (share link round trip)

**Dependencies:** Task 14

**Files likely touched:** `src/ui/Presets.ts`, `src/share.ts`, `src/export/png.ts`

**Estimated scope:** Small

## Task 16: Deploy to static hosting

**Description:** CI that runs tests and build, deploying to the chosen static host on merge to main.

**Acceptance criteria:**
- [ ] Public URL serves the latest main (deploy workflow ready; waiting on K: Pages needs a public repo or GitHub Pro, then Settings > Pages > Source: GitHub Actions)
- [ ] CI blocks merge on failing tests (CI workflow runs on every PR; making it required needs a public repo or GitHub Pro)

**Verification:**
- [ ] Manual check: generate a city on the live URL in 3 browsers

**Dependencies:** Task 15

**Files likely touched:** `.github/workflows/deploy.yml`, `README.md`

**Estimated scope:** Small

## Checkpoint 5: Complete
- [ ] All acceptance criteria met
- [ ] Ready for review
