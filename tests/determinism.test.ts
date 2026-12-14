import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { M } from "../src/gen/dmath";
import { cityFingerprint, hashValue } from "../src/gen/fingerprint";
import { generateCity } from "../src/gen/pipeline";
import { DEFAULT_PARAMS } from "../src/params";

/** A small seeded sequence so the samples are the same on every run. */
function samples(n: number, seed = 12345): number[] {
  const out: number[] = [];
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    out.push(s / 4294967296);
  }
  return out;
}

describe("deterministic maths", () => {
  const u = samples(40_000);

  it("sin, cos and tan agree with Math to within 2 ulp-ish", () => {
    for (const r of u) {
      for (const x of [(r - 0.5) * 20_000, (r - 0.5) * 8, (r - 0.5) * 1e-3]) {
        expect(Math.abs(M.sin(x) - Math.sin(x))).toBeLessThan(2.3e-16);
        expect(Math.abs(M.cos(x) - Math.cos(x))).toBeLessThan(2.3e-16);
      }
      const t = (r - 0.5) * 3;
      expect(Math.abs(M.tan(t) - Math.tan(t)) / Math.max(1, Math.abs(Math.tan(t)))).toBeLessThan(1e-15);
    }
  });

  it("atan2 agrees with Math in every quadrant", () => {
    for (let i = 0; i + 1 < u.length; i += 2) {
      const y = (u[i] - 0.5) * 9000, x = (u[i + 1] - 0.5) * 9000;
      expect(Math.abs(M.atan2(y, x) - Math.atan2(y, x))).toBeLessThan(5e-16);
    }
    expect(M.atan2(0, -1)).toBe(Math.PI);
    expect(M.atan2(-0, -1)).toBe(-Math.PI);
    expect(Object.is(M.atan2(-0, 1), -0)).toBe(true);
    expect(M.atan2(1, 0)).toBe(Math.PI / 2);
    expect(M.atan2(-1, 0)).toBe(-Math.PI / 2);
    expect(M.atan2(1, 1)).toBe(Math.PI / 4);
  });

  it("exp, log and pow agree with Math to within a few ulp", () => {
    for (const r of u) {
      const e = (r - 0.5) * 80, p = r * 1e5 + 1e-9;
      expect(Math.abs(M.exp(e) / Math.exp(e) - 1)).toBeLessThan(5e-16);
      expect(Math.abs(M.log(p) - Math.log(p)) / Math.max(1, Math.abs(Math.log(p)))).toBeLessThan(5e-16);
      expect(Math.abs(M.pow(p, 1.5) / Math.pow(p, 1.5) - 1)).toBeLessThan(1e-14);
    }
    expect(M.exp(0)).toBe(1);
    expect(M.log(1)).toBe(0);
    expect(M.pow(2, 10)).toBe(1024);
    expect(M.pow(0.5, 12)).toBe(2 ** -12);
    expect(M.pow(3, -2)).toBe(1 / 9);
    expect(M.hypot(3, 4)).toBe(5);
  });

  it("the generator uses no engine-dependent Math functions", () => {
    // Only + − × ÷ and sqrt (and the integer helpers) give the same bits in every engine.
    const banned = /\bMath\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|cbrt|hypot|random)\s*\(/;
    // `x ** n` is pow too; only squaring (one correctly rounded multiply) is the same everywhere.
    const power = /[\w)\]]\s*\*\*\s*(?!\s|2\b)/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts") && !p.endsWith("dmath.ts")) {
          readFileSync(p, "utf8").split("\n").forEach((line, i) => {
            if (banned.test(line) || power.test(line.replace(/\/\/.*$/, ""))) offenders.push(`${p}:${i + 1}: ${line.trim()}`);
          });
        }
      }
    };
    walk(join(__dirname, "../src/gen"));
    expect(offenders).toEqual([]);
  });
});

describe("city fingerprint", () => {
  it("hashes every bit of a number and is order-independent for object keys", () => {
    expect(hashValue({ a: 1, b: [2, 3] })).toBe(hashValue({ b: [2, 3], a: 1 }));
    expect(hashValue(0.1 + 0.2)).not.toBe(hashValue(0.3));
    expect(hashValue(new Float32Array([1, 2]))).not.toBe(hashValue(new Float32Array([1, 2.0000002])));
    expect(hashValue([1, 2])).not.toBe(hashValue([2, 1]));
  });

  it("the same settings always give the same city", () => {
    const params = { ...DEFAULT_PARAMS, population: 20_000, areaKm2: 12 };
    const a = cityFingerprint(generateCity(params));
    const b = cityFingerprint(generateCity(params));
    expect(a).toEqual(b);
    expect(a.all).toMatch(/^[0-9a-f]{16}$/);
    const c = cityFingerprint(generateCity({ ...params, seed: 2 }));
    expect(c.all).not.toBe(a.all);
  });
});
