import { describe, expect, it } from "vitest";
import { productCaption, productNoun, scaleFor } from "./script";
import { captionKindClash } from "@/features/phone-usb/caption-check";

const head = (title: string) => productCaption({ title, facts: [], family: "GENERAL", platform: "TIKTOK" }).caption.split("\n")[0];
const tags = (title: string) => productCaption({ title, facts: [], family: "GENERAL", platform: "TIKTOK" }).hashtags;

describe("28 Dec 22:45 (c9a65bfd): what an accessory fits is never the product", () => {
  it.each([
    ["ขาตั้งทีวีล้อเลื่อน รองรับ TCL LG Samsung 32-75 นิ้ว ขาตั้งทีวีเคลื่อนที่ ปรับระดับได้", "ขาตั้งทีวี สำหรับ TCL LG Samsung"],
    ["ขาแขวนทีวี ติดผนัง รองรับทีวี 26-55 นิ้ว เช่น Samsung LG", "ขาแขวนทีวี สำหรับ Samsung LG"],
    ["เคสไอแพด สำหรับ iPad Air 5 Gen 10 ฝาพับ", "เคส สำหรับ iPad Air 5"],
    ["หัวชาร์จเร็ว 20W ใช้กับ iPhone Samsung Xiaomi", "หัวชาร์จ สำหรับ iPhone Samsung Xiaomi"],
    ["รีโมททีวี ใช้กับ Samsung Smart TV", "รีโมททีวี สำหรับ Samsung Smart TV"],
    ["ไส้กรองเครื่องฟอกอากาศ สำหรับ Xiaomi Mi Air Purifier 2S 3H", "ไส้กรอง สำหรับ Xiaomi Mi Air"],
    ["ถุงเก็บฝุ่น เครื่องดูดฝุ่น ใช้กับ Dyson V8 V10", "ถุงเก็บฝุ่น สำหรับ Dyson V8 V10"],
    ["กระจกกันรอย สำหรับ Samsung Galaxy S24", "กระจกกันรอย สำหรับ Samsung Galaxy S24"],
  ])("%s", (title, opens) => {
    expect(head(title).startsWith(opens)).toBe(true);
    expect(tags(title).join(" ")).not.toMatch(/สมาร์ททีวี|เครื่องฟอกอากาศ|เครื่องดูดฝุ่น|#TCL|#Samsung|#Dyson|#Xiaomi|#iPad|#iPhone/);
    expect(captionKindClash(title, productCaption({ title, facts: [], family: "GENERAL", platform: "TIKTOK" }).caption)).toBe(false);
  });
  it("a noun after a fit word is the product only when the name has no other", () => {
    expect(productNoun("ขาตั้ง ล้อเลื่อน รองรับทีวี 32-75 นิ้ว")).toBe("ขาตั้ง");
    expect(productNoun("สำหรับทีวี 55 นิ้ว")).toBe("ทีวี");
  });
  it("the products themselves keep their brand", () => {
    expect(head("Xiaomi Smart TV A 55 นิ้ว 4K")).toMatch(/^สมาร์ททีวี Xiaomi/);
    expect(head("กาต้มน้ำไฟฟ้า ชงกาแฟ")).toMatch(/^กาต้มน้ำไฟฟ้า/);
    expect(head("แก้วกาแฟเก็บความเย็น 500ml")).toMatch(/^แก้วกาแฟ/);
  });
  it("a stand is not drawn as the screen it holds", () => {
    expect(scaleFor("ขาตั้งทีวีล้อเลื่อน รองรับ 32-75 นิ้ว")).not.toMatch(/screen/);
    expect(scaleFor("Xiaomi Smart TV 55 นิ้ว")).toMatch(/55-inch screen/);
  });
});

describe("the caption check holds a caption that sells another product than the name", () => {
  it.each([
    ["ขาตั้งทีวีล้อเลื่อน รองรับ TCL LG 75 นิ้ว", "สมาร์ททีวี TCL LG 75 นิ้ว 📺\nสายดูหนัง ✨\n#TCL #สมาร์ททีวี #tiktokshop"],
    ["เคสไอแพด สำหรับ iPad Air 5", "ฟิล์มกันรอย iPad Air 5 🔥"],
    ["ไส้กรองเครื่องฟอกอากาศ สำหรับ Xiaomi", "เครื่องฟอกอากาศ Xiaomi 🌬️"],
    ["ถุงเก็บฝุ่น เครื่องดูดฝุ่น ใช้กับ Dyson V8", "เครื่องดูดฝุ่น Dyson V8 🧹"],
    ["หัวชาร์จเร็ว 20W ใช้กับ iPhone", "สายชาร์จ iPhone 🔥"],
  ])("%s", (title, caption) => expect(captionKindClash(title, caption)).toBe(true));
  it("lets the right one through", () => {
    expect(captionKindClash("Xiaomi Smart TV A 55 นิ้ว", "สมาร์ททีวี Xiaomi 55 นิ้ว 📺")).toBe(false);
    expect(captionKindClash("Mellow Line Collection เดรส", "เสื้อผ้า Mellow Line Collection 👗")).toBe(false);
    expect(captionKindClash("Haftigt ไดร์เป่าขนสัตว์เลี้ยง", "ไดร์ Haftigt 🔥")).toBe(false);
  });
});
