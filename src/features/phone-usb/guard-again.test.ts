import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 15:17 (9c0cddb1, ปิ๊งปิ๊ง on lunarissie): stopped by the typing guard before anything was typed or posted.
const owner = "00000000-0000-4000-8000-000000000032";
const NOTE = "ช่องที่จะพิมพ์ไม่ได้อยู่ในโฟกัส (ไม่เจอช่องพิมพ์ของแอป) ไม่ได้พิมพ์หรือกดอะไร | หูฟังไร้สายบลูทูธ Jeep EW119 TWS";
const failed = (): Row => ({ id: "9c0cddb1-b826-4acf-a1fd-e00121ae4cd4", owner_id: owner, clip_id: "pp-video", platform: "tiktok", account: "lunarissie", caption: "ปิ๊งปิ๊ง #tiktokshop",
  live: true, status: "FAILED", note: NOTE, created_at: "2026-12-28T08:10:00Z", updated_at: "2026-12-28T08:17:13Z", product: { title: "ปิ๊งปิ๊ง น้ำส้มสายชูหมักชาเขียว", tiktokId: "17" } });

describe("28 Dec 15:17: a TikTok post stopped by the typing guard", () => {
  it("goes once more on the same account, as it was, and never twice", async () => {
    const jobs = [failed()];
    const db = fakeDb({ phone_post_jobs: jobs });
    const { postAgainAfterGuard } = await import("./service");
    expect(await postAgainAfterGuard(db, owner, jobs[0].id as string)).toBe(true);
    expect(jobs).toHaveLength(2);
    expect(jobs[1]).toMatchObject({ clip_id: "pp-video", account: "lunarissie", platform: "tiktok", caption: "ปิ๊งปิ๊ง #tiktokshop", live: true });
    expect(jobs[1].product).toMatchObject({ tiktokId: "17", guardAgainOf: jobs[0].id });
    expect(String(jobs[0].note)).toMatch(/^ลงใหม่อีกครั้งที่บัญชีเดิม/);
    expect(await postAgainAfterGuard(db, owner, jobs[0].id as string)).toBe(false);
    // The second one stopped the same way: not again.
    jobs[1].status = "FAILED"; jobs[1].note = NOTE;
    expect(await postAgainAfterGuard(db, owner, jobs[1].id as string)).toBe(false);
    expect(jobs).toHaveLength(2);
  });

  it("is not queued again when the clip already waits or went out on that account", async () => {
    const jobs = [failed(), { ...failed(), id: "other", status: "POSTED", note: null, product: {} }];
    const { postAgainAfterGuard } = await import("./service");
    expect(await postAgainAfterGuard(fakeDb({ phone_post_jobs: jobs }), owner, jobs[0].id as string)).toBe(false);
    expect(jobs).toHaveLength(2);
  });

  it("9c0cddb1 itself is queued once by the phone's own pass", async () => {
    const jobs = [failed()];
    const { phoneFollowUpPass } = await import("./service");
    await phoneFollowUpPass(fakeDb({ phone_post_jobs: jobs }), owner, Date.parse("2026-12-28T09:00:00Z"));
    await phoneFollowUpPass(fakeDb({ phone_post_jobs: jobs }), owner, Date.parse("2026-12-28T09:06:00Z"));
    expect(jobs.filter(j => (j.product as { guardAgainOf?: string }).guardAgainOf)).toHaveLength(1);
  });
});
