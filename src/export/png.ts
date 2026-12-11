/** PNG export: the current view, re-rendered at up to 4× the screen size, with a scale bar and a
 * caption (seed and size) drawn in the corner so the image stands on its own. */

import type { CityParams } from "../params";
import { pickScaleBar } from "../ui/scaleBar";

export const PNG_SCALES = [1, 2, 4] as const;

/** Adds the scale bar and caption to a rendered view. `mpp` is metres per output pixel. */
export function annotate(canvas: HTMLCanvasElement, mpp: number, params: CityParams, cityName = ""): void {
  const g = canvas.getContext("2d")!;
  const k = Math.max(1, canvas.width / 1200);
  const bar = pickScaleBar(mpp, 120 * k);
  const caption = `${cityName ? `${cityName} · ` : ""}City Generator · seed ${params.seed} · ${params.population.toLocaleString("en-US")} people · ${params.areaKm2} km²`;
  g.font = `${Math.round(12 * k)}px system-ui, sans-serif`;
  const pad = 6 * k, x = 16 * k;
  const textW = Math.max(g.measureText(caption).width, bar.px);
  const boxH = 12 * k + 6 * k + 14 * k + 2 * pad;
  const y = canvas.height - 16 * k - boxH;
  g.fillStyle = "rgba(255,255,255,0.88)";
  g.fillRect(x, y, textW + 2 * pad, boxH);
  g.fillStyle = "#1d2430";
  g.strokeStyle = "#1d2430";
  g.lineWidth = 2 * k;
  const by = y + pad + 6 * k;
  g.beginPath();
  g.moveTo(x + pad, y + pad);
  g.lineTo(x + pad, by);
  g.lineTo(x + pad + bar.px, by);
  g.lineTo(x + pad + bar.px, y + pad);
  g.stroke();
  g.textBaseline = "top";
  g.fillText(bar.label, x + pad, by + 2 * k);
  g.fillText(caption, x + pad, by + 2 * k + 14 * k);
}

export function fileName(params: CityParams, scale: number, mode: string): string {
  return `city-${params.seed}-${params.population / 1000}k-${mode}-${scale}x.png`;
}

/** Saves a canvas as a PNG download. */
export async function download(canvas: HTMLCanvasElement, name: string): Promise<void> {
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
  if (!blob) throw new Error("Could not encode the PNG");
  saveBlob(blob, name);
}

/** Starts a browser download of a blob. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Draws a categorical legend in the bottom-right corner, as on screen: a swatch (a line for line
 * entries, with its on-screen width) and a label per entry, with an optional note. */
export function drawLegend(canvas: HTMLCanvasElement, title: string, cats: { label: string; color: string; note?: string; linePx?: number }[]): void {
  const g = canvas.getContext("2d")!;
  const k = Math.max(1, canvas.width / 1200);
  const pad = 8 * k, sw = 26 * k, gap = 7 * k;
  const lineH = (c: (typeof cats)[number]) => (c.note ? 28 : 17) * k;
  g.textBaseline = "top";
  g.font = `600 ${Math.round(12 * k)}px system-ui, sans-serif`;
  let textW = g.measureText(title).width;
  for (const c of cats) {
    g.font = `${Math.round(12 * k)}px system-ui, sans-serif`;
    let w = sw + gap + g.measureText(c.label).width;
    if (c.note) {
      g.font = `${Math.round(10.5 * k)}px system-ui, sans-serif`;
      w = Math.max(w, sw + gap + g.measureText(c.note).width);
    }
    textW = Math.max(textW, w);
  }
  const boxW = textW + 2 * pad;
  const boxH = 2 * pad + 18 * k + cats.reduce((a, c) => a + lineH(c), 0);
  const x = canvas.width - 16 * k - boxW, y0 = canvas.height - 16 * k - boxH;
  g.fillStyle = "rgba(255,255,255,0.92)";
  g.fillRect(x, y0, boxW, boxH);
  g.fillStyle = "#1d2430";
  g.font = `600 ${Math.round(12 * k)}px system-ui, sans-serif`;
  g.fillText(title, x + pad, y0 + pad);
  let y = y0 + pad + 18 * k;
  for (const c of cats) {
    const mid = y + 7 * k;
    if (c.linePx) {
      const lw = Math.max(3, c.linePx) * k;
      g.fillStyle = "#5a6170";
      g.fillRect(x + pad - 1.2 * k, mid - lw / 2 - 1.2 * k, sw + 2.4 * k, lw + 2.4 * k);
      g.fillStyle = c.color;
      g.fillRect(x + pad, mid - lw / 2, sw, lw);
    } else {
      g.fillStyle = c.color;
      g.fillRect(x + pad, mid - 6 * k, 12 * k, 12 * k);
    }
    g.fillStyle = "#1d2430";
    g.font = `${Math.round(12 * k)}px system-ui, sans-serif`;
    g.fillText(c.label, x + pad + sw + gap, y);
    if (c.note) {
      g.fillStyle = "#4a5566";
      g.font = `${Math.round(10.5 * k)}px system-ui, sans-serif`;
      g.fillText(c.note, x + pad + sw + gap, y + 14 * k);
    }
    y += lineH(c);
  }
}
