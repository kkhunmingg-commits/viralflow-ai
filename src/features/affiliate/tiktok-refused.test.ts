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
        note: "TikTok ไม่ให้ปักสินค้านี้ (x)", product: { tiktokId: "333" } },
      // 30 Dec 11:13 (Anchi, an agent before the fix): stopped on the shop page without the "ไม่ให้ปัก" line
      { id: "dddd0000-0000-4000-8000-000000000004", owner_id: owner, platform: "tiktok", status: "FAILED", updated_at: "2026-12-29T13:30:00Z", created_at: "2026-12-29T13:20:00Z",
        note: "กดเพิ่มสินค้าแล้วเปิดหน้าร้านค้าแทนหน้าโพสต์ ไม่โพสต์", product: { tiktokId: "444" } },
      { id: "eeee0000-0000-4000-8000-000000000005", owner_id: owner, platform: "tiktok", status: "FAILED", updated_at: "2026-12-29T13:30:00Z", created_at: "2026-12-29T13:20:00Z",
        note: "หาปุ่มโพสต์ไม่เจอ", product: { tiktokId: "555" } },
      // 30 Dec 12:01 (HAN RIVER 12L): rev 189 read TikTok's own wordless question as a refusal
      { id: "ffff0000-0000-4000-8000-000000000006", owner_id: owner, platform: "tiktok", status: "FAILED", updated_at: "2026-12-29T13:30:00Z", created_at: "2026-12-29T13:20:00Z",
        note: "TikTok ไม่ให้ปักสินค้านี้ (กล่องข้อความหลังกดเพิ่มอ่านไม่ได้ (น่าจะเป็นสินค้าไม่พร้อมจำหน่าย)) ไม่โพสต์ ให้ลงสินค้าอื่นแทน", product: { tiktokId: "666" } }] });
    const { takenProducts } = await import("./rotation");
    const taken = await takenProducts(db, owner, "plan", now);
    expect(taken.has("111")).toBe(true);
    expect(taken.has("1731348093608036315")).toBe(true);
    expect(taken.has("333")).toBe(false);   // more than three days ago
    expect(taken.has("444")).toBe(true);
    expect(taken.has("555")).toBe(false);   // not a refusal
    expect(taken.has("666")).toBe(false);   // a false refusal is not rested
    expect(taken.has("1733915263174870110")).toBe(true);   // Anchi, rested by id until 2 Jan
    const { tiktokRefusedNote } = await import("@/features/phone-usb/service");
    expect(tiktokRefusedNote("กดเพิ่มสินค้าแล้วเปิดหน้าร้านค้าแทนหน้าโพสต์ ไม่โพสต์")).toBe(true);
    expect(tiktokRefusedNote("TikTok ไม่ให้ปักสินค้านี้ (กล่องข้อความหลังกดเพิ่มอ่านไม่ได้) ไม่โพสต์ ให้ลงสินค้าอื่นแทน")).toBe(true);
    expect(tiktokRefusedNote("หาปุ่มโพสต์ไม่เจอ")).toBe(false);
    expect(tiktokRefusedNote("TikTok ไม่ให้ปักสินค้านี้ (กล่องข้อความหลังกดเพิ่มอ่านไม่ได้ (น่าจะเป็นสินค้าไม่พร้อมจำหน่าย)) ไม่โพสต์ ให้ลงสินค้าอื่นแทน")).toBe(false);
  });
});
