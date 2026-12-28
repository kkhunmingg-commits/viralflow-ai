import { describe, expect, it } from "vitest";
import { modelClashWhy, modelCodesOf, modelNameClash } from "./shopee-match";

const ONKE = (m: string) => `【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์อเนกประสงค์ ${m}｜แบรนด์เยอรมัน โปรโมชั่นร้านใหม่｜ยูนิเซ็กส์｜ผ้าตาข่ายระบายอากาศ｜นุ่มสบาย กันลื่น｜เหมาะสำหรับฟิตเนส พักผ่อน และเดินป่าD`;
const TWO = "KULTHIRA รุ่น Cotton Two tone ชุดเครื่องนอน คอตตอน หนานุ่มฟู ห่มอุ่น รุ่นขายดี!! Bestseller";
// 27 Dec: the phone thread's pairs (stored TikTok title, stored Shopee title), checked by eye on both listings' photos.
export const WRONG: Array<[string, string, string]> = [
  ["aa9e9e9e", "KULTHIRA รุ่น Clover leaf ผ้าแพรพรีเมี่ยม ทอลาย สัมผัสนุ่มลื่น เย็นสบาย เกรดพรีเมี่ยม รุ่นขายดี!! Bestseller", TWO],
  ["d41bb58e", "KULTHIRA รุ่น Cotton หนานุ่ม ฟู ห่มอุ่น เนื้อผ้าคอตตอน 100% หนา นุ่มฟู เกรดพรีเมี่ยม รุ่นขายดี!! Bestseller", TWO],
  ["016231de", "KULTHIRA รุ่น ผ้าแพรsilk cotton ปักลายซูพีเรีย นุ่มลื่น เย็นสบาย รุ่นขายดี!! Bestseller", TWO],
  ["f83f32d9", "KULTHIRA รุ่น Soft sweet Collection หนานุ่มฟู พิเศษ เนื้อผ้า Cotton 100% เกรดพรีเมี่ยม!!", "KULTHIRA รุ่น Mellow Line Collection ชุดเครื่องนอน หนานุ่มฟู พิเศษ เนื้อผ้า Cotton Bubble เกรดพรีเมี่ยม สินค้าใหม่ !!"],
  ["d40a88da", "KULTHIRA รุ่น ผ้าแพร 3D พิมพ์ลาย 600 เส้นด้าย เนื้อผ้าซาติน นุ่มลื่น เย็นสบาย กันขนสัตว์กันไรฝุ่น !!", "KULTHIRA ชุดเครื่องนอนผ้าแพร Forest พิมพ์ลาย 500 เส้นด้าย ผ้านุ่มลื่น เย็นสบาย กันขนสัตว์กันไรฝุ่น ใหม่ล่าสุด!!"],
  ["8627a47d", "RIFOAM เครื่องสั่นสลายไขมัน เครื่องออกกำลังกายแบบสั่นระบบ ได้ เครื่องสั่นออกกำลังกาย เครื่องลดเอว หน้าท้อง", "RIFOAM เครื่องสั่นออกกำลังกายทั้งตัว Vibration Plate รุ่นอัปเกรด 150W ใช้ที่บ้าน ฝึกเอวและหน้าท้อง ปรับความเร็วได้ มีโปร"],
  ["f7cfb8a8", "ฝักบัวอาบน้ำเรนชาวเวอร์ ฝักบัวอาบน้ำ สุดคุ้ม ราคาถูก พร้อมส่ง", "ฝักบัว อาบนํ้า ปุ่มกด ชุดฝักบัวอาบน้ำ 4ฟังก์ชั่น สีดำ เรนชาวเวอร์"],
  ["157f7b37", "พร้อมส่งในไทย กระเป๋าเดินทางล้อลาก 20/26 นิ้ว ชาร์จ USB เฟรมซิปฝาเปิดหน้า ซิปขยายข้าง วัสดุPC100%", "[พร้อมส่งในไทย] กระเป๋าเดินทาง ชาร์จ USB กระเป๋าเดินทางล้อลาก 20นิ้ว 26นิ้ว Baggage luggage"],
  ["d7e59e48", "จานหมุนออกกำลังกาย Twisting Board จานหมุนเอว จานทวิตส์พร้อมเชือก จานทวิส จานทวิสต์ ที่หมุนลดเอว พร้อมเชือก หมุนลดเอว กําลังกาย จาน", "พร้อมส่ง จานหมุนเอวเอส พร้อมเชือกดึง จานหมุนออกกำลังกาย Twisting Board พร้อมส่ง บิดเอว อุปกรณ์ออกกำลังกายเอว จานทวิตส์พ"],
  ["5830697e", "เครื่องหนีบผมเงา สำหรับมืออาชีพ ( เครื่องหนีบร้อยล้าน ) มี มอก. รับประกัน 1ปี CODE 1", "เครื่องหนีบผมช่าง สำหรับมืออาชีพ 9928 มี มอก. รับประกัน 1ปี CODE 1"],
];
export const RIGHT: Array<[string, string, string]> = [
  ["950307c0", "KULTHIRA รุ่น Cozy Blossom Collection เนื้อผ้าคอตตอน 100% หนา นุ่มฟู เกรดพรีเมี่ยม นุ่มฟู พิเศษหมอน 4 ใบ!!", "KULTHIRA รุ่น ชุดเครื่องนอน คอตตอน รุ่น Cozy Blossom Collection นุ่มฟู พิเศษ หมอน 4 ใบ!!"],
  ["0b708fb6", ONKE("Century รุ่นที่ 15"), "【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์ Century รุ่นที่ 15 ยูนิเซ็กส์ ผ้าตาข่ายระบายอากาศ นุ่ม กันลื่น เหมาะสำหรับฟิตเนส พักผ่อน และเดินป่า"],
  ["11d7122b", ONKE("Elite รุ่นที่ 13"), ONKE("Elite รุ่นที่ 13").slice(0, -1)],
  ["9f5d3fec", "KULTHIRA รุ่น Elegance Collection เซ็ตผ้าปู & ปลอกผ้านวม ครบเซ็ต 7 ชิ้น เนื้อผ้าคอตตอน 100% เกรดโรงแรม 5 ดาว พิเศษหมอน 4 ใบ!!", "KULTHIRA รุ่น Elegance Collection เซ็ตผ้าปู & ปลอกผ้านวม ครบเซ็ต 7 ชิ้น เกรดโรงแรม 5 ดาว รุ่นใหม่ หมอน 4 ใบ!!"],
  ["d7433ad3", "KULTHIRA รุ่น Tencel Premium 100% เนื้อผ้า Tencel ทอ 800 เส้นด้าย เยื่อไผ่ธรรมชาติ เกรดโรงแรม 6 ดาว นุ่มลื่นพิเศษ เย็นสบายสุดๆ", "KULTHIRA รุ่น Tencel Premium 100% เนื้อผ้า Tencel ทอ 800 เส้นด้าย เยื่อไผ่ธรรมชาติ เกรดโรงแรม 6 ดาว นุ่มลื่นเย็นสบา่ย"],
  ["09690458", "KULTHIRA รุ่น Premium Luxury ผ้า Tencel 100% ผลิตจากใยไผ่ออแกนิค นุ่มลื่นเป็นพิเศษ 2 เท่า!!", "KULTHIRA รุ่น Premium Luxury ผ้า Tencel 100% ผลิตจากใยไผ่ออแกนิค นุ่มลื่นเป็นพิเศษ 2 เท่า!!"],
  ["eb142781", ONKE("Cheetoo รุ่นที่ 2"), "【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์อเนกประสงค์ Cheetoo รุ่นที่ 2 ยูนิเซ็กส์ ระบายอากาศ สบายเท้า กันลื่น เหมาะสำหรับฟิตเนส พักผ่อนประจำวัน และเดินป่า"],
  ["ad722737", "RIFOAM จักรยานออกกำลังกาย จักรยานฟิตเนส Spinning Bike SpinBike เครื่องปั่นจักรยาน จักรยานปั่นในบ้าน Spin Bike", "RIFOAM จักรยานออกกำลังกาย จักรยานฟิตเนส Spinning Bike SpinBike เครื่องปั่นจักรยาน จักรยานปั่นในบ้าน Spin Bike"],
  ["477b04f0", "HAN RIVER เครื่องดูดฝุ่นไร้สาย 25000Pa ดูดเปียกและแห้งได้ 8 IN 1 ใช้ในบ้าน-ในรถ ปรับระดับได้ 3 ระดับ", "HAN RIVER เครื่องดูดฝุ่นไร้สาย 25000Pa ดูดเปียกและแห้งได้ 8-in-1 ใช้ในบ้าน-ในรถ ปรับระดับได้ 3 ระดับ"],
  ["ec475c94", "【ส่งจากคลังไทย】EMEET C60E 4K Webcam กล้องเว็บแคม 4K ภาพคมชัด Auto Focus พร้อมไมโครโฟนในตัว สำหรับ Zoom Meeting Live Streaming", "EMEET C60E กล้องเว็บแคม 4K USB Auto Focus ไมโครโฟนในตัว กล้องประชุม กล้องไลฟ์สด ประชุมออนไลน์/ทำงานระยะไกล PC/Zoom/Teams ส่งจากไทย รับประกัน 2 ปี"],
  ["6115a26a", "ลำโพงบลูทูธ JMAX-JM13 24W พร้อมสายหิ้ว ปรับเบสได้ ของแท้100% Bluetooth ไร้สาย", "ลำโพงบลูทูธ JMAX-JM13 24W พร้อมสายหิ้ว ปรับเบสได้ ของแท้100% Bluetooth ไร้สาย"],
  ["465c6185", "PLAYBOY รุ่น MILDIS (ไมล์-ดิส) Monogram Knit Hobo Tote กระเป๋าไหมพรม รหัสST-BS263PB162 ดีไซน์ผ้าทอไหมพรม มี 2 สี", "PLAYBOY รุ่น MILDIS (ไมล์-ดิส) Monogram Knit Hobo Tote กระเป๋าไหมพรม รหัสST-BS263PB162 ดีไซน์ผ้าทอไหมพรม มี 2 สี"],
  ["c79ead9f", "[HOT] ANKER Soundcore Space 2 หูฟังครอบหู ANC 3.0 headphones 50H ชาร์จเร็ว หูฟังบลูทูธไร้สาย LDAC Hi-Res Bluetooth 6.1 D1402", "ANKER Soundcore Space 2 หูฟังครอบหู ANC 3.0 headphones 50H ชาร์จเร็ว หูฟังบลูทูธไร้สาย LDAC Hi-Res บลูทูธ6.1 D1402"],
  ["deb6e4d4", "YOOLE ไดร์เป่าผมความเร็วสูง High Speed Hair Dryer รับประกัน 2 ปี อุณหภูมิคงที่ ดูแลเส้นผมด้วยไอออนลบ 1600W", "Yoole S High-speed Hair Dryer ไดร์เป่าผม ยูเลอร์ รุ่นเอส ไดร์เป่าผมความเร็วสูง ลดผมชี้ฟู มีไอออนลบ เป่าผมแห้งเร็ว 1600W"],
  ["8e4b703a", "รุ่นใหม่ล่าสุด เครื่องหนีบผม สำหรับช่างทำผมมืออาชีพ Super Professional Premium มี มอก. รับประกัน 1ปี Cupicute JMF-ET 9932 CODE 1", "เครื่องหนีบผมเงา Super Professional Premium Cupicute JMF-ET 9932"],
  ["c05e69d4", "[BCD!] Orsen by Eloop E29 / E29 (Ultra) แบตสำรอง 30000mAh QC 3.0 PD 30W 45W Max Power Bank ช่องชาร์จ Type-C 4 พอร์ต Super Fast Charge 2.0 พาวเวอร์แบงค์ ของแท้ 100% รองรับ PD3.0 PPS QC FCP มี มอก.", "[ส่งด่วน] Orsen by Eloop E29 / E29 Ultra / E73 แบตสำรอง 30000mAh PD 30W 45W PD QC 3.0 Power Bank ชาร์จเร็ว Type C มอก."],
  ["15a1e3ef", "ขายดีอันดับ 1 | Tpartner กระเป๋าเดินทาง Maxxie PP100% จุเยอะ ขยายได้ 25% กระเป๋าเดินทางแข็ง TSA Lock ล้อคู่หมุน 360° 20/24/29 นิ้ว", "ขายดีอันดับ 1 | Tpartner Maxxie กระเป๋าเดินทาง PP100% ขยาย 25% TSA Lock ล้อคู่ 360° 20/24/29 นิ้ว"],
  ["9d348019", "JMAX ลำโพงบลูทูธ รุ่น JM-10PRO แถมไมค์ลอย2ตัว ปรับเบสได้ ร้องคาราโอเกะ 30W BT/AUX/TWS/MICROPHONE", "JMAX ลำโพงบลูทูธ รุ่น JM-10PRO แถมไมค์ลอย2ตัว ปรับเบสได้ ร้องคาราโอเกะ 30W BT/AUX/TWS/MICROPHONE"],
  ["34b8b49f", "BOYA mini 2 ไมค์ไร้สาย ตัดเสียงรบกวน AI ไมค์ไลฟ์สด Super Mini Mic สําหรับ Vlogging ของแท้ 100% ไมค์ไลฟ์ ไมค์หนีบ", "BOYA mini 2 ไมค์ไร้สาย ตัดเสียงรบกวน AI ไมค์ไลฟ์สด Super Mini Mic สําหรับ Vlogging ของแท้ 100%"],
  ["6825279a", "Acer OSK221 ลำโพงบลูทูธ คอมพิวเตอร์ เสียง Hi-Fi เบสหนักแน่น Bluetooth 5.4 เชื่อมต่อเร็ว ใช้ได้ทั้งมือถือและโน้ตบุ๊ก", "Acer OSK221 ลำโพงบลูทูธ คอมพิวเตอร์ เสียง Hi-Fi เบสหนักแน่น Bluetooth 5.4ใช้ได้ทั้งมือถือและโน้ตบุ๊ก"],
  ["8fe59659", "[Live] CAMEL เครื่องซักผ้ามินิฝาบน 2 ถัง เครื่องซักผ้า ขนาดความจุ 7.5/9KG（ความจุถังซัก 4.5/5.5 KG+ความจุถังปั่นหมาด 3/3.5 KG）ฟังก์ชั่น 2 In 1 ซักและปั่นแห้งในตัวเดียวกัน ประหยัดพลังงาน Mini Washing Machine", "CAMEL เครื่องซักผ้ามินิฝาบน เครื่องซักผ้ามินิ ขนาดความจุ 9KG ฟังก์ชั่น 2In1 ซักและปั่นแห้งในตัวเดียวกัน"],
  ["826992ec", "WARRIX รองเท้าวิ่ง รุ่น FLYKNIT รองเท้ากีฬา (WF-253RNACL01)", "WARRIX รองเท้าวิ่ง รุ่น FLYKNIT รองเท้าวิ่ง (WF-253RNACL01)"],
  ["b0509fca", "[พร้อมส่ง ส่งใน 24 ชม. ]Zinney แอร์เคลื่อนที่ ขนาด 12000 BTU รุ่น ZNPAC-12A Portable air ถังเก็บน้ำในตัว หน้าจอ LED เย็นเร็ว", "Zinney แอร์เคลื่อนที่ ZNPAC-12A"],
];

