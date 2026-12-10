/** Highway interchanges: where a highway crosses an arterial, ramps let traffic on and off.
 *
 * Highways are grade-separated: every crossing is a bridge, so without ramps a highway is a wall
 * with no access. Real urban freeways have an exit about every 1 to 2 miles (FHWA spacing
 * guidance: at least 1 mile in urban areas, more out of town), almost always at an arterial, and
 * the usual form is the diamond: four one-lane ramps, two on each side of the highway, leaving
 * the highway about 400 m before the bridge and meeting the cross street at a signal 60 to 90 m
 * from the highway. That is what this builds.
 *
 * Sites are picked busiest first (density at the crossing), skipping crossings too close to an
 * exit already chosen, too sharp to lay ramps on, or where a ramp would cross another road,
 * water or the map edge. Exits are numbered by miles along each highway from its south-western
 * end, as US mileposts are, from an arbitrary milepost where the highway enters the map. */

import type { Terrain } from "../terrain";
import type { DensityField } from "../density";
import type { Rng } from "../rng";
import type { P2 } from "../geom";
import { densityAt, segmentWet } from "./field";
import { segIntersect, zFor, type Pt, type RoadGraph } from "./graph";
import { extractFaces } from "./faces";
import { ROAD_SPECS, type RoadClass } from "./classes";

export interface Interchange {
  /** A half diamond has the two ramps toward one direction only, where the other two do not fit. */
  kind: "diamond" | "half-diamond";
  /** Where the highway crosses the arterial. */
  x: number;
  y: number;
  /** US-style exit number (miles along the highway). */
  exit: number;
  /** Where each off-ramp leaves the highway, for exit signs. */
  gores: P2[];
  /** Ramp centrelines, gore to cross street. */
  ramps: P2[][];
  /** The grass enclosed by the ramps, the highway and the cross street. */
  infields: P2[][];
}

/** Highways and their ramps carry no frontage and no side streets. */
export const isLimitedAccess = (cls: RoadClass): boolean => cls === "highway" || cls === "ramp";

/** Shortest spacing between exits along a highway, metres: three quarters of a mile, the usual
 * minimum in US cities (FHWA prefers a mile, but urban exits are often closer). */
export const EXIT_SPACING_M = 1200;
/** People/km² at a crossing worth an exit. */
const EXIT_MIN_DENSITY = 150;
/** The cross street must meet the highway at least this steeply (sine of the angle, about 25°);
 * skewed crossings get longer ramps on their sharp side, and any ramp that will not fit is dropped. */
const MIN_CROSSING_SIN = 0.42;
/** Ramp layouts to try, roomiest first: gore distance back from the bridge and terminal offset. */
const LAYOUTS: [number, number][] = [[420, 80], [330, 75], [260, 65]];
const MARGIN_M = 60;
/** Share of a ramp's grade limit its average climb may use. */
const RAMP_GRADE_SHARE = 0.85;
const M_PER_MILE = 1609.34;

const unit = (v: Pt): Pt => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k });

interface Walked { p: Pt; edge: number; dir: Pt }

/** Walks `dist` metres along the chain of `cls` edges starting at node n0 through edge e0. */
function walk(g: RoadGraph, n0: number, e0: number, dist: number): Walked | null {
  let n = n0, e = e0, left = dist;
  for (let guard = 0; guard < 400; guard++) {
    const ed = g.edges[e];
    const m = ed.a === n ? ed.b : ed.a;
    const A = g.nodes[n], B = g.nodes[m];
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    const dir = unit({ x: B.x - A.x, y: B.y - A.y });
    if (L >= left) return { p: add(A, dir, left), edge: e, dir };
    left -= L;
    let best = -1, bd = -2;
    for (const k of g.adj[m]) {
      if (k === e || g.edges[k].cls !== ed.cls) continue;
      const o = g.edges[k].a === m ? g.edges[k].b : g.edges[k].a;
      const d = unit({ x: g.nodes[o].x - B.x, y: g.nodes[o].y - B.y });
      const c = d.x * dir.x + d.y * dir.y;
      if (c > bd) { bd = c; best = k; }
    }
    if (best < 0 || bd < 0.7) return null;
    n = m;
    e = best;
  }
  return null;
}

