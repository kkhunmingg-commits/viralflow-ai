import { describe, expect, it } from "vitest";
import { META_PROMPT_MAX, isBedding, productColour, productLookLine, productSize, writeProductClip } from "./script";
import { roomFor } from "./scene-match";

const input = { platform: "TIKTOK" as const, link: "https://shop.tiktok.com/x", facts: ["นุ่มลื่น"], imageCount: 1 };

// 26 Dec (Lucky: "ยังมีสินค้าที่เจนออกมาไม่ตรงปกหลายชิ้น"): real clips from 25-26 Dec.
describe("product clips stay true to the listing (ตรงปก)", () => {
  it("shows a soundbar as a long bar under a TV, never a small speaker held up (27 Dec, Acer OSK221)", async () => {
    const { sizeLine, productSize } = await import("./script");
    const title = "Acer ลำโพงซาวด์บาร์ OSK221 Soundbar บลูทูธ";
    expect(productSize(title)).toBe("LARGE");
    expect(sizeLine(productSize(title), true, title)).toMatch(/long, slim, low soundbar.*under a TV.*Never a short or round portable speaker/);
  });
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

describe("Shopee tag is the same model (26 Dec)", () => {
  it("never takes another รุ่น of the same brand", async () => {
    const { modelName, modelNameClash } = await import("./shopee-match");
    expect(modelName("KULTHIRA รุ่น ผ้าแพรsilk cotton ปักลายซูพีเรีย นุ่มลื่น เย็นสบาย รุ่นขายดี!! Bestseller")).toBe("ผ้าแพรsilk");
    expect(modelNameClash("KULTHIRA รุ่น ผ้าแพรsilk cotton ปักลายซูพีเรีย นุ่มลื่น เย็นสบาย รุ่นขายดี!! Bestseller",
      "KULTHIRA รุ่น Cotton Two tone ชุดเครื่องนอน คอตตอน หนานุ่มฟู ห่มอุ่น รุ่นขายดี!! Bestseller")).toBe(true);
    expect(modelNameClash("KULTHIRA รุ่น Elegance Collection เซ็ตผ้าปู & ปลอกผ้านวม ครบเซ็ต 7 ชิ้น",
      "KULTHIRA รุ่น Elegance Collection เซ็ตผ้าปู & ปลอกผ้านวม ครบเซ็ต 7 ชิ้น เกรดโรงแรม 5 ดาว รุ่นใหม่")).toBe(false);
    // "รุ่นที่ 15" is a generation (checked elsewhere), "รุ่นขายดี" is a shop word, one name without a model is not a clash.
    expect(modelNameClash("【ONKE】รองเท้าวิ่ง Century รุ่นที่ 15", "【ONKE】รองเท้าวิ่ง Century รุ่นที่ 15 ยูนิเซ็กส์")).toBe(false);
    expect(modelNameClash("ZENTIA Marshmallow Collection เซ็ทผ้าปูที่นอน", "ZENTIA เซ็ทผ้าปูที่นอน + ผ้านวม รุ่น Marshmallow")).toBe(false);
    expect(modelNameClash("ZENTIA รุ่น ZN เซ็ทผ้าปู", "ZENTIA รุ่น ZNU เซ็ทผ้าปู")).toBe(false);
  });
});

describe("a right clip shown with a cut strip is not another model (27 Dec)", () => {
  it("KULTHIRA ผ้าแพรsilk ปักลายซูพีเรีย shown as \"รุ่นผ้าแพร…\" is right", async () => {
    const { modelNameClash } = await import("./shopee-match");
    const clip = "KULTHIRA รุ่น ผ้าแพรsilk cotton ปักลายซูพีเรีย นุ่มลื่น เย็นสบาย รุ่นขายดี!! Bestseller";
    expect(modelNameClash(clip, "KULTHIRA ชุดเครื่องนอน รุ่นผ้าแพร")).toBe(false);
    expect(modelNameClash(clip, "KULTHIRA ชุดเครื่องนอน รุ่นผ้าแพรsilk cotton ปักลายซูพีเรีย")).toBe(false);
  });
});

describe("one brand, another kind of bag (27 Dec)", () => {
  it("a BAGSMART backpack is never matched to a BAGSMART cosmetics organiser", async () => {
    const { modelNameClash } = await import("./shopee-match");
    expect(modelNameClash("BAGSMART กระเป๋าเป้สะพายหลัง ใส่แล็ปท็อป 15.6 นิ้ว รุ่นใหม่พร้อมโบว์", "BAGSMART กระเป๋าจัดระเบียบเครื่องสำอางและเครื่องใช้ในห้องน้ำแบบอเนกประสงค์ความจุขนาดใหญ่สำหรับการเดินทาง")).toBe(true);
    expect(modelNameClash("BAGSMART กระเป๋าเป้สะพายหลังสไตล์สตรี 15.6 นิ้ว", "BAGSMART กระเป๋าเป้สะพายหลังสไตล์สตรี 15.6 นิ้ว - ความจุใหญ่")).toBe(false);
    expect(modelNameClash("Tpartner กระเป๋าเดินทาง รุ่น Duraguard 24 นิ้ว", "Tpartner กระเป๋าเดินทางล้อลาก รุ่น Duraguard")).toBe(false);
  });
});

describe("an exercise bike is not a blender (27 Dec)", () => {
  it("RIFOAM เครื่องปั่นจักรยาน gets the bike's caption words", async () => {
    const mod = await import("./script");
    const title = "RIFOAM เครื่องปั่นจักรยาน Spinning Bike จักรยานออกกำลังกาย ปรับระดับได้";
    const clip = mod.writeProductClip({ title, facts: [], lengthSeconds: 10 } as never);
    const caption = JSON.stringify(clip);
    expect(caption).not.toMatch(/สมูทตี้|น้ำผลไม้|#เครื่องครัว/);
  });
});