describe("27 Dec: TikTok to Shopee match, the phone thread's checked pairs", () => {
  it("keeps every right pair but one", () => {
    // YOOLE names no model and Shopee words it differently ("Yoole S High-speed …"): its Shopee post is skipped, not risked.
    expect(RIGHT.filter(([, a, b]) => modelNameClash(a, b)).map(([id]) => id)).toEqual(["deb6e4d4"]);
  });
  it("refuses every wrong pair", () => {
    console.log("refused:", WRONG.filter(([, a, b]) => modelNameClash(a, b)).map(([id]) => id).join(","));
    expect(WRONG.filter(([, a, b]) => !modelNameClash(a, b)).map(([id]) => id)).toEqual([]);
  });
});

describe("28 Dec: short model codes count, ratings and versions do not", () => {
  const pairs: [string, string, boolean][] = [
    ["แปรงสีฟันไฟฟ้า usmile P10 Electric กันน้ำ IPX7", "[✨แบตอึดสุด 365 วัน] usmile Y1S แปรงสีฟันไฟฟ้า กันน้ำ IPX7", true],
    ["Lenovo Xiaoxin 100P โปรเจคเตอร์ Wifi6 1080P", "Lenovo Xiaoxin 100 โปรเจคเตอร์ 1080P", true],
    ["Lenovo Xiaoxin 100P โปรเจคเตอร์ Wifi6 1080P", "Lenovo L6 โปรเจคเตอร์ 1080P", true],
    ["Lenovo Xiaoxin 100P โปรเจคเตอร์ Wifi6 1080P", "Lenovo Xiaoxin 100P โปรเจคเตอร์ 4K", false],
    ["Jeep EW140 Pro หูฟังบลูทูธ 5.3", "Jeep EW119 หูฟังบลูทูธ 5.3", true],
    ["ANKER Soundcore Liberty 5 หูฟังไร้สาย", "ANKER Soundcore Liberty 5 Pro หูฟังไร้สาย", true],
    ["ANKER Soundcore Space 2 หูฟังครอบหู", "Soundcore Space 2 by Anker หูฟังครอบหู ANC", false],
  ];
  it.each(pairs)("%s / %s clash: %s", (a, b, clash) => expect(modelNameClash(a, b)).toBe(clash));
});

