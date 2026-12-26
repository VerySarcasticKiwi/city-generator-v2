/** Map labels: street names along the streets, route shields on highways, and neighbourhood,
 * park, water and landmark names, laid out for the current zoom so they never overlap. Layout
 * is pure (it takes a projection and a text measure) so it runs the same on screen and in a PNG
 * export, and in tests. */

import type { CityNames, NamedStreet, PlaceKind } from "../gen/names";
import type { P2 } from "../gen/geom";

export interface LabelStyle {
  font: string;
  fill: string;
  halo: string;
  haloPx: number;
  /** Extra space between letters, px. */
  spacingPx: number;
  upper: boolean;
}

export interface Glyph { ch: string; x: number; y: number; angle: number; w: number }

export type PlacedLabel =
  | { type: "glyphs"; text: string; style: LabelStyle; glyphs: Glyph[] }
  | { type: "shield"; kind: "interstate" | "us" | "motorway"; ref: string; x: number; y: number; w: number; h: number; scale: number }
  | { type: "exit"; ref: string; x: number; y: number; w: number; h: number; scale: number };

export interface LayoutOptions {
  /** Output size in px. */
  w: number;
  h: number;
  /** Metres per CSS pixel on screen (decides what shows). */
  mpp: number;
  /** Output px per CSS px (1 on screen, 2 or 4 in a PNG export). */
  scale: number;
  /** World point to output px, or null when it is off the view. */
  project: (x: number, y: number) => P2 | null;
  /** Width in px of text in a CSS font. */
  measure: (text: string, font: string) => number;
  /** World box in view [x0, y0, x1, y1], to skip streets that are off screen. */
  view: [number, number, number, number];
}

/** Zoom limits (metres per CSS px) for each kind of label. */
export const LABEL_MAX_MPP = { exit: 2.5, local: 1.1, arterial: 3.2, highway: 25, river: 10, district: 9, downtown: 7, park: 2.5, landmark: 5, venue: 1.2, water: 20 } as const;
/** The city's own name shows when zoomed out past this. */
export const CITY_NAME_MIN_MPP = 7;

const FAMILY = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const style = (size: number, weight: number, fill: string, opts: Partial<LabelStyle> & { italic?: boolean } = {}): LabelStyle => ({
  font: `${opts.italic ? "italic " : ""}${weight} ${size}px ${FAMILY}`,
  fill, halo: opts.halo ?? "rgba(255,255,255,0.92)", haloPx: opts.haloPx ?? 3, spacingPx: opts.spacingPx ?? 0, upper: opts.upper ?? false,
});
const STYLES = {
  city: style(20, 700, "#2b3038", { upper: true, spacingPx: 3, haloPx: 4 }),
  downtown: style(13, 700, "#3b4048", { upper: true, spacingPx: 1.5 }),
  district: style(12, 600, "#5a6069", { upper: true, spacingPx: 1.2 }),
  arterial: style(12, 600, "#2f343b"),
  local: style(11, 500, "#3d424a"),
  park: style(11, 500, "#2e6a34", { italic: true }),
  water: style(13, 500, "#2b66a0", { italic: true, spacingPx: 1 }),
  river: style(12, 500, "#2b66a0", { italic: true, spacingPx: 1 }),
  landmark: style(11, 600, "#4b3f36"),
  venue: style(10.5, 600, "#8a3d5a"),
};
/** Night label colours, by day colour: light text on a dark halo. */
const NIGHT_FILL: Record<string, string> = {
  "#2b3038": "#f1f3f7", "#3b4048": "#e4e8ee", "#5a6069": "#b9c0cb", "#2f343b": "#e9ecf1", "#3d424a": "#d6dae1",
  "#2e6a34": "#9fd3a4", "#2b66a0": "#8fbbe8", "#4b3f36": "#e8d6c4", "#8a3d5a": "#f0b7cb",
};
const NIGHT_HALO = "rgba(8,11,20,0.88)";
const scaled = (s: LabelStyle, k: number): LabelStyle =>
  k === 1 ? s : { ...s, font: s.font.replace(/(\d+(?:\.\d+)?)px/, (_, n) => `${Number(n) * k}px`), haloPx: s.haloPx * k, spacingPx: s.spacingPx * k };

