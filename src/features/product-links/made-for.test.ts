import { describe, expect, it } from "vitest";
import { categoryPlaybook } from "@/features/creative/category-insight";
import { factsFromTitle } from "@/features/tiktok-shop/items";
import { writeProductClip } from "./script";
import { productUse } from "./reels-uses";

const machines = ["Duchess เครื่องชงกาแฟสด รุ่น CM1480B/W", "Duchess Coffee Machine CM1480", "เครื่องบดกาแฟไฟฟ้า", "CAMEL หม้อหุงข้าว 1.8 ลิตร", "เครื่องทำน้ำแข็ง 12 กก.",
  "TIXX เครื่องปั่นน้ำผลไม้ พกพา", "HAIER ตู้เย็น 2 ประตู", "กาต้มน้ำไฟฟ้า ชงกาแฟ", "เครื่องทำขนมปังอัตโนมัติ", "แก้วกาแฟเก็บความเย็น 500ml", "กล่องใส่อาหาร 4 ช่อง", "เครื่องซีลอาหาร สูญญากาศ", "ที่ให้อาหารแมวอัตโนมัติ 4L"];
const eaten = ["กาแฟ 3in1 ขนาด 20 ซอง", "Q RUSS กาแฟปรุงสำเร็จ 10 ซอง แถมแก้ว", "แคปซูลกาแฟ สำหรับเครื่องชงกาแฟ", "โจ๊กข้าวหอมมะลิ ไม่ต้องต้ม", "หม่าล่าหม้อไฟ อาหารกึ่งสำเร็จรูป", "PURINA ONE อาหารแมว 6.6 กก.", "กาก้า ผงคาเคา 250 กรัม"];

describe("28 Dec: a machine named after what it makes is not that food", () => {
  it("machines and containers are never food", () => {
    for (const t of machines) {
      expect(categoryPlaybook("", t).family, t).not.toMatch(/FOOD_SNACK|HEALTH_SUPPLEMENT/);
      if (!t.startsWith("แก้ว")) expect(productUse(t).pack, t).toBeFalsy(); // a cup is held in the hand
      expect(productUse(t).say, t).not.toMatch(/กาแฟลงแก้ว|ชิม|คนให้เข้ากัน/);
    }
  });
  it("food and drink stay food", () => {
    for (const t of eaten.slice(0, 3)) expect(categoryPlaybook("", t).family, t).toBe("FOOD_SNACK");
    for (const t of eaten.filter(t => !t.includes("แมว"))) expect(productUse(t).pack, t).toBe(true);
  });
  it("the coffee machine stands on the counter and brews into a cup, in every length", () => {
    const title = machines[0];
    for (const [lengthSeconds, shotSeconds] of [[10, 10], [30, 10], [24, 8], [60, 10]] as const) {
      const s = writeProductClip({ platform: "TIKTOK", link: "x", imageCount: 1, shotSeconds, variant: 0, title, facts: factsFromTitle(title, 6), lengthSeconds });
      expect(s.family).toBe("HOME_KITCHEN");
      for (const shot of s.shots) {
        expect(shot.prompt).not.toMatch(/held in one hand|SIZE: SMALL/);
        expect(shot.narration).not.toMatch(/ใส่กาแฟลง|เติมน้ำร้อน|เป็นกาแฟ(?! *เครื่อง)/);
      }
      if (lengthSeconds === 60) expect(s.shots[2].narration).toContain("กดชง");
    }
  });
});
