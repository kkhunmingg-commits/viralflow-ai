import { describe, expect, it } from "vitest";
import { firstFit, foundByAccount, missingByAccount, nextAccount, productMissingNote } from "./showcase-fit";

const wrong = "สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป ไม่โพสต์ (ต้องการ 'A' แต่เจอ 'B')";

describe("showcase fit", () => {
  it("reads the phone's not-in-showcase notes only", () => {
    expect(productMissingNote(wrong)).toBe(true);
    expect(productMissingNote("หาปุ่มเพิ่มสินค้าในผลค้นหาไม่เจอ · words")).toBe(true);
    expect(productMissingNote("หาปุ่มสร้าง (+) ไม่เจอ")).toBe(false);
    expect(productMissingNote(null)).toBe(false);
    expect(productMissingNote("สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป ไม่โพสต์ (ต้องการ 'A' แต่เจอ 'ย้อนกลับ'; x)")).toBe(false);
  });

  it("remembers per account which products are missing", () => {
    const m = missingByAccount([
      { account: "@VJraseee", status: "FAILED", note: wrong, product: { tiktokId: "111" } },
      { account: "lunarissie", status: "FAILED", note: "มือถือค้างเกิน 15 นาที", product: { tiktokId: "222" } },
      { account: "lunarissie", status: "POSTED", note: null, product: { tiktokId: "333" } },
    ]);
    expect([...m.get("vjraseee")!]).toEqual(["111"]);
    expect(m.has("lunarissie")).toBe(false);
  });

  it("remembers per account which products it posted", () => {
    const f = foundByAccount([{ account: "@Rosierachel._", status: "POSTED", note: null, product: { tiktokId: "9" } }, { account: "x", status: "FAILED", note: wrong, product: { tiktokId: "8" } }]);
    expect([...f.get("rosierachel._")!]).toEqual(["9"]);
    expect(f.has("x")).toBe(false);
  });

  it("gives an account the best product it may have, leaving the rest for the others", () => {
    const todo = [{ product: { product_id: "111" } }, { product: { product_id: "222" } }];
    expect(firstFit(todo, new Set(["111"]))).toBe(1);
    expect(firstFit(todo, undefined)).toBe(0);
    expect(firstFit(todo, new Set(["111", "222"]))).toBe(-1);
    expect(firstFit(todo, undefined, new Set(["222"]))).toBe(1);
  });

  it("moves a stopped clip to an untried account that may have the product", () => {
    const missing = new Map([["rosierachel._", new Set(["111"])]]);
    expect(nextAccount(["lunarissie", "vjraseee", "rosierachel._"], ["vjraseee", "lunarissie"], missing, "111")).toBe(null);
    expect(nextAccount(["lunarissie", "vjraseee", "rosierachel._"], ["vjraseee"], missing, "111")).toBe("lunarissie");
    expect(nextAccount(["rosierachel._", "lunarissie"], ["@VJraseee"], missing, "111")).toBe("lunarissie");
  });
});
