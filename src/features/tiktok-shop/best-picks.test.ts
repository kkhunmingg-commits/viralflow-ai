import { describe, expect, it } from "vitest";
import { chooseBest, notSellable } from "./best-picks";
import type { TikTokShopProduct } from "./catalog";

const p = (over: Partial<TikTokShopProduct>): TikTokShopProduct => ({ id: Math.random().toString(36).slice(2), product_id: "1", title: "item", shop_name: "shop",
  category: null, price: 1000, original_price: null, sold_count: null, rating: null, review_count: null, image_url: null, product_url: "",
  seen_at: "", picked_at: null, live: false, clip_id: null, commission: 100, stock: 500, in_showcase: true, ...over });

describe("best picks", () => {
  it("never picks what the account cannot sell", () => {
    expect(notSellable(p({ in_showcase: false }))).toBeTruthy();
    expect(notSellable(p({ commission: 0 }))).toBeTruthy();
    expect(notSellable(p({ stock: 5 }))).toBeTruthy();
    expect(notSellable(p({ price: 555_555, commission: 55_555.5 }))).toBeTruthy();   // the trap listing seen on 30 Nov
    expect(notSellable(p({ price: 72, commission: 600 }))).toBeTruthy();             // commission above the price
    expect(notSellable(p({ rating: 3.2 }))).toBeTruthy();
    expect(notSellable(p({}))).toBeNull();
  });
  it("ranks commission x ease of selling, one per shop", () => {
    const out = chooseBest([
      p({ title: "a", shop_name: "A", commission: 300, price: 3000 }),
      p({ title: "b", shop_name: "B", commission: 200, price: 700 }),
      p({ title: "c", shop_name: "B", commission: 190, price: 700 }),
      p({ title: "d", shop_name: "D", commission: 100, price: 600, sold_count: 20_000, rating: 4.8 }),
    ], 5);
    expect(out.map(x => x.product.title)).toEqual(["d", "b", "a"]);   // proven sales + good rating beat a slightly higher commission
    expect(out[0].reason).toContain("ค่าคอม");
  });
});
