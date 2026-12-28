import { describe, expect, it } from "vitest";
import { categoryPlaybook } from "@/features/creative/category-insight";
import { roomsFor } from "./scene-match";
import { productUse } from "./reels-uses";

const family = (title: string) => categoryPlaybook("", title).family;

describe("28 Dec: names that read as the wrong family", () => {
  it("เหมาะ, หมายเลข, BLACKDOG and AeroCat are not pets", () => {
    for (const t of ["Orsen EW55 แบตสำรอง เหมาะกับการเดินทาง", "Momcozy เครื่องปั๊มนม เหมาะสำหรับคุณแม่", "Redchef กระทะ หมายเลข 1", "BLACKDOG ไฟฉายแคมป์", "LG AeroCat เครื่องฟอกอากาศ"]) {
      expect(family(t), t).not.toBe("PET");
      expect(roomsFor(t).map(r => r.id), t).not.toContain("PET_HOME");
    }
    for (const t of ["ที่นอนหมาและแมว", "ชามน้ำสุนัข", "Cat tree for your cat"]) expect(family(t), t).toBe("PET");
  });
  it("ํ + า typed apart is ำ", () => {
    const t = "Ninja Crispi เครื่องท\u0E4D\u0E32อาหาร";
    expect(family(t)).not.toBe("FOOD_SNACK");
    expect(productUse(t).pack).toBeFalsy();
  });
  it("machines, pet food and hair food are not the presenter's food", () => {
    for (const t of ["OUMEIBANG แก้วปั่นอาหารพกพา มีระบบล็อคกันเด็ก", "เครื่องชั่งอาหารดิจิตอล", "ชอปเปอร์บดกระเทียมไร้สาย เครื่องเตรียมอาหาร"]) {
      expect(family(t), t).toBe("HOME_KITCHEN");
      expect(productUse(t).say, t).not.toMatch(/ชิม/);
    }
    for (const t of ["PURINA ONE อาหารแมว 6.6 กก.", "ขนมแมวเลีย 20 ซอง"]) { expect(family(t), t).toBe("PET"); expect(productUse(t).say, t).not.toMatch(/ชิม/); }
    expect(family("Miffilkoar แชมพู อาหารผม")).toBe("BEAUTY");
  });
  it("a vitamin in a cream, soap or sprayer is not a supplement; a supplement stays one", () => {
    for (const t of ["สบู่วิตามินซี", "โลชั่นวิตามินอี", "ครีมวิตามินบี3", "แผ่นมาส์กหน้าวิตามินซี"]) expect(family(t), t).toBe("BEAUTY");
    expect(family("Parin OXY JET เครื่องพ่นน้ำ วิตามิน")).not.toBe("HEALTH_SUPPLEMENT");
    expect(family("วิตามินซี 1000 มก. 30 เม็ด")).toBe("HEALTH_SUPPLEMENT");
    expect(family("เวเฟอร์ขนมสอดไส้ครีม")).toBe("FOOD_SNACK");
  });
  it("webcams, bags, softener and fish skin are not beauty", () => {
    for (const t of ["EMEET เว็บแคม AI Beauty", "กระเป๋าเดินทาง 14 นิ้ว cosmetic case", "กระเป๋าเครื่องสำอาง", "BCD น้ำยาปรับผ้านุ่ม กลิ่น beauty", "ขนมหนังปลาแซลมอนกรอบ Crispy Salmon Skin"]) expect(family(t), t).not.toBe("BEAUTY");
    expect(family("เซรั่มบำรุงผิว แถมกระเป๋า")).toBe("BEAUTY");
  });
  it("a beauty device is never applied like a cream", () => {
    for (const t of ["ANLAN EMS เครื่องนวดยกกระชับ", "XSKIN IPL เครื่องกำจัดขน", "FULI RubyWave", "Parin Skin Glow", "LED mask beauty device"]) {
      const use = productUse(t);
      expect(`${use.say} ${use.say2}`, t).not.toMatch(/ทา|ครีม|แปะ/);
      expect(use.show, t).not.toMatch(/smoothing|dabbing|squeezing|applying/);
    }
  });
});
