import "./style.css";
import { DEFAULT_PARAMS, deriveInfo } from "./params";
import { CancelledError, GeneratorClient } from "./gen/client";
import { friendlyError, memoryWarning } from "./gen/budget";
import { MapView } from "./render/MapView";
import { buildParamForm } from "./ui/Sliders";
import { missingLandmarks } from "./landmarkList";
import { pickScaleBar } from "./ui/scaleBar";
import { bindViewControls } from "./ui/ViewToggle";
import { RAMP_CSS, type OverlayImage, type OverlayKind } from "./render/overlays";
import { decodeShare, encodeShare, type SharedView } from "./share";
import { bindInfoPanel } from "./ui/InfoPanel";
import { annotate, download, drawLegend, fileName, saveBlob } from "./export/png";
import { citySVG } from "./export/svg";
import { cityGeoJSON } from "./export/geojson";
import type { City } from "./gen/types";
import { cityFingerprint } from "./gen/fingerprint";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const map = new MapView($("map"));
const client = new GeneratorClient();
const { setMode: setViewMode, setNight } = bindViewControls(map);
// Click to inspect.
map.onInspect(bindInfoPanel($("map"), () => map.clearInspect()));
// Test hook for the end-to-end checks.
(window as unknown as { __map: MapView }).__map = map;
// Test hook: the current city's fingerprint, compared against Node's in the end-to-end checks.
(window as unknown as { __fingerprint: () => unknown }).__fingerprint = () => (currentCity ? cityFingerprint(currentCity) : null);

const derived = $<HTMLParagraphElement>("derived");
const generateBtn = $<HTMLButtonElement>("generate");
const cancelBtn = $<HTMLButtonElement>("cancel");
const progress = $<HTMLDivElement>("progress");
const progressBar = $<HTMLProgressElement>("progress-bar");
const progressLabel = $<HTMLSpanElement>("progress-label");

// A share link in the address bar sets the parameters (and the view) before the first generate.
const shared = decodeShare(location.search);
const form = buildParamForm($("params"), shared?.params ?? DEFAULT_PARAMS, (p) => {
  const info = deriveInfo(p);
  const mem = memoryWarning(p, (navigator as Navigator & { deviceMemory?: number }).deviceMemory);
  const warning = [info.warning, mem].filter(Boolean).join(" ");
  derived.textContent = `${p.population.toLocaleString("en-US")} people on ${p.areaKm2} km², ${Math.round(info.densityPerKm2).toLocaleString("en-US")} per km².` + (warning ? ` ${warning}` : "");
  derived.classList.toggle("warn", !!warning);
});

// Scale bar
const scaleBar = $("scale-bar");
const bar = scaleBar.querySelector<HTMLDivElement>(".bar")!;
const barLabel = scaleBar.querySelector<HTMLSpanElement>(".label")!;
map.onViewChange((v) => {
  const s = pickScaleBar(v.mpp);
  bar.style.width = `${s.px}px`;
  barLabel.textContent = s.label;
});

// Overlay and legend
const overlaySelect = $<HTMLSelectElement>("overlay");
const legend = $<HTMLDivElement>("legend");
legend.querySelector<HTMLDivElement>(".ramp")!.style.background = RAMP_CSS;
let legendInfo: OverlayImage | null = null;
function applyOverlay() {
  const kind = overlaySelect.value as OverlayKind;
  const img = map.setOverlay(kind);
  legendInfo = img;
  legend.hidden = !img;
  legend.classList.toggle("categorical", !!img?.categories);
  const cats = legend.querySelector<HTMLUListElement>(".cats")!;
  cats.innerHTML = "";
  legend.classList.toggle("lines", !!img?.categories?.some((c) => c.linePx));
  if (img?.categories) {
    legend.querySelector(".title")!.textContent = img.title ?? "Zoning";
    for (const c of img.categories) {
      const li = document.createElement("li");
      const sw = document.createElement("span");
      sw.className = "sw";
      sw.style.background = c.color;
      if (c.linePx) {
        sw.classList.add("line");
        sw.style.height = `${Math.max(3, c.linePx)}px`;
        const text = document.createElement("span");
        text.className = "txt";
        const note = document.createElement("small");
        note.textContent = c.note ?? "";
        text.append(document.createTextNode(c.label), note);
        li.append(sw, text);
      } else li.append(sw, document.createTextNode(c.label));
      cats.append(li);
    }
  } else if (img) {
    legend.querySelector(".title")!.textContent = kind === "density" ? "Population density (people/km²)" : "Land value (relative)";
    legend.querySelector(".hi")!.textContent = kind === "density" ? img.max.toLocaleString("en-US") : "High";
    legend.querySelector(".lo")!.textContent = kind === "density" ? "0" : "Low";
  }
}
overlaySelect.addEventListener("change", applyOverlay);

const labelsBox = $<HTMLInputElement>("labels");
labelsBox.addEventListener("change", () => map.setLabels(labelsBox.checked));

