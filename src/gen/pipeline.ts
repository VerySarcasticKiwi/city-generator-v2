/** The generation pipeline: an ordered list of pure stages.
 * Terrain, water, density, roads, rail and airport, zoning, local streets, blocks, parcels, buildings,
 * parks and trees. */

import { retireUnserved } from "./served";
import { allows, isEuro, isMed, normalizeParams, type CityParams } from "../params";
import { Rng } from "./rng";
import type { Bounds, City, GenerateOptions, ProgressEvent } from "./types";
import { baseHeights, gridFor } from "./terrain";
import { shapeWater } from "./water";
import { buildDensity, slopes, type Centre } from "./density";
import { buildPrimaryRoads, runArterialsOut } from "./roads/primary";
import { buildZoning } from "./zoning";
import { buildLocalStreets } from "./roads/local";
import { separateLevels } from "./roads/elevation";
import type { RoadGraph } from "./roads/graph";
import { EDGE_LOT_DEPTH_M, buildBlocks } from "./blocks";
import { waterPolygons, type WaterPolygon } from "./waterOutline";
import { planBuses } from "./special/buses";
import { MARINA_MIN_POPULATION, promenadeTrees, siteBeaches, siteMarina, sitePromenades, marinaQuay } from "./special/waterfront";
import { buildParcels, courtyards, OLD_TOWN_LOT, BIG_INDUSTRIAL_LOT, VACANT_FACTOR, americanLots } from "./parcels";
import { buildBuildings, CROWDED_PER_KM2, pointInRing, type Building } from "./buildings";
import { settle } from "./homes";
import { addChurches, addFactories, addGarages, plazaTrees, siteLandmarks, type SiteApi } from "./special/landmarks";
import { siteSchools } from "./special/schools";
import { siteServices } from "./special/services";
import { boundsOf, disc, distToLine, distToSegment, ringArea, ringCentroid, strip, type P2, type Ring } from "./geom";
import { buildCityTrees, buildParks } from "./special/parks";
import { WATER } from "./terrain";
import { ZONE } from "./zoning";
import { cellIndex, heightAt, isWater } from "./roads/field";
import { pavedM, rowOf, specsOf } from "./roads/classes";
import { barrierTest, buildTransport, clearanceLines, nearLinesTest } from "./special/transport";
import { reclaimPort } from "./special/port";
import { RAIL_ROW_M, frontageLines, type Rail } from "./special/rail";
import { nameCity } from "./names";
import { FOREST_CELL_M, growForest, markPolygon } from "./special/forest";
import { insideOldTown, placeChurch, planOldTown } from "./oldtown";
import { transportBuildings } from "./special/structures";
import { campusBarriers, campusTrees, connectDrive, grownSite, layOutCampus, siteCampus, treesClearOfStreets } from "./special/campus";
import { golfBarriers, golfTrees, layOutGolf, siteGolf } from "./special/golf";
import { cemeteryTrees, siteCemeteries } from "./special/cemetery";
import { distanceTransform, rasterizeRings, rasterizeSegments } from "./raster";
import { M } from "./dmath";
import { buildEuroDensity, euroUrbanThreshold, farOut, gridLanes, planEuroOldTown, withinWalls } from "./euro/site";
import { raiseBackdrop } from "./med/site";
import { addVillages, buildEuroRoads, layGates } from "./euro/network";
import { siteCastleAndMall, siteShops, stationTrees } from "./euro/landmarks";
import { siteFarms } from "./euro/farms";
import { builtLand, layCountryside, mostlyPark, withFieldTrees } from "./euro/countryside";
import { buildEuroZoning } from "./euro/zoning";
import { buildEuroBuildings, euroLotRule } from "./euro/buildings";
import { siteSquares, townHall } from "./euro/squares";
import { southernLook } from "./med/look";
import { narrowLanes } from "./med/lanes";
import { closeGaps, dropStreets, fillStubs, idleStreets, plainEnds } from "./med/stubs";
import { openOffices, openVenues } from "./med/venues";
import { hotelPalms, layPools } from "./med/pools";
import { BEACH_M, SHORE, beachGround, dressSeafront, laySeafront, tablesOn, railByShore, seafrontWalks, shoreAt } from "./med/seafront";
import { layOutYards, nearAny } from "./us/homes";
import { siteBigStores, siteCivic } from "./us/civic";
import { ALLEY_M, layAlleys } from "./us/alleys";
import { regionOf } from "./us/country";
import { dressShops } from "./us/shops";
import { rankStreets } from "./us/streets";
import { downtownLots, spotHash } from "./us/downtown";
import { againstHouse, southernTree, yardTrees } from "./med/trees";
import { buildWalls, planWalls, wallGround } from "./med/walls";
import { cemeteryWalls, siteRuins } from "./med/heritage";
import { rockyShore } from "./med/rocks";
import { addVillageChurches } from "./euro/churches";
import { siteVillas } from "./med/country";
import { euroNames } from "./euro/names";
import { dressStreets } from "./euro/transit";
import { ROUNDABOUT_VERGE_M, siteRoundabouts } from "./euro/roundabouts";
import { oldTownLanes } from "./oldtown";
import type { StreetPattern } from "./roads/local";
import { addCloses, layCourses, lineParks, openRing, stationStreet, withoutNearMisses } from "./euro/streets";
import type { Pt } from "./roads/graph";

interface StageContext {
  params: CityParams;
  options: GenerateOptions;
  /** Named, independent random stream for a stage. */
  rng: (name: string) => Rng;
  city: Partial<City>;
  /** Intermediate data passed between stages, not part of the result. */
  scratch: { grid?: { cellM: number; cols: number; rows: number }; base?: Float32Array; primary?: RoadGraph; streets?: RoadGraph; landmarkBuildings?: Building[]; water?: WaterPolygon[] };
}

interface Stage {
  id: string;
  label: string;
  /** Relative share of total work, for the progress bar. */
  weight: number;
  run: (ctx: StageContext) => void;
}

/** City footprint: a square of the requested area. */
export function boundsForArea(areaKm2: number): Bounds {
  const side = Math.sqrt(areaKm2) * 1000;
  return { widthM: side, heightM: side };
}

function busyWait(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // Deliberately blocking: simulates a heavy stage.
  }
}

