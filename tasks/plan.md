# Implementation Plan: City Generator

Source spec: K's brief (thread "Plan the city generator web app", 2026-12-09). Repo: VerySarcasticKiwi/city-generator-v2 (private, fresh start; the older city-generator repo is not used).

## Overview

A web app where a user sets sliders (size, population, density, terrain, water, style and so on), presses Generate, and gets a realistic, to-scale 2D top-down or 2.5D (tilted, extruded) city. The generator is our own pipeline: terrain and water, then a road network, then districts, then blocks, parcels and buildings, then textured rendering. Accuracy and realism come before generation speed, so a generation may take tens of seconds, and the app must show progress and stay responsive while it runs.

## Requirements as given

1. Web app, generation driven by slider parameters.
2. Own algorithm for road layout and buildings (no off-the-shelf city generator).
3. Roads and buildings to scale, with proper textures.
4. Downtown, suburbs and all other districts.
5. Accuracy over speed.

## Decisions made (K, 2026-12-09)

- Style: **North American** cities first.
- Realism: **measured against OpenStreetMap** data. Exact metrics and thresholds still to be discussed (see "Realism metrics: to discuss").
- Size: **population up to 100,000**, user can set less. Area follows from population and density (roughly up to 70 km² at sprawling suburban density).
- Sliders: the proposed list in question 8.
- After generation: view, pan, zoom, rotate, layer toggles, inspect, share link, PNG export. No editing or simulation in v1.
- Textures: CC0 packs plus procedural variation, licences tracked.
- Own algorithm: we write the generator ourselves; small geometry libraries are allowed.
- Realism check: reference cities Boulder, Santa Barbara, Burlington, Bend; pass when each metric falls within the range the reference cities span.
- Repository: new private repo city-generator-v2.

## Realism metrics: to discuss

Proposed reference cities (North American, about 100k people or fewer, different shapes): Boulder CO, Santa Barbara CA, Burlington VT, Bend OR. Each metric is computed from OSM for the references and for generated cities:

- Street network: share of 3-way vs 4-way junctions, dead-end ratio, street orientation entropy, road km per km², share of each road class
- Blocks: block area distribution, downtown vs suburban block size
- Buildings: footprint area distribution, coverage ratio by zone, buildings per 1,000 people, height falloff from downtown (OSM height data is patchy, so this one is weaker)
- Land use: share of residential, commercial, industrial and green area

Pass rule to agree: for example, each generated metric falls within the range spanned by the reference cities, or within X% of their average.

## Proposed Architecture Decisions

- **Client-side only, TypeScript + Vite.** No server is needed to generate, so hosting is a free static site and nothing about the user leaves the browser. Revisit only if city sizes outgrow browser memory.
- **Generation runs in a Web Worker** with staged progress events and cancel. This is what lets us choose accuracy over speed without freezing the UI.
- **One renderer for both views: Three.js** with an orthographic camera. Top-down = 2D, tilted = 2.5D with extruded buildings. Avoids building two renderers.
- **World unit = 1 metre.** Every road width, lot size and floor height is defined in metres from a single standards table (see "Scale reference").
- **Deterministic seeded PRNG.** Same seed + same sliders = same city, which makes testing, bug reports and share links possible.
- **Pipeline of pure stages**, each with a typed input and output and its own tests:
  1. Terrain heightmap, coastline, rivers, lakes
  2. Population density and land-value fields (city centres, sub-centres)
  3. Primary network: highways and arterials (agent / L-system growth guided by density and terrain, with local constraints: snap to nearby nodes, avoid steep slopes, bridge water)
  4. District / zoning map (CBD, mixed use, high and low density residential, suburbs, industrial, parks, port, airport, rail yards)
  5. Local streets per district style (orthogonal grid downtown, curvilinear streets and cul-de-sacs in suburbs, large blocks in industrial)
  6. Planar road graph to city blocks (graph faces)
  7. Blocks to parcels (recursive oriented-bounding-box splitting with frontage rules)
  8. Parcels to building footprints (setbacks, coverage ratio) and heights (from zone and land value)
  9. Mesh building, texturing and rendering
