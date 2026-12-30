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

describe("28 Dec: one product twice in a run", async () => {
  const { twinKeepRank } = await import("./rotation-plan");
  it("keeps the TikTok clip and holds the Shopee-only twin made in the same second", () => {
    const at = "2026-12-27T18:26:00Z";
    const tiktok = { id: "da88d112", created_at: at, handed: null, only: null };
    const shopee = { id: "2aa5737a", created_at: at, handed: null, only: { forJob: "x" } };
    expect(twinKeepRank(tiktok) < twinKeepRank(shopee)).toBe(true);
    // one already handed out stays, whatever its kind
    expect(twinKeepRank({ ...shopee, handed: at }) < twinKeepRank(tiktok)).toBe(true);
  });
  it("30 Dec only: 45 minutes to look at a clip; a hold with a reason is still dealt with at once; 15 again after midnight Bangkok", () => {
    const readyAt = "2026-12-30T08:00:00Z", at = (m: number, from = readyAt) => new Date(Date.parse(from) + m * 60_000);
    expect([handOutWaiting({}, { readyAt }, at(44)), handOutWaiting({}, { readyAt }, at(45)), handOutWaiting({}, { readyAt, hold: true, holdWhy: "ผิดรุ่น" }, at(1))]).toEqual([true, false, false]);
    const late = "2026-12-30T17:00:00Z";
    expect([handOutWaiting({}, { readyAt: late }, at(14, late)), handOutWaiting({}, { readyAt: late }, at(15, late))]).toEqual([true, false]);
  });
});
