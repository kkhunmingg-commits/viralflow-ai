import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb } from "@/test/fake-db";
import { sameLine } from "./product-line";

// 28 Dec 11:14 (coordinator): VILILY and Hanky House were confirmed on Shopee, then fell out of the top 30.
const shop = Array.from({ length: 60 }, (_, i) => ({
  id: `row-${i}`, product_id: `p${i}`, title: i === 55 ? "VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml" : i === 56 ? "Withat Parfum น้ำหอม กลิ่น Sweet Rose 30ml ติดทนนาน"
    : i === 57 ? "QUEENBERRY สเปรย์ฉีดน้องสาว หอมฟุ้ง ชิมได้กินได้ 30ml"
    : `สินค้าทดสอบ แบรนด์${i} รุ่นที่ ${i} ของใช้ในบ้าน`, shop_name: `shop${i}`, category: "Home", price: 200 + i, original_price: 300 + i, sold_count: 1000 - i * 10,
  rating: 4.8, review_count: 500, image_url: null, product_url: `https://x/${i}`, seen_at: "2026-12-28T00:00:00Z", picked_at: null, live: false, clip_id: null,
  commission: 20, stock: 100, in_showcase: true,
}));
vi.mock("@/features/tiktok-shop/catalog", () => ({ sellableShowcase: async () => shop, fillShowcaseLinks: async (_a: unknown, _o: unknown, p: unknown[]) => p }));
vi.mock("@/features/product-links/service", () => ({ createProductClip: async () => null, furnitureNeedsSize: () => false, queueTikTokSizeLookup: async () => null, TIKTOK_SIZE_LOOKUP: false }));

const owner = "00000000-0000-4000-8000-000000000009";
const db = () => fakeDb({ product_link_clips: [], phone_post_jobs: [
  { id: "withat-post", owner_id: owner, status: "POSTED", created_at: "2026-12-28T03:32:00Z", product: { title: "Withat Parfum น้ำหอม กลิ่น Lovely 30ml ติดทนนาน" } }] });

describe("28 Dec 11:14: confirmed products from the whole showcase", () => {
  it("ranks every product let through, not only the top 30", async () => {
    const { affiliateRanking } = await import("./auto");
    const now = new Date("2026-12-28T04:15:00Z");
    expect((await affiliateRanking(db(), owner, now)).some(p => p.product.product_id === "p55")).toBe(false);
    const ranked = await affiliateRanking(db(), owner, now, id => ["p55", "p3"].includes(id));
    expect(ranked.map(p => p.product.product_id).sort()).toEqual(["p3", "p55"]);
  });

  it("rests another listing of a product line just posted (another scent)", async () => {
    const { affiliateBoard } = await import("./auto");
    const board = await affiliateBoard(db(), owner, new Date("2026-12-28T04:15:00Z"), id => id === "p56");
    expect(board.ranking).toEqual([]);
    expect(board.resting.map(r => r.id)).toContain("row-56");
  });

  it("tells a product line from another product of the brand", () => {
    expect(sameLine("VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml กลิ่นหอมติดทนนาน", "VILILY Pink Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml กลิ่นหอมติดทนนาน")).toBe(true);
    expect(sameLine("Llamito ผงโกโก้ ออร์แกนิค 250 กรัม (Organic Cacao Powder)", "Llamito เมล็ดเจีย ออร์แกนิค 250 กรัม (Organic Chia Seed)")).toBe(false);
    expect(sameLine("Q RUSS กาแฟ ปรุงสำเร็จ 10 ซอง", "Q RUSS มัทฉะ ลาเต้ 10 ซอง")).toBe(false);
  });

  it("never ranks an intimate product, even when it is confirmed on Shopee", async () => {
    const { affiliateRanking } = await import("./auto");
    expect(await affiliateRanking(db(), owner, new Date("2026-12-28T06:30:00Z"), id => id === "p57")).toEqual([]);
  });
});
