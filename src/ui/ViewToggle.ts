/** 2D / 2.5D switch, zoom, turn and tilt buttons over the map. Switching never regenerates. */

import { ZOOM_STEP, type MapView, type ViewMode } from "../render/MapView";

/** Returns setters that switch the mode and night view and keep the buttons in step (used by
 * share links). */
export function bindViewControls(map: MapView): { setMode: (mode: ViewMode) => void; setNight: (on: boolean) => void } {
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
  $("zoom-in").addEventListener("click", () => map.zoomBy(1 / ZOOM_STEP));
  $("zoom-out").addEventListener("click", () => map.zoomBy(ZOOM_STEP));
  $("zoom-fit").addEventListener("click", () => map.fit());
  const night = $("night");
  const setNight = (on: boolean) => {
    map.setNight(on);
    night.setAttribute("aria-pressed", String(on));
    document.body.classList.toggle("night", on);
  };
  night.addEventListener("click", () => setNight(!map.night));
  return { setMode: set, setNight };
}