export const STAGES: readonly Stage[] = [
  {
    id: "bounds",
    label: "Laying out city limits",
    weight: 1,
    run: (ctx) => {
      ctx.city.bounds = boundsForArea(ctx.params.areaKm2);
    },
  },
  {
    id: "terrain",
    label: "Shaping terrain",
    weight: 3,
    run: (ctx) => {
      const grid = gridFor(ctx.city.bounds!);
      ctx.scratch.grid = grid;
      ctx.scratch.base = baseHeights(grid, ctx.params.terrainRoughness, ctx.rng("terrain"), isEuro(ctx.params) ? undefined : ctx.rng("us-terrain"));
    },
  },
  {
    id: "water",
    label: "Adding water",
    weight: 3,
    run: (ctx) => {
      ctx.city.terrain = shapeWater(ctx.scratch.grid!, ctx.city.bounds!, ctx.scratch.base!, ctx.params, ctx.rng("water"));
    },
  },
  {
    id: "density",
    label: "Placing city centres and population",
    weight: 2,
    run: (ctx) => {
      if (isEuro(ctx.params)) {
        const c = ctx.city;
        c.density = buildEuroDensity(c.terrain!, ctx.params, c.bounds!, ctx.rng("euro-density"));
        c.oldTown = planEuroOldTown(c.terrain!, c.density, c.bounds!, ctx.params, ctx.rng("euro-old-town"));
        return;
      }
      ctx.city.density = buildDensity(ctx.city.terrain!, ctx.params, ctx.rng("density"));
      ctx.city.oldTown = planOldTown(ctx.city.terrain!, ctx.city.density, ctx.city.bounds!, ctx.params, ctx.rng("old-town"));
    },
  },
  {
    id: "primary-roads",
    label: "Laying out highways and arterials",
    weight: 6,
    run: (ctx) => {
      const g = isEuro(ctx.params)
        ? buildEuroRoads(ctx.city.terrain!, ctx.city.density!, ctx.city.bounds!, ctx.params, ctx.rng("euro-roads"), ctx.city.oldTown!)
        : buildPrimaryRoads(ctx.city.terrain!, ctx.city.density!, ctx.city.bounds!, ctx.params, ctx.rng("primary-roads"), ctx.city.oldTown);
      ctx.city.interchanges = [];
      ctx.scratch.primary = g;
      ctx.city.roads = { nodes: g.nodes, edges: g.edges, ...(g.euro ? { euro: true } : {}) };
    },
  },
  {
    id: "transport",
    label: "Laying the railway and siting the airport",
    weight: 3,
    run: (ctx) => {
      const c = ctx.city;
      const { transport, roads, interchanges } = buildTransport(c.terrain!, c.density!, ctx.scratch.primary!, c.bounds!, ctx.params.population, ctx.rng, c.oldTown, (w) => allows(ctx.params, w), isEuro(ctx.params) ? 0 : undefined, isMed(ctx.params) ? railByShore(c.terrain!) : undefined, isMed(ctx.params));
      // Where nobody comes for the sea, the quay is left to the fishermen.
      if (transport.port?.harbour?.tables && !ctx.params.med?.resort) transport.port.harbour.tables = [];
      c.interchanges = interchanges;
      ctx.scratch.primary = roads;
      c.roads = { nodes: roads.nodes, edges: roads.edges, ...(roads.euro ? { euro: true } : {}) };
      c.transport = transport;
      if (isMed(ctx.params) && transport.port && !transport.port.harbour) reclaimPort(c.terrain!, transport.port, c.density!.people);
      if (isEuro(ctx.params)) addVillages(c.terrain!, c.density!, c.bounds!, roads, ctx.params, ctx.params.euro.villages, [transport.airport?.site, transport.port?.site].filter((r): r is Ring => !!r), ctx.rng("euro-villages"));
      if (isMed(ctx.params)) {
        const t = c.terrain!, d = c.density!, { cols, rows, cellM } = t, urban = euroUrbanThreshold(ctx.params.sprawl) * (cellM / 1000) ** 2;
        const line = (a: Pt, b: Pt): [Pt, Pt] => [a, b], g = ctx.scratch.primary!, main = transport.rail?.main ?? [];
        const ways = rasterizeSegments([...g.edges.map((e) => line(g.nodes[e.a], g.nodes[e.b])), ...main.slice(1).map((q, k) => line(main[k], q))], cols, rows, cellM);
        const sites = rasterizeRings([...transport.reserved, ...interchanges.flatMap((ic) => ic.infields), ...(d.villages ?? []).map((v) => disc([v.x, v.y], v.radiusM + 60, 20))], cols, rows, cellM);
        raiseBackdrop(t, (k) => ways[k] === 1 || sites[k] === 1 || d.people[k] >= urban, d.centres[0], ctx.params.terrainRoughness, ctx.rng("med-hills"));
      }
    },
  },
  {
    id: "zoning",
    label: "Zoning districts",
    weight: 3,
    run: (ctx) => {
      const c = ctx.city;
      const euro = isEuro(ctx.params);
      c.zoning = euro
        ? buildEuroZoning(c.terrain!, c.density!, c.roads!, ctx.params, ctx.rng("euro-zoning"), c.transport!, c.oldTown!)
        : buildZoning(c.terrain!, c.density!, c.roads!, ctx.params, ctx.rng("zoning"), c.transport!);
      // An old town is all mixed use (shops below, homes above) round a downtown core: no
      // suburbs, sheds or farmland inside the walls.
      const ot = c.oldTown;
      if (ot && !euro) {
        const t = c.terrain!, z = c.zoning.zone;
        const keep = new Set<number>([ZONE.none, ZONE.cbd, ZONE.mixed, ZONE.park, ZONE.transport]);
        for (let j = 0; j < t.rows; j++) for (let i = 0; i < t.cols; i++) {
          const k = j * t.cols + i;
          if (!keep.has(z[k]) && insideOldTown(ot, (i + 0.5) * t.cellM, (j + 0.5) * t.cellM)) z[k] = ZONE.mixed;
        }
      }
      // The university takes an arterial superblock before local streets are laid out.
      const centre = c.density!.centres[0];
      // Neither the campus nor the golf course takes the ground of an extra centre.
      const subs = c.density!.centres.slice(1);
      const keepClear = (x: number, y: number) => (ot ? insideOldTown(ot, x, y) : false) || (euro && farOut(c.density!, x, y) < 0.55) || subs.some((s) => M.hypot(s.x - x, s.y - y) < 350);
      const site = siteCampus(ctx.scratch.primary!, c.terrain!, c.zoning, c.density!, ctx.params, ctx.rng("campus"), keepClear);
      c.campus = site ? layOutCampus(site, [centre.x, centre.y], ctx.params.population, ctx.rng("campus-layout")) : null;
      if (site) {
        const t = c.terrain!, held = rasterizeRings([site], t.cols, t.rows, t.cellM);
        for (let k = 0; k < held.length; k++) if (held[k] && t.water[k] === WATER.land) c.zoning.zone[k] = ZONE.campus;
      }
      // Then a golf course takes a superblock towards the edge of town (zoned as open space).
      const primary = ctx.scratch.primary!;
      const onArterial = (p: P2) => primary.edgesNear(p[0] - 40, p[1] - 40, p[0] + 40, p[1] + 40).some((k) => {
        const e = primary.edges[k];
        if (e.cls !== "arterial") return false;
        const a = primary.nodes[e.a], b = primary.nodes[e.b];
        return distToSegment(p, [a.x, a.y], [b.x, b.y]) < specsOf(primary).arterial.rightOfWayM / 2 + 6;
      });
      const golfSite = siteGolf(primary, c.terrain!, c.zoning, c.density!, ctx.params, ctx.rng("golf"), keepClear);
      // The first site that takes the whole course, else the one that took the most holes.
      c.golf = null;
      for (const ring of golfSite?.rings ?? []) {
        const course = layOutGolf(ring, golfSite!.holes, [centre.x, centre.y], onArterial, ctx.rng("golf-layout"));
        if (course && course.holes.length > (c.golf?.holes.length ?? 0)) c.golf = course;
        if (c.golf?.holes.length === golfSite!.holes) break;
      }
      if (c.golf) {
        const t = c.terrain!, held = rasterizeRings([c.golf.site], t.cols, t.rows, t.cellM);
        for (let k = 0; k < held.length; k++) if (held[k] && t.water[k] === WATER.land) c.zoning.zone[k] = ZONE.park;
      }
    },
  },
  {
    id: "local-streets",
    label: "Laying out local streets",
    weight: 8,
    run: (ctx) => {
      const c = ctx.city;
      const laid = buildLocalStreets(
        ctx.scratch.primary!, c.terrain!, c.density!, c.zoning!, c.bounds!, isEuro(ctx.params) ? { ...ctx.params, gridRegularity: isMed(ctx.params) ? 0.85 : 0.5 } : ctx.params, ctx.rng("local-streets"),
        {
          blocked: barrierTest([...c.transport!.barriers, ...campusBarriers(c.campus ?? null), ...golfBarriers(c.golf ?? null)]),
          near: nearLinesTest(clearanceLines(c.transport!)),
          frontage: c.transport!.rail ? frontageLines(c.transport!.rail) : [],
          oldTown: c.oldTown,
          gates: c.transport!.gates,
          pattern: isMed(ctx.params) ? { ...MED_STREETS, edges: (s) => { laySeafront(s, c.density!.resort); lineParks(s); } } : isEuro(ctx.params) ? EURO_STREETS : undefined,
          noJoin: isEuro(ctx.params) && c.transport!.rail ? onTrack(c.transport!.rail) : undefined,
          finish: (g) => {
            if (c.oldTown?.ringless) openRing(g, c.oldTown);
            const st = isEuro(ctx.params) ? c.transport!.rail?.station : null;
            if (st) stationStreet(g, c.terrain!, st, barrierTest([...c.transport!.barriers, ...campusBarriers(c.campus ?? null)]));
            if (c.campus) c.campus.drive = connectDrive(g, c.campus);
          },
        },
      );
      const g = isEuro(ctx.params) ? withoutNearMisses(laid) : laid;
      if (isMed(ctx.params)) {
        const t = c.terrain!, z = c.zoning!.zone;
        narrowLanes(g, withinWalls(c.oldTown!), c.density!.villages ?? [], ctx.rng("med-lanes"));
        plainEnds(g, (x, y) => z[cellIndex(t, x, y)] === ZONE.suburban || z[cellIndex(t, x, y)] === ZONE.industrial);
      }
      c.roads = { nodes: g.nodes, edges: g.edges, ...(g.euro ? { euro: true } : {}) };
      ctx.scratch.streets = g;
      // Rail crossings of roads that were taken back go with them.
      const rail = c.transport!.rail;
      if (rail) rail.crossings = rail.crossings.filter((x) => g.edgesNear(x.x - 1, x.y - 1, x.x + 1, x.y + 1).some((k) => {
        const a = g.nodes[g.edges[k].a], b = g.nodes[g.edges[k].b];
        return distToSegment([x.x, x.y], [a.x, a.y], [b.x, b.y]) < 1;
      }));
      separateLevels(g, rail?.crossings);
      if (isEuro(ctx.params)) {
        const t = c.terrain!, onRail = heldTest(c.transport!.reserved);
        const dry = (r: Ring) => r.every(([x, y]) => x > 5 && y > 5 && x < c.bounds!.widthM - 5 && y < c.bounds!.heightM - 5 && !isWater(t, x, y) && !onRail(x, y));
        // Every Mediterranean village has a square by its church.
        const churchSquares = isMed(ctx.params) ? c.density!.villages ?? [] : [];
        c.squares = siteSquares(c.oldTown!, [...c.density!.centres, ...churchSquares.map((v): Centre => ({ x: v.x, y: v.y, weight: 0, kind: "sub" }))], g, { ...ctx.params.euro, squares: ctx.params.euro.squares + churchSquares.length }, dry, ctx.rng("euro-squares"));
        c.roundabouts = siteRoundabouts(g, t, c.transport!, c.oldTown!, ctx.params.euro, c.squares.map((s) => ({ x: s.centre[0], y: s.centre[1], r: 45 })), ctx.rng("euro-roundabouts"));
      }
    },
  },
  {
    id: "parcels",
    label: "Dividing blocks into lots",
    weight: 6,
    run: (ctx) => {
      const c = ctx.city;
      const t = c.terrain!, z = c.zoning!;
      const plain = (x: number, y: number) => {
        const k = cellIndex(t, x, y);
        return t.water[k] !== WATER.land ? ZONE.none : z.zone[k];
      };
      // Lots along town-edge streets run as deep as the district's lots do.
      const edgeDepth = (x: number, y: number) => {
        const zz = plain(x, y);
        return zz === ZONE.industrial ? 150 : zz === ZONE.commercial ? 90 : EDGE_LOT_DEPTH_M;
      };
      // The market square is paved open space, not lots.
      if (isMed(ctx.params)) c.oldTown!.walls = planWalls(c.oldTown!, ctx.rng("med-walls"));
      const held = [...c.transport!.reserved, ...(c.oldTown ? [c.oldTown.square, ...wallGround(c.oldTown.walls ?? [])] : []), ...(c.campus ? [grownSite(c.campus.site, 4)] : []), ...(c.golf ? [grownSite(c.golf.site, 4)] : [])];
      // Blocks stop at the water's edge: a street grid bridging a river leaves no lots in it.
      const outline = waterPolygons(t, c.bounds!.widthM, c.bounds!.heightM);
      const water = outline.map((w) => w.rings);
      // Downtown keeps its shore as a public promenade rather than back yards.
      const promenades = allows(ctx.params, "promenade") ? sitePromenades(water, plain, c.bounds!.widthM, c.bounds!.heightM, isEuro(ctx.params) ? undefined : c.density!.centres[0]) : [];
      const shore = c.density!.resort;
      if (shore) {
        if (allows(ctx.params, "promenade")) promenades.push(...seafrontWalks(ctx.scratch.streets!, shore, water.map((w) => w.map((r) => [...r, r[0]]))));
        held.push(...beachGround(t, shore, c.bounds!.widthM, c.bounds!.heightM));
      }
      c.waterfront = { promenades, beaches: [], marina: null };
      held.push(...promenades.map((p) => p.ring));
      ctx.scratch.water = outline;
      // Squares and roundabouts are open ground with houses round them.
      const open = [...(c.squares ?? []).slice(1).map((s) => s.ring), ...(c.roundabouts ?? []).map((r) => disc([r.x, r.y], r.r + ROUNDABOUT_VERGE_M, 24))];
      c.blocks = buildBlocks(ctx.scratch.streets!, held, c.bounds!, edgeDepth, water, open);
      // Land zoned for building that no street reached is left as open country.
      z.urbanKm2 -= retireUnserved(t, z, c.blocks, held, ctx.scratch.streets!) / 1e6;
      // Lots carved beside the tracks or the airfield take the neighbouring district's zone
      // (industry if there is none): the transport zone itself holds no private lots.
      const zoneAt = (x: number, y: number) => {
        const own = plain(x, y);
        if (own !== ZONE.transport) return own;
        for (const r of [30, 60, 90]) for (let a = 0; a < 8; a++) {
          const v = plain(x + r * M.cos((a * Math.PI) / 4), y + r * M.sin((a * Math.PI) / 4));
          if (v !== ZONE.transport && v !== ZONE.none) return v;
        }
        return ZONE.industrial;
      };
      // Bands of lots along streets at the town edge stop where the district does: no lots in
      // parks or farmland beyond it.
      const outside = new Set<number>([ZONE.none, ZONE.park, ZONE.rural]);
      // Inside old walls, narrow medieval plots.
      const ot = c.oldTown;
      const euro = isEuro(ctx.params) ? withinWalls(ot!) : null;
      const lots = americanLots(ctx.params.sprawl);
      const ruleAt = euro ? euroLotRule(c.density!, ot!, ctx.params.population, ctx.params.areaKm2, ctx.params.med) : (zone: number, x: number, y: number) =>
        ot && (zone === ZONE.mixed || zone === ZONE.cbd) && insideOldTown(ot, x, y) ? OLD_TOWN_LOT : zone === ZONE.cbd || zone === ZONE.mixed ? downtownLots(zone === ZONE.cbd, x, y, ctx.params.seed)
          : zone === ZONE.industrial && spotHash(x, y, 420, ctx.params.seed) < 0.45 ? BIG_INDUSTRIAL_LOT : lots[zone];
      c.parcels = buildParcels(c.blocks, zoneAt, ctx.rng("parcels"), ruleAt, (x, y) => t.water[cellIndex(t, x, y)] !== WATER.land).filter((p) => !(c.blocks![p.block].edge && outside.has(p.zone)) && !(euro && (p.zone === ZONE.rural || (p.zone === ZONE.park && !mostlyPark(p, plain)))));
      // The middles of old-town blocks are shared gardens.
      const closedBlock = new Set<number>([ZONE.mixed, ZONE.resHigh, ZONE.resLow]);
      if (euro) c.parcels.push(...courtyards(c.blocks, c.parcels, (b) => { const p = ringCentroid(b.outer); return !b.edge && closedBlock.has(plain(p[0], p[1])); }));
      else if (ot) c.parcels.push(...courtyards(c.blocks, c.parcels, (b) => { const p = ringCentroid(b.outer); return insideOldTown(ot, p[0], p[1]); }));
      // Arterials that stop just inside the map run on across its edge, over free ground.
      const inUse = heldTest([...held, ...c.blocks!.map((b) => b.outer)]);
      runArterialsOut(ctx.scratch.streets!, t, c.bounds!.widthM, c.bounds!.heightM, (a, b) => {
        const side = strip([a.x, a.y], [b.x, b.y], specsOf(c.roads!).arterial.rightOfWayM / 2);
        const n = Math.ceil(M.hypot(b.x - a.x, b.y - a.y) / 5);
        for (let k = 1; k <= n; k++) for (const [p, q] of [[side[0], side[1]], [side[3], side[2]], [[a.x, a.y], [b.x, b.y]]]) {
          if (inUse(p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n)) return false;
        }
        return true;
      });
      // Landmarks that take a whole block replace its lots before buildings and residents are placed.
      const centre = c.density!.centres[0];
      // Power plants want cooling water (a river, lake or the sea within 350 m) or the railway.
      const wet = distanceTransform((k) => t.water[k] !== WATER.land, t.cols, t.rows, t.cellM);
      const rail = c.transport!.rail?.main ?? [];
      const plantSite = (p: [number, number]) => {
        const dW = wet[cellIndex(t, p[0], p[1])];
        let dR = Infinity;
        for (let k = 0; k + 1 < rail.length; k++) dR = Math.min(dR, distToSegment(p, [rail[k].x, rail[k].y], [rail[k + 1].x, rail[k + 1].y]));
        const out = M.hypot(p[0] - centre.x, p[1] - centre.y);
        return { score: Math.min(dW, dR) - 0.15 * out, water: dW < 350, rail: dR < 250, edgeM: Math.min(p[0], p[1], c.bounds!.widthM - p[0], c.bounds!.heightM - p[1]) };
      };
      // Schools by catchment, on blocks the big landmarks left free.
      const cellM2 = t.cellM * t.cellM;
      const peopleAt = (p: P2) => c.density!.people[cellIndex(t, p[0], p[1])] / cellM2;
      // Then the hospital (on an arterial), fire stations (coverage) and water towers (high ground).
      const streets = ctx.scratch.streets!;
      const onArterial = (p: P2) => streets.edgesNear(p[0] - 30, p[1] - 30, p[0] + 30, p[1] + 30).some((k) => {
        const e = streets.edges[k];
        if (e.cls !== "arterial") return false;
        const a = streets.nodes[e.a], b = streets.nodes[e.b];
        return distToSegment(p, [a.x, a.y], [b.x, b.y]) < specsOf(streets).arterial.rightOfWayM / 2 + 3;
      });
      const station = c.transport!.rail?.station;
      const euroSites = euro && ot ? {
        ot, station: station ? ringCentroid(station.plaza) : null, onArterial, peopleAt,
        heightAt: (p: P2) => heightAt(t, p[0], p[1]), far: (p: P2) => farOut(c.density!, p[0], p[1]),
      } : null;
      const more = (site: SiteApi) => {
        // (The first row by the sea is worth too much for a fire station.)
        const api = isMed(ctx.params) ? { ...site, lotFree: (i: number) => { const p = ringCentroid(c.parcels![i].outer); return site.lotFree(i) && shoreAt(c.density!.resort, p[0], p[1]) === SHORE.none; } } : site;
        if (euroSites) siteCastleAndMall(api, ctx.params, euroSites, ctx.rng("euro-castle"));
        if (euroSites && isMed(ctx.params)) siteRuins(api, ctx.params.population, euroSites.ot, ctx.rng("med-ruins"));
        if (!euro && allows(ctx.params, "civic") && ctx.params.population / ctx.params.areaKm2 < CROWDED_PER_KM2) siteCivic(api, c.parcels!, ctx.params, { centre: [centre.x, centre.y], onArterial }, ctx.rng("civic"));
        siteSchools(api, c.parcels!, ctx.params, peopleAt, ctx.rng("schools"));
        siteServices(api, c.parcels!, ctx.params, { onArterial, heightAt: (p) => heightAt(t, p[0], p[1]), centre: [centre.x, centre.y], bounds: c.bounds! }, ctx.rng("services"));
        if (!euro && allows(ctx.params, "bigStores") && ctx.params.population / ctx.params.areaKm2 < CROWDED_PER_KM2) siteBigStores(api, ctx.params, { centre: [centre.x, centre.y], onArterial }, ctx.rng("big-stores"));
        siteCemeteries(api, c.parcels!, ctx.params, [centre.x, centre.y], ctx.rng("cemeteries"));
        if (euroSites) siteShops(api, c.parcels!, ctx.params, euroSites);
      };
      const sites = siteLandmarks(c.blocks, c.parcels, c.interchanges ?? [], ctx.params, [centre.x, centre.y], ctx.rng, plantSite, more, euro ? (p) => insideOldTown(ot!, p[0], p[1]) || shoreAt(c.density!.resort, p[0], p[1]) !== SHORE.none : undefined);
      c.parcels = sites.parcels;
      c.landmarks = sites.landmarks;
      ctx.scratch.landmarkBuildings = sites.buildings;
      if (!euro || isMed(ctx.params)) takeBack(ctx, fillStubs(ctx.scratch.streets!, c.parcels, c.blocks, c.landmarks, euro ? undefined : held));
      if (euro) {
        const used = heldTest([...held, ...c.parcels.map((p) => p.outer)]);
        const farms = siteFarms(ctx.scratch.streets!, c.bounds!, (x, y) => farOut(c.density!, x, y) > 1.06 && !isWater(t, x, y) && !used(x, y), c.blocks, ctx.rng("euro-farms"));
        c.blocks.push(...farms.map((f) => f.block));
        c.parcels.push(...farms.map((f) => f.parcel));
        if (isMed(ctx.params) && ctx.params.med.scattered > 0) {
          // Villas and smallholdings among the groves.
          const share = ctx.params.med.scattered, taken = heldTest([...held, ...c.parcels.map((p) => p.outer)]);
          const homes = siteVillas(ctx.scratch.streets!, c.bounds!, (x, y) => farOut(c.density!, x, y) > 1.04 && !isWater(t, x, y) && !taken(x, y), c.blocks, share, ctx.rng("med-country"));
          c.blocks.push(...homes.plots.map((f) => f.block));
          c.parcels.push(...homes.plots.map((f) => f.parcel));
          c.tracks = homes.tracks;
        }
      }
    },
  },
  {
    id: "buildings",
    label: "Placing buildings",
    weight: 3,
    run: (ctx) => {
      const c = ctx.city;
      const ot = c.oldTown;
      const old = ot ? (x: number, y: number) => insideOldTown(ot, x, y) : undefined;
      const held = new Set((c.landmarks ?? []).map((l) => l.parcel));
      const euro = isEuro(ctx.params);
      let houses = (euro
        ? buildEuroBuildings(c.parcels!, c.terrain!, c.density!, ctx.params, ctx.rng("euro-buildings"), ot!, held)
        : buildBuildings(c.parcels!, c.terrain!, c.density!, ctx.params, ctx.rng("buildings"), old, held))
        .filter((b) => !held.has(b.parcel));
      if (ot && allows(ctx.params, "churches")) houses = placeChurch(ot, c.roads!, houses, c.parcels!);
      addGarages(houses, c.parcels!, c.terrain!, c.density!, ctx.params, ctx.rng("garages"));
      if (euro && allows(ctx.params, "churches")) houses = addVillageChurches(houses, c.parcels!, c.density!, held);
      if (!ot || euro) houses = addChurches(houses, c.parcels!, ctx.params, ctx.rng("churches"));
      if (allows(ctx.params, "factories")) houses = addFactories(houses, c.parcels!, ctx.rng("factories"), euro ? undefined : ctx.params.population < 25_000 ? 1 : 2);
      if (!euro) houses = dressShops(houses, c.parcels!, ctx.params.population, onMainRoad(ctx.scratch.streets!), ctx.rng("us-shops"));
      if (isMed(ctx.params)) {
        openOffices(houses, ot!, c.roads!, ctx.params.population, ctx.rng("med-offices"));
        openVenues(houses, ot!, c.squares ?? [], c.roads!, ctx.params.population, ctx.rng("med-venues"));
      }
      if (!euro || isMed(ctx.params)) {
        // A street that lost its last house may leave the one before it with none.
        const keep: P2[] = [...c.transport!.gates.map((p): P2 => [p.x, p.y]), ...(c.campus?.drive ?? []), ...(c.tracks ?? []).flat(), ...(c.oldTown ? c.oldTown.outline : [])];
        const all = [...houses, ...(ctx.scratch.landmarkBuildings ?? []), ...transportBuildings(c.transport!)];
        for (let pass = 0; pass < 3; pass++) {
          const drop = idleStreets(ctx.scratch.streets!, all, keep, euro ? undefined : AMERICAN_NEAR_M, !euro);
          const lots = americanLots(ctx.params.sprawl);
          if (!euro && drop.size) closeGaps(ctx.scratch.streets!, drop, c.parcels!, c.blocks!, c.landmarks!, [...c.transport!.reserved, ...(ot ? [ot.square] : []), ...(c.campus ? [c.campus.site] : []), ...(c.golf ? [c.golf.site] : [])], (ctx.scratch.water ?? []).map((w) => w.rings), (zone) => (lots[zone] ? VACANT_FACTOR * lots[zone]!.maxAreaM2 : Infinity));
          takeBack(ctx, drop);
        }
      }
      // Everyone whose home made way for a church or a car park finds another; students in the
      // residence halls are part of the population, so the rest of the town holds that many fewer.
      settle(houses, ctx.params.population - (c.campus?.beds ?? 0));
      c.buildings = [...houses, ...(ctx.scratch.landmarkBuildings ?? []), ...(c.campus?.buildings ?? []), ...(c.golf?.buildings ?? []), ...transportBuildings(c.transport!), ...(euro ? townHall(ot!) : [])];
      if (ctx.params.med) {
        const t = c.terrain!, onHeld = heldTest([...c.transport!.reserved, ...(c.squares ?? []).map((s) => s.ring)]);
        c.buildings.push(...buildWalls(ot!.walls ?? [], ctx.scratch.streets!, (x, y) => !isWater(t, x, y) && !onHeld(x, y), ctx.rng("med-towers")), ...cemeteryWalls(c.landmarks ?? [], ctx.rng("med-tombs")));
        c.buildings = southernLook(c.buildings, c.parcels!, ctx.params.med, ctx.params.seed);
        c.seafront = { sunbeds: [], terraces: [] };
        c.pools = layPools(c.parcels!, c.buildings, ctx.rng("med-pools"), c.seafront.sunbeds);
      }
      if (!euro) {
        const g = ctx.scratch.streets!, t = c.terrain!, z = c.zoning!.zone, middle = c.density!.centres[0];
        rankStreets(g, ctx.params.population, middle, (x, y) => BUSY[z[cellIndex(t, x, y)]] ?? 0);
        const kerb = (p: P2): number | null => {
          let best: number | null = null, near = 24;
          for (const k of g.edgesNear(p[0] - 24, p[1] - 24, p[0] + 24, p[1] + 24)) {
            const e = g.edges[k], A = g.nodes[e.a], B = g.nodes[e.b], d = distToSegment(p, [A.x, A.y], [B.x, B.y]);
            if (d < near && (e.cls === "local" || e.cls === "arterial")) { near = d; best = Math.max(0, d - pavedM(e, false) / 2); }
          }
          return best;
        };
        // About half the towns have alleys, in the blocks laid out before the car.
        const past = 700 + 5 * Math.sqrt(ctx.params.population), full = new Set([...held].map((p) => c.parcels![p]?.block)), lane = ctx.rng("alleys").next() < 0.55;
        const byLane = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow]);
        const alleys = lane ? layAlleys(c.blocks!, c.buildings, (b) => c.parcels![b.parcel]?.block, (b, k) => {
          const [x, y] = ringCentroid(b.outer);
          return !full.has(k) && byLane.has(z[cellIndex(t, x, y)]) && M.hypot(x - middle.x, y - middle.y) < past && !(ot && insideOldTown(ot, x, y));
        }, kerb) : [];
        const home = layOutYards(c.parcels!, houses, held, kerb, ctx.rng("yards"), alleys.map((a) => strip(a.line[0], a.line[1], ALLEY_M / 2)));
        c.yards = home.yards;
        c.pools = home.pools;
        c.buildings.push(...home.outbuildings);
      }
      // A village the streets never reached is no village.
      const v = c.density!.villages;
      if (v) c.density!.villages = v.filter((q) => houses.filter((b) => b.residents > 0 && M.hypot(b.outer[0][0] - q.x, b.outer[0][1] - q.y) < q.radiusM).length >= 20);
    },
  },
  {
    id: "parks-trees",
    label: "Laying out parks and planting trees",
    weight: 2,
    run: (ctx) => {
      const c = ctx.city;
      const t0 = c.terrain!;
      const { trees, ...parks } = buildParks(c.parcels!, ctx.rng("parks"), new Set((c.landmarks ?? []).map((l) => l.parcel)), {
        playgrounds: allows(ctx.params, "playgrounds"), ponds: allows(ctx.params, "ponds"), beds: allows(ctx.params, "flowerBeds"),
        shore: allows(ctx.params, "riversidePaths") ? (x, y) => t0.water[cellIndex(t0, x, y)] !== WATER.land : undefined,
        lakes: !isEuro(ctx.params),
      });
      c.parks = parks;
      const t = c.terrain!, z = c.zoning!;
      const zoneAt = (x: number, y: number) => z.zone[cellIndex(t, x, y)];
      const all = [...trees, ...buildCityTrees(c.roads!, c.parcels!, c.buildings!, zoneAt, ctx.rng("trees")), ...plazaTrees(c.landmarks ?? [], c.buildings!, ctx.rng("plaza-trees")), ...campusTrees(c.campus ?? null, ctx.scratch.streets!),
        ...cemeteryTrees(c.landmarks ?? [], c.buildings!, ctx.rng("cemetery-trees")), ...treesClearOfStreets(isEuro(ctx.params) ? c.golf?.trees ?? [] : golfTrees(c.golf ?? null), ctx.scratch.streets!),
      ].filter((tr) => !isWater(t, tr.x, tr.y));
      // (A promenade follows the smooth shore, so its trees may stand on a cell of the terrain
      // that counts as water.)
      all.push(...treesClearOfStreets(promenadeTrees(c.waterfront?.promenades ?? []), ctx.scratch.streets!));
      const held = heldTest(c.transport!.reserved);
      const churches = c.buildings!.filter((b) => b.kind === "church"), walls = (c.oldTown?.walls ?? []).map((w) => ({ w, box: boundsOf(w) }));
      const tombs = c.buildings!.filter((b) => b.kind === "tomb"), byTomb = (x: number, y: number) => tombs.some((b) => Math.abs(b.outer[0][0] - x) < 5 && Math.abs(b.outer[0][1] - y) < 5);
      const onWall = (x: number, y: number) => walls.some(({ w, box }) => x > box[0] - 6 && y > box[1] - 6 && x < box[2] + 6 && y < box[3] + 6 && distToLine([x, y], w) < 5.5);
      const inChurch = (x: number, y: number) => churches.some((b) => Math.abs(b.outer[0][0] - x) < 60 && Math.abs(b.outer[0][1] - y) < 60 && pointInRing([x, y], b.outer));
      for (const s of c.squares ?? []) all.push(...s.trees.map(([x, y]) => ({ x, y, r: 2.6, h: 7.5, kind: "deciduous" as const })));
      for (const r of c.roundabouts ?? []) if (r.island > 8) for (let k = 0; k < 5; k++) all.push({ x: r.x + 5.5 * M.cos(k * 1.2566), y: r.y + 5.5 * M.sin(k * 1.2566), r: 2.2, h: 6, kind: "deciduous" });
      if (isMed(ctx.params)) {
        const shore = (c.waterfront?.promenades ?? []).filter((p) => p.shore.length > 1).map((p) => ({ shore: p.shore, box: boundsOf(p.shore) }));
        const graves = c.landmarks!.filter((l) => l.kind === "cemetery").map((l) => l.site), inGraves = (q: { x: number; y: number }) => graves.some((r) => pointInRing([q.x, q.y], r));
        const byShore = (q: { x: number; y: number }) => shore.some((p) => q.x > p.box[0] - 9 && q.y > p.box[1] - 9 && q.x < p.box[2] + 9 && q.y < p.box[3] + 9 && p.shore.some((s, k) => k > 0 && distToSegment([q.x, q.y], p.shore[k - 1], s) < 9));
        all.forEach((q, k) => { all[k] = southernTree(q, k, byShore(q) ? "palm" : inGraves(q) ? "cypress" : undefined); });
        all.push(...yardTrees(c.parcels!, c.buildings!, new Set(c.landmarks!.map((l) => l.parcel)), ctx.rng("med-yards")));
        all.push(...hotelPalms(c.parcels!, c.buildings!, c.pools ?? [], ctx.rng("med-palms")));
      }
      const inHouse = isMed(ctx.params) ? againstHouse(c.buildings!) : () => false;
      const onDrive = c.yards ? nearAny([...c.yards.drives, ...c.yards.aprons, ...(c.pools ?? []), ...c.buildings!.filter((b) => b.kind === "annex").map((b) => b.outer)], 0.8) : () => false;
      c.trees = all.filter((tr) => !inHouse(tr.x, tr.y) && !onDrive(tr.x, tr.y) && !held(tr.x, tr.y) && !inChurch(tr.x, tr.y) && !onWall(tr.x, tr.y) && !byTomb(tr.x, tr.y));
      if (isEuro(ctx.params)) c.trees.push(...treesClearOfStreets(stationTrees(c.transport!.rail?.station ?? null), ctx.scratch.streets!));
    },
  },
  {
    id: "waterfront",
    label: "Laying out beaches and the marina",
    weight: 1,
    run: (ctx) => {
      const c = ctx.city;
      const t = c.terrain!, z = c.zoning!;
      const W = c.bounds!.widthM, H = c.bounds!.heightM;
      const wf = (c.waterfront ??= { promenades: [], beaches: [], marina: null });
      const open = (ctx.scratch.water ?? []).filter((w) => w.kind !== "river").map((w) => w.rings);
      if (!open.length) return;
      const zoneAt = (x: number, y: number) => z.zone[cellIndex(t, x, y)];
      const closedRing = (r: Ring): Ring => [...r, r[0]];
      if (allows(ctx.params, "marina") && ctx.params.population >= MARINA_MIN_POPULATION) {
        const roads = ctx.scratch.streets!;
        const port = c.transport!.port;
        const centre = c.density!.centres[0];
        // (The beach of a Mediterranean city counts as the city's.)
        const cityAt = (x: number, y: number) => (shoreAt(c.density!.resort, x, y) === SHORE.beach ? ZONE.resHigh : zoneAt(x, y));
        wf.marina = siteMarina(open, {
          isOpenWater: (x, y) => x > 0 && y > 0 && x < W && y < H && (t.water[cellIndex(t, x, y)] === WATER.sea || t.water[cellIndex(t, x, y)] === WATER.lake),
          zoneAt: cityAt,
          blocked: (box) => {
            const xs = box.map((p) => p[0]), ys = box.map((p) => p[1]);
            const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
            if (port && [port.site, port.wharf, ...port.piers].some((r) => r.some(([x, y]) => x > x0 - 300 && x < x1 + 300 && y > y0 - 300 && y < y1 + 300))) return true;
            // Bridges: any road crossing the basin.
            return roads.edgesNear(x0, y0, x1, y1).some((k) => {
              const e = roads.edges[k], A = roads.nodes[e.a], B = roads.nodes[e.b];
              return [0.25, 0.5, 0.75].some((f) => pointInRing([A.x + (B.x - A.x) * f, A.y + (B.y - A.y) * f], box)) || pointInRing([A.x, A.y], box) || pointInRing([B.x, B.y], box);
            });
          },
          centre: [centre.x, centre.y],
        }, W, H, ctx.rng("marina"));
        if (wf.marina && isMed(ctx.params)) wf.marina.quay = marinaQuay(wf.marina, open, [...c.blocks!.map((b) => b.outer), ...wf.promenades.map((p) => p.ring), ...roadStrips(roads)].map((r) => [closedRing(r)]));
      }
      if (allows(ctx.params, "beaches")) {
        const taken = [
          ...c.blocks!.map((b) => [closedRing(b.outer)]),
          ...c.transport!.reserved.map((r) => [closedRing(r)]),
          ...wf.promenades.map((p) => [closedRing(p.ring)]),
          ...(wf.marina?.quay ?? []).map((r) => [closedRing(r)]),
          ...(c.campus ? [[closedRing(c.campus.site)]] : []),
          ...(c.golf ? [[closedRing(c.golf.site)]] : []),
          // Every road with its verge, and the world beyond the map.
          ...roadStrips(ctx.scratch.streets!).map((r) => [closedRing(r)]),
          ...[[-500, -500, W + 500, 0], [-500, H, W + 500, H + 500], [-500, -500, 0, H + 500], [W, -500, W + 500, H + 500]].map(([a, b, x, y]): Ring[] => [closedRing([[a, b], [x, b], [x, y], [a, y]])]),
        ];
        const shore = c.density!.resort, docks = c.transport!.port;
        // No bathing beside a container port.
        if (isMed(ctx.params) && docks && !docks.harbour) taken.push([closedRing(grownSite(docks.site, 200))]);
        // (Rocks take some of a Mediterranean shore.)
        const rocks = isMed(ctx.params) ? rockyShore(ctx.rng("med-rocks"), (x, y) => [[30, 0], [-30, 0], [0, 30], [0, -30]].some(([a, b]) => shoreAt(shore, x + a, y + b) === SHORE.beach)) : null;
        const site = { zoneAt, heightAt: (x: number, y: number) => heightAt(t, x, y), taken, ...(rocks ? { only: rocks.sandy } : {}) };
        wf.beaches = siteBeaches(open, { ...site, ...(shore ? { widthAt: (x, y) => (shoreAt(shore, x, y) === SHORE.beach ? BEACH_M : undefined) } : {}) }, W, H, ctx.rng("beaches"));
        if (rocks) wf.rocks = siteBeaches(open, { ...site, taken: [...taken, ...wf.beaches.map((b) => [closedRing(b.ring)])], widthAt: rocks.widthM, rock: true }, W, H, ctx.rng("med-rocks"));
      }
      if (ctx.params.med && c.seafront) {
        const city = new Set<number>([ZONE.cbd, ZONE.mixed, ZONE.resHigh, ZONE.resLow, ZONE.commercial]);
        const { sunbeds, terraces, bars } = dressSeafront(wf.promenades, wf.beaches, (x, y) => city.has(zoneAt(x, y)), ctx.params.med.resort, ctx.rng("med-seafront"));
        const quayside = (c.transport!.port?.harbour?.tables ?? []).map(({ deck }) => ({ ring: deck, parasols: tablesOn(deck) }));
        c.seafront = { sunbeds: [...c.seafront.sunbeds, ...sunbeds], terraces: [...terraces, ...quayside] };
        c.buildings!.push(...bars);
      }
    },
  },
  {
    id: "forest",
    label: "Growing forests on the open land",
    weight: 1,
    run: (ctx) => {
      const c = ctx.city;
      const { widthM: w, heightM: h } = c.bounds!;
      const cols = Math.ceil(w / FOREST_CELL_M), rows = Math.ceil(h / FOREST_CELL_M);
      const taken = new Uint8Array(cols * rows);
      const mark = (...rings: Ring[]) => markPolygon(taken, rings, cols, rows);
      for (const p of c.parcels!) mark(p.outer);
      for (const r of c.transport!.reserved) mark(r);
      for (const r of roadStrips(ctx.scratch.streets!, true)) mark(r);
      for (const ic of c.interchanges ?? []) for (const r of ic.infields) mark(r);
      for (const site of [c.campus?.site, c.golf?.site]) if (site) mark(grownSite(site, 4));
      // The ground in front of old walls was always kept open.
      if (c.oldTown) mark(grownSite(c.oldTown.outline, 30));
      for (const p of c.waterfront!.promenades) mark(p.ring);
      for (const b of [...c.waterfront!.beaches, ...(c.waterfront!.rocks ?? [])]) mark(b.ring);
      for (const b of c.buildings!) mark(b.outer);
      for (const r of c.tracks ?? []) mark(r);
      for (const p of c.parks!.paths) for (let k = 0; k + 1 < p.length; k++) mark(strip(p[k], p[k + 1], 5));
      for (const wp of ctx.scratch.water ?? []) mark(...wp.rings);
      if (isEuro(ctx.params)) {
        const t = c.terrain!, d = c.density!, steep = slopes(t);
        const land = layCountryside({
          taken, cols, rows, w, h, roads: ctx.scratch.streets!, water: (ctx.scratch.water ?? []).map((v) => v.rings), woods: ctx.params.euro.woods, ...(ctx.params.med ? { groves: ctx.params.med.groves, glass: ctx.params.water === "coast" && ctx.rng("med-glass").next() < 0.45 } : {}),
          used: [
            ...builtLand(c.blocks!, c.parcels!), ...(c.tracks ?? []), ...c.transport!.reserved, ...roadStrips(ctx.scratch.streets!, true),
            ...(c.interchanges ?? []).flatMap((ic) => ic.infields), ...[c.campus?.site, c.golf?.site].filter((r): r is Ring => !!r).map((r) => grownSite(r, 4)),
            ...(c.oldTown ? [c.oldTown.outline] : []), ...c.waterfront!.promenades.map((p) => p.ring), ...[...c.waterfront!.beaches, ...(c.waterfront!.rocks ?? [])].map((b) => b.ring), ...c.buildings!.filter((b) => b.parcel < 0).map((b) => b.outer),
          ],
          farOut: (x, y) => farOut(d, x, y), slope: (x, y) => steep[cellIndex(t, x, y)],
          toVillage: (x, y) => Math.min(Infinity, ...(d.villages ?? []).map((v) => M.hypot(v.x - x, v.y - y))),
        }, ctx.rng("euro-countryside"));
        c.fields = land.fields;
        c.buildings!.push(...land.glass.map((outer): Building => ({ outer, kind: "greenhouse", roof: "flat", floors: 1, heightM: 3.6, residents: 0, parcel: -1, zone: ZONE.rural, footprintM2: Math.abs(ringArea(outer)), wallHex: 0xe3eaea, roofHex: 0xeef2f0 })));
        c.forest = withFieldTrees(growForest(land.noWood, cols, rows, w, h, ctx.rng("forest"), isMed(ctx.params)), land.trees);
        return;
      }
      // American country begins where the last lots and roads of the town end.
      const t = c.terrain!, steep = slopes(t), rng = ctx.rng("us-country"), { woods, ...america } = regionOf(ctx.params.terrainRoughness, rng);
      const town = new Uint8Array(cols * rows);
      for (const p of c.parcels!) markPolygon(town, [p.outer], cols, rows);
      const away = distanceTransform((k) => town[k] === 1, cols, rows, FOREST_CELL_M);
      const land = layCountryside({
        taken, cols, rows, w, h, roads: ctx.scratch.streets!, water: (ctx.scratch.water ?? []).map((v) => v.rings), woods, america,
        used: [
          ...builtLand(c.blocks!, c.parcels!, true), ...c.transport!.reserved, ...roadStrips(ctx.scratch.streets!, true),
          ...(c.interchanges ?? []).flatMap((ic) => ic.infields), ...[c.campus?.site, c.golf?.site].filter((r): r is Ring => !!r).map((r) => grownSite(r, 4)),
          ...(c.oldTown ? [grownSite(c.oldTown.outline, 30)] : []), ...c.waterfront!.promenades.map((p) => p.ring), ...c.waterfront!.beaches.map((b) => b.ring), ...c.buildings!.filter((b) => b.parcel < 0).map((b) => b.outer),
        ],
        farOut: (x, y) => 1 + away[Math.min(rows - 1, Math.floor(y / FOREST_CELL_M)) * cols + Math.min(cols - 1, Math.floor(x / FOREST_CELL_M))] / 1000,
        slope: (x, y) => steep[cellIndex(t, x, y)], toVillage: () => Infinity,
      }, rng);
      c.fields = land.fields;
      c.forest = withFieldTrees(growForest(land.noWood, cols, rows, w, h, ctx.rng("forest")), land.trees);
    },
  },
  {
    id: "names",
    label: "Naming streets and neighbourhoods",
    weight: 1,
    run: (ctx) => {
      const names = nameCity(ctx.city as City, ctx.rng("names"));
      ctx.city.names = isEuro(ctx.params) ? euroNames(ctx.city as City, names, ctx.rng("euro-names")) : names;
    },
  },
  {
    id: "buses",
    label: "Planning bus routes",
    weight: 1,
    run: (ctx) => {
      const c = ctx.city;
      if (isEuro(ctx.params)) c.trams = dressStreets(c as City, ctx.rng("euro-transit"));
      c.buses = allows(ctx.params, "buses") ? planBuses(c as City, ctx.rng("buses")) : { routes: [], stops: [] };
    },
  },
  {
    id: "placeholder",
    label: "Finishing up",
    weight: 1,
    run: (ctx) => {
      if (ctx.options.slowMs) busyWait(ctx.options.slowMs);
    },
  },
];

