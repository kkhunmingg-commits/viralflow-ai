import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";
import { lineIndex, sameLine } from "./product-line";

vi.mock("@/features/flow-farm/service", () => ({ readStateFile: async () => null, saveStateFile: async () => {}, claimStateFile: async () => true }));
vi.mock("@/features/product-links/service", () => ({ createProductClip: async () => ({ id: "x", script: {} }), furnitureNeedsSize: () => false, uiRetry: () => false,
  postProductClipToTikTok: async () => null, reviewProductClip: async () => null }));
vi.mock("./library", () => ({ CLOUD_STOP_BYTES: 1e12, storageUsedBytes: async () => 0 }));

// 28 Dec 15:52: TIME PHORIA Lunara Frost gloss under two TikTok listings. 028efc81 (listing 1732724216683660769) went to
// Shopee at 14:16; round 2 made clip 49987547 of listing 1732075591599556065 for rosierachel._.
const owner = "00000000-0000-4000-8000-000000000033";
const POSTED_NAME = "【HOT】TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML | เงาสวยจัด 3D เติมเต็มริมฝีปาก ชุ่มชื้น 24 ชม.";
const ROUND_NAME = "【NEW】TIME PHORIA ลิปกลอส Lunara Frost เนื้อฉ่ำ ปากอวบอิ่ม";
const posted = (over: Partial<Row> = {}): Row => ({ id: "028efc81-0000-4000-8000-000000000001", owner_id: owner, clip_id: "tp-a", platform: "shopee", account: "shop1", status: "POSTED",
  created_at: "2026-12-28T07:16:00Z", product: { title: POSTED_NAME, tiktokId: "1732724216683660769", shopeeItemId: "555", shopeeTitle: "Time Phoria Lunara Frost 3D Lip Gloss 4ml" }, ...over });

describe("28 Dec 15:52: the same gloss twice on one Shopee account", () => {
  it("reads the two listings as one line, and another shade as another", () => {
    expect(sameLine(ROUND_NAME, POSTED_NAME)).toBe(true);
    expect(sameLine("TIME PHORIA - Eclipse Spark 3D Lip Gloss 4ML", POSTED_NAME)).toBe(false);
    expect(lineIndex([{ title: POSTED_NAME, value: "07:16" }])(ROUND_NAME)).toEqual(["07:16"]);
  });

  it("finds the earlier Shopee post by line or item on that account only, and not once it was deleted", async () => {
    const { shopeeTwin } = await import("./rotation");
    const now = new Date("2026-12-28T08:55:00Z");
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [posted()] }), owner, "shop1", ROUND_NAME, null, now)).toMatch(/^028efc81/);
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [posted()] }), owner, "shop1", "ลิปกลอสเนื้อแมท ติดทน สีส้มอิฐ", "555", now)).toMatch(/^028efc81/);
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [posted()] }), owner, "shop2", ROUND_NAME, null, now)).toBeNull();
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [posted({ product: { ...(posted().product as object), deleted: true } })] }), owner, "shop1", ROUND_NAME, null, now)).toBeNull();
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [posted({ created_at: "2026-12-24T07:16:00Z" })] }), owner, "shop1", ROUND_NAME, null, now)).toBeNull();
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [posted()] }), owner, "shop1", "TIME PHORIA - Eclipse Spark 3D Lip Gloss 4ML", "777", now)).toBeNull();
  });

  it("catches the real names from the TikTok title alone (no Shopee item yet)", async () => {
    const now49 = "TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML | Hyper-Shine Color, 3D Plump มอบริมฝีปากฉ่ำวาว อวบอิ่มดูมีมิติ นุ่มลื่น ชุ่มชื้น";
    const fcd = "【HOT】TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML | เงาสวยจัด 3D เติมเต็มริมฝีปาก ชุ่มชื้น 24 ชม. เนื้อเจลนุ่ม สดชื่น เย็นสบาย";
    const saved = "Time Phoria Lunara Frost 3D Lip Gloss 4ml ไทม์ฟอเรีย ลูนาร่า ฟรอสต์ 3ดี ลิป กลอส found & found";
    const { shopeeTwin } = await import("./rotation");
    const now = new Date("2026-12-28T09:00:00Z");
    const row = posted({ product: { title: fcd, tiktokId: "1732724216683660769", shopeeItemId: "43083825935", shopeeTitle: saved } });
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [row] }), owner, "shop1", now49, null, now)).toMatch(/^028efc81/);
    // Only the saved Shopee name on the earlier post (its TikTok title unknown): still caught.
    const bare = posted({ product: { shopeeItemId: "43083825935", shopeeTitle: saved } });
    expect(await shopeeTwin(fakeDb({ phone_post_jobs: [bare] }), owner, "shop1", now49, null, now)).toMatch(/^028efc81/);
    expect(lineIndex([{ title: fcd, value: 1 }, { title: saved, value: 2 }])(now49)).toEqual([1, 2]);
  });
});