describe("28 Dec: spec numbers are not models", () => {
  it("reads 570 CVIA and 1300 ANSI as specs", () => {
    expect(modelCodesOf("Lenovo Xiaoxin 100P โปรเจคเตอร์ 570 CVIA (1300 ANSI) Wifi6 1080P")).toEqual(["100p"]);
    expect(modelNameClash("Lenovo Xiaoxin 100P โปรเจคเตอร์ 570 CVIA (1300 ANSI) Wifi6", "Lenovo Xiaoxin 100P โปรเจคเตอร์")).toBe(false);
  });
});

describe("28 Dec: a product with no model code (Llamito cacao 250 g)", () => {
  // Written like shop names (not the stored titles, which were not kept): the same brand, kind and amount match,
  // another amount or another kind does not.
  const clip = "Llamito Organic Cacao Powder 250g ผงคาเคาออร์แกนิค";
  const pairs: [string, boolean][] = [
    ["Llamito ผงคาเคาออร์แกนิค 250g Organic Cacao Powder", false],
    ["Llamito Organic Cacao Powder ผงคาเคาออร์แกนิค 250 กรัม", false],
    ["Llamito ผงคาเคาออร์แกนิค 500 กรัม Organic Cacao Powder", true],
    ["Llamito Organic Cacao Nibs 250g", true],
  ];
  it.each(pairs)("%s clash: %s", (shopee, clash) => expect(modelNameClash(clip, shopee)).toBe(clash));
  it("says why", () => expect(modelClashWhy(clip, "Llamito ผงคาเคาออร์แกนิค 500 กรัม")).toMatch(/another amount/));
});

