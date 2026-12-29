import { describe, expect, it } from "vitest";
import { handOutTargets, PLATFORM_SPLIT, type RotationPlan, type SocialPlan } from "./rotation-plan";

describe("30 Dec: TikTok and Shopee get separate clips (off until the Shopee run is in)", () => {
  const now = new Date("2026-12-30T05:00:00Z");
  const plan = { id: "p", device: "PHONE", socials: ["shopee:shop1"], socialsEveryClip: true } as unknown as RotationPlan;
  const slow = { id: "s", device: "PHONE", targets: ["facebook:page", "youtube:chan"], gapHours: 1, dailyCap: 10, startedAt: "2026-12-30T00:00:00Z" } as unknown as SocialPlan;
  const tiktok = { plan: "p", round: 1, slot: 0 }, shopee = { plan: "p", round: 1, slot: 0, shopeeOnly: { forJob: "j", account: "shop1" } };
  it("off: as before (the TikTok clip also goes to Shopee and the socials; a Shopee-only clip to Shopee alone)", () => {
    expect(PLATFORM_SPLIT).toBe(false);
    expect(handOutTargets(plan, slow, tiktok as never, [], now)).toEqual(["shopee:shop1", "facebook:page", "youtube:chan"]);
    expect(handOutTargets(plan, slow, shopee as never, [], now)).toEqual(["shopee:shop1"]);
  });
  it("on: TikTok clips go to TikTok only; Shopee clips go to Shopee, then Facebook / Instagram / YouTube", () => {
    expect(handOutTargets(plan, slow, tiktok as never, [], now, true)).toEqual([]);
    expect(handOutTargets(plan, slow, shopee as never, [], now, true)).toEqual(["shopee:shop1", "facebook:page", "youtube:chan"]);
    // the socials keep their own gap and caps
    const sent = [{ at: "2026-12-30T04:30:00Z", socials: ["facebook:page"] }];
    expect(handOutTargets(plan, slow, shopee as never, sent, now, true)).toEqual(["shopee:shop1", "youtube:chan"]);
  });
});
