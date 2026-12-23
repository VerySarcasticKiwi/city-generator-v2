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
import { distToSegment, type P2 } from "../geom";
import { densityAt, segmentWet } from "./field";
import { segIntersect, zFor, type Pt, type RoadGraph } from "./graph";
import { extractFaces } from "./faces";
import { ROAD_SPECS, type RoadClass } from "./classes";
import { M } from "../dmath";

export interface Interchange {
  /** A half diamond has the two ramps toward one direction only, where the other two do not fit. */
  kind: "diamond" | "half-diamond" | "cloverleaf";
  /** Where the highway crosses the arterial. */
  x: number;
  y: number;
  /** US-style exit number (miles along the highway). */
  exit: number;
  /** Where each off-ramp leaves the highway, for exit signs (a cloverleaf signs its outer ramps). */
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
/** Tighter layouts for the only exit of a small town, and the sharpest crossing it may take. */
const TIGHT_LAYOUTS: [number, number][] = [[210, 58], [170, 52]];
const TIGHT_CROSSING_SIN = 0.34;
const MARGIN_M = 60;
/** Share of a ramp's grade limit its average climb may use. */
const RAMP_GRADE_SHARE = 0.85;
const M_PER_MILE = 1609.34;

const unit = (v: Pt): Pt => { const l = M.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k });

interface Walked { p: Pt; edge: number; dir: Pt }

