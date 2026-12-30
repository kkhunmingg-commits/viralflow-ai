import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { siteCertWarning } from "./site-cert";

const day = 86_400_000, now = Date.parse("2026-12-30T00:00:00Z");
beforeEach(() => { delete (globalThis as { __vfSiteCert?: unknown }).__vfSiteCert; vi.stubEnv("VF_POSTING_ONLY", "0"); });
afterEach(() => vi.unstubAllEnvs());

describe("30 Dec: the site's certificate is watched", () => {
  it("warns when either way in runs out within 20 days, and asks again only after half a day", async () => {
    const ends = vi.fn(async (address: string) => address === "192.168.1.33" ? now + 10 * day : now + 87 * day);
    expect(await siteCertWarning(now, ends)).toContain("10 วัน");
    await siteCertWarning(now + day / 4, ends);
    expect(ends).toHaveBeenCalledTimes(2);
    expect(await siteCertWarning(now + day, async () => now + 87 * day)).toBeNull();
  });
  it("says when it has run out; stays quiet when nothing answers or off the PC", async () => {
    expect(await siteCertWarning(now, async () => now - day)).toContain("หมดอายุแล้ว");
    expect(await siteCertWarning(now + day, async () => null)).toBeNull();
    vi.stubEnv("VF_POSTING_ONLY", undefined);
    expect(await siteCertWarning(now, async () => now - day)).toBeNull();
  });
});
