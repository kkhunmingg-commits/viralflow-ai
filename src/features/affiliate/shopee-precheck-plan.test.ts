import { describe, expect, it } from "vitest";
import { confirmedMatch, nextToCheck, preferOnShopee, pruneItems, PRECHECK_AHEAD, type Precheck } from "./shopee-precheck-plan";

const now = Date.parse("2026-12-27T09:00:00Z");
const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
const p = (id: string) => ({ product: { product_id: id } });
const match = { itemId: "123456", title: "Merach Vibration Plate", link: "https://s.shopee.co.th/abcd", price: 1000, rate: 5 };

describe("Shopee check ahead", () => {
  it("looks up the first of the next products with no fresh answer", () => {
    const state: Precheck = { items: { a: { at: ago(1), ok: true, match }, b: { at: ago(2), ok: false } } };
    expect(nextToCheck([p("a"), p("b"), p("c")], state, now)?.product.product_id).toBe("c");
  });
  it("looks up a not-found product again after 3 days, and never past the next few", () => {
    expect(nextToCheck([p("a")], { items: { a: { at: ago(80), ok: false } } }, now)?.product.product_id).toBe("a");
    const many = Array.from({ length: PRECHECK_AHEAD + 2 }, (_, i) => p("x" + i));
    const state: Precheck = { items: Object.fromEntries(many.slice(0, PRECHECK_AHEAD).map(x => [x.product.product_id, { at: ago(1), ok: false }])) };
    expect(nextToCheck(many, state, now)).toBeNull();
  });
  it("puts confirmed products first, unknown next, not found last, keeping rank order", () => {
    const state: Precheck = { items: { b: { at: ago(1), ok: false }, d: { at: ago(1), ok: true, match }, c: { at: ago(100), ok: true, match } } };
    expect(preferOnShopee([p("a"), p("b"), p("c"), p("d")], state, now).map(x => x.product.product_id)).toEqual(["d", "a", "c", "b"]);
    expect(preferOnShopee([p("a"), p("b")], null, now).map(x => x.product.product_id)).toEqual(["a", "b"]);
  });
  it("gives the confirmed match only while fresh", () => {
    const state: Precheck = { items: { d: { at: ago(1), ok: true, match }, c: { at: ago(100), ok: true, match }, b: { at: ago(1), ok: false } } };
    expect(confirmedMatch(state, "d", now)?.itemId).toBe("123456");
    expect(confirmedMatch(state, "c", now)).toBeNull();
    expect(confirmedMatch(state, "b", now)).toBeNull();
  });
  it("keeps the newest answers", () => {
    const items = Object.fromEntries(Array.from({ length: 5 }, (_, i) => ["p" + i, { at: ago(i), ok: false }]));
    expect(Object.keys(pruneItems(items, 2))).toEqual(["p0", "p1"]);
  });
});

describe("28 Dec 12:39: a refused item drops out of the confirmed list", () => {
  it("confirmedMatch gives nothing for it", async () => {
    const { confirmedMatch } = await import("./shopee-precheck-plan");
    const at = "2026-12-28T05:00:00Z";
    const state = { items: { matcha: { at, ok: true, match: { itemId: "53621052048", title: "Llamito matcha", link: "https://s.shopee.co.th/x", price: 459 } },
      cacao: { at, ok: true, match: { itemId: "222", title: "Llamito cacao", link: "https://s.shopee.co.th/y", price: 300 } } } } as never;
    expect(confirmedMatch(state, "matcha", Date.parse("2026-12-28T05:40:00Z"))).toBeNull();
    expect(confirmedMatch(state, "cacao", Date.parse("2026-12-28T05:40:00Z"))?.itemId).toBe("222");
  });
});