/** Occupied boxes on a coarse grid, for overlap tests. */
class Boxes {
  private cells = new Map<number, [number, number, number, number][]>();
  constructor(private cell: number) {}
  private keys(b: [number, number, number, number]): number[] {
    const out: number[] = [];
    const c = this.cell;
    for (let y = Math.floor(b[1] / c); y <= Math.floor(b[3] / c); y++) for (let x = Math.floor(b[0] / c); x <= Math.floor(b[2] / c); x++) out.push(y * 100_003 + x);
    return out;
  }
  hits(b: [number, number, number, number]): boolean {
    for (const k of this.keys(b)) for (const o of this.cells.get(k) ?? []) if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return true;
    return false;
  }
  add(b: [number, number, number, number]): void {
    for (const k of this.keys(b)) { const l = this.cells.get(k); if (l) l.push(b); else this.cells.set(k, [b]); }
  }
}

const bboxCache = new WeakMap<object, [number, number, number, number]>();
function bbox(o: { path: P2[] }): [number, number, number, number] {
  let b = bboxCache.get(o);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of o.path) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    bboxCache.set(o, b);
  }
  return b;
}

/** Glyph boxes (axis-aligned, padded) for collision tests. */
function glyphBoxes(gs: Glyph[], size: number, pad: number): [number, number, number, number][] {
  return gs.map((g) => {
    const r = Math.max(g.w, size) / 2 + pad;
    return [g.x - r, g.y - r, g.x + r, g.y + r];
  });
}

