import { describe, expect, it } from "vitest";
import { META_PROMPT_MAX, isBedding, productColour, productLookLine, productSize, writeProductClip } from "./script";
import { roomFor } from "./scene-match";

const input = { platform: "TIKTOK" as const, link: "https://shop.tiktok.com/x", facts: ["นุ่มลื่น"], imageCount: 1 };

// 26 Dec (Lucky: "ยังมีสินค้าที่เจนออกมาไม่ตรงปกหลายชิ้น"): real clips from 25-26 Dec.
describe("product clips stay true to the listing (ตรงปก)", () => {
  it("shows bedding spread on a bed in the bedroom, never as a box held up", () => {
    for (const title of ["KULTHIRA รุ่น Premium Luxury ผ้า Tencel 100% ผลิตจากใยไผ่ออแกนิค นุ่มลื่นเป็นพิเศษ 2 เท่า!!",
      "KULTHIRA รุ่น Cotton หนานุ่ม ฟู ห่มอุ่น เนื้อผ้าคอตตอน 100% หนา นุ่มฟู เกรดพรีเมี่ยม รุ่นขายดี!! Bestseller",
      "MAPLE'S ผ้าปู​กันไรฝุ่น (สีSetA) 7.5ฟุต​ 8ฟุต 8.5ฟุต 9ฟุต"]) {
      expect(isBedding(title), title).toBe(true);
      expect(productSize(title), title).toBe("LARGE");
      expect(roomFor(title, null, 1)?.id, title).toBe("BEDROOM");
      const shot = writeProductClip({ ...input, title, lengthSeconds: 30, shotSeconds: 10, presenterIndex: 0 }).shots[0];
      expect(shot.prompt).toMatch(/spread neatly over a whole full-size bed/);
      expect(shot.prompt).not.toMatch(/held up beside the cheek|rests on the table/);
      expect(shot.prompt.length).toBeLessThanOrEqual(META_PROMPT_MAX);
    }
    expect(isBedding("หม้อทอดไร้น้ำมัน 5 ลิตร")).toBe(false);
  });

  it("names one colour only when the product name gives exactly one", () => {
    expect(productColour("CBG Medical IPL Classic SONA II White | เครื่องกำจัดขน IPL")).toBe("white");
    expect(productColour("กระเป๋าเป้ สีดำ กันน้ำ")).toBe("black");
    expect(productColour("ไดร์เป่าผม Rose Gold 2000W")).toBe("rose gold");
    expect(productColour("เครื่องหนีบผม สีชมพู สีดำ สีม่วง")).toBeNull();
    expect(productColour("ครีมทาผิวขาว ออร่า")).toBeNull();
    expect(productColour("YOOLE ไดร์เป่าผมความเร็วสูง High Speed Hair Dryer")).toBeNull();
    expect(productLookLine("Anker Soundcore สีขาว")).toMatch(/in its white colour/);
  });

  it("every take says: the main product of a banner, in one colour, never the banner or a box", () => {
    for (const shotSeconds of [8, 10] as const) {
      const script = writeProductClip({ ...input, title: "[HOT]ANKER Soundcore Liberty 5 ANC 3.0 หูฟังบลูทูธ White", lengthSeconds: 30, shotSeconds, presenterIndex: 1 });
      for (const shot of script.shots) {
        expect(shot.prompt).toMatch(/exact product \(ตรงปก\)/);
        expect(shot.prompt).toMatch(/one colour/);
        expect(shot.prompt).toMatch(/never the banner/);
        if (shotSeconds === 10) expect(shot.prompt.length).toBeLessThanOrEqual(META_PROMPT_MAX);
      }
    }
  });
});
