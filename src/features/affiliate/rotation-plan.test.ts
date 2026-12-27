import { describe, expect, it } from "vitest";
import { clipsToPost, handle, nextRoundTime, phoneJobOrder, planFinished, roundDue, roundStep, slowSocialNext, slowSocialsFor, socialPlanFromMain, socialsFor, validPlanInput, type RotationClip, type RotationPlan, type SocialPlan, shortAccounts } from "./rotation-plan";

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
    // A clip made to replace a failed one does not hold round 2 while it is being made.
    expect(clipsToPost(plan(), [clip(0, 1, "PRODUCING", { replaces: 1 }), clip(1, 0, "REVIEW"), clip(1, 1, "REVIEW")]).map(c => c.id)).toEqual(["1-0", "1-1"]);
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

  it("sends Shopee once a round unless asked for every clip; never Facebook / Instagram / YouTube", () => {
    const p = plan({ socials: ["shopee:shop", "FACEBOOK"] });
    expect(socialsFor(p, { plan: "p", round: 0, slot: 0 })).toEqual(["shopee:shop"]);
    expect(socialsFor(p, { plan: "p", round: 0, slot: 1 })).toEqual([]);
    expect(socialsFor(plan({ socials: ["shopee:shop"], socialsEveryClip: true }), { plan: "p", round: 0, slot: 2 })).toEqual(["shopee:shop"]);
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

describe("showcase read before each round", () => {
  const at = "2026-12-20T01:00:00.000Z", p = (over: Partial<RotationPlan> = {}) => plan({ nextRoundAt: at, roundsStarted: 1, ...over });
  const t = (iso: string) => new Date(iso);
  it("waits until 10 minutes before the round, then asks Chrome to read", () => {
    expect(roundStep(p(), t("2026-12-20T00:40:00.000Z"), "2026-12-19T20:00:00.000Z")).toBe("WAIT");
    expect(roundStep(p(), t("2026-12-20T00:51:00.000Z"), "2026-12-19T20:00:00.000Z")).toBe("ASK_PULL");
  });
  it("starts once the read came back, or after 15 minutes without it", () => {
    const asked = p({ pullRound: 1, pullAskedAt: "2026-12-20T00:51:00.000Z" });
    expect(roundStep(asked, t("2026-12-20T01:00:30.000Z"), "2026-12-19T20:00:00.000Z")).toBe("WAIT");
    expect(roundStep(asked, t("2026-12-20T01:00:30.000Z"), "2026-12-20T00:55:00.000Z")).toBe("START");
    expect(roundStep(asked, t("2026-12-20T01:07:00.000Z"), "2026-12-19T20:00:00.000Z")).toBe("START");
  });
  it("needs no read when one is fresh", () => {
    expect(roundStep(p(), t("2026-12-20T01:00:30.000Z"), "2026-12-20T00:45:00.000Z")).toBe("START");
  });

  it("Shopee: every clip up to its daily cap, no hourly gap", () => {
    const capped = plan({ socials: ["shopee:shop", "YOUTUBE"], socialCaps: { SHOPEE: 2, YOUTUBE: 10 } });
    const mark = { plan: "p", round: 0, slot: 1 };
    const now = new Date("2026-12-21T05:00:00Z"); // 12:00 Bangkok
    expect(socialsFor(capped, mark, [], now)).toEqual(["shopee:shop"]);
    const sent = [{ at: "2026-12-21T04:58:00Z", socials: ["shopee:shop"] }];
    expect(socialsFor(capped, mark, sent, now)).toEqual(["shopee:shop"]); // 2 min ago is fine
    sent.push({ at: "2026-12-21T05:00:00Z", socials: ["shopee:shop"] });
    expect(socialsFor(capped, mark, sent, now)).toEqual([]); // 2 today
    expect(socialsFor(capped, mark, sent, new Date("2026-12-21T17:30:00Z"))).toEqual(["shopee:shop"]); // next Bangkok day
  });

  const slow = (over: Partial<SocialPlan> = {}): SocialPlan => ({ id: "s", device: "PHONE", targets: ["facebook:page", "youtube:ch"], gapHours: 3, dailyCap: 2, startedAt: "2026-12-21T00:00:00Z", ...over });
  it("Facebook / Instagram / YouTube: their own plan, one clip every few hours per place, under the daily cap", () => {
    const mark = { plan: "p", round: 0, slot: 0 };
    const now = new Date("2026-12-21T05:00:00Z");
    expect(slowSocialsFor(slow(), "PHONE", mark, [], now)).toEqual(["facebook:page", "youtube:ch"]);
    expect(slowSocialsFor(slow(), "PC", mark, [], now)).toEqual([]); // made for the other device
    expect(slowSocialsFor(slow({ stoppedAt: "x" }), "PHONE", mark, [], now)).toEqual([]);
    expect(slowSocialsFor(null, "PHONE", mark, [], now)).toEqual([]);
    expect(slowSocialsFor(slow(), "PHONE", { ...mark, replaces: 1 }, [], now)).toEqual([]);
    const sent = [{ at: "2026-12-21T04:00:00Z", socials: ["facebook:page", "shopee:shop"] }];
    expect(slowSocialsFor(slow(), "PHONE", mark, sent, now)).toEqual(["youtube:ch"]); // Facebook 1 h ago
    expect(slowSocialsFor(slow(), "PHONE", mark, sent, new Date("2026-12-21T06:55:00Z"))).toEqual(["facebook:page", "youtube:ch"]); // ~3 h
    sent.push({ at: "2026-12-21T07:00:00Z", socials: ["facebook:page"] });
    expect(slowSocialsFor(slow(), "PHONE", mark, sent, new Date("2026-12-21T11:00:00Z"))).toEqual(["youtube:ch"]); // Facebook 2 today
    const next = slowSocialNext(slow(), sent, new Date("2026-12-21T08:00:00Z"));
    expect(next.find(n => n.target === "facebook:page")).toMatchObject({ today: 2, full: true });
    expect(next.find(n => n.target === "youtube:ch")).toMatchObject({ today: 0, full: false });
  });

  it("a run from before the split moves its Facebook / Instagram / YouTube to the separate plan", () => {
    expect(socialPlanFromMain(plan({ device: "PHONE", socials: ["shopee:s", "facebook:p", "youtube:y"], socialCaps: { SHOPEE: 10, FACEBOOK: 5, YOUTUBE: 0 } })))
      .toEqual({ device: "PHONE", targets: ["facebook:p"], gapHours: 3, dailyCap: 5 });
    expect(socialPlanFromMain(plan({ socials: ["shopee:s"] }))).toBeNull();
  });

  it("the phone posts TikTok and Shopee first, then Facebook / Instagram / YouTube", () => {
    const jobs = [{ id: 1, platform: "tiktok" }, { id: 2, platform: "facebook" }, { id: 3, platform: "shopee" }, { id: 4, platform: "youtube" }, { id: 5, platform: "tiktok" }];
    expect(phoneJobOrder(jobs).map(j => j.id)).toEqual([1, 3, 5, 2, 4]);
  });
});

describe("shortAccounts (every account posts the same number)", () => {
  const now = new Date("2026-12-25T12:00:00Z"), old = "2026-12-25T10:00:00Z";
  const run = { id: "p", accounts: ["a", "b"], rounds: 2, roundsStarted: 2 } as unknown as RotationPlan;
  const clip = (id: string, account: string, extra: object = {}, status = "APPROVED") => ({ id, status, tiktok_account_id: account, final_clip_id: `f-${id}`, rotation: { plan: "p", round: 0, slot: 0, handedAt: old, ...extra } });
  const job = (id: string, status: string, updated_at = old) => ({ clip_id: `f-${id}`, status, updated_at });
  const clips = [clip("1", "a"), clip("2", "a"), clip("3", "b"), clip("4", "b")];
  it("28 Dec: a published clip whose only TikTok post was deleted does not count", () => {
    const jobs = [job("1", "POSTED"), job("2", "POSTED"), job("3", "POSTED"), { ...job("4", "POSTED"), deleted: "true" }];
    expect(shortAccounts(run, [...clips.slice(0, 3), clip("4", "b", {}, "PUBLISHED")], jobs, now).short).toEqual([{ accountId: "b", slot: 1, missing: 1, topups: 0 }]);
  });
  it("is done when both accounts posted every clip", () => {
    expect(shortAccounts(run, clips, ["1", "2", "3", "4"].map(id => job(id, "POSTED")), now)).toEqual({ waiting: false, short: [] });
  });
  it("finds the account whose post failed, but waits while a retry may still come", () => {
    const jobs = [job("1", "POSTED"), job("2", "POSTED"), job("3", "POSTED")];
    expect(shortAccounts(run, clips, [...jobs, job("4", "FAILED")], now).short).toEqual([{ accountId: "b", slot: 1, missing: 1, topups: 0 }]);
    expect(shortAccounts(run, clips, [...jobs, job("4", "FAILED", "2026-12-25T11:55:00Z")], now)).toEqual({ waiting: true, short: [] });
    expect(shortAccounts(run, clips, [...jobs, job("4", "FAILED"), job("4", "QUEUED")], now)).toEqual({ waiting: true, short: [] });
  });
  it("counts a clip that failed while being made as missing, and one still being made as waiting", () => {
    const jobs = [job("1", "POSTED"), job("2", "POSTED"), job("3", "POSTED")];
    expect(shortAccounts(run, [...clips.slice(0, 3), clip("4", "b", { handedAt: undefined }, "FAILED")], jobs, now).short).toHaveLength(1);
    expect(shortAccounts(run, [...clips.slice(0, 3), clip("4", "b", { handedAt: undefined, topup: true }, "PRODUCING")], jobs, now)).toEqual({ waiting: true, short: [] });
  });
});

describe("Shopee-only make-up clips (27 Dec)", () => {
  const now = new Date("2026-12-25T12:00:00Z"), old = "2026-12-25T10:00:00Z";
  const run = { id: "p", accounts: ["a"], rounds: 1, roundsStarted: 1 } as unknown as RotationPlan;
  it("never counts as the account's TikTok post", () => {
    const clips = [{ id: "1", status: "APPROVED", tiktok_account_id: "a", final_clip_id: "f-1", rotation: { plan: "p", round: 0, slot: 0, handedAt: old } },
      { id: "2", status: "APPROVED", tiktok_account_id: "a", final_clip_id: "f-2", rotation: { plan: "p", round: 0, slot: 0, handedAt: old, shopeeOnly: { forJob: "j", account: "s" } } }];
    expect(shortAccounts(run, clips, [{ clip_id: "f-2", status: "POSTED", updated_at: old }], now).short).toEqual([{ accountId: "a", slot: 0, missing: 1, topups: 0 }]);
  });
  it("does not hold the later clips while it is being made", () => {
    const mk = (id: string, round: number, status: string, extra: object = {}) => ({ id, status, tiktok_account_id: "a", title: id, published_at: null, error: null, rotation: { plan: "p", round, slot: 0, ...extra } }) as RotationClip;
    const plan = { id: "p", accounts: ["a"] } as unknown as RotationPlan;
    expect(clipsToPost(plan, [mk("m", 0, "PRODUCING", { shopeeOnly: { forJob: "j", account: "s" } }), mk("n", 1, "APPROVED")]).map(c => c.id)).toEqual(["n"]);
  });
});
