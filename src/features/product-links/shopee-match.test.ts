import { describe, expect, it } from "vitest";
import { SHOPEE_MIN_NAME, shopeeMatchSchema, shopeeQuery, shopeeSocialText } from "./shopee-match";

const match = { itemId: "23456789012", title: "นาฬิกาปลุกหัวเตียง ชาร์จไร้สาย", price: 359, rate: 10, link: "https://s.shopee.co.th/4Vf1TuuE3l", nameMatch: 72, priceMatch: 90 };

describe("Shopee match for a TikTok clip", () => {
  it("keeps only an offer with a commission, a short Shopee link and a close name and price", () => {
    expect(shopeeMatchSchema.safeParse(match).success).toBe(true);
    expect(shopeeMatchSchema.safeParse({ ...match, rate: 0 }).success).toBe(false);
    expect(shopeeMatchSchema.safeParse({ ...match, link: "https://evil.example/x" }).success).toBe(false);
    expect(shopeeMatchSchema.safeParse({ ...match, link: "https://s.shopee.co.th/abc?x=1" }).success).toBe(false);
    expect(shopeeMatchSchema.safeParse({ ...match, nameMatch: SHOPEE_MIN_NAME - 1 }).success).toBe(false);
    expect(shopeeMatchSchema.safeParse({ ...match, priceMatch: 40 }).success).toBe(false);
    expect(shopeeMatchSchema.safeParse({ ...match, priceMatch: null }).success).toBe(true);
  });
  it("searches by the start of the name without brackets or promo words", () => {
    expect(shopeeQuery("[ส่งฟรี] นาฬิกาปลุกหัวเตียง ชาร์จไร้สาย 15W 🔥 ของแท้")).toBe("นาฬิกาปลุกหัวเตียง ชาร์จไร้สาย 15W");
    expect(shopeeQuery("ก".repeat(30) + " " + "ข".repeat(30)).length).toBeLessThanOrEqual(48);
  });
  it("swaps the TikTok basket lines for the Shopee link", () => {
    const caption = ["ของมันต้องมี ✨", "นาฬิกาหัวเตียง", "", "🛒 กดตะกร้าด้านล่างในคลิปนี้ได้เลย", "ราคาและโปรโมชันดูที่ตะกร้า", "คลิปนี้สร้างด้วย AI จากภาพสินค้าใน TikTok Shop · ลิงก์ในตะกร้า", "#นาฬิกา #ป้ายยา #TikTokShopTH #ของดีบอกต่อ"].join("\n");
    const text = shopeeSocialText(caption, match);
    expect(text.caption).toContain("🛒 ดูสินค้าใน Shopee: https://s.shopee.co.th/4Vf1TuuE3l");
    expect(text.caption).not.toMatch(/ตะกร้า|TikTokShop/);
    expect(text.caption).toContain("มีลิงก์ affiliate");
    expect(text.caption.split("\n").at(-1)).toBe("#นาฬิกา #ป้ายยา #ของดีบอกต่อ #ShopeeTH");
    expect(text.comment).toBe("🛒 ลิงก์สินค้า (Shopee): https://s.shopee.co.th/4Vf1TuuE3l");
  });
});

describe("28 Dec 15:45: search words from the phone thread's 59 saved Shopee names", () => {
  it("leaves out the slogan before |, shop words, a material's share and praise words", () => {
    expect(shopeeQuery("Carry On Backpack | Tpartner Navis กระเป๋าเป้เดินทาง ใส่ Notebook 17 นิ้ว")).toMatch(/^Tpartner Navis /);
    expect(shopeeQuery("ขายดีอันดับ 1 | Tpartner Maxxie กระเป๋าเดินทาง PP100% ล้อหมุน 360 องศา 20/24/29 นิ้ว")).toMatch(/^Tpartner Maxxie /);
    expect(shopeeQuery("[พร้อมส่งในไทย] กระเป๋าเดินทาง ชาร์จ USB Baggage PC100% 20 นิ้ว")).not.toMatch(/PC100|พร้อมส่ง/);
    expect(shopeeQuery("เครื่องหนีบผมเงา Super Professional Premium Cupicute JMF-ET 9932")).toBe("เครื่องหนีบผมเงา Cupicute JMF-ET 9932");
    expect(shopeeQuery("มีส่งทันที ONKE Faymar รุ่นที่ 3")).toBe("ONKE Faymar รุ่นที่ 3");
    expect(shopeeQuery("VILILY น้ำหอม | กลิ่น White Bloom 30ml")).toMatch(/^VILILY .*White Bloom 30ml$/);
  });
});

describe("28 Dec 16:12: names that lead with different brands", () => {
  it("refuses AENXRD as ANCHI, keeps two-language brands, a shop name in front and styled letters", async () => {
    const { brandClashWhy, matchRefused } = await import("./shopee-match");
    expect(brandClashWhy("AENXRD จักรยานพับได้ 20 นิ้ว เกียร์ 7 สปีด", "ANCHI จักรยานพับได้ 20 นิ้ว เกียร์ 7 สปีด")).toMatch(/another brand/);
    expect(matchRefused("AENXRD จักรยานพับได้ 20 นิ้ว", { title: "ANCHI จักรยานพับได้ 20 นิ้ว", itemId: "27654680603" })).toBe(true);
    expect(brandClashWhy("TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML", "Time Phoria Lunara Frost 3D Lip Gloss 4ml ไทม์ฟอเรีย ลูนาร่า ฟรอสต์")).toBeNull();
    expect(brandClashWhy("ไทม์ฟอเรีย ลิปกลอส ลูนาร่า ฟรอสต์", "Time Phoria Lunara Frost 3D Lip Gloss")).toBeNull();
    expect(brandClashWhy("usmile P10 แปรงสีฟันไฟฟ้า", "MyShopTH usmile P10 แปรงสีฟันไฟฟ้า")).toBeNull();
    expect(brandClashWhy("Orsen by Eloop E29 แบตสำรอง", "Eloop E29 Orsen แบตสำรอง 20000mAh")).toBeNull();
    expect(brandClashWhy("AUTOBOT Scrubbot หุ่นยนต์ขัดพื้น", "𝗔𝗨𝗧𝗢𝗕𝗢𝗧 Scrubbot หุ่นยนต์ถูพื้น")).toBeNull();
    expect(brandClashWhy("Tpartner Navis กระเป๋าเป้เดินทาง", "Carry On Backpack | Tpartner Navis กระเป๋าเป้เดินทาง")).toBeNull();
  });
});
