import { describe, expect, it } from "vitest";
import { factsFromTitle } from "@/features/tiktok-shop/items";
import { writeProductClip } from "./script";
import { failedTake, freeDownload, parkedShot, retryWait, simplePrompt } from "./retry";

const title = "Duchess เครื่องชงกาแฟสด รุ่น CM1480B/W";
const write = (lengthSeconds: 10 | 60) => writeProductClip({ platform: "TIKTOK", link: "x", imageCount: 1, shotSeconds: 10, variant: 0, title, facts: factsFromTitle(title, 6), lengthSeconds });

describe("28 Dec: a 60 s clip's retries", () => {
  it("changes nothing for shorter clips", () => {
    expect(retryWait(false, "META_TIMEOUT: x", 600_000)).toBe(600_000);
    const short = (tries: number) => failedTake({ reels: false, tries, max: 3, othersUsedUp: false, othersPending: false });
    expect([short(1), short(2), short(3)]).toEqual(["AGAIN", "AGAIN", "GIVE_UP"]);
  });
  it("does not wait after a timeout, and gives the only missing take one more try", () => {
    expect(retryWait(true, "META_TIMEOUT: waiting", 600_000)).toBe(0);
    expect(retryWait(true, "META_REFUSED", 600_000)).toBe(600_000);
    const take = (tries: number, othersPending = false, othersUsedUp = false) => failedTake({ reels: true, tries, max: 3, othersUsedUp, othersPending });
    expect(take(2)).toBe("AGAIN");
    expect(take(3, true)).toBe("WAIT");
    expect(take(3)).toBe("AGAIN");
    expect(take(4)).toBe("PARK");
    expect(take(4, true)).toBe("WAIT");
    expect(take(3, true, true)).toBe("GIVE_UP");
  });
  it("does not count a download failure twice over, and parks the only missing take", () => {
    expect([0, 1, 2].map(used => freeDownload(true, "META_DOWNLOAD: no playable video", used))).toEqual([true, true, false]);
    expect(freeDownload(false, "META_DOWNLOAD: no playable video", 0)).toBe(false);
    const ready = Array(6).fill("READY");
    expect(parkedShot(true, [...ready, "FAILED"], [1, 1, 1, 1, 1, 1, 4], 3)).toBe(6);
    expect(parkedShot(true, [...ready, "FAILED"], [1, 1, 1, 1, 1, 1, 3], 3)).toBeNull();
    expect(parkedShot(true, [...ready, "QUEUED"], [1, 1, 1, 1, 1, 1, 4], 3)).toBeNull();
    expect(parkedShot(false, [...ready, "FAILED"], [1, 1, 1, 1, 1, 1, 4], 3)).toBeNull();
  });
  it("shortens the prompt and keeps the words, the product, its size and the shot", () => {
    for (const shot of write(60).shots) {
      const short = simplePrompt(shot.prompt);
      expect(short.length).toBeLessThanOrEqual(shot.prompt.length);
      expect(short).not.toContain("PRINT:");
      expect(short).toContain(shot.narration);
      for (const line of shot.prompt.split("\n").filter(l => /^(PRODUCT|SIZE|SHOT|SKIN)/.test(l))) expect(short).toContain(line);
    }
  });
});
