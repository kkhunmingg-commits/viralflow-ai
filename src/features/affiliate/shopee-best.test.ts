import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, unknown>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => (files.has(path) ? JSON.parse(JSON.stringify(files.get(path))) : null),
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.parse(JSON.stringify(value))); },
}));
import { bestAllowed, nextToLookUp, offerMatches, offerRefusedWhy, seedState, BEST_PER_DAY } from "./shopee-best-plan";

const owner = "00000000-0000-4000-8000-000000000035";
const picks = [
  { title: "แพ็ค 2 หลอด ยาสีฟัน คอลเกต อ๊อพติค ไวท์ เพอร์เพิล 100 กรัม C", rateUpTo: 0.05, price: 259, sold: 1200 },
  { title: "Deerma เครื่องดูดฝุ่นไร้สาย VC20 Plus กำลังดูดสูง", rateUpTo: 0.1, price: 890, sold: 5000 },
  { title: "หมอนยางพาราแท้ Natural Latex Pillow ทรงคลื่น", rateUpTo: 0.12, price: 399, priceHigh: 590, sold: 800 },
];
const deerma = { itemId: "123456", title: "Deerma เครื่องดูดฝุ่นไร้สาย VC20 Plus กำลังดูดสูง 15000Pa น้ำหนักเบา", price: 890, rate: 10, link: "https://s.shopee.co.th/abcd12", nameMatch: 95, priceMatch: 100 };

describe("29 Dec 19:50: Shopee's own best sellers, stage 1", () => {
  it("looks up single-piece picks first, one at a time, a few minutes apart", () => {
    const state = seedState("2026-12-29", picks);
    expect(state.items.map(p => p.price)).toEqual([890, 399, 259]);       // the 2-tube pack goes last
    const now = Date.parse("2026-12-29T16:00:00Z");
    expect(nextToLookUp(state, now)?.price).toBe(890);
    expect(nextToLookUp({ ...state, lastAt: new Date(now - 60_000).toISOString() }, now)).toBeNull();
    expect(nextToLookUp({ ...state, pending: { id: "x", key: "k", at: new Date(now - 60_000).toISOString() } }, now)).toBeNull();
    expect(nextToLookUp({ ...state, stopUntil: new Date(now + 60_000).toISOString() }, now)).toBeNull();
  });

  it("uses only the very row the phone read, selling one piece", () => {
    expect(offerMatches(picks[1], deerma)).toBe(true);
    expect(offerMatches(picks[1], { ...deerma, price: 990 })).toBe(false);
    expect(offerMatches(picks[1], { ...deerma, title: "Deerma เครื่องดูดฝุ่นไร้สาย VC25 Max" })).toBe(false);
    expect(offerMatches(picks[2], { ...deerma, title: picks[2].title + " นุ่ม", price: 450 })).toBe(true);   // inside its range
    expect(offerRefusedWhy(picks[0], { ...deerma, title: "แพ็ค 2 หลอด ยาสีฟัน คอลเกต อ๊อพติค ไวท์ เพอร์เพิล 100 กรัม Colgate", price: 259 }, () => null)).toBe("sells 2 pieces");
  });

  it("is made only after the TikTok set, at most the day's limit", () => {
    expect(bestAllowed({ roundsStarted: 5, rounds: 5, tiktokMaking: 0, madeToday: 0 })).toBe(true);
    expect(bestAllowed({ roundsStarted: 4, rounds: 5, tiktokMaking: 0, madeToday: 0 })).toBe(false);
    expect(bestAllowed({ roundsStarted: 5, rounds: 5, tiktokMaking: 1, madeToday: 0 })).toBe(false);
    expect(bestAllowed({ roundsStarted: 5, rounds: 5, tiktokMaking: 0, madeToday: BEST_PER_DAY })).toBe(false);
  });

  it("claims a lookup from the day's file, keeps a confirmed match, and stops for the day on a captcha", async () => {
    const { claimOfferLookup, reportOfferLookup, readOffers } = await import("./shopee-best");
    files.set(`owner/${owner}/shopee-offers/2026-12-29.json`, { picks });
    const db = {} as never;
    const t0 = new Date("2026-12-29T16:00:00Z");
    const first = await claimOfferLookup(db, owner, t0);
    expect(first).toMatchObject({ title: picks[1].title, price: 890 });
    expect(await claimOfferLookup(db, owner, new Date(t0.getTime() + 60_000))).toBeNull();
    expect(await reportOfferLookup(db, owner, "00000000-0000-4000-8000-00000000dead", { ok: false }, t0)).toBeNull();   // not ours
    const got = await reportOfferLookup(db, owner, first!.job, { ok: true, match: deerma }, t0);
    expect(got).toBe(true);
    expect((await readOffers(db, owner, t0.getTime()))!.items.find(p => p.match)?.match?.itemId).toBe("123456");
    const second = await claimOfferLookup(db, owner, new Date(t0.getTime() + 4 * 60_000));
    expect(second?.price).toBe(399);
    await reportOfferLookup(db, owner, second!.job, { ok: false, error: "UI: captcha shown" }, new Date(t0.getTime() + 5 * 60_000));
    expect(await claimOfferLookup(db, owner, new Date(t0.getTime() + 20 * 60_000))).toBeNull();
  });
});
