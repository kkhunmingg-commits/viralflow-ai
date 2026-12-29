import { describe, expect, it, vi, beforeAll, afterAll } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 14:28 (Lucky: "ไม่เอา ข้ามให้หมด"): QUEENBERRY's Shopee post fa3c62cb.
const owner = "00000000-0000-4000-8000-000000000031";
const CAPTION = "QUEENBERRY สเปรย์หอมพกพา ขนาดเล็ก ใช้ง่าย\n#queenberry";
const job = (status: string): Row => ({ id: "fa3c62cb-0000-4000-8000-000000000001", owner_id: owner, clip_id: "qb-video", platform: "shopee", account: "shop1", caption: CAPTION, live: true,
  status, created_at: "2026-12-28T07:18:00Z", finished_at: status === "POSTED" ? "2026-12-28T07:30:00Z" : null, product: { title: "QUEENBERRY สเปรย์ฉีดน้องสาว 10ml" } });

// The listed deletions end on 30 Dec 00:00 Bangkok (LISTED_UNTIL): these run on the day they were written for.
beforeAll(() => { vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00Z"), toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); });

describe("28 Dec 14:28: QUEENBERRY's Shopee post", () => {
  it("is deleted only once it went out, matched by its own caption line and basket", async () => {
    const posted = [job("POSTED")];
    const { queueListedDeletions } = await import("./service");
    await queueListedDeletions(fakeDb({ phone_post_jobs: posted }), owner);
    const del = posted.find(j => (j.product as { checkOf?: string }).checkOf === posted[0].id);
    expect((del?.product as { deleteVideo?: { onVideo: string[]; has: string[] } })?.deleteVideo).toMatchObject({ onVideo: ["QUEENBERRY"] });
    expect((del?.product as { deleteVideo: { has: string[] } }).deleteVideo.has[0]).toMatch(/^QUEENBERRY สเปรย์หอมพกพา/);

    const cancelled = [job("CANCELLED")];
    await queueListedDeletions(fakeDb({ phone_post_jobs: cancelled }), owner);
    expect(cancelled).toHaveLength(1);
  });

  it("is queued by the phone's own poll too, every 5 minutes at most, once", async () => {
    const jobs = [job("POSTED")];
    const db = fakeDb({ phone_post_jobs: jobs });
    const { phoneFollowUpPass } = await import("./service");
    const t = Date.parse("2026-12-28T07:50:00Z");
    expect(await phoneFollowUpPass(db, owner, t)).toBe(true);
    expect(await phoneFollowUpPass(db, owner, t + 60_000)).toBe(false);
    expect(jobs.filter(j => (j.product as { checkOf?: string }).checkOf === jobs[0].id)).toHaveLength(1);
  });

  it("counts as deleted from 24b7e69a's screens, with no second deletion, and its place waits for the place pass", async () => {
    const jobs = [job("POSTED"), { id: "24b7e69a-0000-4000-8000-000000000002", owner_id: owner, clip_id: "qb-video", platform: "shopee", account: "shop1", status: "FAILED",
      created_at: "2026-12-28T07:58:00Z", note: "กดลบแล้ว แต่เช็ครายการคลิปไม่ครบ | NAWANNA", product: { checkOf: "fa3c62cb-0000-4000-8000-000000000001", deleteVideo: { onVideo: ["QUEENBERRY"] } } }];
    const { queueListedDeletions } = await import("./service");
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs).toHaveLength(2);
    expect((jobs[0].product as { deleted?: boolean }).deleted).toBe(true);
    expect(String(jobs[1].note)).toMatch(/^ลบคลิปที่ปักผิดแล้ว \(ยืนยันจากภาพหน้าจอ\) · ไม่มีคลิปอื่นให้ลงแทน/);
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs).toHaveLength(2);
  });
});
