import { describe, expect, it } from "vitest";
import { DEFAULT_EURO, DEFAULT_PARAMS, LANDMARK_IDS, normalizeParams, type LandmarkId } from "../src/params";
import { decodeShare, encodeShare } from "../src/share";
import { generateCity } from "../src/gen/pipeline";
import { LANDMARKS, landmarkFits } from "../src/landmarkList";
import { cityFingerprint } from "../src/gen/fingerprint";

describe("landmark checklist", () => {
  it("lists every landmark once, and keeps only known ids in checklist order", () => {
    expect(LANDMARKS.map((e) => e.id)).toEqual([...LANDMARK_IDS]);
    const p = normalizeParams({ skip: ["golf", "nonsense", "airport", "golf"] as LandmarkId[] });
    expect(p.skip).toEqual(["airport", "golf"]);
    expect(normalizeParams({}).skip).toEqual([]);
  });

  it("greys out what the town is too small for or has no water for", () => {
    const at = (population: number, water = DEFAULT_PARAMS.water) => (id: LandmarkId) => landmarkFits({ population, water }, LANDMARKS.find((e) => e.id === id)!);
    expect(at(30_000)("airport")).toEqual({ ok: false, why: "35k+ people" });
    expect(at(35_000)("airport").ok).toBe(true);
    expect(at(1_000)("cemeteries").why).toBe("1,500+ people");
    expect(at(50_000, "lake")("port")).toEqual({ ok: false, why: "needs coast" });
    expect(at(50_000, "coast")("port").ok).toBe(true);
    const port = LANDMARKS.find((e) => e.id === "port")!, civic = LANDMARKS.find((e) => e.id === "civic")!;
    expect(landmarkFits({ population: 50_000, water: "lake", euro: DEFAULT_EURO }, port).ok).toBe(true);
    expect(landmarkFits({ population: 50_000, water: "lake", euro: DEFAULT_EURO }, civic).ok).toBe(false);
    expect(at(1_000)("schools").ok).toBe(true);
  });

  it("keeps the choices in share links, and adds nothing when everything is in", () => {
    expect(encodeShare(DEFAULT_PARAMS)).not.toMatch(/(^|&)no=/);
    const p = normalizeParams({ ...DEFAULT_PARAMS, skip: ["golf", "airport", "playgrounds"] });
    const q = encodeShare(p);
    expect(q).toMatch(/no=airport%2Cgolf%2Cplaygrounds/);
    expect(decodeShare(q)!.params.skip).toEqual(["airport", "golf", "playgrounds"]);
    expect(decodeShare("seed=1&no=bogus,golf")!.params.skip).toEqual(["golf"]);
  });

  const all = generateCity(DEFAULT_PARAMS);
  const none = generateCity({ ...DEFAULT_PARAMS, skip: [...LANDMARK_IDS] });

  it("builds every landmark the default town is big enough for when all are checked", () => {
    expect(all.transport.airport).not.toBeNull();
    expect(all.campus).not.toBeNull();
    expect(all.golf).not.toBeNull();
    const kinds = new Set((all.landmarks ?? []).map((l) => l.kind));
    for (const k of ["elementary", "high", "hospital", "fire", "watertower", "cemetery", "theatre"]) expect(kinds.has(k as never), k).toBe(true);
    expect(all.parks.playgrounds!.length).toBeGreaterThan(0);
    expect(all.parks.ponds.length).toBeGreaterThan(0);
    expect(all.parks.beds!.length).toBeGreaterThan(0);
  });

  it("leaves out every unchecked landmark", () => {
    expect(none.transport.airport).toBeNull();
    expect(none.transport.port).toBeNull();
    expect(none.campus).toBeNull();
    expect(none.golf).toBeNull();
    expect(none.landmarks ?? []).toEqual([]);
    const kinds = new Set(none.buildings.map((b) => b.kind));
    for (const k of ["church", "garage", "mall", "stadium", "arena", "theatre", "plant", "school", "hospital", "fire", "watertower", "chapel", "clubhouse", "college", "terminal"]) expect(kinds.has(k as never), k).toBe(false);
    expect(none.buildings.some((b) => b.roof === "sawtooth")).toBe(false);
    expect(none.parks.playgrounds).toEqual([]);
    expect(none.parks.ponds).toEqual([]);
    expect(none.parks.beds).toEqual([]);
    // The houses fill the town instead.
    expect(none.buildings.length).toBeGreaterThan(all.buildings.length * 0.9);
  });

  it("leaves the streets and buildings alone when only park features are unchecked", () => {
    const noPlay = generateCity({ ...DEFAULT_PARAMS, skip: ["playgrounds", "flowerBeds"] });
    const a = cityFingerprint(all).parts, b = cityFingerprint(noPlay).parts;
    for (const k of Object.keys(a)) if (!["params", "parks", "trees"].includes(k)) expect(b[k], k).toBe(a[k]);
    expect(noPlay.parks.playgrounds).toEqual([]);
    expect(noPlay.parks.ponds.length).toBe(all.parks.ponds.length);
  });
});
