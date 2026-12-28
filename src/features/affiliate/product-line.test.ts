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

  // 28 Dec 11:32: exact showcase names from the phone thread's run of 41fcafb.
  it.each([
    ["ดาวน์นี่ น้ำยาปรับผ้านุ่มสูตรเข้มข้น สูตรหอมแดด ขนาด 950 มล. x4 Downy Concentrated Fabric Softener Refill 950 ml. x4",
      "ดาวน์นี่ น้ำยาปรับผ้านุ่มสูตรเข้มข้น สูตรหอมแดด ขนาด 950 มล. x2 Downy Concentrated Fabric Softener Refill 950 ml. x2"],
    ["(โปร 2 แถม 1 ) สเปรย์ปุ๋ยผม ออนแคร์ HAIR TONIC ON CARE SPRAY แฮร์โทนิค สเปรย์บำรุงผมและหนังศรีษะ ปริมาณ 30 ml.",
      "สเปรย์ปุ๋ยผม ออนแคร์ NARLARICH HAIR TONIC ON CARE SPRAY แฮร์โทนิค สเปรย์บำรุงผมและหนังศรีษะ ปริมาณ 30 ml."],
    ["ซอสผัดกะเพราพริกแห้งสำเร็จรูป ตราหมีปรุง ผัดไร้น้ำมัน", "ซอสผัดกะเพราพริกแห้งสำเร็จรูป ตราหมีปรุง ลดต้นทุนการทำอาหารไทย"],
    ["น้ำจิ้มชาบู สุกี้ รสงาคั่ว สูตรเข้มข้น 850 กรัม อร่อยเข้มข้น ตราเพียวฟู้ดส์", "น้ำจิ้มชาบู สุกี้ รสงาคั่ว 850 กรัม สูตรเข้มข้น หอมงา ตราเพียวฟู้ดส์"],
    ["ดีดีครีมแตงโมจุฬาเฮิร์บ 6in1 สูตรใหม่! กันแดด ผิวกระจ่างใส", "X10Super ดีดีครีมแตงโมจุฬาเฮิร์บ 6in1 สูตรใหม่! กันแดด บางเบา"],
  ])("same (exact): %s", (a, b) => expect(sameLine(a, b)).toBe(true));

  it.each([
    ["อัลมอนด์ อบ ไม่ใส่เกลือ ขนาด 1000 กรัม", "เมล็ดทานตะวัน อบ ไม่ใส่เกลือ ขนาด 1000 กรัม"],
    ["ข้าวฟาไฉ กาแฟ ปรุงสำเร็จ ไม่มีน้ำตาล หอมเข้ม", "ข้าวฟาไฉ โกโก้ ปรุงสำเร็จ ไม่มีน้ำตาล หอมเข้ม"],
    ["【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์อเนกประสงค์ Elite รุ่นที่ 13｜พื้นนุ่ม", "【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์อเนกประสงค์ Century รุ่นที่ 15｜พื้นนุ่ม"],
  ])("different (exact): %s", (a, b) => expect(sameLine(a, b)).toBe(false));
});
