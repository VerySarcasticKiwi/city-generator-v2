import { NUMERIC_PARAMS, STYLE_OPTIONS, WATER_OPTIONS, MAX_SEED, normalizeParams, type CityParams, type LandmarkId } from "../params";
import { LANDMARKS, landmarkFits } from "../landmarkList";

/** Builds the parameter form with native, keyboard-operable controls. */
export function buildParamForm(form: HTMLFormElement, initial: CityParams, onChange: (p: CityParams) => void): {
  get: () => CityParams;
  set: (p: CityParams) => void;
} {
  let current = normalizeParams(initial);
  form.innerHTML = "";

  const field = (id: string, label: string, control: HTMLElement, output?: HTMLOutputElement) => {
    const div = document.createElement("div");
    div.className = "field";
    const lab = document.createElement("label");
    lab.htmlFor = id;
    lab.append(document.createTextNode(label));
    if (output) lab.append(output);
    control.id = id;
    div.append(lab, control);
    form.append(div);
  };

  // Seed
  const seed = document.createElement("input");
  seed.type = "number";
  seed.min = "0";
  seed.max = String(MAX_SEED);
  seed.step = "1";
  const seedRow = document.createElement("div");
  seedRow.style.display = "flex";
  seedRow.style.gap = "6px";
  const shuffle = document.createElement("button");
  shuffle.type = "button";
  shuffle.textContent = "Random";
  shuffle.style.flex = "0 0 auto";
  shuffle.addEventListener("click", () => {
    seed.value = String(Math.floor(Math.random() * MAX_SEED));
    update();
  });
  field("param-seed", "Seed", seed);
  seed.replaceWith(seedRow);
  seedRow.append(seed, shuffle);
  seed.addEventListener("change", update);

  // Town style
  const style = document.createElement("select");
  for (const o of STYLE_OPTIONS) style.add(new Option(o.label, o.value));
  field("param-style", "Town style", style);
  style.addEventListener("change", update);

  // Water
  const water = document.createElement("select");
  for (const o of WATER_OPTIONS) water.add(new Option(o.label, o.value));
  field("param-water", "Water", water);
  water.addEventListener("change", update);

  // Numeric sliders
  const sliders = new Map<keyof CityParams, { input: HTMLInputElement; output: HTMLOutputElement; format: (v: number) => string }>();
  for (const def of NUMERIC_PARAMS) {
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    const output = document.createElement("output");
    output.htmlFor.add(`param-${def.key}`);
    field(`param-${def.key}`, def.label, input, output);
    input.addEventListener("input", update);
    sliders.set(def.key, { input, output, format: def.format });
  }

  // Landmark checklist: checked means "build it if the town is big enough and there is room".
  const details = document.createElement("details");
  details.className = "landmarks";
  details.id = "landmarks";
  const summary = document.createElement("summary");
  details.append(summary);
  const bulk = document.createElement("div");
  bulk.className = "bulk";
  for (const [label, on] of [["All", true], ["None", false]] as const) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", () => {
      for (const c of checks.values()) c.input.checked = on;
      update();
    });
    bulk.append(b);
  }
  details.append(bulk);
  const checks = new Map<LandmarkId, { input: HTMLInputElement; hint: HTMLSpanElement; row: HTMLLabelElement }>();
  let group = "";
  let list: HTMLDivElement | null = null;
  for (const e of LANDMARKS) {
    if (e.group !== group) {
      group = e.group;
      const h = document.createElement("div");
      h.className = "group";
      h.textContent = group;
      list = document.createElement("div");
      list.className = "items";
      details.append(h, list);
    }
    const row = document.createElement("label");
    row.className = "item";
    if (e.note) row.title = e.note;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = `landmark-${e.id}`;
    input.addEventListener("change", update);
    const hint = document.createElement("span");
    hint.className = "hint";
    row.append(input, document.createTextNode(e.label), hint);
    list!.append(row);
    checks.set(e.id, { input, hint, row });
  }
  form.append(details);

  function render() {
    seed.value = String(current.seed);
    water.value = current.water;
    style.value = current.style;
    for (const [key, s] of sliders) {
      const v = current[key] as number;
      s.input.value = String(v);
      s.output.value = s.format(v);
      s.input.setAttribute("aria-valuetext", s.format(v));
    }
    let on = 0, possible = 0;
    for (const e of LANDMARKS) {
      const c = checks.get(e.id)!;
      const fit = landmarkFits(current, e);
      c.input.checked = !current.skip.includes(e.id);
      c.row.classList.toggle("unavailable", !fit.ok);
      c.hint.textContent = fit.ok ? "" : ` (${fit.why})`;
      if (fit.ok) {
        possible++;
        if (c.input.checked) on++;
      }
    }
    summary.textContent = `Landmarks (${on} of ${possible} possible)`;
  }

  function update() {
    const raw: Partial<CityParams> = { ...current, seed: Number(seed.value), water: water.value as CityParams["water"], style: style.value as CityParams["style"] };
    for (const [key, s] of sliders) (raw[key] as number) = Number(s.input.value);
    raw.skip = [...checks].filter(([, c]) => !c.input.checked).map(([id]) => id);
    current = normalizeParams(raw);
    render();
    onChange(current);
  }

  render();
  onChange(current);
  return {
    get: () => current,
    set: (p) => {
      current = normalizeParams(p);
      render();
      onChange(current);
    },
  };
}
