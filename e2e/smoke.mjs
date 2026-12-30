// End-to-end smoke test: builds nothing itself (run `npm run e2e`, which builds first), serves
// dist/ with Vite's preview server, and drives the app in headless Chromium:
// generate a city, switch to 3D and back, turn and tilt, and check nothing regenerates and no
// errors are logged; then set up a small town, open its share link in a fresh page and check the city
// and view match, and export PNGs at 1x and 4x. Screenshots and PNGs go to e2e/out/.
import { preview } from "vite";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    const root = execSync("npm root -g").toString().trim();
    return createRequire(`${root}/`)("playwright");
  }
}

const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exitCode = 1;
};
const ok = (msg) => console.log(`ok: ${msg}`);

const server = await preview({ preview: { port: 4180, strictPort: true } });
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
const shot = (name) => page.locator("#map").screenshot({ path: new URL(`./out/${name}.png`, import.meta.url).pathname });
const view = () => page.evaluate(() => window.__map.view);
const label = () => page.textContent("#progress-label");

try {
  await page.goto("http://localhost:4180/");
  await page.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? ""), null, { timeout: 120_000 });
  ok(`city generated (${await label()})`);

  // Same city in every engine: the browser's city must match, bit for bit, the one Node (V8)
  // and Bun (JavaScriptCore, Safari's engine) generate from the same settings.
  const browserFp = await page.evaluate(() => window.__fingerprint());
  const engineFp = (cmd) => {
    try {
      return JSON.parse(execSync(`${cmd} tools/fingerprint.ts`, { cwd: new URL("..", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }).toString());
    } catch {
      return null;
    }
  };
  for (const [engine, cmd] of [["Node", "npx tsx"], ["JavaScriptCore", "npx --yes bun@1.4.5"]]) {
    const fp = engineFp(cmd);
    if (!fp) { console.log(`skip: could not run ${engine}`); continue; }
    if (fp.all !== browserFp.all) {
      const diff = Object.keys(fp.parts).filter((k) => fp.parts[k] !== browserFp.parts[k]);
      fail(`${engine} builds a different city from the same seed (differs in: ${diff.join(", ")})`);
    } else ok(`Chromium and ${engine} build the identical city (fingerprint ${fp.all})`);
  }
  // The bare address opens on the chosen city (src/opening.ts); the rest runs on the default American one.
  const opening = await page.evaluate(() => ({ name: window.__map["city"].names.city, style: document.querySelector("#param-style").value, old: !document.querySelector("#old-link").hidden }));
  if (opening.name !== "Almadora" || opening.style !== "mediterranean" || opening.old) fail(`the site opens on ${JSON.stringify(opening)}`); else ok("the site opens on Almadora");
  // First-visit pieces: the loading message goes, no dots over the city's name, the About panel, the link preview.
  if (await page.locator("#loading").isVisible()) fail("the loading message stays over the finished city"); else ok("the loading message goes when the city is drawn");
  const dots = () => page.locator(".centre-marker:visible").count();
  const dotsPlain = await dots();
  await page.selectOption("#overlay", "density");
  const dotsOverlay = await dots();
  await page.selectOption("#overlay", "none");
  if (dotsPlain !== 0 || dotsOverlay === 0 || (await dots()) !== 0) fail(`city-centre dots: ${dotsPlain} on the plain map, ${dotsOverlay} with an overlay`); else ok("city-centre dots show only with an overlay");
  await page.click(".brand .open-about");
  const aboutOpen = await page.locator("#about").isVisible();
  await page.keyboard.press("Escape");
  if (!aboutOpen || (await page.locator("#about").isVisible())) fail("the About panel does not open and close"); else ok("the About panel opens, and Escape closes it");
  // The feedback form. Nothing is really sent: the request is answered here.
  if (await page.evaluate(() => !document.querySelector("#feedback").hidden)) {
    let sent = null;
    await page.route("https://api.web3forms.com/**", (route) => { sent = route.request().postDataJSON(); return route.fulfill({ json: { success: true } }); });
    await page.click(".brand .open-about");
    await page.fill("#feedback-message", "End-to-end test");
    await page.click("#feedback button[type=submit]");
    await page.waitForFunction(() => /Thank you/.test(document.querySelector("#feedback .status").textContent), null, { timeout: 10_000 }).catch(() => {});
    if (sent?.message !== "End-to-end test" || !/[?&]seed=/.test(sent?.city) || !sent?.access_key) fail(`feedback form sent ${JSON.stringify(sent)}`); else ok("the feedback form sends the message and the city's link");
    await page.keyboard.press("Escape");
  } else if (!(await page.evaluate(() => !document.querySelector("#feedback-link").hidden))) fail("no way to send feedback"); else ok("the About panel links to the GitHub issues (no feedback key set)");
  // One press on Random city: other settings, a new city, and Cancel only while it is built.
  await page.click("#random-city");
  if (!(await page.locator("#cancel").isVisible()) || (await page.locator("#random-city").isVisible())) fail("Cancel does not take the Random city button's place while building");
  await page.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label").textContent) && !document.querySelector("#generate").disabled, null, { timeout: 120_000 });
  const rand = await page.evaluate(() => ({ seed: window.__map["city"].params.seed, box: Number(document.querySelector("#param-seed").value), link: location.search, idle: !document.querySelector("#random-city").hidden && document.querySelector("#cancel").hidden }));
  if (rand.seed === 1685610646 || rand.seed !== rand.box || !rand.link.includes(`seed=${rand.seed}`) || !rand.idle) fail(`random city: ${JSON.stringify(rand)}`); else ok(`Random city builds another city in one press (${rand.link})`);
  const preview = await page.getAttribute('meta[property="og:image"]', "content");
  const served = await page.evaluate(async () => Promise.all(["preview.jpg", "licenses.txt"].map(async (f) => (await fetch(f)).headers.get("content-type"))));
  if (!/^https:\/\/.+\/preview\.jpg$/.test(preview) || !/jpeg/.test(served[0]) || !/plain/.test(served[1])) fail(`link preview ${preview}, files ${served}`); else ok(`link preview picture: ${preview}`);
  await page.goto("http://localhost:4180/?seed=1");
  await page.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? ""), null, { timeout: 120_000 });
  const before = await label();
  const a = await shot("2d");

  await page.click("#view-3d");
  await page.waitForTimeout(800);
  const b = await shot("3d");
  let v = await view();
  if (v.tilt !== 45) fail(`3D tilt is ${v.tilt}, expected 45`); else ok("3D view tilts to 45°");
  if (Buffer.compare(a, b) === 0) fail("3D view looks identical to 2D"); else ok("3D view renders differently");
  if ((await label()) !== before) fail("switching view regenerated the city"); else ok("switching view did not regenerate");

  const bearing0 = v.bearing;
  await page.click("#rot-right");
  v = await view();
  if (Math.abs(((v.bearing - bearing0 + 360) % 360) - 30) > 1e-6) fail(`turn button moved bearing by ${v.bearing - bearing0}`); else ok("turn button turns 30°");
  await page.click("#tilt-less");
  v = await view();
  if (v.tilt !== 35) fail(`tilt button gave ${v.tilt}`); else ok("tilt button tilts 10°");

  const box = await page.locator("#map canvas:not(.label-layer)").boundingBox();
  await page.keyboard.down("Shift");
  await page.mouse.move(box.x + 600, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 700, box.y + 380, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const v2 = await view();
  if (v2.bearing === v.bearing) fail("shift-drag did not turn the view"); else ok("shift-drag turns the view");
  await shot("3d-turned");

  // Plain drag pans; the ground point under the pointer follows it.
  const c0 = await view();
  await page.mouse.move(box.x + 600, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, box.y + 400, { steps: 5 });
  await page.mouse.up();
  const c1 = await view();
  if (c0.cx === c1.cx && c0.cy === c1.cy) fail("drag did not pan"); else ok("drag pans in 3D");

  await page.click("#view-2d");
  v = await view();
  if (v.tilt !== 0 || v.bearing !== 0) fail(`2D view not reset (tilt ${v.tilt}, bearing ${v.bearing})`); else ok("2D view looks straight down, north up");
  if ((await label()) !== before) fail("switching back regenerated the city"); else ok("switching back did not regenerate");

  // Share link round trip: a small prairie grid town, in 3D, opened in a fresh page.
  const generated = () => page.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? "") && !document.querySelector("#generate").disabled, null, { timeout: 120_000 });
  const fingerprint = (pg) => pg.evaluate(() => ({ buildings: window.__map["city"].buildings.length, hash: window.__fingerprint().all }));
  const setParam = (id, v) => page.locator(id).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event("input")); el.dispatchEvent(new Event("change")); }, String(v));
  for (const [id, v] of [["#param-seed", 21], ["#param-population", 8000], ["#param-areaKm2", 6], ["#param-terrainRoughness", 0.05], ["#param-gridRegularity", 0.95], ["#param-sprawl", 0.3], ["#param-maxFloors", 6], ["#param-densityFalloff", 0.6]]) await setParam(id, v);
  await page.selectOption("#param-water", "none");
  await page.click("#generate");
  await page.waitForTimeout(200);
  await generated();
  await page.click("#view-3d");
  await page.click("#rot-left");
  await page.click("#copy-link");
  const link = page.url();
  const fp1 = await fingerprint(page);
  const v1 = await view();
  if (!/\?seed=21-[0-9A-Za-z]{1,20}$/.test(link)) fail(`share link is not one short seed value: ${link}`); else ok(`share link: ${link.slice(link.indexOf("?"))}`);
  const page2 = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page2.on("pageerror", (e) => errors.push(e.message));
  await page2.goto(link);
  await page2.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? ""), null, { timeout: 120_000 });
  const fp2 = await fingerprint(page2);
  const v2b = await page2.evaluate(() => ({ ...window.__map.view, mode: window.__map.viewMode }));
  if (JSON.stringify(fp1) !== JSON.stringify(fp2)) fail(`shared city differs: ${JSON.stringify(fp1)} vs ${JSON.stringify(fp2)}`);
  else ok(`share link rebuilds the identical city (${fp2.buildings} buildings, hash ${fp2.hash})`);
  if (v2b.mode !== "2d") fail(`a share link opens in ${v2b.mode}, not on the 2D map`); else ok("share link opens on the 2D map");
  const built = () => page2.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? "") && !document.querySelector("#generate").disabled, null, { timeout: 120_000 });
  const viewOf2 = () => page2.evaluate(() => ({ ...window.__map.view, mode: window.__map.viewMode, night: window.__map.night, search: location.search }));
  const sameView = (a, b) => a.mode === b.mode && Math.abs(a.bearing - b.bearing) <= 1 && Math.abs(a.mpp - b.mpp) / b.mpp < 0.01 && Math.abs(a.cx - b.cx) <= 1 && Math.abs(a.cy - b.cy) <= 1;
  // A reload comes back to the same view, though the address does not hold it.
  await page2.click("#view-3d");
  await page2.click("#rot-left");
  await page2.click("#night");
  await page2.waitForTimeout(1000);
  const left = await viewOf2();
  await page2.reload();
  await built();
  const reloaded = await viewOf2();
  if (!sameView(reloaded, left) || !reloaded.night || reloaded.search !== new URL(link).search) fail(`view after a reload: ${JSON.stringify(reloaded)} vs ${JSON.stringify(left)}`);
  else ok("a reload keeps the 3D night view");
  // The long links used before still open the same city and view, and turn into the short one.
  await page2.goto(`http://localhost:4180/?v=3&seed=21&pop=8000&area=6&falloff=0.6&centres=1&rough=0.05&water=none&grid=0.95&sprawl=0.3&green=0.12&ind=0.08&floors=6&view=3d&at=${Math.round(v1.cx)}%2C${Math.round(v1.cy)}&mpp=${v1.mpp.toPrecision(3)}&tb=${Math.round(v1.tilt)}%2C${Math.round(v1.bearing)}`);
  await built();
  const old = await viewOf2(), fp3 = await fingerprint(page2);
  if (fp3.hash !== fp1.hash || !sameView(old, { ...v1, mode: "3d" }) || old.search !== new URL(link).search) fail(`old long link: ${JSON.stringify({ fp3, old })} vs ${JSON.stringify({ fp1, v1, link })}`);
  else ok("an old long link opens the same city and view");
  // A link pasted into the Seed box sets the seed and the settings.
  await page2.goto("http://localhost:4180/?seed=1");
  await built();
  await page2.fill("#param-seed", link);
  await page2.press("#param-seed", "Enter");
  await page2.waitForTimeout(200);
  await built();
  const fp4 = await fingerprint(page2), boxed = await page2.inputValue("#param-seed");
  if (fp4.hash !== fp1.hash || boxed !== "21") fail(`link pasted into the Seed box: ${JSON.stringify(fp4)}, box shows ${boxed}`); else ok("a link pasted into the Seed box loads its city");
  await page2.close();

  // PNG export at 1x and 4x, in 3D and 2D.
  const mapBox = await page.locator("#map").boundingBox();
  const pngSize = (path) => { const b = readFileSync(path); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  for (const [scale, mode] of [[4, "3d"], [1, "2d"]]) {
    if (mode === "2d") await page.click("#view-2d");
    await page.selectOption("#png-scale", String(scale));
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), page.click("#export-png")]);
    const path = new URL(`./out/${dl.suggestedFilename()}`, import.meta.url).pathname;
    await dl.saveAs(path);
    const [w, h] = pngSize(path);
    const ew = Math.round(mapBox.width * scale), eh = Math.round(mapBox.height * scale);
    if (Math.abs(w - ew) > 1 || Math.abs(h - eh) > 1) fail(`${scale}x ${mode} PNG is ${w}×${h}, expected ${ew}×${eh}`);
    else ok(`${scale}x ${mode} PNG export is ${w}×${h} (${dl.suggestedFilename()})`);
  }

  // Vector exports: the SVG parses in the browser and the GeoJSON holds every building.
  for (const kind of ["svg", "geojson"]) {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), page.click(`#export-${kind}`)]);
    const path = new URL(`./out/${dl.suggestedFilename()}`, import.meta.url).pathname;
    await dl.saveAs(path);
    const text = readFileSync(path, "utf8");
    const check = await page.evaluate(([kind, text]) => {
      const city = window.__map["city"];
      if (kind === "svg") {
        const doc = new DOMParser().parseFromString(text, "image/svg+xml");
        if (doc.querySelector("parsererror")) return `parse error: ${doc.querySelector("parsererror").textContent.slice(0, 200)}`;
        const paths = doc.querySelectorAll("#buildings path").length;
        const vb = doc.documentElement.getAttribute("viewBox").split(" ").map(Number);
        const fits = Math.abs(vb[2] - city.bounds.widthM) < 0.1 && Math.abs(vb[3] - city.bounds.heightM) < 0.1;
        return paths > 0 && fits ? "" : `bad SVG (${paths} building paths, viewBox ${vb})`;
      }
      const gj = JSON.parse(text);
      const n = gj.features.filter((f) => f.properties.layer === "building").length;
      return n === city.buildings.length ? "" : `${n} buildings in GeoJSON, ${city.buildings.length} in the city`;
    }, [kind, text]);
    if (check) fail(`${kind} export: ${check}`);
    else ok(`${kind} export (${dl.suggestedFilename()}, ${(text.length / 1e6).toFixed(1)} MB)`);
  }

  // Street and place names: drawn on their own layer, and off with the checkbox.
  const ink = () => page.evaluate(() => {
    const c = document.querySelector("#map canvas.label-layer");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  });
  await page.evaluate(() => { const m = window.__map; const c = m["city"].density.centres[0]; m.setView({ ...m.view, cx: c.x, cy: c.y, mpp: 0.9 }); });
  await page.waitForTimeout(1000);
  const name = await page.evaluate(() => window.__map["city"].names.city);
  const on = await ink();
  await shot("labels");
  await page.uncheck("#labels");
  // The layer redraws on the next animation frame, which can lag on a slow software renderer.
  await page.waitForFunction(() => {
    const c = document.querySelector("#map canvas.label-layer");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return false;
    return true;
  }, null, { timeout: 15_000 }).catch(() => {});
  const off = await ink();
  await page.check("#labels");
  if (!(on > 500) || off !== 0) fail(`label layer ink: ${on} px with names on, ${off} px off`);
  else ok(`street names drawn (${on} px of text for ${name}) and hidden by the checkbox`);

  // Night view: the map darkens, street lights and lit windows appear, and day comes back.
  const light = () => page.evaluate(() => {
    const src = document.querySelector("#map canvas:not(.label-layer)");
    const c = document.createElement("canvas");
    c.width = src.width; c.height = src.height;
    const g = c.getContext("2d");
    g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, bright = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += l;
      if (l > 140 && d[i] > d[i + 2] + 20) bright++; // warm light
    }
    return { mean: sum / (d.length / 4), bright };
  });
  await page.evaluate(() => { const m = window.__map; const c = m["city"].density.centres[0]; m.setView({ ...m.view, cx: c.x, cy: c.y, mpp: 1.5 }); });
  await page.waitForTimeout(800);
  const day = await light();
  const gen = await label();
  await page.click("#night");
  await page.waitForTimeout(1200);
  const night = await light();
  await shot("night-2d");
  if (!(night.mean < day.mean * 0.5) || night.bright < 500) fail(`night view: mean ${night.mean.toFixed(0)} (day ${day.mean.toFixed(0)}), ${night.bright} lit px`);
  else ok(`night view darkens the map (mean ${day.mean.toFixed(0)} to ${night.mean.toFixed(0)}) with ${night.bright} px of street light`);
  await page.click("#view-3d");
  await page.evaluate(() => { const m = window.__map; const c = m["city"].density.centres[0]; m.setView({ ...m.view, cx: c.x, cy: c.y, mpp: 0.4 }); });
  await page.waitForTimeout(1500);
  const night3d = await light();
  await shot("night-3d");
  if (night3d.bright < 200) fail(`3D night view has only ${night3d.bright} lit px`); else ok(`3D night view has lit windows and street lights (${night3d.bright} px)`);
  await page.click("#night");
  await page.click("#view-2d");
  await page.evaluate(() => { const m = window.__map; const c = m["city"].density.centres[0]; m.setView({ ...m.view, cx: c.x, cy: c.y, mpp: 1.5 }); });
  await page.waitForTimeout(1200);
  const back = await light();
  if (Math.abs(back.mean - day.mean) > 2) fail(`day view after night has mean ${back.mean.toFixed(1)}, was ${day.mean.toFixed(1)}`);
  else ok("switching night off restores the day map exactly");
  if ((await label()) !== gen) fail("night toggle regenerated the city"); else ok("night toggle did not regenerate");

  // Road hierarchy overlay: lines coloured by class, a legend in rank order, and both in the PNG.
  const near = (d, i, [r, g, b]) => Math.abs(d[i] - r) < 14 && Math.abs(d[i + 1] - g) < 14 && Math.abs(d[i + 2] - b) < 14;
  const ROAD_RGB = { highway: [0x4a, 0x14, 0x86], arterial: [0xe0, 0x47, 0x5b], local: [0xf0, 0x8a, 0x24] };
  const roadPx = (src) => page.evaluate(async ({ src, ROAD_RGB, nearSrc }) => {
    const near = new Function(`return ${nearSrc}`)();
    let c = document.querySelector("#map canvas:not(.label-layer)");
    if (src) {
      const img = new Image();
      img.src = src;
      await img.decode();
      c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      c.getContext("2d").drawImage(img, 0, 0);
    } else {
      const copy = Object.assign(document.createElement("canvas"), { width: c.width, height: c.height });
      copy.getContext("2d").drawImage(c, 0, 0);
      c = copy;
    }
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const out = { highway: 0, arterial: 0, local: 0, legendHighway: 0 };
    for (let i = 0; i < d.length; i += 4) {
      for (const k of ["highway", "arterial", "local"]) if (near(d, i, ROAD_RGB[k])) out[k]++;
      const x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width);
      if (x > c.width - 280 && y > c.height - 220 && near(d, i, ROAD_RGB.highway)) out.legendHighway++;
    }
    return out;
  }, { src, ROAD_RGB, nearSrc: near.toString() });
  const roadsOff = await roadPx();
  await page.selectOption("#overlay", "roads");
  await page.waitForTimeout(1000);
  const legendItems = await page.$$eval("#legend:not([hidden]) .cats li", (lis) => lis.map((li) => li.firstChild.nextSibling.firstChild.textContent));
  const rankOrder = ["Highway", "Ramp", "Arterial", "Local street", "Old-town lane"];
  if (legendItems.length < 3 || legendItems.join() !== rankOrder.filter((x) => legendItems.includes(x)).join()) fail(`road legend not in rank order: ${legendItems}`);
  else ok(`road overlay legend lists ${legendItems.join(" > ")}`);
  const roadsOn = await roadPx();
  await shot("road-overlay-2d");
  if (roadsOn.arterial < 2000 || roadsOn.local < 5000 || roadsOn.arterial < roadsOff.arterial * 5) fail(`road overlay: ${JSON.stringify(roadsOn)} (off ${JSON.stringify(roadsOff)})`);
  else ok(`road overlay colours roads by class (${roadsOn.arterial} arterial px, ${roadsOn.local} local px)`);
  await page.selectOption("#png-scale", "1");
  const [roadDl] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), page.click("#export-png")]);
  const roadPath = new URL(`./out/road-overlay-${roadDl.suggestedFilename()}`, import.meta.url).pathname;
  await roadDl.saveAs(roadPath);
  const inPng = await roadPx(`data:image/png;base64,${readFileSync(roadPath).toString("base64")}`);
  if (inPng.arterial < 2000 || inPng.legendHighway < 40) fail(`road overlay missing from PNG: ${JSON.stringify(inPng)}`);
  else ok(`PNG export includes the road overlay and its legend (${inPng.arterial} arterial px, ${inPng.legendHighway} legend px)`);
  await page.click("#view-3d");
  await page.waitForTimeout(1200);
  const on3d = await roadPx();
  await shot("road-overlay-3d");
  if (on3d.arterial < 1000 || on3d.local < 2000) fail(`3D road overlay hidden: ${JSON.stringify(on3d)}`); else ok(`road overlay shows in 3D (${on3d.arterial} arterial px)`);
  await page.click("#view-2d");
  await page.selectOption("#overlay", "none");
  await page.waitForTimeout(800);
  if (!(await page.locator("#legend").isHidden())) fail("legend stays after the overlay is turned off"); else ok("turning the overlay off hides the legend");

  // Bus routes overlay: one legend entry per route, and route 1's colour on the map.
  const busCount = await page.evaluate(() => window.__map.city.buses.routes.length);
  await page.selectOption("#overlay", "buses");
  await page.waitForTimeout(1000);
  const busItems = await page.$$eval("#legend:not([hidden]) .cats li", (lis) => lis.length);
  const busPx = await page.evaluate(({ nearSrc }) => {
    const near = new Function(`return ${nearSrc}`)();
    const c = document.querySelector("#map canvas:not(.label-layer)");
    const copy = Object.assign(document.createElement("canvas"), { width: c.width, height: c.height });
    copy.getContext("2d").drawImage(c, 0, 0);
    const d = copy.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (near(d, i, [0xd7, 0x26, 0x3d])) n++;
    return n;
  }, { nearSrc: near.toString() });
  await shot("bus-overlay-2d");
  if (busCount < 2 || busItems !== busCount || busPx < 300) fail(`bus overlay: ${busCount} routes, ${busItems} legend entries, ${busPx} route-1 px`);
  else ok(`bus overlay draws ${busCount} routes with a legend entry each (${busPx} route-1 px)`);
  await page.selectOption("#overlay", "none");
  await page.waitForTimeout(500);

  // Click to inspect: a house and a street in 2D, Escape and empty ground close the panel.
  await page.click("#view-2d");
  const inspectBox = await page.locator("#map").boundingBox();
  const clickCentre = () => page.mouse.click(inspectBox.x + inspectBox.width / 2, inspectBox.y + inspectBox.height / 2);
  const lookAt = (p, mpp) => page.evaluate(([p, mpp]) => window.__map.setView({ ...window.__map.view, cx: p.x, cy: p.y, mpp }), [p, mpp]);
  const panel = () => page.evaluate(() => { const el = document.querySelector("#inspect"); return { open: !!el && !el.hidden, title: el?.querySelector(".title")?.textContent ?? "", kind: el?.dataset.kind ?? "" }; });
  const spots = await page.evaluate(() => {
    const c = window.__map.city;
    const mid = (r) => ({ x: r.reduce((s, p) => s + p[0], 0) / r.length, y: r.reduce((s, p) => s + p[1], 0) / r.length });
    const house = c.buildings.find((b) => b.kind === "house" && b.residents > 1);
    const street = c.names.streets.find((s) => s.cls === "arterial" && s.path.length > 3);
    const used = new Set(c.buildings.map((b) => b.parcel));
    const field = c.parcels.find((p, i) => p.zone === 9 && !used.has(i) && p.areaM2 > 20000) ?? c.parcels.filter((p, i) => !used.has(i) && p.zone !== 8).sort((p, q) => q.areaM2 - p.areaM2)[0];
    const a = street.path[1], b = street.path[2];
    return { house: mid(house.outer), street: { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, name: street.name }, field: mid(field.outer) };
  });
  await lookAt(spots.house, 0.3);
  await clickCentre();
  let pi = await panel();
  if (!pi.open || pi.title !== "House") fail(`clicking a house shows ${JSON.stringify(pi)}`); else ok("clicking a house opens its details");
  await page.keyboard.press("Escape");
  if ((await panel()).open) fail("Escape did not close the details"); else ok("Escape closes the details");
  await lookAt(spots.street, 0.5);
  await clickCentre();
  pi = await panel();
  if (!pi.open || pi.title !== spots.street.name) fail(`clicking ${spots.street.name} shows ${JSON.stringify(pi)}`); else ok(`clicking a street shows ${pi.title}`);
  await lookAt(spots.field, 1);
  await clickCentre();
  if ((await panel()).open) fail("clicking empty ground left the details open"); else ok("clicking empty ground closes the details");
  // A tap on a touch screen in 3D picks the building under the finger, not the ground behind it.
  const touch = await browser.newPage({ viewport: { width: 900, height: 700 }, hasTouch: true });
  touch.on("pageerror", (e) => errors.push(e.message));
  await touch.goto("http://localhost:4180/?seed=1");
  await touch.click("#generate");
  await touch.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? ""), null, { timeout: 120_000 });
  await touch.click("#view-3d");
  const roof = await touch.evaluate(() => {
    const m = window.__map, c = m.city;
    const b = c.buildings.filter((q) => q.kind === "apartment" || q.kind === "office").sort((p, q) => q.heightM - p.heightM)[0];
    const x = b.outer.reduce((s, p) => s + p[0], 0) / b.outer.length, y = b.outer.reduce((s, p) => s + p[1], 0) / b.outer.length;
    m.setView({ ...m.view, cx: x, cy: y, mpp: 0.6 });
    m.renderer.render(m.scene, m.camera);
    const V = m.camera.position.constructor;
    // (The building stands on the ground's height there.)
    const v = new V(x, y, m.heightAt(x, y) + b.heightM * 0.9).project(m.camera);
    const r = m.renderer.domElement.getBoundingClientRect();
    return { px: r.left + ((v.x + 1) / 2) * r.width, py: r.top + ((1 - v.y) / 2) * r.height, kind: b.kind };
  });
  await touch.touchscreen.tap(roof.px, roof.py);
  const tp = await touch.evaluate(() => { const el = document.querySelector("#inspect"); return { open: !!el && !el.hidden, kind: el?.dataset.kind ?? "", title: el?.querySelector(".title")?.textContent ?? "" }; });
  if (!tp.open || tp.kind !== "building") fail(`tapping a roof in 3D shows ${JSON.stringify(tp)}`); else ok(`tapping a roof in 3D opens its details (${tp.title})`);
  await touch.close();

  // Landmark checklist: greyed out below the threshold; unchecked landmarks are left out and kept in share links.
  await page.evaluate(() => { document.querySelector("#landmarks").open = true; });
  const pop = await page.evaluate(() => Number(document.querySelector("#param-population").value));
  const airportGrey = await page.evaluate(() => document.querySelector("#landmark-airport").closest(".item").classList.contains("unavailable"));
  if (airportGrey !== pop < 35_000) fail(`airport greyed ${airportGrey} for ${pop} people`); else ok(`checklist greys out the airport for ${pop.toLocaleString("en-US")} people: ${airportGrey}`);
  const lmBefore = await page.evaluate(() => ({ cemeteries: window.__map.city.landmarks.filter((l) => l.kind === "cemetery").length, churches: window.__map.city.buildings.filter((b) => b.kind === "church").length }));
  await page.uncheck("#landmark-cemeteries");
  await page.uncheck("#landmark-churches");
  await page.click("#generate");
  await page.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? "") && !document.querySelector("#generate").disabled, null, { timeout: 120_000 });
  const lmAfter = await page.evaluate(() => ({ cemeteries: window.__map.city.landmarks.filter((l) => l.kind === "cemetery").length, churches: window.__map.city.buildings.filter((b) => b.kind === "church").length }));
  if (lmBefore.cemeteries + lmBefore.churches === 0 || lmAfter.cemeteries + lmAfter.churches !== 0) fail(`unchecking cemeteries and churches: before ${JSON.stringify(lmBefore)}, after ${JSON.stringify(lmAfter)}`);
  else ok(`unchecked landmarks are left out (${lmBefore.cemeteries} cemeteries and ${lmBefore.churches} churches before, none after)`);
  await page.click("#landmarks .bulk button");

  // European style: own sliders and overlay, gone again with the other styles.
  const styleShown = () => page.evaluate(() => ({
    sliders: document.querySelector("#sec-euro").checkVisibility(), overlay: !document.querySelector("#overlay option[value=euro]").hidden, euro: !!window.__map.city.params.euro,
  }));
  const regenerate = async () => {
    await page.click("#generate");
    await page.waitForFunction(() => /Generated/.test(document.querySelector("#progress-label")?.textContent ?? "") && !document.querySelector("#generate").disabled, null, { timeout: 120_000 });
  };
  const styleSelect = await page.evaluate(() => "#" + [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "euro-city")).id);
  const plain = await styleShown();
  await page.selectOption(styleSelect, "euro-city");
  await regenerate();
  const european = await styleShown();

  // Every slider has an info button whose pop-up explains it, by mouse and by keyboard.
  const tipShown = () => page.evaluate(() => {
    const t = document.querySelector("#info-tip"), r = t?.getBoundingClientRect();
    return t && !t.hidden ? { text: t.textContent, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight } : null;
  });
  await page.evaluate(() => document.querySelectorAll("#params details").forEach((d) => { d.open = true; }));
  // Only the settings scroll, never the page: with every section open there is nothing below the window.
  const below = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  if (below > 0) fail(`the page scrolls ${below} px past the map`); else ok("the page itself does not scroll");
  const sliderIds = await page.evaluate(() => [...document.querySelectorAll("#params input[type=range]")].filter((i) => i.checkVisibility()).map((i) => i.id));
  const tips = new Set(), badTips = [];
  for (const id of sliderIds) {
    const icon = page.locator(`.field:has(#${id}) .info`);
    await icon.scrollIntoViewIfNeeded();
    await icon.hover();
    const t = await tipShown();
    if (!t?.inside || t.text.length < 40) badTips.push({ id, t }); else tips.add(t.text);
  }
  await page.locator("#param-population").focus();
  await page.keyboard.press("Shift+Tab");
  const byKey = await tipShown();
  await page.keyboard.press("Escape");
  const afterEsc = await tipShown();
  if (badTips.length || tips.size !== sliderIds.length || sliderIds.length < 20 || !byKey || afterEsc) fail(`slider info: ${JSON.stringify({ sliders: sliderIds.length, tips: tips.size, badTips, byKey, afterEsc })}`);
  else ok(`all ${sliderIds.length} sliders explain themselves on hover and on keyboard focus`);

  await page.selectOption("#overlay", "euro");
  const euroLegend = await page.evaluate(() => document.querySelector("#legend").textContent);
  await page.selectOption("#overlay", "none");
  // The Mediterranean style adds sliders of its own to the European ones.
  const own = () => page.evaluate(() => ({ med: document.querySelector("#sec-med").checkVisibility(), euro: document.querySelector("#sec-euro").checkVisibility(), notes: [...document.querySelectorAll("#sec-med input[type=range]")].length }));
  const without = await own();
  await page.selectOption(styleSelect, "mediterranean");
  await page.selectOption("#param-water", "coast");
  await regenerate();
  const withMed = await own(), south = await page.evaluate(() => { const c = window.__map.city; return { groves: c.fields.filter((f) => f.crop === "olive").length, terraces: c.buildings.filter((b) => b.roof === "terrace").length, hotels: c.buildings.filter((b) => b.kind === "hotel" && b.name).length, umbrellas: c.seafront.sunbeds.length }; });
  if (without.med || !withMed.med || !withMed.euro || withMed.notes !== 8 || !south.groves || !south.terraces || !south.hotels || !south.umbrellas) fail(`Mediterranean style: ${JSON.stringify({ without, withMed, south })}`);
  else ok(`Mediterranean style brings its 8 sliders, ${south.groves} olive groves and ${south.terraces} roof terraces, ${south.hotels} hotels and ${south.umbrellas} beach umbrellas`);
  await page.selectOption(styleSelect, "north-american");
  await regenerate();
  const again = await styleShown();
  if (plain.sliders || plain.overlay || plain.euro || !european.sliders || !european.overlay || !european.euro || again.sliders || again.overlay || again.euro) fail(`European style: ${JSON.stringify({ plain, european, again })}`);
  else ok("European style brings its own sliders and overlay, and takes them away again");
  if (!/bike lanes/i.test(euroLegend)) fail(`European overlay legend: ${euroLegend}`); else ok("European overlay lists its bike lanes");

  if (errors.length) fail(`page errors: ${errors.join(" | ")}`); else ok("no page errors");
} catch (e) {
  fail(e.stack ?? String(e));
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
