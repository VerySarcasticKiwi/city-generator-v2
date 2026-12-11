/**
 * A city's fingerprint: a hash of everything the generator produced, down to the last bit of
 * every number. Two engines that grow the same city from the same settings give the same
 * fingerprint, so a share link shows the same town in every browser.
 */

import type { City } from "./types";

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);

/** 64-bit FNV-1a, kept as two 32-bit halves so it stays exact in plain JavaScript. */
class Fnv {
  private hi = 0xcbf29ce4;
  private lo = 0x84222325;

  word(w: number): void {
    for (let i = 0; i < 4; i++) this.byte((w >>> (i * 8)) & 0xff);
  }

  byte(b: number): void {
    this.lo ^= b;
    // Multiply by the FNV prime 0x100000001b3 = 2^40 + 0x1b3.
    const lo = this.lo, hi = this.hi;
    const loMul = lo * 0x1b3;
    const newLo = loMul >>> 0;
    const carry = Math.floor(loMul / 4294967296);
    this.hi = (Math.imul(hi, 0x1b3) + carry + (lo << 8)) >>> 0;
    this.lo = newLo;
  }

  num(x: number): void {
    f64[0] = x;
    this.word(u32[0]);
    this.word(u32[1]);
  }

  str(s: string): void {
    this.word(s.length);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      this.byte(c & 0xff);
      this.byte(c >>> 8);
    }
  }

  hex(): string {
    return this.hi.toString(16).padStart(8, "0") + this.lo.toString(16).padStart(8, "0");
  }
}

function walk(h: Fnv, v: unknown): void {
  if (v === null || v === undefined) {
    h.byte(v === null ? 1 : 2);
  } else if (typeof v === "number") {
    h.byte(3);
    h.num(v);
  } else if (typeof v === "boolean") {
    h.byte(v ? 4 : 5);
  } else if (typeof v === "string") {
    h.byte(6);
    h.str(v);
  } else if (ArrayBuffer.isView(v)) {
    h.byte(7);
    const arr = v as unknown as ArrayLike<number>;
    h.word(arr.length);
    for (let i = 0; i < arr.length; i++) h.num(arr[i]);
  } else if (Array.isArray(v)) {
    h.byte(8);
    h.word(v.length);
    for (const x of v) walk(h, x);
  } else if (v instanceof Map) {
    h.byte(9);
    h.word(v.size);
    for (const [k, x] of v) {
      walk(h, k);
      walk(h, x);
    }
  } else if (typeof v === "object") {
    h.byte(10);
    // Keys in sorted order: the hash then does not depend on the order fields were assigned.
    const keys = Object.keys(v as object).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort();
    h.word(keys.length);
    for (const k of keys) {
      h.str(k);
      walk(h, (v as Record<string, unknown>)[k]);
    }
  }
}

/** Hash of one value (any plain data, typed arrays included). */
export function hashValue(v: unknown): string {
  const h = new Fnv();
  walk(h, v);
  return h.hex();
}

export interface CityFingerprint {
  /** Hash of the whole city. */
  all: string;
  /** Hash of each top-level part, to show where two cities first differ. */
  parts: Record<string, string>;
}

export function cityFingerprint(city: City): CityFingerprint {
  const parts: Record<string, string> = {};
  for (const k of Object.keys(city).sort()) parts[k] = hashValue((city as unknown as Record<string, unknown>)[k]);
  return { all: hashValue(parts), parts };
}