/** Walks `dist` metres along the chain of `cls` edges starting at node n0 through edge e0. */
function walk(g: RoadGraph, n0: number, e0: number, dist: number): Walked | null {
  let n = n0, e = e0, left = dist;
  for (let guard = 0; guard < 400; guard++) {
    const ed = g.edges[e];
    const m = ed.a === n ? ed.b : ed.a;
    const A = g.nodes[n], B = g.nodes[m];
    const L = M.hypot(B.x - A.x, B.y - A.y);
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
function planDiamond(g: RoadGraph, t: Terrain, x: number, W: number, H: number, goreM: number, termM: number, keepOut: (p: Pt) => boolean, minSin = MIN_CROSSING_SIN, regrade = false): Plan | null {
  const X = g.nodes[x];
  const hw = g.adj[x].filter((e) => g.edges[e].cls === "highway");
  let art = g.adj[x].filter((e) => g.edges[e].cls === "arterial");
  // One cross-street arm is enough where the road ends at the highway: ramps on that side only.
  if (hw.length !== 2 || !art.length || (art.length > 2 && !regrade) || g.adj[x].length !== 2 + art.length) return null;
  const away = (e: number) => { const ed = g.edges[e]; const o = g.nodes[ed.a === x ? ed.b : ed.a]; return unit({ x: o.x - X.x, y: o.y - X.y }); };
  const u = unit({ x: away(hw[0]).x - away(hw[1]).x, y: away(hw[0]).y - away(hw[1]).y });
  const N = { x: -u.y, y: u.x };
  const off = (e: number) => away(e).x * N.x + away(e).y * N.y;
  // Where several roads cross the highway at one point, the ramps join the squarest on each side.
  if (art.length > 2) art = [Math.max, Math.min].map((f) => art.find((e) => off(e) === f(...art.map(off)))!);
  const side = art.map(off);
  if (Math.min(...side.map(Math.abs)) < minSin || (side.length === 2 && Math.sign(side[0]) === Math.sign(side[1]))) return null;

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
    for (let ti = 0; ti < side.length; ti++) {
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
    // A town's only exit gets the two roads regraded to meet instead.
    if (r.ok && !regrade) {
      let len = 0;
      for (let k = 0; k + 1 < r.path.length; k++) len += M.hypot(r.path[k + 1].x - r.path[k].x, r.path[k + 1].y - r.path[k].y);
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
        if (M.hypot(q.x - G.x, q.y - G.y) < 1 || M.hypot(q.x - T.x, q.y - T.y) < 1) continue;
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
    const L = M.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L / 5));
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
    if (half.length === 2 && half.every((r) => r.ok)) return half;
  }
  return null;
}

/** One way off and one way on where neither direction has room for both of its ramps: on the same
 * side of the highway if possible, else whichever fit. */
function sideways(plan: Plan | null): Plan["ramps"] | null {
  if (!plan) return null;
  for (const ti of [0, 1]) {
    const half = plan.ramps.filter((r) => r.term === ti);
    if (half.length === 2 && half.every((r) => r.ok)) return half;
  }
  const off = plan.ramps.find((r) => r.ok && r.off), on = plan.ramps.find((r) => r.ok && !r.off);
  return off && on ? [off, on] : null;
}

/** The edges of the cross street from the highway at x out to where the ramps join it. */
function armTo(g: RoadGraph, x: number, ramps: P2[][]): number[] {
  const out: number[] = [];
  let at = x, k = g.adj[x].find((e) => g.edges[e].cls === "arterial");
  while (k !== undefined) {
    out.push(k);
    const e = g.edges[k];
    at = e.a === at ? e.b : e.a;
    const P = g.nodes[at];
    if (ramps.some((r) => [r[0], r[r.length - 1]].some((q) => M.hypot(q[0] - P.x, q[1] - P.y) < 1))) return out;
    const last = k;
    k = g.adj[at].length === 2 ? g.adj[at].find((e2) => e2 !== last) : undefined;
  }
  return [];
}

/** A node on the road at a walked point: an existing node within 15 m that simply continues the
 * road, or a new node splitting the edge. Returns -1 if a junction is in the way. */
function nodeAt(g: RoadGraph, w: Walked): number {
  const ed = g.edges[w.edge];
  for (const n of [ed.a, ed.b]) {
    const P = g.nodes[n];
    if (M.hypot(P.x - w.p.x, P.y - w.p.y) < 15) return g.adj[n].length === 2 ? n : -1;
  }
  return g.splitEdge(w.edge, w.p);
}

/** Where the highway bends towards a ramp, the ramp's first leg can run over the highway's next
 * node. The ramp then leaves from that node instead. */
function goreOnBend(g: RoadGraph, gore: number, next: Pt): number {
  const G = g.nodes[gore], L2 = (next.x - G.x) ** 2 + (next.y - G.y) ** 2;
  for (const k of g.adj[gore]) {
    const e = g.edges[k], n = e.a === gore ? e.b : e.a, P = g.nodes[n];
    if (e.cls !== "highway" || g.adj[n].some((q) => !isLimitedAccess(g.edges[q].cls))) continue;
    const u = ((P.x - G.x) * (next.x - G.x) + (P.y - G.y) * (next.y - G.y)) / L2;
    if (u > 0 && u < 1 && distToSegment([P.x, P.y], [G.x, G.y], [next.x, next.y]) < 1.5) return n;
  }
  return gore;
}

/** Splits the highway and the cross street where the ramps join, then lays the ramps. */
function build(g: RoadGraph, t: Terrain, plan: Plan, use: Plan["ramps"]): Interchange | null {
  const goreIds: number[] = [], termIds: number[] = [];
  const needG = new Set(use.map((r) => r.gore)), needT = new Set(use.map((r) => r.term));
  plan.gores.forEach((w, i) => goreIds.push(needG.has(i) ? nodeAt(g, w) : 0));
  plan.terminals.forEach((w, i) => termIds.push(needT.has(i) ? nodeAt(g, w) : 0));
  if ([...goreIds, ...termIds].some((n) => n < 0)) return null;
  // The ends may have moved to a node close by: still on dry land?
  for (const r of use) {
    if (segmentWet(t, g.nodes[goreIds[r.gore]], r.path[1]) || segmentWet(t, r.path[r.path.length - 2], g.nodes[termIds[r.term]])) return null;
  }
  const ramps: P2[][] = [];
  const gores: P2[] = [];
  for (const r of use) {
    const ids = [goreOnBend(g, goreIds[r.gore], r.path[1]), ...r.path.slice(1, -1).map((q) => g.addNode(q)), termIds[r.term]];
    for (let k = 0; k + 1 < ids.length; k++) g.addEdge(ids[k], ids[k + 1], "ramp", false);
    const pts = ids.map((n): P2 => [g.nodes[n].x, g.nodes[n].y]);
    ramps.push(pts);
    if (r.off) gores.push(pts[0]);
  }
  const X = g.nodes[plan.x];
  return { kind: use.length === 4 ? "diamond" : "half-diamond", x: X.x, y: X.y, exit: 0, gores, ramps, infields: [] };
}

/* ---------------- Cloverleaf ---------------- */

/** Loop ramp radius, metres: loops are designed for 25 to 30 mph, radius 45 to 75 m (AASHTO);
 * a wide quadrant of a skewed crossing needs a bigger loop, and gets none past the maximum. */
const LOOP_R_MIN_M = 55;
const LOOP_R_MAX_M = 120;
/** Highway centreline to loop ramp centreline at its nearest, metres. */
const LOOP_CLEAR_M = 30;
/** Clear distance from the other highway's centreline to where a loop leaves or joins, metres. */
const LOOP_GORE_CLEAR_M = 32;
/** Outer connectors keep this far outside a loop, centreline to centreline, metres. */
const OUTER_CLEAR_M = 32;

interface CloverRamp { a: number; da: number; b: number; db: number; path: Pt[]; loop: boolean }

const ang = (v: Pt) => M.atan2(v.y, v.x);

/** Lays out a cloverleaf where two highways cross at node x: in each quadrant a 270° loop for the
 * left turn and an outer connector round it for the right turn. Quadrants where a ramp would
 * cross water, another road, the railway or the map edge keep only what fits (a partial
 * cloverleaf). Returns the arms' edges and the ramps to build. */
function planCloverleaf(g: RoadGraph, t: Terrain, x: number, W: number, H: number, keepOut: (p: Pt) => boolean): { arms: Pt[]; ramps: CloverRamp[] } | null {
  const X = g.nodes[x];
  const hw = g.adj[x].filter((e) => g.edges[e].cls === "highway");
  if (hw.length !== 4 || g.adj[x].length !== 4) return null;
  const arms = hw.map((e) => { const ed = g.edges[e]; const o = g.nodes[ed.a === x ? ed.b : ed.a]; return { e, d: unit({ x: o.x - X.x, y: o.y - X.y }) }; })
    .sort((p, q) => ang(p.d) - ang(q.d));
  const ramps: CloverRamp[] = [];
  const at = (i: number, dist: number) => walk(g, x, arms[i].e, dist);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const da = arms[i].d, db = arms[j].d;
    let theta = ang(db) - ang(da);
    if (theta < 0) theta += 2 * Math.PI;
    if (theta < (40 * Math.PI) / 180 || theta > (140 * Math.PI) / 180) continue;
    const half = theta / 2;
    const m = unit({ x: da.x + db.x, y: da.y + db.y });
    const na = { x: -da.y, y: da.x }, nb = { x: db.y, y: -db.x }; // into the quadrant
    const gl = Math.max(45, LOOP_GORE_CLEAR_M / M.sin(theta));
    // The circle touches lines LOOP_CLEAR_M off each highway, far enough out that the ramp can
    // leave the highway at no more than about 30°; a wide (obtuse) quadrant needs a bigger loop.
    const R = Math.max(LOOP_R_MIN_M, (gl + LOOP_CLEAR_M / M.tan(Math.PI / 6)) * M.tan(half) - LOOP_CLEAR_M);
    const D = (R + LOOP_CLEAR_M) / M.sin(half);
    const C = add(X, m, D);
    const loopFits = R <= LOOP_R_MAX_M;
    // Loop: leaves arm a just past the bridge, swings out round the far side of the circle (about
    // 270°) and joins arm b just before the bridge.
    const pa = ang({ x: -na.x, y: -na.y }), pb = ang({ x: -nb.x, y: -nb.y }), pf = ang(m);
    const mod = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const ccw = mod(pf - pa) < mod(pb - pa);
    const sweep = ccw ? mod(pb - pa) : 2 * Math.PI - mod(pb - pa);
    const steps = Math.ceil(sweep / (Math.PI / 12));
    const arc: Pt[] = [];
    for (let k = 0; k <= steps; k++) {
      const phi = pa + (ccw ? 1 : -1) * (sweep * k) / steps;
      arc.push({ x: C.x + R * M.cos(phi), y: C.y + R * M.sin(phi) });
    }
    const ga = at(i, gl), gb = at(j, gl);
    if (ga && gb && loopFits) ramps.push({ a: i, da: gl, b: j, db: gl, path: chaikin([ga.p, ...arc, gb.p], 2), loop: true });
    // Outer connector: leaves arm a well out, sweeps round outside the loop, joins arm b.
    const foot = D * M.cos(half);
    for (const [s1, far] of [[foot + R + 40, 50], [foot + R + 90, 80]]) {
      const so = s1 + 160;
      const oa = at(i, so), ob = at(j, so);
      if (!oa || !ob) break;
      const path = chaikin([oa.p, add(add(X, da, s1), na, 40), add(X, m, D + R + far), add(add(X, db, s1), nb, 40), ob.p], 3);
      const clear = path.every((q) => M.hypot(q.x - C.x, q.y - C.y) >= R + OUTER_CLEAR_M);
      if (!clear) continue;
      ramps.push({ a: i, da: so, b: j, db: so, path, loop: false });
      break;
    }
  }
  // Each ramp must stay on dry land inside the map, cross no other road and keep clear of the
  // railway; ramps of one cloverleaf must not cross each other.
  const ok = ramps.filter((r) => {
    if (!r.path.every((q) => q.x >= MARGIN_M && q.y >= MARGIN_M && q.x <= W - MARGIN_M && q.y <= H - MARGIN_M)) return false;
    if (!clearOf(r.path, keepOut)) return false;
    const G = r.path[0], T = r.path[r.path.length - 1];
    // The ramp must be able to climb from one highway to the other within its grade.
    const wa = at(r.a, r.da), wb = at(r.b, r.db);
    if (wa && wb) {
      let len = 0;
      for (let k = 0; k + 1 < r.path.length; k++) len += M.hypot(r.path[k + 1].x - r.path[k].x, r.path[k + 1].y - r.path[k].y);
      if (Math.abs(zAt(g, wa, "highway") - zAt(g, wb, "highway")) > 0.9 * ROAD_SPECS.ramp.maxGrade * len) return false;
    }
    // Nor run along on top of a highway (an outer ramp on a highway bend can lie on it).
    for (let k = 1; k + 1 < r.path.length; k++) {
      const q = r.path[k];
      for (const e of g.edgesNear(q.x - 2, q.y - 2, q.x + 2, q.y + 2)) {
        const ed = g.edges[e];
        if (ed.cls === "highway" && segDist(q, g.nodes[ed.a], g.nodes[ed.b]) < 1) return false;
      }
    }
    for (let k = 0; k + 1 < r.path.length; k++) {
      const a = r.path[k], b = r.path[k + 1];
      if (segmentWet(t, a, b)) return false;
      for (const e of g.edgesNear(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)) {
        const ed = g.edges[e];
        const hit = segIntersect(a, b, g.nodes[ed.a], g.nodes[ed.b]);
        if (!hit) continue;
        const q = { x: a.x + (b.x - a.x) * hit.t, y: a.y + (b.y - a.y) * hit.t };
        if (M.hypot(q.x - G.x, q.y - G.y) < 1 || M.hypot(q.x - T.x, q.y - T.y) < 1) continue;
        return false;
      }
    }
    return true;
  });
  const keep = ok.filter((r, i) => ok.every((q, j) => i === j || !pathsCross(r.path.slice(1, -1), q.path.slice(1, -1))));
  return { arms: arms.map((a) => a.d), ramps: keep };
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const u = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return M.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy);
}

