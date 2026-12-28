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

  it("fed0be5f (right product refused) goes once more for rev 173, with no new product for its place", async () => {
    const jobs: Row[] = [{ ...failed(), id: "fed0be5f-0000-4000-8000-000000000009", note: "สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป ไม่โพสต์ (ต้องการ '[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง' แต่เจอ '[ Nad+ 1 ห่อ')" }];
    const { postAgainAfterGuard, phoneFollowUpPass } = await import("./service");
    const { RAW_CUT_REV } = await import("./contracts");
    expect(await postAgainAfterGuard(fakeDb({ phone_post_jobs: [...jobs] }), owner, jobs[0].id as string)).toBe(false); // not listed: no
    await phoneFollowUpPass(fakeDb({ phone_post_jobs: jobs }), owner, Date.parse("2026-12-28T10:00:00Z"));
    expect(jobs).toHaveLength(2);
    expect(jobs[1].product).toMatchObject({ guardAgainOf: jobs[0].id, minRev: RAW_CUT_REV });
  });

  it("tells the phone the other showcase names that start like the clip's", async () => {
    const { otherStarts } = await import("./service");
    const db = fakeDb({ tiktok_shop_products: [
      { owner_id: owner, product_id: "1", in_showcase: true, title: "[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง กรีนที แอปเปิล ไซเดอร์" },
      { owner_id: owner, product_id: "2", in_showcase: true, title: "[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง ชาไทย" },
      { owner_id: owner, product_id: "3", in_showcase: true, title: "[ Nad+ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง เอ็น บริ้งค์" }] });
    expect(await otherStarts(db, owner, "[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง กรีนที แอปเปิล ไซเดอร์", "1")).toEqual(["[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง ชาไทย"]);
  });
});

describe("28 Dec 22:35: a Shopee post that stopped before its clip was picked", () => {
  const shopee = (id: string, extra: Partial<Row> = {}): Row => ({ id, owner_id: owner, clip_id: "perfume", platform: "shopee", account: "shop1", caption: "น้ำหอม", live: true,
    status: "FAILED", note: "หาปุ่มคลังภาพไม่เจอ | Live & Video", created_at: "2026-12-28T13:40:00Z", product: { title: "น้ำหอม", shopeeItemId: "1" }, ...extra });

  it("goes once more with the same clip, for the agent that taps create again, and never twice", async () => {
    const jobs = [shopee("ce660bd9-0000-4000-8000-000000000001")];
    const { postAgainAfterGuard } = await import("./service");
    const db = fakeDb({ phone_post_jobs: jobs, product_link_clips: [] });
    expect(await postAgainAfterGuard(db, owner, jobs[0].id as string)).toBe(true);
    expect(jobs[1]).toMatchObject({ clip_id: "perfume", platform: "shopee", account: "shop1" });
    expect(jobs[1].product).toMatchObject({ shopeeItemId: "1", guardAgainOf: jobs[0].id, minRev: 179 });
    jobs[1].status = "FAILED"; jobs[1].note = "หาปุ่มคลังภาพไม่เจอ";
    expect(await postAgainAfterGuard(db, owner, jobs[1].id as string)).toBe(false);
    expect(jobs).toHaveLength(2);
  });

  it("not when it stopped later (the clip was picked), nor when a make-up already fills its place", async () => {
    const { postAgainAfterGuard } = await import("./service");
    const later = [shopee("a1", { note: "หาช่องแคปชันไม่เจอ" })];
    expect(await postAgainAfterGuard(fakeDb({ phone_post_jobs: later, product_link_clips: [] }), owner, "a1")).toBe(false);
    const filled = [shopee("a2")];
    const clips = [{ id: "mk", owner_id: owner, status: "PRODUCING", script: { rotation: { shopeeOnly: { forJob: "a2", account: "shop1" } } } }];
    expect(await postAgainAfterGuard(fakeDb({ phone_post_jobs: filled, product_link_clips: clips }), owner, "a2")).toBe(false);
    expect(filled).toHaveLength(1);
  });

  it("tonight's stopped posts are not queued again when the fix goes live (Lucky: no extra posts)", async () => {
    const jobs = [shopee("ce660bd9-1111-4000-8000-000000000001"), shopee("5da44b34-1111-4000-8000-000000000002", { clip_id: "funfoox" }),
      shopee("a9d4bcc4-1111-4000-8000-000000000003", { clip_id: "deerma", note: "กดเพิ่มสินค้าแล้วหน้าเลือกสินค้าไม่เปิด | แตะเพื่อเพิ่มสินค้า" })];
    const { phoneFollowUpPass } = await import("./service");
    await phoneFollowUpPass(fakeDb({ phone_post_jobs: jobs, product_link_clips: [] }), owner, Date.parse("2026-12-28T16:00:00Z"));
    expect(jobs.filter(j => (j.product as { guardAgainOf?: string }).guardAgainOf).map(j => j.clip_id)).toEqual([]);
    expect(jobs).toHaveLength(3);
  });
});
