import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 13:42 (TIME PHORIA c3eaae39: the phone refused the right item and nothing was posted).
const owner = "00000000-0000-4000-8000-000000000021";
const NOTE = "ข้าม Shopee: ไม่มีสินค้าตัวนี้ใน Shopee · ค้น Shopee แล้วยืนยันไม่ได้ว่าสินค้าที่เพิ่มเป็นรุ่นเดียวกับคลิป จึงไม่โพสต์";
function world(otherMakeup = false) {
  const jobs: Row[] = [{ id: "c3eaae39-0000-4000-8000-000000000001", owner_id: owner, clip_id: "tp-video", platform: "shopee", account: "shop1", caption: "TIME PHORIA", live: true,
    status: "CANCELLED", note: NOTE, created_at: "2026-12-28T06:30:00Z", product: { title: "【HOT】TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML", shopeeTitle: "Time Phoria Lunara Frost 3D Lip Gloss 4ml", pinnedTitle: "x" } }];
  const clips: Row[] = [{ id: "tp-row", owner_id: owner, final_clip_id: "tp-video", status: "APPROVED", script: { rotation: { plan: "p", round: 0, slot: 0, shopeeOnly: { forJob: "0cd4a4a5-job", account: "shop1" } } } }];
  if (otherMakeup) clips.push({ id: "other-row", owner_id: owner, final_clip_id: null, status: "PRODUCING", script: { rotation: { plan: "p", round: 0, slot: 0, shopeeOnly: { forJob: "0cd4a4a5-job", account: "shop1" } } } });
  return { admin: fakeDb({ phone_post_jobs: jobs, product_link_clips: clips }), jobs };
}

describe("28 Dec 13:42: a right item the phone could not confirm is posted once more", () => {
  it("queues the same post once, for rev 168, without its old pin reading", async () => {
    const { admin, jobs } = world();
    const { postAgainOnce } = await import("./service");
    await postAgainOnce(admin, owner);
    await postAgainOnce(admin, owner);
    const again = jobs.filter(j => (j.product as { againOf?: string }).againOf);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ clip_id: "tp-video", platform: "shopee", account: "shop1", live: true });
    expect(again[0].product).toMatchObject({ minRev: 168, againOf: jobs[0].id, shopeeTitle: "Time Phoria Lunara Frost 3D Lip Gloss 4ml" });
    expect((again[0].product as { pinnedTitle?: string }).pinnedTitle).toBeUndefined();
  });

  it("is not posted again when another make-up already fills its place", async () => {
    const { admin, jobs } = world(true);
    const { postAgainOnce } = await import("./service");
    await postAgainOnce(admin, owner);
    expect(jobs).toHaveLength(1);
    expect((jobs[0].product as { postedAgain?: string }).postedAgain).toBe("filled");
  });
});
