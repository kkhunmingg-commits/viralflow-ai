import { describe, expect, it } from "vitest";
import { manyVariants, preferSafeShapes, shapeRisk } from "./shape-risk";

describe("shapeRisk", () => {
  it("sorts the compared clips' kinds", () => {
    expect(shapeRisk("ANKER Soundcore Space 2 หูฟังครอบหู ANC")).toBe(0);
    expect(shapeRisk("KULTHIRA รุ่น Elegance Collection เซ็ตผ้าปู & ปลอกผ้านวม ครบเซ็ต 7 ชิ้น")).toBe(0);
    expect(shapeRisk("HAN RIVER หม้อทอดไร้น้ำมัน 8L")).toBe(0);
    expect(shapeRisk("PLAYBOY รุ่น MILDIS Monogram Knit Hobo Tote")).toBe(1);
    expect(shapeRisk("ONKE รองเท้าวิ่ง Faymar รุ่นที่ 3")).toBe(1);
    expect(shapeRisk("MAONO DM40 ไมโครโฟน USB")).toBe(2);
    expect(shapeRisk("MAIGA K61-PRO คีย์บอร์ดเกมมิ่ง 60%")).toBe(2);
    expect(shapeRisk("DELTON ปั๊มลมไฟฟ้า")).toBe(2);
    expect(shapeRisk("LUKA กระเป๋าเดินทาง 2 ชิ้น")).toBe(2);
    expect(shapeRisk("LUKA กระเป๋าเดินทาง 24 นิ้ว ล้อหมุน 360")).toBe(2);
    expect(shapeRisk("OA รถเข็นพับได้ ตะกร้า")).toBe(2);
  });
  it("moves risky kinds back without leaving them out", () => {
    const t = (title: string) => ({ product: { title } });
    const order = preferSafeShapes([t("ไมโครโฟน A"), t("กระเป๋า B"), t("หูฟัง C"), t("รองเท้า D")]).map(p => p.product.title);
    expect(order).toEqual(["หูฟัง C", "กระเป๋า B", "รองเท้า D", "ไมโครโฟน A"]);
  });
});

describe("28 Dec: names that say several colours", () => {
  it.each([
    ["กระเป๋าเป้ Tpartner Navis มี 4 สี กันน้ำ", true],
    ["เครื่องปั่น CAMEL สีดำ/ขาว/ชมพู", true],
    ["ผ้าปู KULTHIRA คละลาย คละสี", true],
    ["Llamito ผงคาเคาออร์แกนิค 250 กรัม", false],
    ["usmile P10 แปรงสีฟันไฟฟ้า สีขาว", false],
  ])("%s: %s", (title, many) => expect(manyVariants(title as string)).toBe(many));
});
