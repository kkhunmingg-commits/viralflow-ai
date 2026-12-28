import { describe, expect, it } from "vitest";
import { extensionId, mayClaim, noteBrowserEvent, otherBrowserWorks, type Browsers, type MetaMaker } from "./meta-ai-contracts";

const a = "a".repeat(32), b = "b".repeat(32), now = new Date("2026-12-28T12:00:00Z");
const maker: MetaMaker = { id: a, at: "2026-12-28T11:30:00Z", handed: 0 };

describe("28 Dec: two copies of the extension on one login", () => {
  it("reads only an extension's id from the Origin", () => {
    expect(extensionId(`chrome-extension://${b}`)).toBe(b);
    for (const other of [null, "", "https://luck.tail831301.ts.net", "chrome-extension://short"]) expect(extensionId(other)).toBeNull();
  });
  it("sets aside an answer only when another copy is working", () => {
    expect(otherBrowserWorks(maker, b, now)).toBe(true);
    // One browser, no Origin, nothing made yet, the working one gone for hours, or too many set aside: as before.
    expect(otherBrowserWorks(maker, a, now)).toBe(false);
    expect(otherBrowserWorks(maker, null, now)).toBe(false);
    expect(otherBrowserWorks(null, b, now)).toBe(false);
    expect(otherBrowserWorks(maker, b, new Date("2026-12-28T15:00:00Z"))).toBe(false);
    expect(otherBrowserWorks({ ...maker, handed: 6 }, b, now)).toBe(false);
  });
});

describe("28 Dec: each profile's own id", () => {
  const at = (min: number) => new Date(now.getTime() + min * 60_000);
  const run = (events: Array<[string, "seen" | "made" | "failed", number]>) => events.reduce<Browsers>((all, [id, e, min]) => noteBrowserEvent(all, id, e, at(min)), {});
  it("one browser always gets work, whatever it has done", () => {
    for (const all of [{}, run([[a, "seen", 0]]), run([[a, "failed", 0], [a, "failed", 1], [a, "failed", 2]])]) expect(mayClaim(all, a, at(60))).toBe(true);
  });
  it("one of two never works: it waits while the working one is around", () => {
    const all = run([[b, "failed", 0], [a, "made", 1], [b, "seen", 2]]);
    expect([mayClaim(all, a, at(3)), mayClaim(all, b, at(3))]).toEqual([true, false]);
  });
  it("the working one goes away: the other gets work", () => {
    const all = run([[a, "made", 0], [b, "seen", 30]]);
    expect(mayClaim(all, b, at(30))).toBe(true);
  });
  it("a copy whose last takes all failed stops counting as working", () => {
    const all = run([[a, "made", 0], [b, "made", 0], [a, "failed", 1], [a, "failed", 2], [b, "seen", 3]]);
    expect([mayClaim(all, a, at(3)), mayClaim(all, b, at(3))]).toEqual([false, true]);
  });
});
