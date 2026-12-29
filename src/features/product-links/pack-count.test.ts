import { describe, expect, it } from "vitest";
import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { modelClashWhy, packCountOf } from "./shopee-match";

// 29 Dec 19:35 (Colgate 40c355aa): the clip sells three tubes, the saved Shopee item was a pack of two.
const clip = "[โปรพิเศษ ! 2 แถม 1] ยาสีฟัน คอลเกต อ๊อพติค ไวท์ เพอร์เพิล 100 กรัม รวม 3 หลอด Colgate Optic White Purple 100g x3";
const saved = "แพ็ค 2 หลอด ยาสีฟัน คอลเกต อ๊อพติค ไวท์ เพอร์เพิล 100 กรัม Colgate Optic White Purple 100g";

describe("pack count", () => {
  it("reads how many pieces a name sells", () => {
    expect(packCountOf(clip)).toBe(3);
    expect(packCountOf(saved)).toBe(2);
    expect(packCountOf("แพ็ค 2 หลอด ยาสีฟัน คอลเกต อ๊อพติค ไวท์ เพอร์เพิล หลอดละ 100")).toBe(2);
    expect(packCountOf("ยาสีฟัน 2 แถม 1")).toBe(3);
    expect(packCountOf("Colgate Optic White 100g x3")).toBe(3);
    expect(packCountOf("Pack of 6 Tissue")).toBe(6);
    expect(packCountOf("ยาสีฟัน คอลเกต 100 กรัม")).toBeNull();
    expect(packCountOf("หลอดละ 100 กรัม")).toBeNull();
    expect(packCountOf("Xiaomi X10 robot")).toBeNull();
  });
  it("a pack of two is not the clip's three", () => {
    expect(modelClashWhy(clip, saved)).toBe("another pack count (3 vs 2)");
    expect(modelClashWhy(clip, "คอลเกต อ๊อพติค ไวท์ เพอร์เพิล 100 กรัม แพ็ค 3 Colgate Optic White Purple") ?? "").not.toMatch(/pack count/);
  });
});

describe("29 Dec 19:35: lookups that came back empty or never came back", () => {
  it("are handed out again soon", async () => {
    const { lookupLost, emptySearchAgain } = await import("./service");
    expect(lookupLost({ at: "2026-12-29T10:13:00Z" })).toBe(true);                    // MAPLE'S: taken, never answered
    expect(lookupLost({ at: "x", lost: 3 })).toBe(false);
    expect(lookupLost({ at: "x", error: "NO_MATCH", seen: 0, lookups: 1 })).toBe(false);
    expect(emptySearchAgain("มอยส์ว่านปลาดาว LaLalist 30g", { at: "x", error: "NO_MATCH", seen: 0, lookups: 1 })).toBe(true);
    expect(emptySearchAgain("x", { at: "x", error: "NO_MATCH", seen: 0, lookups: 1, short: true })).toBe(false);
    expect(emptySearchAgain("x", { at: "x", error: "NO_MATCH", seen: 40, lookups: 1 })).toBe(false);
  });
});

describe("29 Dec 20:05: a Shopee post waits for a lookup that is due soon", () => {
  it("only while the lookup will be handed out again shortly", async () => {
    const { lookupDueSoon } = await import("./service");
    expect(lookupDueSoon("CAMEL เตาแก๊ส", null, false)).toBe(true);                                         // never looked up
    expect(lookupDueSoon("CAMEL เตาแก๊ส", { at: "x" }, false)).toBe(true);                                  // handed out, no answer yet
    expect(lookupDueSoon("Lunio หมอน", { at: "x", error: "NO_MATCH", seen: 6, lookups: 1 }, false)).toBe(false);   // answered: none
    expect(lookupDueSoon("CAMEL เตาแก๊ส", { at: "x", error: "SHOPEE_OTHER_MODEL", seen: 3, lookups: 1 }, false)).toBe(false);
    expect(lookupDueSoon("LaLalist", { at: "x", error: "NO_MATCH", seen: 0, lookups: 1 }, false)).toBe(true);     // its brand-only search
  });
});
