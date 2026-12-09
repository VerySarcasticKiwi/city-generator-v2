// End-to-end smoke test: builds nothing itself (run `npm run e2e`, which builds first), serves
// dist/ with Vite's preview server, and drives the app in headless Chromium:
// generate a city, switch to 2.5D and back, turn and tilt, and check nothing regenerates and no
// errors are logged. Screenshots go to e2e/out/.
import { preview } from "vite";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";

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
  const before = await label();
  const a = await shot("2d");

  await page.click("#view-3d");
  await page.waitForTimeout(800);
  const b = await shot("3d");
  let v = await view();
  if (v.tilt !== 45) fail(`2.5D tilt is ${v.tilt}, expected 45`); else ok("2.5D view tilts to 45°");
  if (Buffer.compare(a, b) === 0) fail("2.5D view looks identical to 2D"); else ok("2.5D view renders differently");
  if ((await label()) !== before) fail("switching view regenerated the city"); else ok("switching view did not regenerate");

  const bearing0 = v.bearing;
  await page.click("#rot-right");
  v = await view();
  if (Math.abs(((v.bearing - bearing0 + 360) % 360) - 30) > 1e-6) fail(`turn button moved bearing by ${v.bearing - bearing0}`); else ok("turn button turns 30°");
  await page.click("#tilt-less");
  v = await view();
  if (v.tilt !== 35) fail(`tilt button gave ${v.tilt}`); else ok("tilt button tilts 10°");

  const box = await page.locator("#map canvas").boundingBox();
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
  if (c0.cx === c1.cx && c0.cy === c1.cy) fail("drag did not pan"); else ok("drag pans in 2.5D");

  await page.click("#view-2d");
  v = await view();
  if (v.tilt !== 0 || v.bearing !== 0) fail(`2D view not reset (tilt ${v.tilt}, bearing ${v.bearing})`); else ok("2D view looks straight down, north up");
  if ((await label()) !== before) fail("switching back regenerated the city"); else ok("switching back did not regenerate");

  if (errors.length) fail(`page errors: ${errors.join(" | ")}`); else ok("no page errors");
} catch (e) {
  fail(e.stack ?? String(e));
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