describe("28 Dec 10:16: seller filler in the names (VILILY White Bloom)", () => {
  const clip = "ร้านเจ้าของแบรนด์ VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml กลิ่นหอมติดทนนาน";
  it.each([
    ["VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml กลิ่นหอมติดทนนาน（โปรโมชั่นจำกัดเวลา）", false],
    ["VILILY Pink Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml กลิ่นหอมติดทนนาน（โปรโมชั่นจำกัดเวลา）", true],
    ["VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 50ml กลิ่นหอมติดทนนาน", true],
  ])("%s clash: %s", (shopee, clash) => expect(modelNameClash(clip, shopee as string)).toBe(clash));
  it("keeps LIVE and NEW inside a name, and a search never ends on ขนาด", async () => {
    const { shopeeQuery, stripFiller } = await import("./shopee-match");
    expect(stripFiller("LIVE ส่งด่วน Livewell โปรตีน NEW")).toBe("Livewell โปรตีน");
    const q = shopeeQuery("NEW Package Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 30 ml หอมติดทน ส่งฟรี");
    expect(q).toMatch(/^Madame Fin/);
    expect(q).not.toMatch(/ขนาด$|Package|โปรโมชั่น/);
  });
});

describe("28 Dec 10:33: ซ / ช only with the same brand and amount", () => {
  const clip = "Llamito ไซเลี่ยม ฮัสค์ ซีด ผงไซเลี่ยม 200g";
  it.each([
    ["Llamito ไชเลี่ยม ฮัสค์ ชีด ผงไชเลี่ยม 200g", false],
    ["Llamito ไชเลี่ยม ฮัสค์ ชีด ผงไชเลี่ยม 500g", true],
    ["Natura ไชเลี่ยม ฮัสค์ ชีด ผงไชเลี่ยม 200g", true],
    ["Llamito ไชเลี่ยม ฮัสค์ ชีด ผงไชเลี่ยม", true],
  ])("%s clash: %s", (shopee, clash) => expect(modelNameClash(clip, shopee as string)).toBe(clash));
});

