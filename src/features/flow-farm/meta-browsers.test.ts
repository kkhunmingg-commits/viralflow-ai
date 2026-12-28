import { describe, expect, it } from "vitest";
import { extensionId, otherBrowserWorks, type MetaMaker } from "./meta-ai-contracts";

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
