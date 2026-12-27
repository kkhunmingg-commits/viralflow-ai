import { describe, expect, it } from "vitest";
import { basketFrom, brandOf, checkPhrases, pinnedFrom, pinVerdict } from "./pin-check";

describe("Shopee pin check (26 Dec)", () => {
  it("reads what the phone really tagged from the job's note", () => {
    expect(pinnedFrom("โพสต์จริงแล้ว · ปักจริง: MAPLE'S ผ้าปู Satin-Silk รุ่นCooling 990เส้น")).toBe("MAPLE'S ผ้าปู Satin-Silk รุ่นCooling 990เส้น");
    expect(pinnedFrom("โพสต์จริงแล้ว")).toBe("");
    expect(basketFrom("เปิดดูตะกร้าของคลิปแล้ว (แค่ดู) · ตะกร้า: KULTHIRA Mellow · สินค้า: KULTHIRA รุ่น Mellow Line")).toEqual({ basket: "KULTHIRA Mellow", item: "KULTHIRA รุ่น Mellow Line" });
  });
  it("calls another model wrong and nothing read unknown", () => {
    expect(pinVerdict("KULTHIRA รุ่น Elegance Collection ผ้าปู 7 ชิ้น", "KULTHIRA รุ่น Mellow Line ผ้าปูที่นอน")).toBe("wrong");
    expect(pinVerdict("KULTHIRA รุ่น Elegance Collection ผ้าปู 7 ชิ้น", "KULTHIRA รุ่น Elegance Collection ผ้าปูที่นอน 6 ฟุต")).toBe("right");
    expect(pinVerdict("KULTHIRA รุ่น Elegance", " ")).toBe("unknown");
  });
  it("finds the brand and two caption phrases the video page shows", () => {
    expect(brandOf("【ส่งจากคลังไทย】EMEET C60E 4K Webcam")).toBe("EMEET");
    expect(brandOf("Tpartner—กระเป๋าเดินทาง")).toBe("Tpartner");
    const has = checkPhrases("สินค้า MAPLE'S รุ่น Cooling Satin-Silk 990 🔥 ของดีน่าลอง\n#ผ้าปู #shopee");
    expect(has).toHaveLength(2);
    expect(has.every(p => [...p].length >= 4 && !p.startsWith("#"))).toBe(true);
  });
});

describe("27 Dec straightener", () => {
  it("takes a look phrase from the next line when the first has one word", async () => {
    const { checkPhrases, modelCodes, pinVerdict } = await import("./pin-check");
    expect(checkPhrases("สินค้า 🔥\nของดีน่ามีติดบ้าน ✨\nใช้งานง่ายในชีวิตประจำวัน\n#ของใช้").length).toBe(2);
    expect(modelCodes("เครื่องหนีบผม มอก. 1985-2549 CODE 1")).toEqual([]);
    expect(pinVerdict("เครื่องหนีบผมเงา เครื่องหนีบร้อยล้าน CODE 1", "เครื่องหนีบผมช่าง สำหรับมืออาชีพ 9928 CODE 1")).toBe("unknown");
  });
});

describe("27 Dec: the web check takes the phone gate's proof", () => {
  it("judges today's four good posts right and the straightener unknown", async () => {
    const { pinVerdict } = await import("./pin-check");
    expect(pinVerdict("PLAYBOY นาฬิกาผู้ชาย นาฬิกาข้อมือผู้ชาย นาฬิกาแฟชั่น สายสแตนเลส หน้าปัดเรืองแสง เรียบหรู นักธุรกิจ กันน้ำ รับประกัน 1 ปี ของแท้ 100% 3026",
      "PLAYBOY นาฬิกาผู้ชาย กันน้ำ 100% ของแท้ พร้อมกล่อง ดูวันที่ เรืองแสง สายสเตนเลส รับประกัน 3 ปี พร้อมสร้อยข้อมือหนัง สไตล์นักธุรกิจ นาฬิกาชาย ของขวัญวันเกิดผู้ นาฬิกาข้อมือผู้ชาย 3026")).toBe("right");
    expect(pinVerdict("[พร้อมส่ง ส่งใน 24 ชม. ]Zinney แอร์เคลื่อนที่ ขนาด 12000 BTU รุ่น ZNPAC-12A Portable air ถังเก็บน้ำในตัว หน้าจอ LED เย็นเร็ว", "Zinney แอร์เคลื่อนที่ ZNPAC-12A")).toBe("right");
    expect(pinVerdict("VIVA LIFE กาแฟ NEXT LEVEL ชงดื่มดีทุกวันง่ายๆ 3 ขั้นตอน", "สร้างได้ด้วยตัวเรา ✨ VIVA LIFE กาแฟ NEXT LEVEL ง่าย ครบ จบในซองเดียว ☕ ฉีก • ชง • ดื่ม ล็อคหุ่นลีนทุกวัน 💪")).toBe("right");
    expect(pinVerdict("WARRIX รองเท้าวิ่ง รุ่น FLYKNIT รองเท้ากีฬา (WF-253RNACL01)", "WARRIX รองเท้าวิ่ง รุ่น FLYKNIT รองเท้าวิ่ง (WF-253RNACL01)")).toBe("right");
    expect(pinVerdict("เครื่องหนีบผมเงา เครื่องหนีบร้อยล้าน CODE 1", "เครื่องหนีบผมช่าง สำหรับมืออาชีพ 9928 CODE 1")).toBe("unknown");
  });
});

describe("27 Dec KULTHIRA thread count", () => {
  it("another thread count is another product, and a cut name proves nothing by its words", async () => {
    const { pinVerdict } = await import("./pin-check");
    expect(pinVerdict("KULTHIRA ผ้าแพร 3D พิมพ์ลาย 600 เส้นด้าย", "KULTHIRA ชุดเครื่องนอนผ้าแพร Forest พิมพ์ลาย 500 เส้นด้าย")).toBe("wrong");
    expect(pinVerdict("KULTHIRA ผ้าแพร 3D พิมพ์ลาย 600 เส้นด้าย", "KULTHIRA ชุดเครื่องนอนผ้าแพร Forest พิมพ์ลาย")).toBe("unknown");
  });
});
