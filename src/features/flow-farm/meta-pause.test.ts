import { describe, expect, it } from "vitest";
import { metaPauseEnds, noVideoPause, type MetaLogin } from "./meta-ai-contracts";

const now = new Date("2026-12-28T11:00:00Z");
const failed = (over: Partial<MetaLogin> = {}): MetaLogin => ({ state: "FAILED", note: "META_NO_VIDEO", checkedAt: "2026-12-28T10:55:00Z", streak: 1, ...over });
const minutes = (p: { until: string }) => (Date.parse(p.until) - now.getTime()) / 60_000;

describe("28 Dec: one 'no video' answer does not stop an account for an hour", () => {
  it("waits 5 minutes the first time when the account made a video lately", () => {
    for (const previous of [null, { state: "READY", note: null, checkedAt: now.toISOString() } as MetaLogin]) {
      const pause = noVideoPause(previous, true, now);
      expect([pause.short, minutes(pause)]).toEqual([true, 5]);
    }
  });
  it("waits the hour on the second in a row, or with no recent video", () => {
    expect(minutes(noVideoPause(failed(), true, now))).toBe(60);
    expect(minutes(noVideoPause(null, false, now))).toBe(60);
    expect(noVideoPause(failed({ checkedAt: "2026-12-27T10:00:00Z" }), true, now).short).toBe(true);
  });
  it("keeps the old hour for a sign-in pause", () => {
    expect(metaPauseEnds(failed({ note: "META_LOGIN", streak: undefined }))).toBe(Date.parse("2026-12-28T11:55:00Z"));
    expect(metaPauseEnds(failed({ until: "2026-12-28T11:00:00Z" }))).toBe(now.getTime());
  });
});