/** Chaikin corner cutting with fixed ends. */
function chaikin(p: Pt[], passes: number): Pt[] {
  let cur = p;
  for (let n = 0; n < passes; n++) {
    const out: Pt[] = [cur[0]];
    for (let k = 0; k < cur.length - 1; k++) {
      const a = cur[k], b = cur[k + 1];
      if (k > 0) out.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      if (k < cur.length - 2) out.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    out.push(cur[cur.length - 1]);
    cur = out;
  }
  return cur;
}

interface Plan {
  x: number;
  gores: Walked[];
  terminals: Walked[];
  /** Per ramp: gore index, terminal index, centreline (gore to terminal), and whether it is the
   * off-ramp (traffic leaves the highway) for its side. */
  ramps: { gore: number; term: number; path: Pt[]; off: boolean; ok: boolean }[];
}

/** Lays out a diamond at crossing node x, or returns null if it does not fit. */
function planDiamond(g: RoadGraph, t: Terrain, x: number, W: number, H: number, goreM: number, termM: number, keepOut: (p: Pt) => boolean): Plan | null {
  const X = g.nodes[x];
  const hw = g.adj[x].filter((e) => g.edges[e].cls === "highway");
  const art = g.adj[x].filter((e) => g.edges[e].cls === "arterial");
  if (hw.length !== 2 || art.length !== 2 || g.adj[x].length !== 4) return null;
  const away = (e: number) => { const ed = g.edges[e]; const o = g.nodes[ed.a === x ? ed.b : ed.a]; return unit({ x: o.x - X.x, y: o.y - X.y }); };
  const u = unit({ x: away(hw[0]).x - away(hw[1]).x, y: away(hw[0]).y - away(hw[1]).y });
  const N = { x: -u.y, y: u.x };
  const side = art.map((e) => away(e).x * N.x + away(e).y * N.y);
  if (Math.sign(side[0]) === Math.sign(side[1]) || Math.min(Math.abs(side[0]), Math.abs(side[1])) < MIN_CROSSING_SIN) return null;

  // Terminal on each side, where the arterial is termM from the highway centreline.
  const terminals: Walked[] = [];
  for (const e of art) {
    const s = termM / Math.abs(away(e).x * N.x + away(e).y * N.y);
    const w = walk(g, x, e, s);
    if (!w) return null;
    terminals.push(w);
  }
  // Gores goreM back from the terminals: on a skewed crossing one terminal sits well along the
  // highway from the bridge, and the ramps toward it leave that much earlier.
  const gores: Walked[] = [];
  hw.forEach((e, gi) => {
    const su = gi === 0 ? 1 : -1;
    const ahead = Math.max(0, ...terminals.map((w) => su * ((w.p.x - X.x) * u.x + (w.p.y - X.y) * u.y)));
    const w = walk(g, x, e, goreM + ahead);
    if (w) gores.push(w);
  });
  if (gores.length !== 2) return null;
  const ramps: Plan["ramps"] = [];
  for (let gi = 0; gi < 2; gi++) {
    const su = gi === 0 ? 1 : -1; // gore 0 lies along +u
    for (let ti = 0; ti < 2; ti++) {
      const sn = Math.sign(side[ti]); // terminal side: +N or -N
      const G = gores[gi].p, T = terminals[ti].p;
      // Highway direction at the gore, pointing back toward the bridge, and its normal toward the ramp's side.
      const back = { x: -gores[gi].dir.x, y: -gores[gi].dir.y };
      let n = { x: -back.y, y: back.x };
      if (n.x * N.x * sn + n.y * N.y * sn < 0) n = { x: -n.x, y: -n.y };
      // Leave at about 14° (graph junctions need 12°), swing out to the terminal's offset, then
      // run alongside the highway into the cross street.
      const Q1 = add(add(G, back, 0.31 * goreM), n, 0.4 * termM);
      const Q2 = add(T, u, su * 1.375 * termM);
      const path = chaikin([G, Q1, Q2, T], 2);
      // Right-hand traffic: on side +N travel runs toward -u, so its off-ramp leaves from the +u gore.
      ramps.push({ gore: gi, term: ti, path, off: su === sn, ok: true });
    }
  }
  // Every ramp must stay on dry land inside the map and cross no other road.
  for (const r of ramps) {
    const G = gores[r.gore].p, T = terminals[r.term].p;
    r.ok = r.path.every((q) => q.x >= MARGIN_M && q.y >= MARGIN_M && q.x <= W - MARGIN_M && q.y <= H - MARGIN_M);
    // A ramp runs steadily toward the cross street; on a skewed crossing the sharp side can
    // force an S-bend back on itself, which no designer would build.
    const along = r.path.map((q) => (q.x - X.x) * u.x + (q.y - X.y) * u.y);
    const su = r.gore === 0 ? 1 : -1;
    for (let k = 1; r.ok && k < along.length; k++) if (su * (along[k] - along[k - 1]) > 0.5) r.ok = false;
    // A ramp may bridge the railway square on, but its ends stay clear and it never runs alongside.
    if (r.ok) r.ok = clearOf(r.path, keepOut);
    // It must climb from the highway to the cross street within its grade limit, with a margin
    // for the profile to ease in at each end.
    if (r.ok) {
      let len = 0;
      for (let k = 0; k + 1 < r.path.length; k++) len += Math.hypot(r.path[k + 1].x - r.path[k].x, r.path[k + 1].y - r.path[k].y);
      const rise = Math.abs(zAt(g, gores[r.gore], "highway") - zAt(g, terminals[r.term], "arterial"));
      r.ok = rise <= RAMP_GRADE_SHARE * ROAD_SPECS.ramp.maxGrade * len;
    }
    for (let k = 0; r.ok && k + 1 < r.path.length; k++) {
      const a = r.path[k], b = r.path[k + 1];
      if (segmentWet(t, a, b)) { r.ok = false; break; }

      for (const e of g.edgesNear(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)) {
        const ed = g.edges[e];
        const hit = segIntersect(a, b, g.nodes[ed.a], g.nodes[ed.b]);
        if (!hit) continue;
        const q = { x: a.x + (b.x - a.x) * hit.t, y: a.y + (b.y - a.y) * hit.t };
        if (Math.hypot(q.x - G.x, q.y - G.y) < 1 || Math.hypot(q.x - T.x, q.y - T.y) < 1) continue;
        r.ok = false;
        break;
      }
    }
  }
  // Two ramps of one interchange must not cross each other either (sharply skewed crossings).
  for (let i = 0; i < ramps.length; i++) for (let j = i + 1; j < ramps.length; j++) {
    if (!ramps[i].ok || !ramps[j].ok || ramps[i].gore === ramps[j].gore || ramps[i].term === ramps[j].term) continue;
    if (pathsCross(ramps[i].path, ramps[j].path)) ramps[i].ok = ramps[j].ok = false;
  }
  return { x, gores, terminals, ramps };
}

/** Longest stretch of a ramp allowed inside a keep-out zone: a bridge over the railway. */
const MAX_BRIDGE_M = 70;

function clearOf(path: Pt[], keepOut: (p: Pt) => boolean): boolean {
  if (keepOut(path[0]) || keepOut(path[path.length - 1])) return false;
  let run = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k], b = path[k + 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / 5));
    for (let i = 1; i <= n; i++) {
      if (keepOut({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n })) {
        run += L / n;
        if (run > MAX_BRIDGE_M) return false;
      } else run = 0;
    }
  }
  return true;
}

