import { describe, expect, it } from "vitest";
import { offerLine, PERSONAL_USE, REELS_BEAT_TH, speechSeconds, writeProductClip } from "./script";

const base = { platform: "TIKTOK" as const, link: "https://shop.tiktok.com/view/product/1", imageCount: 1, shotSeconds: 10 as const, variant: 0, sceneSeed: 7 };
const title = "Tefal เตารีดไอน้ำ รุ่น FV2C40 กำลังไฟ 2000 วัตต์ แผ่นความร้อนเคลือบเซรามิก ถังน้ำ 270 มล.";
const facts = ["กำลังไฟ 2000 วัตต์", "แผ่นความร้อนเคลือบเซรามิก", "ถังน้ำ 270 มล.", "ปล่อยไอน้ำต่อเนื่อง"];

describe("60-second Reels clip (28 Dec)", () => {
  it("has six scenes: problem, introduce, try, standout, promotion, close", () => {
    const s = writeProductClip({ ...base, title, facts, lengthSeconds: 60, offer: { price: 590, originalPrice: 990 } });
    expect(s.shots.map(x => x.roleTh)).toEqual(Object.values(REELS_BEAT_TH));
    for (const shot of s.shots) expect(shot.prompt).toMatch(/ONE PLACE/);
    expect(s.shots[5].narration).toContain("ราคาหน้าร้าน 990 บาท ตอนนี้เหลือ 590 บาท");
    expect(s.shots[2].narration).toContain("รีดเสื้อ");
    expect(s.shots[6].narration).toMatch(/ตะกร้า/);
    expect(s.compliance.status).not.toBe("REJECT");
    for (const shot of s.shots) expect(speechSeconds(shot.narration)).toBeLessThanOrEqual(7.6); // talks from ~1 s to ~8.6 s, before the 9.5 s cut
    expect(s.cutAt).toBe(9.5);
    expect(s.shots).toHaveLength(7);
    // Opens on an everyday problem that fits the product; the product is not held yet.
    expect(s.shots[0].narration).toContain("เสื้อยังยับ");
    expect(s.shots[0].prompt).toMatch(/product is not held/);
    // The presenter is AI: no scene claims long use or personal results.
    for (const shot of s.shots) expect(shot.narration).not.toMatch(PERSONAL_USE);
  });
  it("never invents a promotion", () => {
    expect(offerLine(null)).toBe("");
    expect(offerLine({ price: 199, originalPrice: 1990 })).toBe("ราคาตอนนี้อยู่ที่ 199 บาท"); // a 90 % "discount" is fake
    const s = writeProductClip({ ...base, title, facts, lengthSeconds: 60 });
    expect(s.shots[5].narration).not.toMatch(/ลด|\d+ บาท/);
    expect(offerLine({ price: 294.8, originalPrice: 690 })).toBe("ราคาหน้าร้าน 690 บาท ตอนนี้เหลือ 295 บาท");
  });
  it("names a true point in the standout scene when the listing has few facts", () => {
    const t = "กาก้า ผงคาเคา Kaka cacao finest (250 กรัม)";
    const s = writeProductClip({ ...base, title: t, facts: ["Kaka cacao finest 250 กรัม"], lengthSeconds: 60, offer: { price: 294.8, originalPrice: 690 } });
    expect(s.shots[4].narration).toContain("เป็นผงโกโก้ ขนาด 250 กรัม");
    expect(s.shots[3].narration).toContain("คนให้เข้ากัน");
    expect(new Set(s.shots.map(x => x.prompt.match(/^PLACE: [^;]+/m)?.[0])).size).toBe(1);
    expect(s.shots[2].narration).toContain("ตักผงใส่แก้วนม");
    expect(s.compliance.status).toBe("PASS");
    for (const shot of s.shots) expect(shot.prompt.length).toBeLessThan(1720); // never cut off at the end
  });
  it("gives every kind of product a sensible try scene", () => {
    const tries: Array<[string, RegExp]> = [
      ["PURINA ONE อาหารแมว 6.6 กก.", /ชาม/],
      ["Kapookthong Chicky Sauce ซอสไก่เบบี๋ สำหรับเด็ก 6 เดือน", /ข้าวบด/],
      ["อินเซ็น น้ำหอมรถยนต์ แบบแขวน", /แขวนในรถ/],
      ["สเปรย์ปุ๋ยผม ออนแคร์ HAIR TONIC ON CARE SPRAY 30 ml.", /หนังศีรษะ/],
      ["TIXX เครื่องปั่นน้ำผลไม้ พกพา เหมาะสำหรับเด็ก", /ผลไม้ลงโถ/],
      ["usmile P10 Electric Toothbrush แปรงสีฟันไฟฟ้า", /แปรง/],
    ];
    for (const [t, re] of tries) {
      const s = writeProductClip({ ...base, title: t, facts: [t], lengthSeconds: 60 });
      expect(s.shots[2].narration, t).toMatch(re);
    }
    const mask = writeProductClip({ ...base, title: "Worshi Angel The Healing facial mask Hyaluron มาส์กหน้า", facts: ["มาส์กหน้า"], lengthSeconds: 60 });
    for (const shot of mask.shots) expect(shot.prompt).toMatch(/SKIN/); // skin care: no before/after
  });
  it("speaks whole sentences: no stacked particles, no result claims, names cut at a sensible word", () => {
    const t = "CareAngela มาส์กหน้าไฮโดรเจล Hydrogel Mask เติมความสดใสให้ผิวหน้า ชุ่มชื้น 5 แผ่น/กล่อง";
    const s = writeProductClip({ ...base, title: t, facts: [t, "เติมความสดใสให้ผิวหน้า", "5 แผ่น/กล่อง"], lengthSeconds: 60, offer: { price: 199, originalPrice: 398 } });
    const all = s.shots.map(x => x.narration).join(" ");
    expect(all).not.toMatch(/ดีย์มาก|(?:อะ|นะ) (?:อะ|นะ)(?: |$)|จริง ๆ นะ|ก่อนกด อะ/);
    expect(all).not.toMatch(/สดใส|ชุ่มชื้น/);
    expect(all).toContain("กล่องละ 5 แผ่น");
    expect(s.shots[2].prompt).toMatch(/its box or sachet as in the photo is the product/);
    expect(s.shots[2].prompt).not.toMatch(/never the banner, a box|pouch/);
    const w = writeProductClip({ ...base, title: "Worshi Angel The Healing facial mask Hyaluron มาส์กหน้า", facts: ["มาส์กหน้า"], lengthSeconds: 60 });
    expect(w.shots[1].narration).not.toMatch(/The(?: |$)|Healing/);
  });
  it("says a true strength from the kind or the title when the listing has no detail", () => {
    const point = (t: string) => writeProductClip({ ...base, title: t, facts: [], lengthSeconds: 60 }).shots[4].narration;
    expect(point("CareAngela มาส์กหน้าไฮโดรเจล 5 แผ่น/กล่อง")).toContain("แผ่นแยกซอง");
    expect(point("เสื้อโปโลผู้หญิงแขนสั้น คอเดนิม")).toContain("กางเกงยีนส์");
    expect(point("HAN RIVER หม้อทอดไร้น้ำมัน 5L")).toContain("ขนาด 5 ลิตร ทำเมนูกินกันทั้งครอบครัวได้");
    expect(point("CAMEL หม้อหุงข้าว 1.5/1.8 ลิตร")).not.toMatch(/1\.8 ลิตร/); // options: no one size is said
  });
  it("keeps the shorter clips as they were", () => {
    const s = writeProductClip({ ...base, title, facts, lengthSeconds: 30, offer: { price: 590, originalPrice: 990 } });
    expect(s.shots).toHaveLength(3);
    expect(s.shots.map(x => x.narration).join(" ")).not.toContain("บาท");
  });
});
