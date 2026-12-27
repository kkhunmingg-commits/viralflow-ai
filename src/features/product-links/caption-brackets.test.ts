import { describe, expect, it } from "vitest";
import { cleanTitle, productCaption } from "./script";

const cap = (title: string) => productCaption({ title, facts: [], family: "OTHER" as never, platform: "TIKTOK" });

describe("28 Dec: a brand in brackets stays, promo tags go", () => {
  it("keeps [LYO] and never makes ml the brand or a tag", () => {
    const c = cap("[LYO] แฮร์โทนิค ขนาด 30 ml. | HAIR TONIC 30 ml.");
    expect(c.hashtags).toContain("#LYO");
    expect(c.hashtags.some(t => /^#ml$/i.test(t))).toBe(false);
    expect(c.caption.split("\n")[0].startsWith("ml")).toBe(false);
  });
  it("keeps 【ONKE】, drops [HOT], [Live] and [✨แบตอึดสุด 365 วัน]", () => {
    expect(cap("【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์ Faymar รุ่นที่ 3").hashtags).toContain("#ONKE");
    expect(cleanTitle("[HOT]ANKER Soundcore Space 2 หูฟังครอบหู")).not.toMatch(/HOT/);
    expect(cleanTitle("[Live] CAMEL เครื่องซักผ้ามินิ")).not.toMatch(/Live/);
    expect(cleanTitle("[✨แบตอึดสุด 365 วัน] usmile Y1S แปรงสีฟันไฟฟ้า")).toBe("usmile Y1S แปรงสีฟันไฟฟ้า");
    expect(cap("แปรงสีฟันไฟฟ้า usmile P10 Electric กันน้ำ IPX7").hashtags).toContain("#usmile");
  });
});
