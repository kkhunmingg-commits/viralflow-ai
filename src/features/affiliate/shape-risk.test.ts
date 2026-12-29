import { describe, expect, it } from "vitest";
import { intimateProduct, manyPieceShape, manyVariants, preferSafeShapes, shapeRisk } from "./shape-risk";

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

describe("28 Dec 13:23: intimate products stay out of automatic picks", () => {
  it.each([
    ["QUEENBERRY สเปรย์ฉีดน้องสาว หอมฟุ้ง ชิมได้กินได้ 30ml", true],
    ["เจลหล่อลื่น สูตรน้ำ 50 ml", true],
    ["ถุงยางอนามัย Durex 3 ชิ้น", true],
    ["ผลิตภัณฑ์ทำความสะอาดจุดซ่อนเร้น สูตรอ่อนโยน", true],
    ["Intimate wash for women 150ml", true],
    ["ของขวัญให้น้องสาว ตุ๊กตาหมี น่ารัก", false],
    ["เสื้อยืดสีขาว ใส่ได้ทั้งพี่และน้องสาว", false],
    ["ผ้าอนามัย แบบกลางวัน 16 ชิ้น", false],
    ["กางเกงในผู้หญิง ผ้าฝ้าย 5 ตัว", false],
    ["ครีมอาบน้ำ Shower Gel 500ml", false],
    ["RIFOAM Vibration Plate 150W", false],
  ])("%s → %s", (title, yes) => expect(intimateProduct(title)).toBe(yes));
});

describe("28 Dec 16:58: gear a person stands or steps on", () => {
  it("leaves twisting boards, balance boards, steppers and treadmills out of the picks, but not hand-held gear", async () => {
    const { standOnGear, preferSafeShapes } = await import("./shape-risk");
    for (const t of ["จานหมุนเอว ลดพุง เอวคอด", "จานทวิส บิดเอว", "Twisting Board ลดเอว", "Balance board กระดานทรงตัว", "Mini Stepper เครื่องเหยียบ ออกกำลังกาย",
      "สเต็ปเปอร์ ออกกำลังกาย", "ลู่วิ่งไฟฟ้า พับได้", "แผ่นทรงตัว โยคะ", "เครื่องสั่นสลายไขมัน แบบยืน", "Aerobic step แท่นสเต็ป", "จานบิดเอว"]) expect(standOnGear(t), t).toBe(true);
    for (const t of ["ดัมเบล 5 kg", "ที่บีบมือ hand grip", "ยางยืดออกกำลังกาย resistance band", "จานหมุนวางอาหาร lazy susan", "ยางรัดผม twist", "ลูกกลิ้งหน้าท้อง",
      "เชือกกระโดด", "รองเท้าวิ่ง Nike", "ถาดหมุน เครื่องเทศ"]) expect(standOnGear(t), t).toBe(false);
    const list = [{ product: { title: "จานหมุนเอว ลดพุง" } }, { product: { title: "ดัมเบล 5 kg" } }, { product: { title: "หูฟัง Jeep EW119" } }];
    expect(preferSafeShapes(list).map(p => p.product.title)).toEqual(["หูฟัง Jeep EW119", "ดัมเบล 5 kg"]);
  });
});

describe("28 Dec night: shapes of several pieces are left out of automatic picks", () => {
  it.each([
    ["Lefant L12 PRO หุ่นยนต์ดูดฝุ่น พร้อมแท่นเทฝุ่นอัตโนมัติ", "robot-base"],
    ["Robot Vacuum with Self-Empty Station 4000Pa", "robot-base"],
    ["Ninja Crispi หม้อทอดไร้น้ำมัน ตัวกระจก 4 ลิตร", "glass-cooker"],
    ["หม้อทอดไร้น้ำมันกระจก มองเห็นอาหาร 5L", "glass-cooker"],
    ["Glass Air Fryer 4.5L", "glass-cooker"],
    ["SURE เจลหอมปรับอากาศ 3 กระปุก", "care-set"],
    ["Madame Fin น้ำหอม เซ็ต 3 ขวด 30ml", "care-set"],
    ["น้ำหอมผู้หญิง gift set 3 pcs", "care-set"],
    ["ครีมทาผิว 200 มล. แพ็ค 3", "care-set"],
  ])("%s", (title, kind) => {
    expect(manyPieceShape(title)).toBe(kind);
    expect(preferSafeShapes([{ product: { title } }])).toEqual([]);
  });
  it.each([
    "หุ่นยนต์ดูดฝุ่น Xiaomi S10",
    "หม้อทอดไร้น้ำมัน 5 ลิตร",
    "เตาอบไฟฟ้า 30 ลิตร",
    "Madame Fin น้ำหอม 50ml",
    "น้ำหอม 2 แถม 1 ขนาด 30ml",
    "เจลอาบน้ำ 500ml",
    "ชุดเครื่องนอน ครบเซ็ต 6 ชิ้น ผ้าปู ผ้านวม",
    "หม้อสแตนเลส เซ็ต 5 ชิ้น",
    "แผ่นมาส์กหน้า 10 ชิ้น",
    "ลำโพง JBL x3",
  ])("keeps %s", title => expect(manyPieceShape(title)).toBe(""));
});

describe("29 Dec: packs of several of anything are left out too", () => {
  it.each([
    ["[Promotion Kera 5 กล่อง ] BioActive+ Concentrated Liquid Kera 5 กล่อง 50 หลอด", "pack"],
    ["ก๋วยเตี๋ยวเรือเจฟฟี่ 24 น. 10 แถม 2 ห่อ", "pack"],
    ["SURE เจลหอม 3 กระปุก", "care-set"],
    ["กาแฟสำเร็จรูป 3in1 แพ็ค 2", "pack"],
  ])("%s", (title, kind) => expect(manyPieceShape(title)).toBe(kind));
  it.each([
    "CBG Medical IPL Classic SONA II White", "Philips เครื่องนวดเท้าอัตโนมัติ PPM6331", "Arboleaf เครื่องชั่งน้ำหนักอัจฉริยะ CS10P",
    "Daeng Gi Meo Ri Glamo Shampoo เดี่ยว 300ml", "MAPLE'S หมอนหนุนซิป ขนห่านเทียม", "Ruren (X) Sigma EAU DE PARFUM น้ำหอม 50ml",
    "สเปรย์หอมฉีดผ้าเรียบวิทแทท 250ml withat", "VORMOR Z6 อุปกรณ์แปลภาษา", "ชุดเครื่องนอน 6 ฟุต 5 ชิ้น", "กาแฟ 1 ห่อ 500 กรัม", "แบตเตอรี่ 2.5 กล่อง",
  ])("keeps %s", title => expect(manyPieceShape(title)).toBe(""));
});
