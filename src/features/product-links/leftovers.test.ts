import { describe, expect, it } from "vitest";
import { factsFromTitle } from "@/features/tiktok-shop/items";
import { speakableFact, writeProductClip } from "./script";

export const titles = [
  "Duchess - เครื่องชงกาแฟสด รุ่น CM1480B/W สีดำ ขาว Automatic Coffee Machine",
  "CAMEL หม้อหุงข้าว รุ่น CRC18 ขนาด 1.8 ลิตร สีขาว Rice Cooker",
  "Sukkaii ผงมัทฉะ 100 กรัม Premium Matcha Powder",
  "ANLAN เครื่องนวดหน้า EMS รุ่น 01-AGZMY03-02G สีชมพู Face Massager",
  "BAGSMART กระเป๋าจัดระเบียบเครื่องสำอาง Toiletry Bag สีดำ สีเบจ สีชมพู",
  "Orsen EW55 แบตสำรอง 20000mAh PD 22.5W Fast Charge สีดำ",
  "PURINA ONE อาหารแมว สูตร Indoor 6.6 กก.",
];
const write = (title: string, lengthSeconds: 10 | 60) => writeProductClip({ platform: "TIKTOK", link: "x", imageCount: 1, shotSeconds: 10, variant: 0, title, facts: factsFromTitle(title, 6), lengthSeconds });

describe("28 Dec: a 60 s line is never padded with leftover title text", () => {
  it("says no model code, colour list or English run after the name", () => {
    for (const title of titles) {
      const lines = write(title, 60).shots.map(s => s.narration);
      for (const line of lines) expect(line, title).not.toMatch(/รุ่น|สีดำ|สีขาว|สีชมพู|Automatic|Machine|Cooker|Premium|Powder|Massager|Toiletry|Charge|เครื่องส /);
    }
    expect(write(titles[0], 60).shots[3].narration).toBe("ได้กาแฟแก้วนึงแล้ว จิบได้เลย ดูต่ออีกนิดนะ จะได้เห็นชัด ๆ");
    expect(write(titles[3], 60).shots.map(s => s.narration).join()).not.toMatch(/พนักเก้าอี้|02 กรัม/);
  });
  it("still says a plain Thai fact", () => {
    expect(speakableFact("หมุนได้ 360 องศา")).toBe(true);
    expect(speakableFact("ขนาด 1.8 ลิตร หม้อเคลือบ")).toBe(true);
    expect(speakableFact("รุ่น CM1480B W สีดำ ขาว Automatic Coffee Machine")).toBe(false);
  });
});
