import "./style.css";
import { DEFAULT_PARAMS, deriveInfo } from "./params";
import { CancelledError, GeneratorClient } from "./gen/client";
import { friendlyError, memoryWarning } from "./gen/budget";
import { MapView } from "./render/MapView";
import { buildParamForm } from "./ui/Sliders";
import { pickScaleBar } from "./ui/scaleBar";
import { bindViewControls } from "./ui/ViewToggle";
import { RAMP_CSS, type OverlayKind } from "./render/overlays";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const map = new MapView($("map"));
const client = new GeneratorClient();
bindViewControls(map);
// Test hook for the end-to-end checks.
(window as unknown as { __map: MapView }).__map = map;

const derived = $<HTMLParagraphElement>("derived");
const generateBtn = $<HTMLButtonElement>("generate");
const cancelBtn = $<HTMLButtonElement>("cancel");
const progress = $<HTMLDivElement>("progress");
const progressBar = $<HTMLProgressElement>("progress-bar");
const progressLabel = $<HTMLSpanElement>("progress-label");

const form = buildParamForm($("params"), DEFAULT_PARAMS, (p) => {
  const info = deriveInfo(p);
  const mem = memoryWarning(p, (navigator as Navigator & { deviceMemory?: number }).deviceMemory);
  const warning = [info.warning, mem].filter(Boolean).join(" ");
  derived.textContent = `Density: ${Math.round(info.densityPerKm2).toLocaleString("en-US")} people/km².` + (warning ? ` ${warning}` : "");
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
function applyOverlay() {
  const kind = overlaySelect.value as OverlayKind;
  const img = map.setOverlay(kind);
  legend.hidden = !img;
  legend.classList.toggle("categorical", !!img?.categories);
  const cats = legend.querySelector<HTMLUListElement>(".cats")!;
  cats.innerHTML = "";
  if (img?.categories) {
    legend.querySelector(".title")!.textContent = "Zoning";
    for (const c of img.categories) {
      const li = document.createElement("li");
      const sw = document.createElement("span");
      sw.className = "sw";
      sw.style.background = c.color;
      li.append(sw, document.createTextNode(c.label));
      cats.append(li);
    }
  } else if (img) {
    legend.querySelector(".title")!.textContent = kind === "density" ? "Population density (people/km²)" : "Land value (relative)";
    legend.querySelector(".hi")!.textContent = kind === "density" ? img.max.toLocaleString("en-US") : "High";
    legend.querySelector(".lo")!.textContent = kind === "density" ? "0" : "Low";
  }
}
overlaySelect.addEventListener("change", applyOverlay);

// Test hook: ?slow=3000 adds a 3 s blocking stage in the worker.
const slowMs = Number(new URLSearchParams(location.search).get("slow")) || undefined;

function setBusy(busy: boolean) {
  generateBtn.disabled = busy;
  cancelBtn.disabled = !busy;
  progress.hidden = !busy && progressLabel.textContent === "";
}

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
    applyOverlay();
    progressLabel.textContent = `Generated in ${(elapsedMs / 1000).toFixed(2)} s`;
  } catch (e) {
    progressLabel.textContent = e instanceof CancelledError ? "Cancelled" : `Error: ${friendlyError((e as Error).message)}`;
  } finally {
    setBusy(false);
  }
}

generateBtn.addEventListener("click", generate);
cancelBtn.addEventListener("click", () => client.cancel());
generate();
