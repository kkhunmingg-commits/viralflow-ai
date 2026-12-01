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
    ], 5, "commission");
    expect(out.map(x => x.product.title)).toEqual(["d", "b", "a"]);   // proven sales + good rating beat a slightly higher commission
    expect(out[0].reason).toContain("ค่าคอม");
  });
  it("price policies keep the live affordable", () => {
    const items = [
      p({ title: "big", shop_name: "S1", commission: 700, price: 4800 }),
      p({ title: "cheap high %", shop_name: "S2", commission: 120, price: 300 }),
      p({ title: "cheap low %", shop_name: "S3", commission: 40, price: 400 }),
      p({ title: "mid", shop_name: "S4", commission: 250, price: 900 }),
    ];
    expect(chooseBest(items, 5, "budget").map(x => x.product.title)).toEqual(["cheap high %", "cheap low %"]);
    expect(chooseBest(items, 5, "under1000").map(x => x.product.title)).toEqual(["cheap high %", "mid", "cheap low %"]);
    expect(chooseBest(items, 3, "mix").map(x => x.product.title)).toEqual(["cheap high %", "cheap low %", "big"]);
  });
  it("smart: a discounted affordable product beats a pricey high-commission one", () => {
    const out = chooseBest([
      p({ title: "pricey", shop_name: "A", commission: 700, price: 4800 }),
      p({ title: "deal serum", shop_name: "B", commission: 60, price: 299, original_price: 599 }),
      p({ title: "plain", shop_name: "C", commission: 60, price: 299 }),
      p({ title: "fake 90% off", shop_name: "D", commission: 60, price: 199, original_price: 1990 }),
    ], 4, "smart");
    expect(out.map(x => x.product.title)).toEqual(["deal serum", "pricey", "plain"]);   // real deal on a repeat-buy item leads; 90% off skipped   // 90% off = inflated price, skipped
    expect(out[0].reason).toContain("ลด 50%");
  });
});

describe("rotation between lives (1 Dec)", () => {
  const pool = Array.from({ length: 12 }, (_, i) => p({ id: "p" + i, title: "สินค้า " + i + " ตัวอย่าง", shop_name: "shop" + i, commission: 200 - i * 5, price: 500 }));
  it("never repeats products of the last lives while enough new ones qualify", () => {
    const first = chooseBest(pool, 5, "smart").map(x => x.product.id);
    const next = chooseBest(pool, 5, "smart", { recent: [first], seed: "a" }).map(x => x.product.id);
    expect(next).toHaveLength(5);
    expect(next.filter(id => first.includes(id))).toHaveLength(0);
    const third = chooseBest(pool, 5, "smart", { recent: [next, first], seed: "b" }).map(x => x.product.id);
    expect(third).toHaveLength(5);   // only 2 new left: 2 new + 3 reused
    expect(third.filter(id => !first.includes(id) && !next.includes(id))).toHaveLength(2);
  });
  it("is the same for the same seed (preview = next pick) and differs across lives", () => {
    const a = chooseBest(pool, 5, "smart", { recent: [], seed: "x" }).map(x => x.product.id);
    expect(chooseBest(pool, 5, "smart", { recent: [], seed: "x" }).map(x => x.product.id)).toEqual(a);
    const l1 = chooseBest(pool, 5, "smart", { recent: [a], seed: "1" }).map(x => x.product.id);
    const l2 = chooseBest(pool, 5, "smart", { recent: [l1, a], seed: "2" }).map(x => x.product.id);
    expect(l2).not.toEqual(l1);
  });
});

describe("product families (1 Dec)", () => {
  it("treats brand-model twins as one product", async () => {
    const { sameFamily, isRepeatType } = await import("./best-picks");
    expect(sameFamily("PB:รุ่น Bella Flap Bag(R) กระเป๋าสะพายข้าง", "PLAYBOY รุ่น Bella Flap Bag(R) กระเป๋าสะพาย")).toBe(true);
    expect(sameFamily("[Promotion Kera 5 กล่อง ] BioActive+ Concentrated Liquid Kera", "[Promotion 3 กล่อง] BioActive+ Concentrated Liquid")).toBe(true);
    expect(sameFamily("YOOLE 5 in 1 High-Speed Air Styler", "MAPLE'S ผ้าปู รุ่นCooling Satin-Silk")).toBe(false);
    expect(isRepeatType(p({ title: "กระเป๋าสะพาย สีครีม" }))).toBe(false);
    expect(isRepeatType(p({ title: "ครีมกันแดด SPF50" }))).toBe(true);
  });
});
