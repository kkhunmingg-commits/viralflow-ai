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
