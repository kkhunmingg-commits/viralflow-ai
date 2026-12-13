import { describe, expect, it } from "vitest";
import { productCaption } from "./script";
const items = [
  ["**NEW Package** Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml. 3 ขวด", "GENERAL", ["ขนาด 15 ml. 3 ขวด"]],
  ["YOOLE 5 in 1 High-Speed Air Styler ไดร์เป่าผม แปรงหวีไฟฟ้า ม้วนผมยืดผม เพิ่มวอลลุ่ม เป่าผมแห้งพร้อมไอออนลบ", "GENERAL", ["ม้วนผมยืดผม", "เพิ่มวอลลุ่ม", "เป่าผมแห้งพร้อมไอออนลบ"]],
  ["เครื่องสั่นสลายไขมัน Vibration Plate เครื่องออกกำลังกาย แบบยืน", "GENERAL", ["เครื่องออกกำลังกาย แบบยืน"]],
  ["[รับประกัน 3 ปี] Tpartner Pro II กระเป๋าเดินทางฝาเปิดหน้า Front Open Carry On ใส่ Laptop 14 นิ้ว ซิปขยาย TSA Lock ล้อ Hinomoto 360° 18/20/24/29 นิ้ว", "FASHION", ["3 ปี Tpartner Pro II กระเป๋าเดินทางฝาเปิดหน้า", "Front Open Carry On ใส่ Laptop 14 นิ้ว ซิปขยาย", "TSA Lock ล้อ Hinomoto 360° 18 20 24 29 นิ้ว"]],
  ["Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume นั่งเพลิน นอนสบาย ใช้งานได้หลายแบบ", "GENERAL", ["ปรับนอนได้", "รุ่น Lume นั่งเพลิน", "นอนสบาย", "ใช้งานได้หลายแบบ"]],
  ["เตาอบไฟฟ้า Seagull 60 ลิตร ปรับไฟบนล่างได้", "HOME_KITCHEN", ["ความจุ 60 ลิตร", "ปรับไฟบนล่างและอุณหภูมิได้"]],
] as const;
describe("13 Dec: post text = product, details, ad line and its own tags only (Lucky's Seagull example)", () => {
  it("writes four lines from the listing", () => {
    for (const [title, family, facts] of items) {
      const c = productCaption({ title, facts: [...facts], family, platform: "TIKTOK" });
      expect(c.caption).not.toMatch(/ตะกร้า|ป้ายยา|TikTokShop|ViralFlow|http|คอมเมนต์|affiliate|AI|ที่สุด|อันดับ\s*1|100\s*%|การันตี|สลายไขมัน/);
      expect(c.hashtags.length).toBeGreaterThanOrEqual(4); expect(c.hashtags.length).toBeLessThanOrEqual(6);
      expect(c.caption.split("\n").length).toBe(4);
    }
  });

  it("names type, brand and model/size on line 1 and tags the brand", () => {
    const one = (title: string, facts: string[], family = "GENERAL" as const) => productCaption({ title, facts, family, platform: "TIKTOK" });
    expect(one("เตาอบไฟฟ้า Seagull 60 ลิตร ปรับไฟบนล่างได้", ["ความจุ 60 ลิตร"]).caption.split("\n")[0]).toBe("เตาอบไฟฟ้า Seagull 60 ลิตร 🍰");
    expect(one("Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume", []).caption.split("\n")[0]).toBe("โซฟาเบด Solomon รุ่น Lume 🛋️");
    expect(one("**NEW Package** Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml. 3 ขวด", []).hashtags[0]).toBe("#MadameFin");
    expect(productCaption({ title: "YOOLE ไดร์เป่าผม", facts: [], family: "GENERAL", platform: "SHOPEE" as never, link: "https://s.shopee.co.th/x" }).caption).toMatch(/\nดูสินค้า: https:\/\/s\.shopee\.co\.th\/x$/);
  });
});