/** Splits the highways where a cloverleaf's ramps join (ramps from both sides share a node) and
 * lays the ramps. */
function buildCloverleaf(g: RoadGraph, x: number, plan: { arms: Pt[]; ramps: CloverRamp[] }): Interchange {
  const X = g.nodes[x];
  const armEdge = (d: Pt) => g.adj[x].reduce((best, e) => {
    const ed = g.edges[e], o = g.nodes[ed.a === x ? ed.b : ed.a];
    const v = unit({ x: o.x - X.x, y: o.y - X.y });
    const s = v.x * d.x + v.y * d.y;
    return s > best.s ? { e, s } : best;
  }, { e: -1, s: -2 }).e;
  // One node per arm and distance (within 15 m), made before any ramp is laid.
  const nodeFor = new Map<string, number>();
  const want: { arm: number; dist: number }[] = [];
  for (const r of plan.ramps) want.push({ arm: r.a, dist: r.da }, { arm: r.b, dist: r.db });
  want.sort((p, q) => p.arm - q.arm || p.dist - q.dist);
  for (const w of want) {
    const key = `${w.arm}:${Math.round(w.dist)}`;
    if (nodeFor.has(key)) continue;
    const walked = walk(g, x, armEdge(plan.arms[w.arm]), w.dist);
    if (!walked) continue;
    let n = -1;
    const ed = g.edges[walked.edge];
    for (const c of [ed.a, ed.b]) {
      const P = g.nodes[c];
      if (M.hypot(P.x - walked.p.x, P.y - walked.p.y) < 15 && g.adj[c].every((e) => isLimitedAccess(g.edges[e].cls))) n = c;
    }
    if (n < 0) n = g.splitEdge(walked.edge, walked.p);
    nodeFor.set(key, n);
  }
  const ramps: P2[][] = [], gores: P2[] = [];
  for (const r of plan.ramps) {
    const na = nodeFor.get(`${r.a}:${Math.round(r.da)}`), nb = nodeFor.get(`${r.b}:${Math.round(r.db)}`);
    if (na === undefined || nb === undefined) continue;
    const last = r.path.length - 1;
    const ids = [goreOnBend(g, na, r.path[1]), ...r.path.slice(1, -1).map((q) => g.addNode(q)), goreOnBend(g, nb, r.path[last - 1])];
    for (let k = 0; k + 1 < ids.length; k++) g.addEdge(ids[k], ids[k + 1], "ramp", false);
    const pts = ids.map((n): P2 => [g.nodes[n].x, g.nodes[n].y]);
    ramps.push(pts);
    if (!r.loop) gores.push(pts[0]);
  }
  return { kind: "cloverleaf", x: X.x, y: X.y, exit: 0, gores, ramps, infields: [] };
}