// Test hook: ?slow=3000 adds a 3 s blocking stage in the worker.
const slowMs = Number(new URLSearchParams(location.search).get("slow")) || undefined;

function setBusy(busy: boolean) {
  generateBtn.disabled = busy;
  cancelBtn.disabled = !busy;
  progress.hidden = !busy && progressLabel.textContent === "";
  progressBar.hidden = !busy; // only the status line stays once the city is done
}

/** The link for the city on screen and the current view. */
function shareUrl(): string {
  const city = generatedParams ?? form.get();
  const v = map.view;
  const view: SharedView = { mode: map.viewMode, cx: v.cx, cy: v.cy, mpp: v.mpp, tilt: v.tilt, bearing: v.bearing, night: map.night };
  return `${location.origin}${location.pathname}?${encodeShare(city, view)}`;
}
let generatedParams: ReturnType<typeof form.get> | null = null;
let cityName = "";
let currentCity: City | null = null;
let pendingView: SharedView | undefined = shared?.view;

async function generate() {
  setBusy(true);
  progressBar.value = 0;
  try {
    const { city, elapsedMs } = await client.generate(
      form.get(),
      (p) => {
        progressBar.value = p.fraction;
        progressLabel.textContent = p.stageLabel;
      },
      { slowMs },
    );
    map.setCity(city);
    currentCity = city;
    generatedParams = city.params;
    form.setMissing(city.params, missingLandmarks(city));
    cityName = city.names?.city ?? "";
    if (pendingView) {
      const v = pendingView;
      pendingView = undefined;
      setViewMode(v.mode);
      setNight(!!v.night);
      map.setView({ cx: v.cx, cy: v.cy, mpp: v.mpp, tilt: v.tilt, bearing: v.bearing });
    }
    history.replaceState(null, "", `?${encodeShare(city.params)}`);
    applyOverlay();
    const built = city.density.centres.length, asked = city.params.centres;
    progressLabel.textContent = `Generated in ${(elapsedMs / 1000).toFixed(2)} s: ${cityName}` + (built < asked ? `. This city has room for ${built === 1 ? "one centre" : `${built} centres`}, not ${asked}.` : "");
  } catch (e) {
    progressLabel.textContent = e instanceof CancelledError ? "Cancelled" : `Error: ${friendlyError((e as Error).message)}`;
  } finally {
    setBusy(false);
  }
}

generateBtn.addEventListener("click", generate);

const shareStatus = $<HTMLParagraphElement>("share-status");
$("copy-link").addEventListener("click", async () => {
  const url = shareUrl();
  history.replaceState(null, "", url);
  try {
    await navigator.clipboard.writeText(url);
    shareStatus.textContent = "Link copied. It opens this exact city and view.";
  } catch {
    shareStatus.textContent = "Link is in the address bar (the clipboard was not available).";
  }
});

const exportBtn = $<HTMLButtonElement>("export-png");
exportBtn.addEventListener("click", async () => {
  if (!generatedParams) return;
  const scale = Number($<HTMLSelectElement>("png-scale").value);
  exportBtn.disabled = true;
  shareStatus.textContent = `Rendering ${scale}× image…`;
  // Let the status paint before the (blocking) render.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  try {
    const canvas = map.snapshot(scale);
    const k = canvas.width / $("map").clientWidth;
    annotate(canvas, map.view.mpp / k, generatedParams, cityName);
    if (legendInfo?.categories) drawLegend(canvas, legendInfo.title ?? "Zoning", legendInfo.categories);
    await download(canvas, fileName(generatedParams, scale, map.night ? `${map.viewMode}-night` : map.viewMode));
    shareStatus.textContent = `Saved ${canvas.width} × ${canvas.height} PNG.`;
  } catch (e) {
    shareStatus.textContent = `PNG export failed: ${(e as Error).message}`;
  } finally {
    exportBtn.disabled = false;
  }
});
function exportVector(id: string, kind: "SVG" | "GeoJSON") {
  const btn = $<HTMLButtonElement>(id);
  btn.addEventListener("click", async () => {
    const city = currentCity;
    if (!city || !generatedParams) return;
    btn.disabled = true;
    shareStatus.textContent = `Writing ${kind}…`;
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    try {
      const text = kind === "SVG" ? citySVG(city, { labels: labelsBox.checked }) : cityGeoJSON(city);
      const type = kind === "SVG" ? "image/svg+xml" : "application/geo+json";
      const name = `city-${generatedParams.seed}-${generatedParams.population / 1000}k.${kind === "SVG" ? "svg" : "geojson"}`;
      saveBlob(new Blob([text], { type }), name);
      shareStatus.textContent = `Saved ${kind} (${(text.length / 1e6).toFixed(1)} MB).`;
    } catch (e) {
      shareStatus.textContent = `${kind} export failed: ${(e as Error).message}`;
    } finally {
      btn.disabled = false;
    }
  });
}
exportVector("export-svg", "SVG");
exportVector("export-geojson", "GeoJSON");
cancelBtn.addEventListener("click", () => client.cancel());
generate();