/** Road elevation at a walked point, interpolated along its edge. */
function zAt(g: RoadGraph, w: Walked, cls: RoadClass): number {
  const e = g.edges[w.edge], A = g.nodes[e.a], B = g.nodes[e.b];
  const dx = B.x - A.x, dy = B.y - A.y;
  const u = Math.min(1, Math.max(0, ((w.p.x - A.x) * dx + (w.p.y - A.y) * dy) / (dx * dx + dy * dy || 1)));
  const za = zFor(A, cls), zb = zFor(B, cls);
  return za + u * (zb - za);
}

function pathsCross(p: Pt[], q: Pt[]): boolean {
  for (let i = 0; i + 1 < p.length; i++) for (let j = 0; j + 1 < q.length; j++) if (segIntersect(p[i], p[i + 1], q[j], q[j + 1])) return true;
  return false;
}

/** The ramps worth building from a plan: all four, else the two toward one direction (a half
 * diamond), else none. */
function usable(plan: Plan | null): Plan["ramps"] | null {
  if (!plan) return null;
  if (plan.ramps.every((r) => r.ok)) return plan.ramps;
  for (const gi of [0, 1]) {
    const half = plan.ramps.filter((r) => r.gore === gi);
    if (half.every((r) => r.ok)) return half;
  }
  return null;
}

