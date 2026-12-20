import { describe, expect, it } from "vitest";
import { clipsToPost, handle, nextRoundTime, planFinished, roundDue, socialsFor, validPlanInput, type RotationClip, type RotationPlan } from "./rotation-plan";

const plan = (over: Partial<RotationPlan> = {}): RotationPlan => ({ id: "p", accounts: ["a1", "a2", "a3"], rounds: 10, gapHours: 1, lengthSeconds: 8, shotSeconds: 8,
  device: "PC", socials: ["FACEBOOK", "YOUTUBE"], socialsEveryClip: false, startedAt: "2026-12-20T00:00:00.000Z", roundsStarted: 0, nextRoundAt: "2026-12-20T00:00:00.000Z", ...over });
const clip = (round: number, slot: number, status: string, mark: Partial<RotationClip["rotation"]> = {}): RotationClip =>
  ({ id: `${round}-${slot}`, status, tiktok_account_id: `a${slot + 1}`, title: "x", published_at: null, error: null, rotation: { plan: "p", round, slot, ...mark } });

describe("multi-account auto-post", () => {
  it("checks the owner's choices", () => {
    expect(validPlanInput({ accounts: ["a"], rounds: 10, gapHours: 1 })).toBeNull();
    expect(validPlanInput({ accounts: [], rounds: 1, gapHours: 1 })).toBe("ACCOUNTS");
    expect(validPlanInput({ accounts: ["a"], rounds: 1000, gapHours: 1 })).toBe("ROUNDS");
    expect(validPlanInput({ accounts: ["a"], rounds: 1, gapHours: 0.1 })).toBe("GAP");
  });

  it("posts account 1, then 2, then 3: a clip still being made holds the ones after it", () => {
    expect(clipsToPost(plan(), [clip(0, 1, "REVIEW"), clip(0, 0, "PRODUCING"), clip(0, 2, "REVIEW")])).toEqual([]);
    expect(clipsToPost(plan(), [clip(0, 1, "REVIEW"), clip(0, 0, "REVIEW"), clip(0, 2, "PRODUCING")]).map(c => c.id)).toEqual(["0-0", "0-1"]);
    // Account 1 already handed to the poster, or its clip failed: account 2 goes.
    expect(clipsToPost(plan(), [clip(0, 0, "APPROVED", { handedAt: "t" }), clip(0, 1, "REVIEW")]).map(c => c.id)).toEqual(["0-1"]);
    expect(clipsToPost(plan(), [clip(0, 0, "FAILED"), clip(0, 1, "REVIEW")]).map(c => c.id)).toEqual(["0-1"]);
    // Round 2 waits for round 1.
    expect(clipsToPost(plan(), [clip(1, 0, "REVIEW"), clip(0, 2, "ASSEMBLING")])).toEqual([]);
  });

  it("starts a round when due, never more than the rounds asked, and keeps the gap", () => {
    const now = new Date("2026-12-20T00:00:10.000Z");
    expect(roundDue(plan(), now)).toBe(true);
    expect(roundDue(plan({ roundsStarted: 10 }), now)).toBe(false);
    expect(roundDue(plan({ stoppedAt: "x" }), now)).toBe(false);
    expect(nextRoundTime(plan(), now)).toBe("2026-12-20T01:00:00.000Z");
    // The computer was off for 5 hours: the next round is not straight after this one.
    const late = new Date("2026-12-20T05:00:00.000Z");
    expect(Date.parse(nextRoundTime(plan(), late)) - late.getTime()).toBeGreaterThanOrEqual(30 * 60_000);
  });

  it("sends the socials once a round unless asked for every clip", () => {
    expect(socialsFor(plan(), { plan: "p", round: 0, slot: 0 })).toEqual(["FACEBOOK", "YOUTUBE"]);
    expect(socialsFor(plan(), { plan: "p", round: 0, slot: 1 })).toEqual([]);
    expect(socialsFor(plan({ socialsEveryClip: true }), { plan: "p", round: 0, slot: 2 })).toEqual(["FACEBOOK", "YOUTUBE"]);
  });

  it("finishes when every round started and nothing is left to post", () => {
    expect(planFinished(plan({ roundsStarted: 10 }), [clip(9, 0, "PUBLISHED")])).toBe(true);
    expect(planFinished(plan({ roundsStarted: 10 }), [clip(9, 0, "REVIEW")])).toBe(false);
    expect(planFinished(plan({ roundsStarted: 9 }), [])).toBe(false);
  });

  it("matches TikTok handles loosely", () => {
    expect(handle(" @Lunar.Shop ")).toBe("lunar.shop");
  });
});