/** How much traffic each district draws, 0 to 1 (`rankStreets`). */
const BUSY: Partial<Record<number, number>> = { [ZONE.cbd]: 1, [ZONE.mixed]: 0.9, [ZONE.commercial]: 1, [ZONE.industrial]: 0.7, [ZONE.resHigh]: 0.6, [ZONE.resLow]: 0.35, [ZONE.suburban]: 0.25 };

/** Whether a place lies beside a main road. */
function onMainRoad(g: RoadGraph): (p: P2) => boolean {
  return (p) => g.edgesNear(p[0] - 30, p[1] - 30, p[0] + 30, p[1] + 30).some((k) => {
    const e = g.edges[k], a = g.nodes[e.a], b = g.nodes[e.b];
    return e.cls === "arterial" && distToSegment(p, [a.x, a.y], [b.x, b.y]) < specsOf(g).arterial.rightOfWayM / 2 + 3;
  });
}

/** How near a building stands to an American street it is on, m: behind a front garden, or the car park
 * of a shop. */
const AMERICAN_NEAR_M = 45;

/** Takes streets out of the city again. */
function takeBack(ctx: StageContext, drop: ReadonlySet<number>): void {
  if (!drop.size) return;
  const c = ctx.city, g = dropStreets(ctx.scratch.streets!, drop, c.roundabouts);
  ctx.scratch.streets = g;
  c.roads = { nodes: g.nodes, edges: g.edges, ...(g.euro ? { euro: true } : {}) };
}