/** A node on the road at a walked point: an existing node within 15 m that simply continues the
 * road, or a new node splitting the edge. Returns -1 if a junction is in the way. */
function nodeAt(g: RoadGraph, w: Walked): number {
  const ed = g.edges[w.edge];
  for (const n of [ed.a, ed.b]) {
    const P = g.nodes[n];
    if (Math.hypot(P.x - w.p.x, P.y - w.p.y) < 15) return g.adj[n].length === 2 ? n : -1;
  }
  return g.splitEdge(w.edge, w.p);
}

/** Splits the highway and the cross street where the ramps join, then lays the ramps. */
function build(g: RoadGraph, plan: Plan, use: Plan["ramps"]): Interchange | null {
  const goreIds: number[] = [], termIds: number[] = [];
  const needG = new Set(use.map((r) => r.gore)), needT = new Set(use.map((r) => r.term));
  plan.gores.forEach((w, i) => goreIds.push(needG.has(i) ? nodeAt(g, w) : 0));
  plan.terminals.forEach((w, i) => termIds.push(needT.has(i) ? nodeAt(g, w) : 0));
  if ([...goreIds, ...termIds].some((n) => n < 0)) return null;
  const ramps: P2[][] = [];
  const gores: P2[] = [];
  for (const r of use) {
    const ids = [goreIds[r.gore], ...r.path.slice(1, -1).map((q) => g.addNode(q)), termIds[r.term]];
    for (let k = 0; k + 1 < ids.length; k++) g.addEdge(ids[k], ids[k + 1], "ramp", false);
    const pts = ids.map((n): P2 => [g.nodes[n].x, g.nodes[n].y]);
    ramps.push(pts);
    if (r.off) gores.push(pts[0]);
  }
  const X = g.nodes[plan.x];
  return { kind: use.length === 4 ? "diamond" : "half-diamond", x: X.x, y: X.y, exit: 0, gores, ramps, infields: [] };
}

