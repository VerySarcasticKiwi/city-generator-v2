/** 2D / 2.5D switch and turn and tilt buttons over the map. Switching never regenerates. */

import type { MapView, ViewMode } from "../render/MapView";

/** Returns a setter that switches the mode and keeps the buttons in step (used by share links). */
export function bindViewControls(map: MapView): (mode: ViewMode) => void {
  const $ = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const b2d = $("view-2d"), b3d = $("view-3d");
  const orbit = document.querySelector<HTMLDivElement>("#view-controls .orbit")!;
  const hint = document.querySelector<HTMLParagraphElement>("#view-controls .hint")!;
  const set = (mode: ViewMode) => {
    map.setMode(mode);
    b2d.setAttribute("aria-pressed", String(mode === "2d"));
    b3d.setAttribute("aria-pressed", String(mode === "3d"));
    orbit.hidden = hint.hidden = mode !== "3d";
  };
  b2d.addEventListener("click", () => set("2d"));
  b3d.addEventListener("click", () => set("3d"));
  $("rot-left").addEventListener("click", () => map.orbit(-30, 0));
  $("rot-right").addEventListener("click", () => map.orbit(30, 0));
  $("tilt-more").addEventListener("click", () => map.orbit(0, 10));
  $("tilt-less").addEventListener("click", () => map.orbit(0, -10));
  return set;
}
