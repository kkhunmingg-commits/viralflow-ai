import { describe, expect, it } from "vitest";
import { clipsToPost, handOutWaiting } from "./rotation-plan";

describe("28 Dec: a hold with its reason works at any stage", () => {
  const now = new Date("2026-12-28T01:20:00Z");
  it("is not kept waiting when it has no readyAt", () => {
    expect(handOutWaiting({ handOutWaitMin: 15 }, { hold: true, holdWhy: "รูปทรงไม่ตรง" }, now)).toBe(false);
    expect(handOutWaiting({ handOutWaitMin: 15 }, { hold: true }, now)).toBe(true); // a plain pause still pauses
    expect(handOutWaiting({ handOutWaitMin: 15 }, {}, now)).toBe(true);
  });
  it("is passed on even while the clip is still being made, without holding the later clips back", () => {
    const plan = { id: "p" } as Parameters<typeof clipsToPost>[0];
    const clip = (id: string, status: string, round: number, extra = {}) => ({ id, status, rotation: { plan: "p", round, slot: 0, ...extra } }) as unknown as Parameters<typeof clipsToPost>[1][number];
    const out = clipsToPost(plan, [clip("a", "PRODUCING", 1, { hold: true, holdWhy: "x" }), clip("b", "REVIEW", 2)]);
    expect(out.map(c => c.id)).toEqual(["a", "b"]);
  });
});