/** Adds diamond interchanges to the network and returns them. */
export function addInterchanges(
  g: RoadGraph, t: Terrain, d: DensityField, W: number, H: number, rng: Rng,
  /** True where a ramp must not go (near the railway, an airfield or a port). */
  keepOut: (p: Pt) => boolean = () => false,
): Interchange[] {
  const cand: { x: number; score: number }[] = [];
  g.nodes.forEach((n, x) => {
    const cls = g.adj[x].map((e) => g.edges[e].cls);
    if (cls.length !== 4 || cls.filter((c) => c === "highway").length !== 2 || cls.filter((c) => c === "arterial").length !== 2) return;
    const dens = densityAt(t, d, n.x, n.y);
    if (dens >= EXIT_MIN_DENSITY) cand.push({ x, score: dens });
  });
  cand.sort((a, b) => b.score - a.score || a.x - b.x);
  // Spacing applies along each route; exits on two highways that cross may sit close together.
  const hwAdj: number[][] = g.nodes.map(() => []);
  g.edges.forEach((e, k) => { if (e.cls === "highway") { hwAdj[e.a].push(k); hwAdj[e.b].push(k); } });
  const routeOf = highwayRoutes(g, hwAdj);
  const routeAt = new Map(cand.map((c) => [c.x, routeOf(hwAdj[c.x][0])]));

  // Each interchange is laid before the next is planned, so later ramps see earlier ones.
  const out: Interchange[] = [];
  const placed: { x: number; y: number; r: number }[] = [];
  for (const c of cand) {
    const P = g.nodes[c.x], r = routeAt.get(c.x)!;
    if (placed.some((q) => q.r === r && Math.hypot(q.x - P.x, q.y - P.y) < EXIT_SPACING_M)) continue;
    // Roomiest layout with all four ramps; failing that, the roomiest half diamond.
    const plans = LAYOUTS.map(([gm, tm]) => planDiamond(g, t, c.x, W, H, gm, tm, keepOut));
    const full = plans.find((p) => p && p.ramps.every((r) => r.ok));
    const plan = full ?? plans.find((p) => usable(p));
    if (!plan) continue;
    const ic = build(g, plan, usable(plan)!);
    if (ic) { out.push(ic); placed.push({ x: P.x, y: P.y, r }); }
  }
  numberExits(g, out, rng);
  if (out.length) {
    for (const f of extractFaces(g)) {
      if (f.area <= 1 || f.area > 400_000 || !isInfield(g, f.nodes)) continue;
      const ring = f.nodes.map((n): P2 => [g.nodes[n].x, g.nodes[n].y]);
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      const ic = out.reduce((a, b) => (Math.hypot(b.x - cx, b.y - cy) < Math.hypot(a.x - cx, a.y - cy) ? b : a));
      if (Math.hypot(ic.x - cx, ic.y - cy) < 1000) ic.infields.push(ring);
    }
  }
  return out;
}

/** Exit numbers: miles from the south-western end of each highway route, plus the milepost where
 * the route enters the map. Two highways that cross share a node, so a route is the chain of
 * highway edges that carries straight on through each node. */