- **"Own algorithm" interpretation:** we write the generation logic ourselves, informed by published techniques (Parish and Müller 2001 road growth, tensor-field streets, OBB lot subdivision). We do use small geometry libraries (polygon clipping, triangulation) rather than reinventing them. **Needs K's confirmation.**
- **Realism is measured, not eyeballed.** A metrics harness compares generated cities with statistics from real cities (intersection degree mix, block size distribution, street orientation entropy, building height by distance from centre). Thresholds become acceptance criteria.

## Scale reference (draft, North American defaults)

| Element | Value |
|---|---|
| Lane width | 3.5 m |
| Local street (2 lanes + parking + sidewalks) | 12–16 m right of way |
| Arterial (4–6 lanes) | 25–35 m |
| Highway (6–8 lanes + shoulders) | 35–50 m |
| Downtown block | 80–120 m side |
| Suburban lot | 15–25 m frontage, 30–40 m depth |
| Floor height | 3.0 m residential, 3.5–4.2 m commercial |

## Things to decide before building

Each has a proposed default in bold, so a short "yes" or a change is enough.

### Product and scope
1. **Who is it for?** Game designers, worldbuilders, urban-planning students, or general fun. This sets how much control vs. one-click magic. *Default: worldbuilders and game designers.*
2. **Which kind of "realistic"?** North American grids, European organic old towns, and Asian megacities look very different. *Default: start with North American, design styles as a pluggable parameter.*
3. **City size range.** Area (km²) and population limits. *Default: 1–100 km², 5k–2M people; biggest sizes may be slow.*
4. **What happens after generation?** View only, or also inspect (click a building), or edit (drag roads, repaint zones)? Editing is a big scope jump. *Default: pan, zoom, rotate, toggle layers, inspect. No editing in v1.*
5. **Outputs.** PNG screenshot, shareable link, GeoJSON/SVG for maps, glTF/OBJ for game engines? *Default: PNG + share link in v1, GeoJSON next, 3D export later.*
6. **Accounts and saving.** *Default: none; cities are reproduced from seed + sliders in the URL.*
7. **Non-goals for v1.** *Default: no traffic or population simulation, no real-world map import, no building interiors, no time-of-day lighting.*

### Sliders and parameters
8. **Final slider list.** *Proposed: seed, area, population, density falloff, number of centres (monocentric vs polycentric), terrain roughness, water (none / river / coast / lake), grid regularity (organic to strict), suburb sprawl, green space %, industrial %, max building height, city age/style.*
9. **Conflicting settings** (e.g. 2M people in 1 km²): clamp, warn, or auto-adjust? *Default: show derived density and warn when it is outside real-world range.*
10. **Presets** like "Coastal metro", "Mountain town", "Sprawling suburb". *Default: yes, 4–6 presets.*
11. **Live preview vs Generate button.** Given accuracy over speed: *Default: Generate button, with a fast low-detail preview of terrain and districts while sliders move.*

### Algorithm and realism
12. **How do we define "accurate"?** This is the most important question. *Default: measurable statistics compared with real cities from OpenStreetMap (see metrics harness), plus a visual review at each checkpoint.*
13. **Acceptable generation time.** *Default: under 30 s for a 25 km² city on a mid-range laptop, with a progress bar and cancel.*
14. **Terrain and water.** Generated terrain only, or also upload a heightmap? *Default: generated only in v1.*
15. **District list.** *Proposed: CBD/downtown, mixed-use, high-density residential, low-density residential, suburbs, industrial, commercial strips, parks, university/campus, port, airport, rail yards, farmland at the fringe.*
16. **Placement rules for districts** (industry near rail/water/highway, airport on flat land at the edge, CBD near centre or waterfront). Agree on the rule set so realism has a written spec.
17. **Infrastructure detail:** railways, bridges, tunnels, highway interchanges, roundabouts. Interchanges are hard to do well. *Default: bridges and rail in v1; simple interchanges; no tunnels.*