/** Adds interchanges to the network and returns them: a cloverleaf where two highways cross,
 * then diamonds where highways cross arterials. */
export function addInterchanges(
  g: RoadGraph, t: Terrain, d: DensityField, W: number, H: number, rng: Rng,
  /** True where a ramp must not go (near the railway, an airfield or a port). */
  keepOut: (p: Pt) => boolean = () => false,
  /** The same with the least room a ramp can do with, for a town's only exit. */
  keepOutTight: (p: Pt) => boolean = keepOut,
  /** Gets the road edges the ramps replace: the end of a street that stopped at the highway. */
  closed: number[] = [],
  /** People/km² at a crossing worth an exit. */
  minDensity = EXIT_MIN_DENSITY,
): Interchange[] {
  const cand: { x: number; score: number }[] = [];
  g.nodes.forEach((n, x) => {
    const cls = g.adj[x].map((e) => g.edges[e].cls);
    if (cls.length !== 4 || cls.filter((c) => c === "highway").length !== 2 || cls.filter((c) => c === "arterial").length !== 2) return;
    const dens = densityAt(t, d, n.x, n.y);
    if (dens >= minDensity) cand.push({ x, score: dens });
  });
  cand.sort((a, b) => b.score - a.score || a.x - b.x);
  // Spacing applies along each route; exits on two highways that cross may sit close together.
  const hwAdj: number[][] = g.nodes.map(() => []);
  g.edges.forEach((e, k) => { if (e.cls === "highway") { hwAdj[e.a].push(k); hwAdj[e.b].push(k); } });
  const routeOf = highwayRoutes(g, hwAdj);
  const routeAt = new Map(cand.map((c) => [c.x, routeOf(hwAdj[c.x][0])]));
  const crossings = g.nodes.map((_, n) => n).filter((n) => hwAdj[n].length === 4 && g.adj[n].length === 4);
  const routesAt = new Map(crossings.map((n) => [n, [...new Set(hwAdj[n].map(routeOf))]]));

  const out: Interchange[] = [];
  const placed: { x: number; y: number; r: number }[] = [];
  // Where two highways cross: a cloverleaf, as far as one fits. It counts as an exit on both.
  for (const n of crossings) {
    const plan = planCloverleaf(g, t, n, W, H, keepOut);
    if (!plan || !plan.ramps.length) continue;
    out.push(buildCloverleaf(g, n, plan));
    for (const r of routesAt.get(n)!) placed.push({ x: g.nodes[n].x, y: g.nodes[n].y, r });
  }

  // Each interchange is laid before the next is planned, so later ramps see earlier ones.
  for (const c of cand) {
    const P = g.nodes[c.x], r = routeAt.get(c.x)!;
    if (placed.some((q) => q.r === r && M.hypot(q.x - P.x, q.y - P.y) < EXIT_SPACING_M)) continue;
    // Roomiest layout with all four ramps; failing that, the roomiest half diamond.
    const plans = LAYOUTS.map(([gm, tm]) => planDiamond(g, t, c.x, W, H, gm, tm, keepOut));
    const full = plans.find((p) => p && p.ramps.every((r) => r.ok));
    const plan = full ?? plans.find((p) => usable(p));
    if (!plan) continue;
    const ic = build(g, t, plan, usable(plan)!);
    if (ic) { out.push(ic); placed.push({ x: P.x, y: P.y, r }); }
  }
  // A highway through town always has a way off: if the usual layouts fit nowhere, the crossing
  // nearest the centre that takes a tighter one, or two ramps of it.
  if (!out.length) {
    const c0 = d.centres[0];
    const any = g.nodes.map((_, x) => x).filter((x) => g.adj[x].filter((k) => g.edges[k].cls === "highway").length === 2)
      .sort((a, b) => M.hypot(g.nodes[a].x - c0.x, g.nodes[a].y - c0.y) - M.hypot(g.nodes[b].x - c0.x, g.nodes[b].y - c0.y) || a - b);
    search: for (const [gm, tm] of [...LAYOUTS, ...TIGHT_LAYOUTS]) for (const x of any) {
      const plan = planDiamond(g, t, x, W, H, gm, tm, keepOutTight, TIGHT_CROSSING_SIN, true);
      const use = usable(plan) ?? sideways(plan);
      const ic = plan && use ? build(g, t, plan, use) : null;
      if (!ic) continue;
      out.push(ic);
      if (g.adj[x].length === 3) closed.push(...armTo(g, x, ic.ramps));
      break search;
    }
  }
  numberExits(g, out, rng);
  if (out.length) {
    for (const f of extractFaces(g)) {
      if (f.area <= 1 || f.area > 400_000 || !isInfield(g, f.nodes)) continue;
      const ring = f.nodes.map((n): P2 => [g.nodes[n].x, g.nodes[n].y]);
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      const ic = out.reduce((a, b) => (M.hypot(b.x - cx, b.y - cy) < M.hypot(a.x - cx, a.y - cy) ? b : a));
      if (M.hypot(ic.x - cx, ic.y - cy) < 1000) ic.infields.push(ring);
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
        const nd = dist.get(v)! + M.hypot(g.nodes[o].x - g.nodes[v].x, g.nodes[o].y - g.nodes[v].y);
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
    const L = M.hypot(g.nodes[b].x - g.nodes[a].x, g.nodes[b].y - g.nodes[a].y);
    total += L;
    if (k === undefined) continue;
    if (isLimitedAccess(g.edges[k].cls)) limited += L;
    if (g.edges[k].cls === "ramp") ramp = true;
  }
  if (!ramp || limited <= 0.5 * total) return false;
  // Infields are the grass inside ramps and loops, a few hectares at most. A bigger area that a
  // ramp happens to bound is town land between highways and is built on.
  let area = 0;
  for (let i = 0; i < face.length; i++) {
    const p = g.nodes[face[i]], q = g.nodes[face[(i + 1) % face.length]];
    area += p.x * q.y - q.x * p.y;
  }
  return Math.abs(area) / 2 <= INFIELD_MAX_M2;
}

/** Largest face counted as an interchange infield, m². */
export const INFIELD_MAX_M2 = 100_000;