describe("28 Dec 11:14: only variant words refuse a pair; ของแท้/พร้อมส่ง is filler", () => {
  it("passes KARI with general words, still refuses another colour", () => {
    expect(modelNameClash("KARI Red Dose 50X Intensive Formula 500 ml", "KARI Red Dose 50X Skin 500ml")).toBe(false);
    expect(modelNameClash("VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml", "VILILY Pink Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml")).toBe(true);
  });
  it("drops the filler with its slash, and still needs 0.8 for the rest of the name", () => {
    const clip = "Q RUSS กาแฟปรุงสำเร็จ คิวรัส 10 ซอง";
    expect(modelNameClash(clip, "【ของแท้/พร้อมส่ง】Q RUSS กาแฟปรุงสำเร็จ คิวรัส 10 ซอง")).toBe(false);
    expect(modelNameClash(clip, "ของเเท้ / พร้อม ส่ง Q RUSS กาแฟปรุงสำเร็จ คิวรัส 10 ซอง")).toBe(false);
    expect(modelNameClash(clip, "ของแท้/พร้อมส่ง Q RUSS กาแฟ มัทฉะ คิวรัส 10 ซอง")).toBe(true);
  });
});

describe("28 Dec 12:39: a refused Shopee item", () => {
  it("is never the match, whatever its name", async () => {
    const { matchRefused, itemRefused } = await import("./shopee-match");
    const title = "Llamito ผงมัทฉะ ออร์แกนิค 250 กรัม (Organic Matcha Powder)";
    expect(itemRefused("53621052048")).toBe(true);
    expect(matchRefused(title, { title, itemId: "53621052048" })).toBe(true);
    expect(matchRefused(title, { title, itemId: "11111111" })).toBe(false);
  });
});

describe("28 Dec 13:49: 'air' naming the machine's kind is no tier", () => {
  it("passes Zinney's portable air conditioner, still tells iPad Air apart", async () => {
    const { tierClash } = await import("./shopee-match");
    expect(tierClash("Zinney ZNPAC-12A air conditioner", "Zinney ZNPAC-12A แอร์เคลื่อนที่")).toBe(false);
    expect(tierClash("Buds 6 Air", "Buds 6")).toBe(true);
  });
});