export function layoutLabels(names: CityNames, o: LayoutOptions): PlacedLabel[] {
  const out: PlacedLabel[] = [];
  const boxes = new Boxes(32 * o.scale);
  const k = o.scale;
  const inView = (b: [number, number, number, number]) => b[0] <= o.view[2] && b[2] >= o.view[0] && b[1] <= o.view[3] && b[3] >= o.view[1];
  const onScreen = (x: number, y: number, m = 0) => x >= m && y >= m && x <= o.w - m && y <= o.h - m;
  const sizeOf = (s: LabelStyle) => Number(/(\d+(?:\.\d+)?)px/.exec(s.font)![1]);

  const tryPlace = (text: string, st: LabelStyle, gs: Glyph[]): boolean => {
    const bs = glyphBoxes(gs, sizeOf(st), 2 * k);
    if (bs.some((b) => boxes.hits(b))) return false;
    bs.forEach((b) => boxes.add(b));
    out.push({ type: "glyphs", text, style: st, glyphs: gs });
    return true;
  };

  /** A label centred at a point, upright. */
  const point = (text: string, s0: LabelStyle, x: number, y: number): boolean => {
    const st = scaled(s0, k);
    const t = st.upper ? text.toUpperCase() : text;
    const ws = [...t].map((ch) => o.measure(ch, st.font) + st.spacingPx);
    const total = ws.reduce((a, b) => a + b, 0) - st.spacingPx;
    let cx = x - total / 2;
    const gs: Glyph[] = [...t].map((ch, i) => { const g = { ch, x: cx + ws[i] / 2, y, angle: 0, w: ws[i] }; cx += ws[i]; return g; });
    if (!onScreen(x - total / 2, y - 10 * k) || !onScreen(x + total / 2, y + 10 * k)) return false;
    return tryPlace(text, st, gs);
  };

  /** Text following a line on screen, repeated every `repeat` px, kept upright and off sharp bends. */
  const along = (text: string, s0: LabelStyle, world: P2[], repeat: number, maxCount = 4): number => {
    const st = scaled(s0, k);
    const t = st.upper ? text.toUpperCase() : text;
    const ws = [...t].map((ch) => o.measure(ch, st.font) + st.spacingPx);
    const W = ws.reduce((a, b) => a + b, 0) - st.spacingPx;
    const pts: P2[] = [];
    for (const [x, y] of world) { const p = o.project(x, y); if (p) pts.push(p); }
    if (pts.length < 2) return 0;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = cum[cum.length - 1];
    const pad = 8 * k;
    if (L < W + 2 * pad) return 0;
    let seg = 0;
    const at = (s: number): { x: number; y: number; a: number } => {
      if (s < cum[seg]) seg = 0;
      while (seg < pts.length - 2 && cum[seg + 1] < s) seg++;
      const a = pts[seg], b = pts[seg + 1];
      const l = cum[seg + 1] - cum[seg] || 1;
      const u = (s - cum[seg]) / l;
      return { x: a[0] + u * (b[0] - a[0]), y: a[1] + u * (b[1] - a[1]), a: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    };
    const centres: number[] = [L / 2];
    for (let j = 1; centres.length < 40; j++) {
      const lo = L / 2 - j * repeat * k, hi = L / 2 + j * repeat * k;
      if (lo < W / 2 + pad && hi > L - W / 2 - pad) break;
      if (lo >= W / 2 + pad) centres.push(lo);
      if (hi <= L - W / 2 - pad) centres.push(hi);
    }
    let placed = 0;
    const lastAt: number[] = [];
    for (const c of centres) {
      if (placed >= maxCount) break;
      if (lastAt.some((s) => Math.abs(s - c) < repeat * k * 0.9)) continue;
      const s0 = c - W / 2;
      const p0 = at(s0), p1 = at(s0 + W);
      const flip = p1.x < p0.x;
      const gs: Glyph[] = [];
      let off = 0, ok = true, prevA: number | null = null;
      for (let i = 0; i < ws.length; i++) {
        const s = flip ? s0 + W - (off + ws[i] / 2) : s0 + off + ws[i] / 2;
        off += ws[i];
        const p = at(s);
        const a = flip ? p.a + Math.PI : p.a;
        if (prevA !== null) {
          let d = Math.abs(a - prevA) % (2 * Math.PI);
          if (d > Math.PI) d = 2 * Math.PI - d;
          if (d > 0.45) { ok = false; break; }
        }
        prevA = a;
        if (!onScreen(p.x, p.y, 4 * k)) { ok = false; break; }
        gs.push({ ch: [...t][i], x: p.x, y: p.y, angle: a, w: ws[i] });
      }
      if (!ok) continue;
      // Not too bent overall.
      let span = Math.abs(gs[gs.length - 1].angle - gs[0].angle) % (2 * Math.PI);
      if (span > Math.PI) span = 2 * Math.PI - span;
      if (span > 0.8) continue;
      if (tryPlace(text, st, gs)) { placed++; lastAt.push(c); }
    }
    return placed;
  };

  const shields = (s: NamedStreet) => {
    const pts: P2[] = [];
    for (const [x, y] of s.path) { const p = o.project(x, y); if (p) pts.push(p); }
    let acc = 220 * k;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      acc += l;
      if (acc < 450 * k) continue;
      const [x, y] = pts[i];
      const w = (s.shield!.ref.length > 2 ? 30 : 24) * k, h = 22 * k;
      if (!onScreen(x, y, 16 * k)) continue;
      const b: [number, number, number, number] = [x - w / 2 - 3 * k, y - h / 2 - 3 * k, x + w / 2 + 3 * k, y + h / 2 + 3 * k];
      if (boxes.hits(b)) continue;
      boxes.add(b);
      out.push({ type: "shield", kind: s.shield!.kind, ref: s.shield!.ref, x, y, w, h, scale: k });
      acc = 0;
    }
  };

  const places = (kind: PlaceKind) => names.places.filter((p) => p.kind === kind);
  const visible = (p: { sizeM: number }, minPx: number) => p.sizeM / o.mpp >= minPx;
  const pt = (x: number, y: number) => o.project(x, y);

  // Priority order: the city, highways, downtown and water, districts, arterials, landmarks,
  // parks, rivers, then local streets.
  if (o.mpp >= CITY_NAME_MIN_MPP) {
    const d = places("downtown")[0];
    const p = d && pt(d.x, d.y);
    if (p) point(names.city, STYLES.city, p[0], p[1]);
  }
  if (o.mpp <= LABEL_MAX_MPP.highway) for (const s of names.streets) if (s.cls === "highway" && s.shield && inView(bbox(s))) shields(s);
  if (o.mpp <= LABEL_MAX_MPP.exit) {
    // Green exit tabs at the gores ("EXIT 24"), as on US guide signs.
    for (const e of names.exits ?? []) {
      const q = pt(e.x, e.y);
      if (!q) continue;
      const ref = `EXIT ${e.exit}`;
      const w = (o.measure(ref, `700 ${10 * k}px ${FAMILY}`) + 10 * k), h = 16 * k;
      const [x, y] = q;
      if (!onScreen(x, y, 12 * k)) continue;
      const b: [number, number, number, number] = [x - w / 2 - 2 * k, y - h / 2 - 2 * k, x + w / 2 + 2 * k, y + h / 2 + 2 * k];
      if (boxes.hits(b)) continue;
      boxes.add(b);
      out.push({ type: "exit", ref, x, y, w, h, scale: k });
    }
  }
  if (o.mpp < CITY_NAME_MIN_MPP) for (const p of places("downtown")) { const q = pt(p.x, p.y); if (q) point(p.name, STYLES.downtown, q[0], q[1]); }
  if (o.mpp <= LABEL_MAX_MPP.water) for (const p of places("water")) { const q = pt(p.x, p.y); if (q && visible(p, 50)) point(p.name, STYLES.water, q[0], q[1]); }
  if (o.mpp <= LABEL_MAX_MPP.district && o.mpp >= 1.2) for (const p of places("district")) { const q = pt(p.x, p.y); if (q && visible(p, 70)) point(p.name, STYLES.district, q[0], q[1]); }
  if (o.mpp <= LABEL_MAX_MPP.arterial) {
    const art = names.streets.filter((s) => s.cls === "arterial" && inView(bbox(s))).sort((a, b) => b.lengthM - a.lengthM);
    for (const s of art) along(s.name, STYLES.arterial, s.path, 520);
  }
  if (o.mpp <= LABEL_MAX_MPP.landmark) for (const p of places("landmark")) { const q = pt(p.x, p.y); if (q) point(p.name, STYLES.landmark, q[0], q[1] - 14 * k); }
  if (o.mpp <= LABEL_MAX_MPP.venue) for (const p of places("venue")) { const q = pt(p.x, p.y); if (q && visible(p, 55)) point(p.name, STYLES.venue, q[0], q[1]); }
  if (o.mpp <= LABEL_MAX_MPP.park) for (const p of places("park")) { const q = pt(p.x, p.y); if (q && visible(p, 45)) point(p.name, STYLES.park, q[0], q[1]); }
  if (o.mpp <= LABEL_MAX_MPP.river) for (const r of names.waterLines) if (inView(bbox(r))) along(r.name, STYLES.river, r.path, 700, 3);
  if (o.mpp <= LABEL_MAX_MPP.local) {
    const loc = names.streets.filter((s) => (s.cls === "local" || s.cls === "lane") && inView(bbox(s))).sort((a, b) => b.lengthM - a.lengthM);
    for (const s of loc) along(s.name, STYLES.local, s.path, 420, 3);
  }
  return out;
}

