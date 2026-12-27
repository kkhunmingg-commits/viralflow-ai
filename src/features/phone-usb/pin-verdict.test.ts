import { describe, expect, it } from "vitest";
import { pinVerdict } from "./pin-check";

const ONKE = (m: string) => `【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์อเนกประสงค์ ${m}｜แบรนด์เยอรมัน โปรโมชั่นร้านใหม่｜ยูนิเซ็กส์`;
const KUL = (m: string) => `KULTHIRA รุ่น ${m} รุ่นขายดี!! Bestseller`;

describe("pin verdict on the names the phone read (27 Dec review)", () => {
  it.each([
    ["Cozy Blossom: kind words after รุ่น are skipped, cut strip", KUL("Cozy Blossom Collection เนื้อผ้าคอตตอน 100% หนา"), "KULTHIRA รุ่น ชุดเครื่องนอน คอตตอน รุ่น Cozy Blossom Collect", "right"],
    ["Superior shown cut as รุ่นผ้าแพร", KUL("ผ้าแพรsilk cotton ปักลายซูพีเรีย นุ่มลื่น เย็นสบาย"), "KULTHIRA ชุดเครื่องนอน รุ่นผ้าแพร", "right"],
    ["MAPLE'S Cooling", "MAPLE'S ผ้าปู รุ่นCooling Satin-Silk 990เส้น รัดมุม กันไรฝุ่น", "MAPLE'S ผ้าปู Satin-Silk รุ่นCooling 990เส้น รัดมุม กันไรฝุ่", "right"],
    ["ONKE Elite 13 tagged Gehoo 11", ONKE("Elite รุ่นที่ 13"), ONKE("Gehoo รุ่นที่ 11"), "wrong"],
    ["KULTHIRA Cotton tagged Cotton Two tone", KUL("Cotton หนานุ่ม ฟู ห่มอุ่น เนื้อผ้าคอตตอน 100%"), "KULTHIRA รุ่น Cotton Two tone ชุดเครื่องนอน คอตตอน หนานุ่มฟู ห่มอุ่น", "wrong"],
    ["Elegance tagged Mellow Line", KUL("Elegance Collection เซ็ตผ้าปู & ปลอกผ้านวม ครบเซ็ต 7 ชิ้น"), "KULTHIRA รุ่น Mellow Line ผ้าปูที่นอน", "wrong"],
    ["ผ้าแพรทูโทน tagged Cotton", KUL("ผ้าแพรทูโทน เนื้อผ้านุ่มลื่น"), "KULTHIRA รุ่น Cotton หนานุ่ม ฟู ห่มอุ่น", "wrong"],
    ["RIFOAM: no model on either side", "RIFOAM เครื่องสั่นสะเทือน ออกกำลังกาย", "RIFOAM จักรยานออกกำลังกาย", "unknown"],
    ["Duraguard strip cut at รุ่น D", "Tpartner กระเป๋าเดินทาง รุ่น Duraguard 24 นิ้ว", "Tpartner กระเป๋าเดินทาง รุ่น D", "unknown"],
    ["Cheetoo 2, strip without a model", ONKE("Cheetoo รุ่นที่ 2"), "【ONKE】รองเท้าวิ่งกีฬาเอาท์ดอร์อเนกประสงค์ แบรนด์เยอรมัน", "unknown"],
    ["a coupon line read as the product name", KUL("Cotton หนานุ่ม ฟู"), "โค้ดลด 27% ประหยัด ฿351", "unknown"],
    ["PLAYBOY 3026 with กันน้ำ 100% on both", "PLAYBOY นาฬิกาผู้ชาย กันน้ำ 100% ของแท้ 3026", "PLAYBOY นาฬิกาผู้ชาย กันน้ำ 100% ของแท้ พร้อมกล่อง นาฬิกาข้อมือผู้ชาย 3026", "right"],
    ["sizes, watts, years and prices are not models", "ANKER ที่ชาร์จ 100W 2024 ฿1,290 15.6 นิ้ว", "ANKER พาวเวอร์แบงค์ 20000mAh 2024 ฿1,290", "unknown"],
    ["another model number decides nothing", "PLAYBOY นาฬิกา 3026", "PLAYBOY นาฬิกา 3027", "unknown"],
    ["Century 15 is Century 15", ONKE("Century รุ่นที่ 15"), ONKE("Century รุ่นที่ 15 ยูนิเซ็กส์"), "right"],
  ])("%s", (_, title, shown, want) => expect(pinVerdict(title, shown)).toBe(want));
});

describe("28 Dec: short model codes in the pin check", () => {
  it.each([
    ["แปรงสีฟันไฟฟ้า usmile P10 Electric กันน้ำ IPX7", "[✨แบตอึดสุด 365 วัน] usmile Y1S แปรงสีฟันไฟฟ้า", "wrong"],
    ["ANKER Soundcore Liberty 5 หูฟังไร้สาย", "ANKER Soundcore Liberty 5 Pro หูฟังไร้สาย", "wrong"],
    ["Jeep EW140 Pro หูฟังบลูทูธ", "Jeep EW119 หูฟังบลูทูธ", "wrong"],
  ])("%s / %s", (title, shown, want) => expect(pinVerdict(title, shown)).toBe(want));
});