/** European streets: short blocks near the centre, streets that join up farther out, and an old
 * town whose lanes run round the inside of the walls and out through the gates. */
const EURO_STREETS = euroStreets((r) => 0.7 + 0.3 * Math.min(1, r / 450));
/** The same, with an old town of closer lanes. */
const MED_STREETS = euroStreets((r) => 0.58 + 0.24 * Math.min(1, r / 450));

/** `spacing` scales the distance between old-town lanes, m from the market square. */
function euroStreets(spacing: (r: number) => number): StreetPattern { return {
  edges: lineParks,
  fill: layCourses,
  closes: addCloses,
  connect: 0.65,
  quarterM: 620,
  lanes: (ot, rng, add) => {
    const walls = withinWalls(ot);
    const gates: Pt[] = [];
    const lay = (a: Pt, b: Pt) => {
      if (!add(a, b)) return false;
      if (ot.core && ot.core.some((p, i) => distToSegment([b.x, b.y], p, ot.core![(i + 1) % ot.core!.length]) < 1)) gates.push(b);
      return true;
    };
    // The blocks by the market are the smallest.
    if (ot.gridAxis !== undefined) gridLanes(walls, rng, lay);
    else oldTownLanes(walls, rng, lay, spacing);
    layGates(ot, gates, add);
  },
}; }

