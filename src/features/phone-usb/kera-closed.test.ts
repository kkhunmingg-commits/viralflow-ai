import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
// The listed deletions these rules are about had an end time (31 Dec); the clock stands before it.
vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-30T10:00:00Z") });
import { fakeDb, type Row } from "@/test/fake-db";

// 29 Dec 23:40 (coordinator): Kera's wrong post was deleted from PC Luck and the profile checked: its entries are closed.
const owner = "00000000-0000-4000-8000-000000000047";
const kera: Row = { id: "c49f2e1b-0000-4000-8000-000000000001", owner_id: owner, clip_id: "k", platform: "tiktok", account: "lunarissie", caption: "[Promotion Kera 5 กล่อง] Kera\nx",
  live: true, status: "POSTED", created_at: "2026-12-29T08:19:00Z", finished_at: "2026-12-29T08:19:00Z", product: { title: "Kera" } };

describe("29 Dec 23:40: Kera closed", () => {
  it("is marked deleted, no new job is made, and a queued one is never handed out", async () => {
    const { queueListedDeletions, workerPhoneState, resetDeletionTurn } = await import("./service");
    resetDeletionTurn();
    const queued: Row = { id: "kq", owner_id: owner, clip_id: "k", platform: "tiktok", account: "lunarissie", status: "QUEUED", caption: "k", live: false, created_at: new Date().toISOString(),
      product: { checkOf: kera.id, deleteTikTok: { has: ["a", "b"], basket: ["Promotion Kera"], menuOnly: true, menuRun: 3 } } };
    const jobs: Row[] = [{ ...kera, product: { title: "Kera" } }, queued];
    const db = fakeDb({ phone_devices: [{ owner_id: owner, serial: "s1", connected: true, updated_at: new Date().toISOString(), accounts: { tiktok: ["lunarissie"] } }],
      phone_post_jobs: jobs, product_link_clips: [], flow_clips: [], tiktok_shop_products: [] });
    await queueListedDeletions(db, owner);
    expect(jobs).toHaveLength(2);
    expect((jobs[0].product as { deleted?: boolean }).deleted).toBe(true);
    const state = await workerPhoneState(db, owner, 188);
    expect(state?.jobs.map(j => j.id) ?? []).not.toContain("kq");
  });
});
