import type { CityParams } from "../params";
import type { Terrain } from "./terrain";
import type { DensityField } from "./density";
import type { RoadGraph } from "./roads/graph";
import type { Zoning } from "./zoning";
import type { Block } from "./blocks";
import type { Parcel } from "./parcels";
import type { Building } from "./buildings";
import type { ParkFeatures, Tree } from "./special/parks";
import type { Transport } from "./special/transport";
import type { CityNames } from "./names";
import type { Ring } from "./geom";
import type { OldTown } from "./oldtown";
import type { Interchange } from "./roads/interchanges";
import type { Landmark } from "./special/landmarks";
import type { Campus } from "./special/campus";
import type { GolfCourse } from "./special/golf";
import type { Waterfront } from "./special/waterfront";
import type { Forest } from "./special/forest";
import type { Field } from "./euro/countryside";
import type { Roundabout } from "./euro/roundabouts";
import type { Square } from "./euro/squares";
import type { Buses } from "./special/buses";
import type { Yards } from "./us/homes";
import type { Seafront } from "./med/seafront";

/** World coordinates are metres. x grows east, y grows north, origin at the south-west corner. */
export interface Bounds {
  widthM: number;
  heightM: number;
}

/** Everything the generator produces. Grows a field per pipeline stage in later tasks. */
export interface City {
  params: CityParams;
  bounds: Bounds;
  terrain: Terrain;
  density: DensityField;
  roads: RoadNetwork;
  /** Highway interchanges (their ramps are in `roads`). */
  interchanges: Interchange[];
  /** Railway (main line, station, yard) and airport. */
  transport: Transport;
  zoning: Zoning;
  blocks: Block[];
  parcels: Parcel[];
  /** Big single-use sites (a mall) that hold a whole block as one lot. */
  landmarks: Landmark[];
  /** The university campus (null in small towns or where no site fits). */
  campus: Campus | null;
  /** The golf course (null in small towns or where no site fits). */
  golf: GolfCourse | null;
  buildings: Building[];
  parks: ParkFeatures;
  trees: Tree[];
  /** The walled core of a European-style town (null for North American towns). */
  oldTown: OldTown | null;
  /** Promenades, beaches and the marina. */
  waterfront: Waterfront;
  /** Woods on the land the town leaves open. */
  forest: Forest;
  /** European cities: the fields round the city. */
  fields?: Field[];
  /** American towns: driveways, fences and hedges round the houses. */
  yards?: Yards;
  /** Swimming pools behind houses and hotels (Mediterranean and American cities). */
  pools?: Ring[];
  /** Mediterranean cities: beach umbrellas and restaurant terraces. */
  seafront?: Seafront;
  /** Mediterranean cities: gravel tracks to the houses in the country. */
  tracks?: Ring[];
  /** Bus routes and stops (none in small towns). */
  buses: Buses;
  /** European cities: junctions laid out as roundabouts. */
  roundabouts?: Roundabout[];
  /** European cities: tram lines and stops, planned like the bus routes. */
  trams?: Buses;
  /** European cities: the civic squares. */
  squares?: Square[];
  /** Names of the city, its streets, neighbourhoods, parks, water and landmarks. */
  names: CityNames;
}

/** Plain-data road network (survives postMessage). */
export interface RoadNetwork {
  nodes: RoadGraph["nodes"];
  edges: RoadGraph["edges"];
  /** European streets, with their own widths (`specsOf`). */
  euro?: true;
}

export interface ProgressEvent {
  stageId: string;
  stageLabel: string;
  /** 0 to 1 across the whole pipeline. */
  fraction: number;
}

export interface GenerateOptions {
  /** Test hook: busy-work for this many ms in a placeholder stage, to prove the UI stays responsive. */
  slowMs?: number;
  /** Stop after this stage (tests that only need earlier stages). */
  until?: string;
}

/** Messages between the main thread and the worker. */
export type WorkerRequest = { type: "generate"; id: number; params: CityParams; options?: GenerateOptions };

export type WorkerResponse =
  | { type: "progress"; id: number; progress: ProgressEvent }
  | { type: "done"; id: number; city: City; elapsedMs: number }
  | { type: "error"; id: number; message: string };
