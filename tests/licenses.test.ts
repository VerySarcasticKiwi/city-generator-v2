import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").trim();

test("the published licences match the installed libraries", () => {
  const published = read("public/licenses.txt");
  for (const lib of Object.keys(JSON.parse(read("package.json")).dependencies)) {
    expect(published.includes(read(`node_modules/${lib}/LICENSE`)), lib).toBe(true);
  }
});
