import { describe, expect, it } from "vitest";
import { factCandidates } from "./source";
import { tiktokProductPage } from "./capture";
import { dimensionsSaid, dimensionsWritten, furnitureDimensions, isFurniture, productCaption, speechSeconds, writeProductClip } from "./script";

const base = { platform: "TIKTOK" as const, link: "https://shop.tiktok.com/view/product/1", imageCount: 1, presenterIndex: 0 };

describe("17 Dec (Lucky): furniture clips say their width × length × height", () => {
  it("knows furniture from the name or the shop's category, not bedding or lamps", () => {
    for (const t of ["Thames รุ่น BEDDY Sofa Bed โซฟาเบด", "ที่นอนยางพารา 5 ฟุต", "โต๊ะทำงาน ไม้", "ตู้เสื้อผ้า 2 บาน", "ชั้นวางของ 4 ชั้น", "เก้าอี้สำนักงาน"]) expect(isFurniture(t), t).toBe(true);
    for (const t of ["ผ้าปูที่นอน 6 ฟุต", "ตู้เย็น 2 ประตู", "โคมไฟตั้งโต๊ะ LED", "ปลอกหมอน", "หวีไฟฟ้า"]) expect(isFurniture(t), t).toBe(false);
    expect(isFurniture("Trikings รุ่น Cloud", "เฟอร์นิเจอร์")).toBe(true);
  });

  it("reads the listing's own numbers and labels, never guesses", () => {
    const said = (t: string) => { const d = furnitureDimensions(t); return d && dimensionsSaid(d); };
    expect(said("ขนาด กว้าง 100 ยาว 200 สูง 70 ซม.")).toBe("ขนาด กว้าง 100 ยาว 200 สูง 70 เซนติเมตร");
    expect(said("ขนาด: กว้าง 100 cm. ลึก 60 cm. สูง 75 cm.")).toBe("ขนาด กว้าง 100 ลึก 60 สูง 75 เซนติเมตร");
    expect(said("W120 x D60 x H75 cm")).toBe("ขนาด กว้าง 120 ลึก 60 สูง 75 เซนติเมตร");
    expect(said("ขนาด (ยาว x กว้าง x สูง) 200 x 100 x 70 ซม.")).toBe("ขนาด ยาว 200 กว้าง 100 สูง 70 เซนติเมตร");
    expect(said("ขนาด 200x100x70 ซม.")).toBe("ขนาด 200 คูณ 100 คูณ 70 เซนติเมตร");
    expect(said("กว้าง 90 ยาว 190 หนา 8")).toBe("ขนาด กว้าง 90 ยาว 190 สูง 8 เซนติเมตร");
    expect(said("Thames รุ่น BEDDY Sofa Bed โซฟาเบด โซฟาปรับนอนได้ แถมฟรี! หมอน2ใบ")).toBeNull();
    expect(said("ใช้งานได้ยาวนาน 10 ปี คุณภาพสูง")).toBeNull();
    expect(dimensionsWritten(furnitureDimensions("กว้าง 100 ยาว 200 สูง 70 ซม.")!)).toBe("ขนาด กว้าง 100 × ยาว 200 × สูง 70 ซม.");
  });

  it("finds the size deep in a seller description, even split over lines", () => {
    const description = ["โซฟาเบดผ้ากำมะหยี่", "ปรับนอนได้ 3 ระดับ", "ส่งฟรี", "a", "b", "c", "d", "e", "f", "g", "รายละเอียดสินค้า", "กว้าง 100 ซม.", "ยาว 200 ซม.", "สูง 70 ซม."].join("\n");
    expect(factCandidates(description, 8, "โซฟาเบด Trikings")[0]).toBe("ขนาด กว้าง 100 × ยาว 200 × สูง 70 ซม.");
    expect(factCandidates(description, 8, "เซรั่มบำรุงผิว")[0]).not.toMatch(/ขนาด กว้าง/);
  });

  it("says the size in the first take, puts it in the prompt and the caption", () => {
    for (const shotSeconds of [8, 10] as const) {
      const script = writeProductClip({ ...base, title: "Trikings Sofa Bed โซฟาเบด ปรับนอนได้", facts: ["ขนาด กว้าง 100 ยาว 200 สูง 70 ซม.", "ผ้ากำมะหยี่ลายลูกฟูก"],
        lengthSeconds: shotSeconds === 10 ? 20 : 16, shotSeconds });
      expect(script.shots[0].narration).toContain("ขนาด กว้าง 100 ยาว 200 สูง 70 เซนติเมตร");
      for (const shot of script.shots) expect(shot.narration).not.toContain("×");
      expect(script.shots[0].prompt).toContain("width 100 cm × length 200 cm × height 70 cm");
      // Meta AI's short prompt keeps the size; the details line gives way first when it runs long.
      if (shotSeconds === 8) expect(script.shots[0].prompt).toMatch(/PRODUCT DETAILS[^\n]*ผ้ากำมะหยี่ลายลูกฟูก/);
      else expect(script.shots[0].prompt.length).toBeLessThanOrEqual(1900);
      expect(script.shots[0].prompt).toMatch(/SHOT: /);
      if (shotSeconds === 10) expect(speechSeconds(script.shots[0].narration)).toBeLessThanOrEqual(9.5);
      expect(script.caption).toContain("📏 ขนาด กว้าง 100 × ยาว 200 × สูง 70 ซม.");
      expect(script.facts[0]).toBe("ขนาด กว้าง 100 × ยาว 200 × สูง 70 ซม.");
      expect(script.furniture).toEqual({ size: "ขนาด กว้าง 100 × ยาว 200 × สูง 70 ซม." });
      expect(script.compliance.issues.join(" ")).not.toMatch(/SIZE_MISSING/);
    }
    // A remake from the kept facts says the same size again.
    const first = writeProductClip({ ...base, title: "Trikings Sofa Bed โซฟาเบด", facts: ["กว้าง 100 ยาว 200 สูง 70 ซม."], lengthSeconds: 10, shotSeconds: 10 });
    const remake = writeProductClip({ ...base, title: "Trikings Sofa Bed โซฟาเบด", facts: first.facts, lengthSeconds: 10, shotSeconds: 10, variant: 1 });
    expect(remake.shots[0].narration).toContain("ขนาด กว้าง 100 ยาว 200 สูง 70 เซนติเมตร");
    expect(productCaption({ title: "Trikings Sofa Bed โซฟาเบด", facts: first.facts, family: first.family, platform: "TIKTOK" }).caption).toContain("📏 ขนาด กว้าง 100");
  });

  it("marks furniture with no size, so no clip is made", () => {
    const script = writeProductClip({ ...base, title: "Thames รุ่น BEDDY Sofa Bed โซฟาเบด โซฟาปรับนอนได้", facts: [], lengthSeconds: 10, shotSeconds: 10 });
    expect(script.furniture).toEqual({ size: null });
    expect(script.compliance.status).toBe("REVIEW");
    expect(writeProductClip({ ...base, title: "เซรั่มบำรุงผิว Glow Serum 30ml", facts: [], lengthSeconds: 10, shotSeconds: 10 }).furniture).toBeUndefined();
  });

  it("reads the size a TikTok Shop product page gives (specifications as name: value)", () => {
    expect(tiktokProductPage("https://shop.tiktok.com/th/pdp/1729384756")).toBe(true);
    expect(tiktokProductPage("https://shop.tiktok.com/view/product/1729384756")).toBe(true);
    expect(tiktokProductPage("https://evil.example/th/pdp/1729384756")).toBe(false);
    const page = ["Thames รุ่น BEDDY Sofa Bed", "แบรนด์: Thames", "วัสดุ: ผ้ากำมะหยี่", "ขนาด: 200 x 90 x 40 ซม. (ยาว x กว้าง x สูง)", "ปรับนอนได้"].join("\n");
    expect(factCandidates(page, 8, "Thames รุ่น BEDDY Sofa Bed โซฟาเบด")[0]).toBe("ขนาด ยาว 200 × กว้าง 90 × สูง 40 ซม.");
  });
});