function numberExits(g: RoadGraph, ics: Interchange[], rng: Rng): void {
  const hwAdj: number[][] = g.nodes.map(() => []);
  g.edges.forEach((e, k) => { if (e.cls === "highway") { hwAdj[e.a].push(k); hwAdj[e.b].push(k); } });
  const find = highwayRoutes(g, hwAdj);
  // Distance along each route from its south-western end.
  const routes = new Map<number, number[]>();
  g.edges.forEach((e, k) => {
    if (e.cls !== "highway") return;
    const r = find(k);
    if (!routes.has(r)) routes.set(r, []);
    routes.get(r)!.push(k);
  });
  const offsets = new Map<number, number>();
  const distOf = new Map<number, Map<number, number>>();
  for (const [r, ks] of [...routes].sort((a, b) => a[0] - b[0])) {
    const deg = new Map<number, number[]>();
    for (const k of ks) for (const n of [g.edges[k].a, g.edges[k].b]) {
      if (!deg.has(n)) deg.set(n, []);
      deg.get(n)!.push(k);
    }
    const members = [...deg.keys()];
    const ends = members.filter((n) => deg.get(n)!.length === 1);
    const start = (ends.length ? ends : members).reduce((a, b) => (g.nodes[b].x + g.nodes[b].y < g.nodes[a].x + g.nodes[a].y ? b : a));
    const dist = new Map<number, number>([[start, 0]]);
    const open = new Set([start]);
    while (open.size) {
      let v = -1;
      for (const o of open) if (v < 0 || dist.get(o)! < dist.get(v)!) v = o;
      open.delete(v);
      for (const k of deg.get(v)!) {
        const o = g.edges[k].a === v ? g.edges[k].b : g.edges[k].a;
        const nd = dist.get(v)! + Math.hypot(g.nodes[o].x - g.nodes[v].x, g.nodes[o].y - g.nodes[v].y);
        if (nd < (dist.get(o) ?? Infinity)) { dist.set(o, nd); open.add(o); }
      }
    }
    distOf.set(r, dist);
    offsets.set(r, rng.int(4, 240));
  }
  const used = new Map<number, Set<number>>();
  const order = ics.map((ic, i) => {
    const n = g.nearestNode({ x: ic.x, y: ic.y }, 1);
    const k = n >= 0 ? hwAdj[n][0] : undefined;
    const r = k === undefined ? -1 : find(k);
    return { i, r, d: r >= 0 ? distOf.get(r)!.get(n) ?? 0 : 0 };
  }).sort((a, b) => a.r - b.r || a.d - b.d);
  for (const o of order) {
    const set = used.get(o.r) ?? new Set<number>();
    used.set(o.r, set);
    let num = Math.max(1, (offsets.get(o.r) ?? 1) + Math.round(o.d / M_PER_MILE));
    while (set.has(num)) num++;
    set.add(num);
    ics[o.i].exit = num;
  }
}

/** Highway routes: returns each highway edge's route id. Two highways that cross share a node,
 * so a route is the chain of highway edges that carries straight on through each node. */
function highwayRoutes(g: RoadGraph, hwAdj: number[][]): (edge: number) => number {
  const parent = g.edges.map((_, k) => k);
  const find = (k: number): number => { while (parent[k] !== k) k = parent[k] = parent[parent[k]]; return k; };
  const out = (n: number, k: number): Pt => {
    const e = g.edges[k], o = e.a === n ? e.b : e.a;
    return unit({ x: g.nodes[o].x - g.nodes[n].x, y: g.nodes[o].y - g.nodes[n].y });
  };
  hwAdj.forEach((ks, n) => {
    if (ks.length === 2) { parent[find(ks[0])] = find(ks[1]); return; }
    const pairs: { a: number; b: number; d: number }[] = [];
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const u = out(n, ks[i]), v = out(n, ks[j]);
      const d = u.x * v.x + u.y * v.y;
      if (d < -0.7) pairs.push({ a: ks[i], b: ks[j], d });
    }
    pairs.sort((p, q) => p.d - q.d);
    const done = new Set<number>();
    for (const p of pairs) {
      if (done.has(p.a) || done.has(p.b)) continue;
      done.add(p.a); done.add(p.b);
      parent[find(p.a)] = find(p.b);
    }
  });
  return find;
}

/** True for the land enclosed by ramps and the highway (an interchange's infield): more than half
 * of its edge is highway or ramp. Infields stay grass, with no streets or lots. */
export function isInfield(g: Pick<RoadGraph, "nodes" | "edges" | "adj">, face: number[]): boolean {
  let limited = 0, total = 0, ramp = false;
  for (let i = 0; i < face.length; i++) {
    const a = face[i], b = face[(i + 1) % face.length];
    const k = g.adj[a].find((e) => (g.edges[e].a === a && g.edges[e].b === b) || (g.edges[e].a === b && g.edges[e].b === a));
    const L = Math.hypot(g.nodes[b].x - g.nodes[a].x, g.nodes[b].y - g.nodes[a].y);
    total += L;
    if (k === undefined) continue;
    if (isLimitedAccess(g.edges[k].cls)) limited += L;
    if (g.edges[k].cls === "ramp") ramp = true;
  }
  return ramp && limited > 0.5 * total;
}
