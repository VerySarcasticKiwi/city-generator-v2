/**
 * Deterministic maths for the generator.
 *
 * JavaScript only fixes the results of + − × ÷ and sqrt exactly. Math.sin, cos, tan, atan2,
 * exp, log, pow and hypot are "implementation-approximated": Chrome, Firefox, Safari and Node
 * (and different versions of each) may differ in the last bit. A generator that branches on
 * these values then grows a different city from the same seed in different browsers, so a
 * share link would not show the same town everywhere.
 *
 * These versions use only exactly rounded operations (the fdlibm / musl algorithms and
 * coefficients), so every engine computes the same bits. Accuracy is within about 1 ulp over
 * the ranges the generator uses.
 */

const buf = new DataView(new ArrayBuffer(8));
const hiWord = (x: number) => { buf.setFloat64(0, x); return buf.getInt32(0); };
const withHiWord = (x: number, hi: number) => { buf.setFloat64(0, x); buf.setInt32(0, hi); return buf.getFloat64(0); };
/** 2^k for an integer k in [-1022, 1023], exactly. */
const pow2 = (k: number) => { buf.setInt32(0, (k + 1023) << 20); buf.setInt32(4, 0); return buf.getFloat64(0); };
/** Rounds to the nearest integer (ties to even) using only addition: exact for |x| < 2^51. */
const TOINT = 6755399441055744; // 1.5 / DBL_EPSILON
const rint = (x: number) => (x + TOINT) - TOINT;

/* ---------------- sin, cos, tan ---------------- */

const S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04,
  S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10;
const C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05,
  C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11;

function kSin(x: number, y: number): number {
  const z = x * x, w = z * z;
  const r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
  const v = z * x;
  return x - ((z * (0.5 * y - v * r) - y) - v * S1);
}

function kCos(x: number, y: number): number {
  const z = x * x, w = z * z;
  const r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
  const hz = 0.5 * z, ww = 1 - hz;
  return ww + (((1 - ww) - hz) + (z * r - x * y));
}

const INVPIO2 = 6.36619772367581382433e-01, PIO2_1 = 1.57079632673412561417e+00, PIO2_1T = 6.07710050650619224932e-11;
const PIO2_2 = 6.07710050630396597660e-11, PIO2_2T = 2.02226624879595063154e-21;

/** x reduced by a multiple n of π/2: x − nπ/2 = y0 + y1, |y0| ≤ π/4. Returns n mod 4. */
function reduce(x: number, out: [number, number]): number {
  if (Math.abs(x) <= 0.7853981633974483) { out[0] = x; out[1] = 0; return 0; }
  const fn = rint(x * INVPIO2);
  let r = x - fn * PIO2_1, w = fn * PIO2_1T;
  let y0 = r - w;
  // A second step where the first cancelled many bits (x near a multiple of π/2).
  if (Math.abs(y0) < 1e-5 * Math.abs(x)) {
    const t = r;
    w = fn * PIO2_2;
    r = t - w;
    w = fn * PIO2_2T - ((t - r) - w);
    y0 = r - w;
  }
  out[0] = y0;
  out[1] = (r - y0) - w;
  return ((fn % 4) + 4) % 4;
}

const red: [number, number] = [0, 0];

export function sin(x: number): number {
  if (!isFinite(x)) return NaN;
  if (Math.abs(x) < 7.45e-9) return x;
  switch (reduce(x, red)) {
    case 0: return kSin(red[0], red[1]);
    case 1: return kCos(red[0], red[1]);
    case 2: return -kSin(red[0], red[1]);
    default: return -kCos(red[0], red[1]);
  }
}

export function cos(x: number): number {
  if (!isFinite(x)) return NaN;
  if (Math.abs(x) < 7.45e-9) return 1;
  switch (reduce(x, red)) {
    case 0: return kCos(red[0], red[1]);
    case 1: return -kSin(red[0], red[1]);
    case 2: return -kCos(red[0], red[1]);
    default: return kSin(red[0], red[1]);
  }
}

export function tan(x: number): number {
  return sin(x) / cos(x);
}

/* ---------------- atan, atan2 ---------------- */

const ATANHI = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00];
const ATANLO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const AT = [3.33333333333329318027e-01, -1.99999999998764832476e-01, 1.42857142725034663711e-01, -1.11111104054623557880e-01,
  9.09088713343650656196e-02, -7.69187620504482999495e-02, 6.66107313738753120669e-02, -5.83357013379057348645e-02,
  4.97687799461593236017e-02, -3.65315727442169155270e-02, 1.62858201153657823623e-02];

