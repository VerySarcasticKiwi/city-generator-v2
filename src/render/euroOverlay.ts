/** "Trams, bikes and walking" overlay of European cities: tram lines as on a transit map, over the
 * main roads with protected bike lanes and the streets closed to cars. */

import * as THREE from "three";
import type { City } from "../gen/types";
import type { OverlayImage } from "./overlays";
import { buildBusOverlay, routeColor, type BusOverlay } from "./busOverlay";
import { lineGeometry, lineMaterial } from "./roadOverlay";

const BIKE = "#2a9d55", WALK = "#e08a2e", SQUARE = "#f3c98b";
const PX = { bike: 7, walk: 4 };

export function buildEuroOverlay(city: City): { overlay: BusOverlay; legend: OverlayImage } {
  const t = city.terrain, trams = city.trams ?? { routes: [], stops: [] };
  const base = buildBusOverlay(trams, t.cols * t.cellM, t.rows * t.cellM);
  const uMpp = { value: 1 };
  const { nodes, edges } = city.roads;
  const bikes = { nodes, edges: edges.filter((e) => e.variant === "bike" || e.variant === "tram-bike") };
  const walks = { nodes, edges: edges.filter((e) => e.variant === "ped") };
  const line = (geo: THREE.BufferGeometry, color: string, order: number) => {
    const m = new THREE.Mesh(geo, lineMaterial(color, 1, uMpp));
    m.renderOrder = order;
    m.frustumCulled = false;
    m.userData.noNight = true;
    base.group.add(m);
  };
  const squares = new THREE.BufferGeometry(), pos: number[] = [];
  for (const s of city.squares ?? []) for (let k = 1; k + 1 < s.ring.length; k++) for (const p of [s.ring[0], s.ring[k], s.ring[k + 1]]) pos.push(p[0], p[1], 0.74);
  squares.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const fill = new THREE.Mesh(squares, new THREE.MeshBasicMaterial({ color: SQUARE, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
  fill.renderOrder = 1.2;
  fill.userData.noNight = true;
  base.group.add(fill);
  line(lineGeometry(walks, "lane", 4, PX.walk / 2, 0.75), WALK, 1.4);
  line(lineGeometry(bikes, "arterial", 8, PX.bike / 2, 0.76), BIKE, 1.6);
  const km = (list: typeof edges) => (list.reduce((s, e) => s + Math.hypot(nodes[e.a].x - nodes[e.b].x, nodes[e.a].y - nodes[e.b].y), 0) / 1000).toFixed(1);
  return {
    overlay: { ...base, setMpp: (m) => { base.setMpp(m); uMpp.value = m; } },
    legend: {
      pixels: new Uint8ClampedArray(0), max: 0, unit: "", title: trams.routes.length ? "Trams, bikes and walking" : "Bikes and walking (no trams here)",
      categories: [
        ...trams.routes.map((r) => ({ label: `Tram ${r.number}`, color: routeColor(r.number), note: `${r.name}, ${(r.lengthM / 1000).toFixed(1)} km, ${r.stops.length} stops`, linePx: 4 })),
        { label: "Protected bike lanes", color: BIKE, note: `${km(bikes.edges)} km of main roads`, linePx: 7 },
        { label: "Streets for walking", color: WALK, note: `${km(walks.edges)} km of lanes, ${city.squares?.length ?? 0} squares`, linePx: 5 },
      ],
    },
  };
}
