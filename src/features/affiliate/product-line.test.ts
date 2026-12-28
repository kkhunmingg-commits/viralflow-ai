import { describe, expect, it } from "vitest";
import { lineBrand, lineIndex, sameLine } from "./product-line";

// 28 Dec 11:24 (the phone thread, over 1,860 showcase names): pairs of its two lists, worded like the showcase.
describe("28 Dec 11:24: one product line", () => {
  it.each([
    ["LIVE Q RUSS กาแฟปรุงสำเร็จ คิวรัส 10 ซอง", "Q RUSS กาแฟปรุงสำเร็จ คิวรัส 10 ซอง"],
    ["LIVE CAMEL เครื่องซักผ้า 2 ถัง 10 กก. รุ่น CWM-100", "CAMEL เครื่องซักผ้า 2 ถัง 10 กก. รุ่น CWM-100"],
    ["PB: Lily กระเป๋าสะพายข้าง PLAYBOY รหัส 3535", "PLAYBOY Lily กระเป๋าสะพายข้าง รหัส 3535"],
    ["New Shade TIMEPHORIA Eclipse Spark ลิปกลอส", "TIMEPHORIA Eclipse Spark ลิปกลอส"],
    ["ลำโพงบลูทูธ JM13 เสียงดี เบสหนัก", "JMAX ลำโพงบลูทูธ JM13 เสียงดี เบสหนัก"],
    ["BCD Orsen E29 พาวเวอร์แบงค์ 20000mAh ชาร์จเร็ว", "MagCharge Orsen E29 พาวเวอร์แบงค์ 20000mAh"],
    ["KAÏ ปัตตาเลี่ยนไร้สาย ตัดผม กันจอน", "HAIR KAI ปัตตาเลี่ยนไร้สาย ตัดผม กันจอน"],
    ["VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml", "VILILY Pink Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml"],
    ["Withat Parfum น้ำหอม กลิ่น Lovely 30ml ติดทนนาน", "Withat Parfum น้ำหอม กลิ่น Sweet Rose 30ml ติดทนนาน"],
  ])("same: %s / %s", (a, b) => expect(sameLine(a, b)).toBe(true));

  it.each([
    ["ONKE Elite 13 รถเข็นเด็ก พับได้ น้ำหนักเบา", "ONKE Century 15 รถเข็นเด็ก พับได้ น้ำหนักเบา"],
    ["AMERICAN TOURISTER กระเป๋าเดินทาง รุ่น LITEVLO 25 นิ้ว", "AMERICAN TOURISTER กระเป๋าเดินทาง รุ่น INSTAGON 25 นิ้ว"],
    ["AMERICAN TOURISTER LITEVLO กระเป๋าเดินทาง ล้อลาก", "AMERICAN TOURISTER TRIGARD กระเป๋าเดินทาง ล้อลาก"],
    ["SOZE MS-3647BT ลำโพงบลูทูธ", "SOZE MS-3648BT ลำโพงบลูทูธ"],
    ["JMAX JM-4D ลำโพงบลูทูธ พกพา", "JMAX JM-1E ลำโพงบลูทูธ พกพา"],
    ["FANTECH X9 THOR เมาส์เกมมิ่ง ไร้สาย", "FANTECH X5 Lite เมาส์เกมมิ่ง ไร้สาย"],
    ["Acer สายชาร์จ 3 in 1 ชาร์จเร็ว", "Acer สายชาร์จ 2 in 1 ชาร์จเร็ว"],
    ["KULTHIRA นาฬิกาแขวน รุ่น Minimal", "KULTHIRA นาฬิกาแขวน รุ่น Flower"],
    ["KULTHIRA นาฬิกาแขวน รุ่น Minimal", "KULTHIRA นาฬิกาแขวน รุ่นโมเดิร์น"],
    ["ZENTIA ไฟเพดาน LED รุ่น Infinite", "ZENTIA ไฟเพดาน LED รุ่น Lucent"],
    ["Smart Watch A10 PRO นาฬิกาอัจฉริยะ", "Smart Watch A11 PRO นาฬิกาอัจฉริยะ"],
    ["Llamito ผงโกโก้ ออร์แกนิค 250 กรัม (Organic Cacao Powder)", "Llamito เมล็ดเจีย ออร์แกนิค 250 กรัม (Organic Chia Seed)"],
  ])("different: %s / %s", (a, b) => expect(sameLine(a, b)).toBe(false));

  it("reads the brand past seller words, and PB: as PLAYBOY only at the start", () => {
    expect(lineBrand("LIVE Q RUSS กาแฟ")).toBe("russ");
    expect(lineBrand("PB: Hana กระเป๋า")).toBe("playboy");
    expect(lineBrand("กระเป๋า PB Hana")).not.toBe("playboy");
    expect(lineBrand("FLASHSALE ON CARE แฮร์โทนิค")).toBe("care");
  });

  it("finds a name 0.9 alike under another brand reading", () => {
    const find = lineIndex([{ title: "JMAX ลำโพงบลูทูธ JM13 เสียงดี เบสหนัก", value: "posted" }]);
    expect(find("ลำโพงบลูทูธ JM13 เสียงดี เบสหนัก")).toEqual(["posted"]);
    expect(find("JMAX ลำโพงบลูทูธ JM14 เสียงดี เบสหนัก")).toEqual([]);
  });
});
