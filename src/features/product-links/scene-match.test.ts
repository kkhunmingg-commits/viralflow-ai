import { describe, expect, it } from "vitest";
import { roomsFor } from "./scene-match";
import { writeProductClip } from "./script";

const ids = (title: string, category?: string) => roomsFor(title, category).map(r => r.id);
const clip = (title: string, sceneSeed: number, category?: string) =>
  writeProductClip({ platform: "TIKTOK", link: "https://shop.tiktok.com/x", title, facts: [], imageCount: 1, lengthSeconds: 40, shotSeconds: 8, sceneSeed, category });

describe("21 Dec (Lucky): the place matches the product", () => {
  it("reads the place from what the product is", () => {
    expect(ids("เครื่องซักผ้าฝาหน้า Haier 8 kg")).toEqual(["LAUNDRY"]);
    expect(ids("กระทะเทฟล่อน 28 ซม.")).toEqual(["KITCHEN"]);
    expect(ids("หม้อทอดไร้น้ำมัน 5 ลิตร")).toEqual(["KITCHEN"]);
    expect(ids("ปากกาเจล 12 สี")).toEqual(["OFFICE"]);
    expect(ids("ครีมกันแดด SPF50 PA++++")).toEqual(["BEACH", "POOL"]);
    expect(ids("ผ้าปูที่นอน 6 ฟุต")).toEqual(["BEDROOM"]);
    expect(ids("มีดโกนหนวด 3 ใบมีด")).toEqual(["BATHROOM"]);
    expect(ids("เตารีดไอน้ำ")).toEqual(["LAUNDRY"]);
    expect(ids("ฟิล์มกันแดดรถยนต์")).toEqual(["CAR"]);
    expect(ids("กระเป๋าสะพาย สีครีม")).not.toContain("VANITY");
    expect(ids("ของใช้ทั่วไป", "เครื่องครัว")).toEqual(["KITCHEN"]);
    expect(ids("ของใช้ทั่วไป")).toEqual([]);
  });
  it("every take of a clip stays in that place, and the lifestyle take happens there too", () => {
    for (let seed = 0; seed < 12; seed++) {
      const washer = clip("เครื่องซักผ้าฝาหน้า Haier 8 kg", seed).shots.map(s => s.prompt).join("\n");
      expect(washer).not.toMatch(/office|desk|kitchen|sofa/i);
      expect(washer).toMatch(/bathroom/);
      const pan = clip("กระทะเทฟล่อน 28 ซม.", seed).shots.map(s => s.prompt).join("\n");
      expect(pan).not.toMatch(/office|bedroom|bathroom/i);
      expect(pan).toMatch(/kitchen/);
      const sunscreen = clip("ครีมกันแดด SPF50", seed).shots.map(s => s.prompt).join("\n");
      expect(sunscreen).toMatch(/beach|pool/);
      expect(sunscreen).not.toMatch(/office|kitchen|vanity/i);
      const pen = clip("ปากกาเจล 12 สี", seed).shots.map(s => s.prompt).join("\n");
      expect(pen).toMatch(/office/);
      expect(pen).not.toMatch(/\bbed\b|kitchen|bathroom/i);
    }
  });
});