/** Draws laid-out labels: a soft halo, then the text; shields in their route colours. */
export function drawLabels(g: CanvasRenderingContext2D, labels: PlacedLabel[], night = false): void {
  g.save();
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  for (const l of labels) {
    if (l.type === "shield") { drawShield(g, l); continue; }
    if (l.type === "exit") { drawExit(g, l); continue; }
    g.font = l.style.font;
    g.strokeStyle = night ? NIGHT_HALO : l.style.halo;
    g.lineWidth = l.style.haloPx;
    g.fillStyle = night ? (NIGHT_FILL[l.style.fill] ?? "#e4e8ee") : l.style.fill;
    for (const pass of [0, 1]) {
      for (const gl of l.glyphs) {
        g.save();
        g.translate(gl.x, gl.y);
        g.rotate(gl.angle);
        if (pass === 0) g.strokeText(gl.ch, 0, 0);
        else g.fillText(gl.ch, 0, 0);
        g.restore();
      }
    }
  }
  g.restore();
}

/** Exit tab: white text on highway-sign green, white border, rounded corners. */
function drawExit(g: CanvasRenderingContext2D, s: Extract<PlacedLabel, { type: "exit" }>): void {
  const { x, y, w, h, scale: k } = s;
  g.save();
  g.beginPath();
  g.roundRect(x - w / 2, y - h / 2, w, h, 3 * k);
  g.fillStyle = "#1f6a3d";
  g.fill();
  g.lineWidth = 1.2 * k;
  g.strokeStyle = "#ffffff";
  g.stroke();
  g.font = `700 ${10 * k}px ${FAMILY}`;
  g.fillStyle = "#ffffff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(s.ref, x, y + 0.5 * k);
  g.restore();
}

