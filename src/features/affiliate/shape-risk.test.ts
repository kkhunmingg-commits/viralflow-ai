import { describe, expect, it } from "vitest";
import { manyVariants, preferSafeShapes, shapeRisk } from "./shape-risk";

describe("shapeRisk", () => {
  it("puts packaged goods first, simple items next, appliances, electronics and bags last", () => {
    expect(shapeRisk("Llamito ผงคาเคาออร์แกนิค 250 กรัม")).toBe(0);
    expect(shapeRisk("CeraVe โลชั่นบำรุงผิว 473ml")).toBe(0);
    expect(shapeRisk("ANKER Soundcore Space 2 หูฟังครอบหู ANC")).toBe(1);
    expect(shapeRisk("KULTHIRA รุ่น Elegance Collection เซ็ตผ้าปู & ปลอกผ้านวม ครบเซ็ต 7 ชิ้น")).toBe(1);
    expect(shapeRisk("ONKE รองเท้าวิ่ง Faymar รุ่นที่ 3")).toBe(1);
    expect(shapeRisk("PLAYBOY นาฬิกาข้อมือผู้ชาย 3535")).toBe(1);
    expect(shapeRisk("HAN RIVER หม้อทอดไร้น้ำมัน 8L")).toBe(2);
    expect(shapeRisk("CAMEL เครื่องปั่นน้ำผลไม้ 1.5 ลิตร")).toBe(2);
    expect(shapeRisk("JisuLife Life10S พัดลมพกพา")).toBe(2);
    expect(shapeRisk("PLAYBOY รุ่น MILDIS Monogram Knit Hobo Tote กระเป๋า")).toBe(2);
    expect(shapeRisk("MAONO DM40 ไมโครโฟน USB")).toBe(2);
    expect(shapeRisk("LUKA กระเป๋าเดินทาง 24 นิ้ว ล้อหมุน 360")).toBe(2);
    expect(shapeRisk("RIFOAM เครื่องสั่นสลายไขมัน")).toBe(2);
  });
  it("orders by group, keeps the ranking inside each, leaves nothing out", () => {
    const t = (title: string) => ({ product: { title } });
    const order = preferSafeShapes([t("ไมโครโฟน A"), t("กระเป๋า B"), t("หูฟัง C"), t("ครีมกันแดด D 50ml"), t("รองเท้า E")]).map(p => p.product.title);
    expect(order).toEqual(["ครีมกันแดด D 50ml", "หูฟัง C", "รองเท้า E", "ไมโครโฟน A", "กระเป๋า B"]);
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
