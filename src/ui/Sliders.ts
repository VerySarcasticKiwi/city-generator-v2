import { NUMERIC_PARAMS, STYLE_OPTIONS, WATER_OPTIONS, MAX_SEED, normalizeParams, type CityParams } from "../params";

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
  }

  function update() {
    const raw: Partial<CityParams> = { ...current, seed: Number(seed.value), water: water.value as CityParams["water"], style: style.value as CityParams["style"] };
    for (const [key, s] of sliders) (raw[key] as number) = Number(s.input.value);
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