/** Whether a point is too close to the tracks for streets to meet there. */
function onTrack(rail: Rail): (p: Pt) => boolean {
  const near = nearLinesTest(rail.main.slice(1).map((q, k): [Pt, Pt] => [rail.main[k], q]));
  return (p) => near(p, RAIL_ROW_M / 2 + 3);
}

/** Point-in-reserved-land test with a bounding-box prefilter. */
function heldTest(rings: Ring[]): (x: number, y: number) => boolean {
  const boxes = rings.map((r) => {
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    return { r, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  return (x, y) => boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && pointInRing([x, y], b.r));
}

/** The ground each road takes with its verges: a strip per piece and a disc at every joint. The
 * ground under bridges is left out unless asked for. */
function roadStrips(g: RoadGraph, bridges = false): Ring[] {
  const at = (n: number): P2 => [g.nodes[n].x, g.nodes[n].y];
  const r = new Float64Array(g.nodes.length);
  const out: Ring[] = [];
  for (const e of g.edges) {
    if (e.bridge && !bridges) continue;
    const hw = rowOf(g, e) / 2;
    out.push(strip(at(e.a), at(e.b), hw));
    for (const n of [e.a, e.b]) r[n] = Math.max(r[n], hw);
  }
  r.forEach((v, n) => { if (v) out.push(disc(at(n), v, 8)); });
  return out;
}

/** Runs every stage in order. Pure apart from progress callbacks: same params give the same city. */
export function generateCity(
  input: CityParams,
  options: GenerateOptions = {},
  onProgress: (p: ProgressEvent) => void = () => {},
): City {
  const params = normalizeParams(input);
  const ctx: StageContext = {
    params,
    options,
    rng: (name) => Rng.stream(params.seed, name),
    city: { params },
    scratch: {},
  };
  const total = STAGES.reduce((s, st) => s + st.weight, 0);
  let done = 0;
  for (const stage of STAGES) {
    onProgress({ stageId: stage.id, stageLabel: stage.label, fraction: done / total });
    stage.run(ctx);
    done += stage.weight;
    if (options.until === stage.id) break;
  }
  onProgress({ stageId: "done", stageLabel: "Done", fraction: 1 });
  return ctx.city as City;
}
