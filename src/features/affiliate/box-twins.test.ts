import { describe, expect, it } from "vitest";
import { boxTwinClashes, listingKey } from "./box-twins";

describe("28 Dec 17:52: listings TikTok's 30-letter name box cannot tell apart", () => {
  it("leaves out sizes, counts and models that share the first 30 letters, and nothing else", () => {
    const list = [
      { product_id: "c45", title: "CAMEL เครื่องซักผ้ามินิ ฝาบน 2 ถัง 4.5/5.5 kg ปั่นแห้ง" },
      { product_id: "c75", title: "CAMEL เครื่องซักผ้ามินิ ฝาบน 2 ถัง 7.5/8 kg ปั่นแห้ง" },
      { product_id: "m1", title: "หอยแมลงภู่ดอง น้ำจิ้มซีฟู้ด สูตรเด็ด อร่อย 1 ถุง" },
      { product_id: "m2", title: "หอยแมลงภู่ดอง น้ำจิ้มซีฟู้ด สูตรเด็ด อร่อย 2 ถุง" },
      { product_id: "h5", title: "HUAWEI WATCH FIT 5 สมาร์ทวอทช์ หน้าจอใหญ่ สีดำ" },
      { product_id: "h5p", title: "HUAWEI WATCH FIT 5 สมาร์ทวอทช์ หน้าจอใหญ่ Pro สีดำ" },
      // The same product twice (Q RUSS-like): the phone may take either, so neither is left out.
      { product_id: "q1", title: "Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ 3in1 1 ถุง 25 ซอง" },
      { product_id: "q2", title: "Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ 3in1 1 ถุง 25 ซอง ส่งไว" },
      // Another product, or a name the box holds whole.
      { product_id: "fan", title: "CAMEL พัดลมไอเย็น 20 ลิตร" }, { product_id: "short", title: "NIVEA โลชั่น 180 มล." }, { product_id: "short2", title: "NIVEA โลชั่น 525 มล." },
    ];
    expect([...boxTwinClashes(list)].sort()).toEqual(["c45", "c75", "h5", "h5p", "m1", "m2"]);
    expect(listingKey("CAMEL 4.5/5.5 kg")).toBe("4.5kg|5.5kg");
    expect(listingKey("กระเป๋าเดินทาง 20,25,31 นิ้ว")).toBe("20in|25in|31in");
    expect(listingKey("SURE 7,000 g 2 In 1")).toBe("7000g");
  });

  it("the phone thread's list C: a shared promotion in front of another product too; a count of 1 is no other count", async () => {
    const c = (list: string[]) => [...boxTwinClashes(list.map((title, i) => ({ product_id: `p${i}`, title })))].sort();
    expect(c(["(ตะกร้าหลักบริษัท) สินค้าพร้อมส่ง Pixie Kiss ลิปทรีทเมนต์ บำรุงปาก", "(ตะกร้าหลักบริษัท) สินค้าพร้อมส่งน้ำผลไม้กระสอบ รสส้ม"])).toEqual(["p0", "p1"]);
    expect(c(["หอยดองแม่กลอง สูตรต้นตำรับ อร่อยเด็ด 1 ถุง", "หอยดองแม่กลอง สูตรต้นตำรับ อร่อยเด็ด 2 ถุง"])).toEqual(["p0", "p1"]);
    expect(c(["La Roche-Posay Anthelios UVMune 400 Fluid 40 ml", "La Roche-Posay Anthelios UVMune 400 Fluid 100 ml"])).toEqual(["p0", "p1"]);
    expect(c(["KATHY LIP DUO ลิปดูโอ้ เนื้อแมท สีสวย 1ชิ้น", "KATHY LIP DUO ลิปดูโอ้ เนื้อแมท สีสวย"])).toEqual([]);
    // 18:20: names that differ only by a space or bracket at the start; deals; versions.
    expect(c(["PLAYBOY นาฬิกาข้อมือผู้หญิง สายสแตนเลส รุ่น 3535", " [PLAYBOY] นาฬิกาข้อมือผู้หญิง สายสแตนเลส รุ่น 8553"])).toEqual(["p0", "p1"]);
    expect(c(["ชุดเครื่องนอน 6 ชิ้น(ผ้านวม7ฟุต) ลายดอกไม้ สีชมพู", "ชุดเครื่องนอน 6 ชิ้น (ผ้านวม7ฟุต) ลายทาง สีเทา"])).toEqual(["p0", "p1"]);
    expect(c(["(โปร 4+1 ) ชาเขียวสูตร 2 ปันนี่ ชาเขียวมัทฉะ", "(โปร 4+1) ชาเขียวสูตร 2 ปันนี่ ชาไทยนมสด กลิ่นหอม"])).toEqual(["p0", "p1"]);
    expect(c(["JOSE Premium Body Oil ออยล์บำรุงผิว 2 แถม 1", "JOSE Premium Body Oil ออยล์บำรุงผิว 1 แถม 1"])).toEqual(["p0", "p1"]);
    expect(c(["Llamito ผงชาเขียวมัทฉะ ออร์แกนิค 250 กรัม ชงง่าย", "Llamito ผงชาเขียวมัทฉะ ออร์แกนิค 250 กรัม ชงง่าย ส่งไว"])).toEqual([]);
    const { unpinnable } = await import("./box-twins");
    expect(unpinnable("(โปร 4+1 ) ปันนี่ ชาเขียว")).toBe(true);
    expect(unpinnable("D.Dee ครีมกันแดด SPF50+ PA++++")).toBe(false);
    // 18:25: products that differ inside the box are no clash (Tpartner suitcases, Edifier speakers).
    expect(c(["Tpartner กระเป๋าเดินทาง รุ่น Navis 24 นิ้ว ล้อลาก", "Tpartner กระเป๋าเดินทาง รุ่น Orion 20 นิ้ว ล้อลาก"])).toEqual([]);
    expect(c(["[รับประกัน12เดือน] Edifier MR4 ลำโพงมอนิเตอร์", "[รับประกัน12เดือน] Edifier MP85 ลำโพงบลูทูธ พกพา"])).toEqual([]);
    expect(unpinnable("ANKER Soundcore Liberty 5")).toBe(false);
    expect(c(["ANKER Soundcore Liberty 5 หูฟังไร้สาย ตัดเสียงรบกวน", "ANKER Soundcore Liberty 5 หูฟังไร้สาย ตัดเสียงรบกวน"])).toEqual([]);
  });
});
