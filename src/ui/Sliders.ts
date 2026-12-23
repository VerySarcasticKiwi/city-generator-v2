import { EURO_PARAMS, NUMERIC_PARAMS, STYLE_OPTIONS, WATER_OPTIONS, MAX_SEED, naturalMaxFloors, normalizeParams, withStyle, type CityParams, type CityStyle, type EuroParams, type LandmarkId } from "../params";
import { LANDMARKS, landmarkFits } from "../landmarkList";
import { infoButton } from "./InfoTip";

/** Builds the parameter form with native, keyboard-operable controls. */
export function buildParamForm(form: HTMLFormElement, initial: CityParams, onChange: (p: CityParams) => void): {
  get: () => CityParams;
  set: (p: CityParams) => void;
  /** Marks landmarks the city generated from `p` found no site for. */
  setMissing: (p: CityParams, ids: LandmarkId[]) => void;
} {
  let current = normalizeParams(initial);
  form.innerHTML = "";

  // Collapsible sections; fields go into the latest one.
  let body: HTMLElement = form;
  const section = (id: string, title: string, open = true) => {
    const d = document.createElement("details");
    d.className = "section";
    d.id = id;
    d.open = open;
    const sum = document.createElement("summary");
    sum.textContent = title;
    body = document.createElement("div");
    body.className = "body";
    d.append(sum, body);
    form.append(d);
  };
  const field = (id: string, label: string, control: HTMLElement, output?: HTMLOutputElement, note?: () => string) => {
    const div = document.createElement("div");
    div.className = "field";
    const lab = document.createElement("label");
    lab.htmlFor = id;
    lab.append(document.createTextNode(label));
    control.id = id;
    const head = document.createElement("div");
    head.className = "head";
    head.append(lab);
    if (note) head.append(infoButton(label, note));
    if (output) head.append(output);
    div.append(head, control);
    body.append(div);
  };

  section("sec-town", "Town");

  // Seed
  const seed = document.createElement("input");
  seed.type = "number";
  seed.min = "0";
  seed.max = String(MAX_SEED);
  seed.step = "1";
  const seedRow = document.createElement("div");
  seedRow.className = "seed-row";
  const shuffle = document.createElement("button");
  shuffle.type = "button";
  shuffle.className = "btn";
  shuffle.title = "Pick a random seed";
  shuffle.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="7" r="1.3" fill="currentColor"/><circle cx="13" cy="13" r="1.3" fill="currentColor"/><circle cx="10" cy="10" r="1.3" fill="currentColor"/></svg>Random`;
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
  // A style brings its own typical settings for whatever the user has not changed.
  style.addEventListener("change", () => {
    current = withStyle(current, style.value as CityStyle);
    render();
    onChange(current);
  });

  // Water
  const water = document.createElement("select");
  for (const o of WATER_OPTIONS) water.add(new Option(o.label, o.value));
  field("param-water", "Water", water);
  water.addEventListener("change", update);

  // Numeric sliders, in two sections: how big the town is, and what it is like.
  const SIZE_KEYS = new Set<keyof CityParams>(["population", "areaKm2", "centres", "densityFalloff"]);
  const sliders = new Map<keyof CityParams, { input: HTMLInputElement; output: HTMLOutputElement; format: (v: number) => string }>();
  const defs = [...NUMERIC_PARAMS.filter((d) => SIZE_KEYS.has(d.key)), ...NUMERIC_PARAMS.filter((d) => !SIZE_KEYS.has(d.key))];
  for (const def of defs) {
    if (def === defs[0]) section("sec-size", "Size");
    else if (!SIZE_KEYS.has(def.key) && SIZE_KEYS.has(defs[defs.indexOf(def) - 1].key)) section("sec-layout", "Streets and land use");
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    const output = document.createElement("output");
    output.className = "value";
    output.htmlFor.add(`param-${def.key}`);
    field(`param-${def.key}`, def.label, input, output, () => (current.euro && def.euroNote) || def.note);
    input.addEventListener("input", update);
    sliders.set(def.key, { input, output, format: def.format });
  }

  // Settings only European cities have, shown with that style.
  section("sec-euro", "European city");
  const euroSection = body.parentElement!;
  const euroSliders = new Map<keyof EuroParams, { input: HTMLInputElement; output: HTMLOutputElement; format: (v: number) => string }>();
  for (const def of EURO_PARAMS) {
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    const output = document.createElement("output");
    output.className = "value";
    output.htmlFor.add(`param-euro-${def.key}`);
    field(`param-euro-${def.key}`, def.label, input, output, () => def.note);
    input.addEventListener("input", update);
    euroSliders.set(def.key, { input, output, format: def.format });
  }

  // Landmark checklist: checked means "build it if the town is big enough and there is room".
  const details = document.createElement("details");
  details.className = "section landmarks";
  details.id = "landmarks";
  const summary = document.createElement("summary");
  const lmBody = document.createElement("div");
  lmBody.className = "body";
  details.append(summary, lmBody);
  const bulk = document.createElement("div");
  bulk.className = "bulk";
  for (const [label, on] of [["All", true], ["None", false]] as const) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = label;
    b.addEventListener("click", () => {
      for (const c of checks.values()) c.input.checked = on;
      update();
    });
    bulk.append(b);
  }
  lmBody.append(bulk);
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
      lmBody.append(h, list);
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

  /** Landmarks the last generated city has no site for, while the form still shows its settings. */
  let missingFor: CityParams | null = null;
  let missingIds: LandmarkId[] = [];
  let missing: LandmarkId[] = [];

  function render() {
    missing = missingFor && sameParams(missingFor, current) ? missingIds : [];
    seed.value = String(current.seed);
    water.value = current.water;
    style.value = current.style;
    for (const [key, s] of sliders) {
      const v = current[key] as number;
      s.input.value = String(v);
      s.output.value = s.format(v);
      // A small town builds lower than the slider allows: say how high.
      const natural = naturalMaxFloors(current.population);
      s.output.title = "";
      if (key === "maxFloors" && natural < v) {
        s.output.value = `${v} floors (${natural} at this size)`;
        s.output.title = `Towns of ${current.population.toLocaleString("en-US")} people build up to about ${natural} floors`;
      }
      s.input.setAttribute("aria-valuetext", s.format(v));
      // Fills the track up to the thumb (see style.css).
      const lo = Number(s.input.min), hi = Number(s.input.max);
      s.input.style.setProperty("--fill", `${((v - lo) / (hi - lo)) * 100}%`);
    }
    const euro = current.euro;
    euroSection.hidden = !euro;
    // European cities are not laid out on a grid.
    sliders.get("gridRegularity")!.input.closest<HTMLElement>(".field")!.hidden = !!euro;
    if (euro) for (const [key, s] of euroSliders) {
      const v = euro[key], lo = Number(s.input.min), hi = Number(s.input.max);
      s.input.value = String(v);
      s.output.value = s.format(v);
      s.input.setAttribute("aria-valuetext", s.format(v));
      s.input.style.setProperty("--fill", `${((v - lo) / (hi - lo)) * 100}%`);
    }
    let on = 0, possible = 0;
    for (const e of LANDMARKS) {
      const c = checks.get(e.id)!;
      const fit = landmarkFits(current, e);
      c.input.checked = !current.skip.includes(e.id);
      c.row.classList.toggle("unavailable", !fit.ok);
      const lost = fit.ok && c.input.checked && missing.includes(e.id);
      c.hint.textContent = !fit.ok ? ` (${fit.why})` : lost ? " (no site on this map)" : "";
      c.row.classList.toggle("missing", lost);
      if (fit.ok) {
        possible++;
        if (c.input.checked) on++;
      }
    }
    summary.textContent = "Landmarks ";
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = `${on} of ${possible}`;
    count.title = `${on} of the ${possible} landmarks this town is big enough for are switched on`;
    summary.append(count);
  }

  function update() {
    const raw: Partial<CityParams> = { ...current, seed: Number(seed.value), water: water.value as CityParams["water"], style: style.value as CityParams["style"] };
    for (const [key, s] of sliders) (raw[key] as number) = Number(s.input.value);
    if (current.euro) {
      const euro = { ...current.euro };
      for (const [key, s] of euroSliders) euro[key] = Number(s.input.value);
      raw.euro = euro;
    }
    raw.skip = [...checks].filter(([, c]) => !c.input.checked).map(([id]) => id);
    current = normalizeParams(raw);
    render();
    onChange(current);
  }

  render();
  onChange(current);
  return {
    get: () => current,
    setMissing: (p, ids) => {
      missingFor = p;
      missingIds = ids;
      render();
    },
    set: (p) => {
      current = normalizeParams(p);
      render();
      onChange(current);
    },
  };
}

function sameParams(a: CityParams, b: CityParams): boolean {
  return JSON.stringify({ ...a, skip: [...a.skip].sort() }) === JSON.stringify({ ...b, skip: [...b.skip].sort() });
}