/** Interstate: blue shield with a red crown. US route: white shield, black outline. */
function drawShield(g: CanvasRenderingContext2D, s: Extract<PlacedLabel, { type: "shield" }>): void {
  const { x, y, w, h, scale: k } = s;
  const x0 = x - w / 2, y0 = y - h / 2;
  const outline = () => {
    g.beginPath();
    g.moveTo(x0, y0 + 2 * k);
    g.quadraticCurveTo(x, y0 - 2 * k, x0 + w, y0 + 2 * k);
    g.lineTo(x0 + w, y0 + h * 0.55);
    g.quadraticCurveTo(x0 + w, y0 + h * 0.9, x, y0 + h + 1 * k);
    g.quadraticCurveTo(x0, y0 + h * 0.9, x0, y0 + h * 0.55);
    g.closePath();
  };
  g.save();
  if (s.kind === "motorway") {
    // A European motorway plate: a blue panel with a white rim.
    g.beginPath();
    g.roundRect(x0 - k, y0, w + 2 * k, h * 0.92, 3 * k);
    g.fillStyle = "#1f4fa3";
    g.fill();
    g.lineWidth = 1.5 * k;
    g.strokeStyle = "#ffffff";
    g.stroke();
    g.fillStyle = "#ffffff";
    g.font = `700 ${11 * k}px ${FAMILY}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(s.ref, x, y);
    g.restore();
    return;
  }
  g.lineWidth = 1.5 * k;
  outline();
  if (s.kind === "interstate") {
    g.fillStyle = "#1f4fa3";
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = "#c8202f";
    g.fillRect(x0, y0 - 3 * k, w, h * 0.3 + 3 * k);
    g.restore();
    g.strokeStyle = "#ffffff";
    g.stroke();
    g.fillStyle = "#ffffff";
  } else {
    g.fillStyle = "#ffffff";
    g.fill();
    g.strokeStyle = "#1d1d1d";
    g.stroke();
    g.fillStyle = "#1d1d1d";
  }
  g.font = `700 ${11 * k}px ${FAMILY}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(s.ref, x, y + (s.kind === "interstate" ? 2.5 * k : 1 * k));
  g.restore();
}

/** Text measure for the browser, with widths cached per font and character. */
export function canvasMeasure(): (text: string, font: string) => number {
  const g = document.createElement("canvas").getContext("2d")!;
  const cache = new Map<string, number>();
  return (text, font) => {
    const key = font + "\u0000" + text;
    let w = cache.get(key);
    if (w === undefined) {
      g.font = font;
      w = g.measureText(text).width;
      cache.set(key, w);
    }
    return w;
  };
}
