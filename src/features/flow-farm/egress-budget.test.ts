import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { billingPeriod, spendVideoEgress, videoCap, VIDEO_EGRESS_CAP } from "./egress-budget";

describe("video egress budget", () => {
  it("starts each cycle on the 14th", () => {
    expect(billingPeriod(new Date("2026-12-20T04:00:00Z"))).toBe("2026-12-14");
    expect(billingPeriod(new Date("2027-01-13T23:59:00Z"))).toBe("2026-12-14");
    expect(billingPeriod(new Date("2027-01-14T00:00:00Z"))).toBe("2027-01-14");
    expect(billingPeriod(new Date("2027-01-02T00:00:00Z"))).toBe("2026-12-14");
  });
  it("keeps the over-quota December cycle small", () => {
    expect(videoCap("2026-12-14")).toBeLessThan(VIDEO_EGRESS_CAP);
    expect(videoCap("2027-01-14")).toBe(VIDEO_EGRESS_CAP);
  });
  it("refuses only when the database says the cap is reached", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: false, error: null }).mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "missing" } });
    const admin = { rpc } as never;
    expect(await spendVideoEgress(admin, 3_000_000, true)).toBe(false);
    expect(await spendVideoEgress(admin, 3_000_000, false)).toBe(true);
    expect(rpc.mock.calls[1][1].p_cap).toBeNull();
    expect(await spendVideoEgress(admin, null, true)).toBe(true);
  });
});