### Visuals, scale and textures
18. **Texture source.** Hand-made, procedural, or free CC0 packs (e.g. ambientCG, Poly Haven)? *Default: CC0 packs + procedural variation; track every licence.*
19. **Art direction.** Photo-real satellite look, clean map look, or stylised? Both could be toggles. *Default: satellite-like textured view plus a clean map style.*
20. **Road detail.** Lane markings, crosswalks, sidewalks, intersection fillets, parking. *Default: all of these in the textured view at close zoom.*
21. **Building variety.** Roof types (flat, gabled, hipped), footprint shapes (L, U, courtyard), landmarks (stadium, towers). *Default: 3 roof types, simple footprint variety, a few landmark types.*
22. **2.5D style.** Fixed isometric angle or free orbit camera? *Default: free tilt and rotate, clamped so it stays "2.5D".*

### Technical
23. **Browser and device support.** *Default: desktop Chrome, Firefox, Safari, Edge; mobile view-only and smaller cities.*
24. **Big-city performance.** A 2M-person city can have 300k+ buildings. Needs instancing, level of detail and tiled rendering. *Lower risk now: population is capped at 100k (about 30–40k buildings).*
25. **Hosting.** *Default: static hosting (GitHub Pages, Cloudflare Pages or Netlify), free tier.*
26. **Repository.** A new private GitHub repo needs to be created and attached to this project.
27. **Analytics and privacy.** *Default: none in v1.*
28. **Accessibility.** Keyboard-operable sliders, readable labels, colour-blind-safe zone colours.

## Task List

Details, acceptance criteria and verification are in `tasks/todo.md`.

### Phase 1: Foundation
- [x] Task 1: App shell with sliders, seeded generation in a worker, and empty to-scale map
- [x] Task 2: Terrain and water generation, rendered top-down

### Checkpoint 1: Foundation

### Phase 2: Road network (highest risk, done early)
- [x] Task 3: Population density field and city centres
- [x] Task 4: Highways and arterials grown over terrain
- [x] Task 5: District and zoning map
- [x] Task 6: Local streets in district-specific styles
- [ ] Task 7: Realism metrics harness for road networks (harness merged; OSM reference data still to fetch)

### Checkpoint 2: Road network realism review with K

### Phase 3: Blocks and buildings
- [x] Task 8: Blocks from the road graph and parcel subdivision
- [x] Task 9: Building footprints and heights by zone (2D)
- [x] Task 10: 2.5D extruded view and camera controls

### Checkpoint 3: Full city end to end

### Phase 4: Realism and textures
- [x] Task 11: Roads rendered to scale with lanes, sidewalks and markings
- [x] Task 12: Building, roof and ground textures (procedural)
- [x] Task 13: Special districts: parks, industrial, port, airport, rail

### Checkpoint 4: Visual quality review with K

### Phase 5: Polish and ship
- [ ] Task 14: Large-city performance (instancing, LOD, tiling)
- [ ] Task 15: Presets, share links and PNG export
- [ ] Task 16: Deploy to static hosting

### Checkpoint 5: Complete

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Road networks look fake (the hardest part) | High | Build roads first, metrics harness in Task 7, review with K before buildings |
| "Realistic" is subjective, so the work never feels done | High | Agree on reference cities and metric thresholds (questions 2, 12) |
| Big cities exhaust browser memory or frame rate | Low (cap is 100k people, about 30–40k buildings) | Instancing and LOD, perf budget per task |
| Geometry bugs (overlapping buildings, broken intersections) | Med | Invariant tests on every stage: no overlaps, every edge in the planar graph, all buildings inside parcels |
| Texture licensing | Med | CC0 only, licence file listing every asset |
| Scope creep (editing, simulation, 3D export) | Med | Non-goals list agreed in question 7 |

## Open Questions

Answered 2026-12-09: 2, 3, 4, 5, 8, 18 (see "Decisions made"). Others take the proposed defaults unless K says otherwise.

Nothing blocks Task 1. The exact metric formulas get finalised in Task 7.