export function atan(x: number): number {
  if (x !== x) return NaN;
  const neg = x < 0;
  let ax = Math.abs(x), id: number;
  if (ax >= 7.378697629483821e19) return neg ? -(ATANHI[3] + ATANLO[3]) : ATANHI[3] + ATANLO[3];
  if (ax < 0.4375) {
    if (ax < 7.450580596923828e-9) return x;
    id = -1;
  } else if (ax < 1.1875) {
    if (ax < 0.6875) { id = 0; ax = (2 * ax - 1) / (2 + ax); } else { id = 1; ax = (ax - 1) / (ax + 1); }
  } else if (ax < 2.4375) { id = 2; ax = (ax - 1.5) / (1 + 1.5 * ax); } else { id = 3; ax = -1 / ax; }
  const z = ax * ax, w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  if (id < 0) { const r = ax - ax * (s1 + s2); return neg ? -r : r; }
  const r = ATANHI[id] - ((ax * (s1 + s2) - ATANLO[id]) - ax);
  return neg ? -r : r;
}

const PI = 3.1415926535897931160e+00, PI_LO = 1.2246467991473531772e-16;

export function atan2(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  const negY = y < 0 || Object.is(y, -0);
  if (y === 0) {
    if (x > 0 || Object.is(x, 0)) return y;
    return negY ? -PI : PI;
  }
  if (x === 0) return negY ? -PI / 2 : PI / 2;
  if (!isFinite(x) || !isFinite(y)) return Math.atan2(y, x) === Math.atan2(y, x) ? exactInf(y, x) : NaN;
  const z = atan(Math.abs(y / x));
  if (x > 0) return negY ? -z : z;
  return negY ? (z - PI_LO) - PI : PI - (z - PI_LO);
}

/** atan2 with an infinite argument: these results are exact multiples of π/4. */
function exactInf(y: number, x: number): number {
  const sy = y < 0 ? -1 : 1;
  if (!isFinite(y) && !isFinite(x)) return sy * (x > 0 ? PI / 4 : (3 * PI) / 4);
  if (!isFinite(y)) return sy * (PI / 2);
  return x > 0 ? sy * 0 : sy * PI;
}

/* ---------------- exp, log, pow ---------------- */

const LN2HI = 6.93147180369123816490e-01, LN2LO = 1.90821492927058770002e-10, INVLN2 = 1.44269504088896338700e+00;
const P1 = 1.66666666666666019037e-01, P2 = -2.77777777770155933842e-03, P3 = 6.61375632143793436117e-05,
  P4 = -1.65339022054652515390e-06, P5 = 4.13813679705723846039e-08;

export function exp(x: number): number {
  if (x !== x) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019411) return 0;
  if (Math.abs(x) < 3.725290298461914e-9) return 1 + x;
  const k = rint(x * INVLN2);
  const hi = x - k * LN2HI, lo = k * LN2LO;
  const r = hi - lo;
  const xx = r * r;
  const c = r - xx * (P1 + xx * (P2 + xx * (P3 + xx * (P4 + xx * P5))));
  const y = 1 + (r * c / (2 - c) - lo + hi);
  // Scale by 2^k in two steps so neither factor leaves the normal range.
  if (k > 1023) return y * pow2(1023) * pow2(k - 1023);
  if (k < -1022) return y * pow2(-1022) * pow2(k + 1022);
  return y * pow2(k);
}

const LG1 = 6.666666666666735130e-01, LG2 = 3.999999999940941908e-01, LG3 = 2.857142874366239149e-01,
  LG4 = 2.222219843214978396e-01, LG5 = 1.818357216161805012e-01, LG6 = 1.531383769920937332e-01, LG7 = 1.479819860511658591e-01;

export function log(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  if (x === 1) return 0;
  let k = 0;
  if (x < 2.2250738585072014e-308) { k -= 54; x *= 18014398509481984; } // subnormal: scale by 2^54
  let hx = hiWord(x);
  hx += 0x3ff00000 - 0x3fe6a09e;
  k += (hx >> 20) - 0x3ff;
  hx = (hx & 0x000fffff) + 0x3fe6a09e;
  x = withHiWord(x, hx);
  const f = x - 1, hfsq = 0.5 * f * f, s = f / (2 + f), z = s * s, w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6)), t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  return s * (hfsq + R) + k * LN2LO - hfsq + f + k * LN2HI;
}

export function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (Number.isInteger(y) && Math.abs(y) <= 64) {
    // Square-and-multiply: exact operations in a fixed order.
    let base = y < 0 ? 1 / x : x, e = Math.abs(y), r = 1;
    while (e > 0) {
      if (e & 1) r *= base;
      base *= base;
      e >>= 1;
    }
    return r;
  }
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) return Number.isInteger(y) ? (Math.abs(y) % 2 === 1 ? -1 : 1) * exp(y * log(-x)) : NaN;
  return exp(y * log(x));
}

/* ---------------- hypot ---------------- */

/** Two or three sides (no rest parameter: this is the generator's most called function). */
export function hypot(a: number, b: number, c = 0): number {
  return Math.sqrt(a * a + b * b + c * c);
}

/** Drop-in replacement for the engine-dependent parts of Math. */
export const M = { sin, cos, tan, atan, atan2, exp, log, pow, hypot };
