import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { billingPeriod, PIPELINE_BUDGET_ON, PIPELINE_EGRESS_CAP, PIPELINE_WAIT_NOTE, pipelinePeriod, spendPipelineEgress, spendVideoEgress, videoCap, VIDEO_EGRESS_CAP } from "./egress-budget";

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
  it("keeps take downloads for cutting in a budget of their own", async () => {
    expect(pipelinePeriod(new Date("2027-01-20T00:00:00Z"))).toBe("pipeline-2027-01-14");
    expect(PIPELINE_EGRESS_CAP).toBeLessThanOrEqual(1_500_000_000);
    expect(PIPELINE_WAIT_NOTE).toMatch(/รอตัดต่อ/);
    const rpc = vi.fn().mockResolvedValueOnce({ data: false, error: null }).mockResolvedValueOnce({ data: null, error: { message: "down" } });
    const admin = { rpc } as never;
    expect(await spendPipelineEgress(admin, 0)).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
    expect(await spendPipelineEgress(admin, 20_000_000)).toBe(false);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_period: expect.stringMatching(/^pipeline-/), p_cap: PIPELINE_BUDGET_ON ? PIPELINE_EGRESS_CAP : null });
    expect(await spendPipelineEgress(admin, 20_000_000)).toBe(true);
  });
});
