import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb } from "@/test/fake-db";

// 29 Dec 20:41 (Lunio 1731348093608036315: TikTok's "สินค้าไม่พร้อมจำหน่าย · มีข้อจำกัดโปรโมชั่นแบบชั่วคราว").
describe("a product TikTok refused", () => {
  it("is not picked again for a few days", async () => {
    const owner = "00000000-0000-4000-8000-000000000036", now = new Date("2026-12-29T14:00:00Z");
    const db = fakeDb({ product_link_clips: [], phone_post_jobs: [
      { id: "aaaa0000-0000-4000-8000-000000000001", owner_id: owner, platform: "tiktok", status: "FAILED", updated_at: "2026-12-29T13:00:00Z", created_at: "2026-12-29T12:50:00Z",
        note: "TikTok ไม่ให้ปักสินค้านี้ (สินค้าไม่พร้อมจำหน่าย · มีข้อจำกัดโปรโมชั่นชั่วคราว) ไม่โพสต์ ให้ลงสินค้าอื่นแทน", product: { tiktokId: "111" } },
      { id: "bef71963-0000-4000-8000-000000000002", owner_id: owner, platform: "tiktok", status: "FAILED", updated_at: "2026-12-29T13:38:00Z", created_at: "2026-12-29T13:18:00Z",
        note: "สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป", product: { tiktokId: "1731348093608036315" } },
      { id: "cccc0000-0000-4000-8000-000000000003", owner_id: owner, platform: "tiktok", status: "FAILED", updated_at: "2026-12-25T13:00:00Z", created_at: "2026-12-25T12:50:00Z",
        note: "TikTok ไม่ให้ปักสินค้านี้ (x)", product: { tiktokId: "333" } }] });
    const { takenProducts } = await import("./rotation");
    const taken = await takenProducts(db, owner, "plan", now);
    expect(taken.has("111")).toBe(true);
    expect(taken.has("1731348093608036315")).toBe(true);
    expect(taken.has("333")).toBe(false);   // more than three days ago
  });
});
