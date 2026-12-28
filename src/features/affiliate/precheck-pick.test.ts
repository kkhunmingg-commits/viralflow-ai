import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 16:22 (coordinator: 27 of 69 confirmed, all used or resting; 2 of the last 8 searches confirmed).
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => (files.has(path) ? JSON.parse(files.get(path)!) : null),
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async () => true,
}));
vi.mock("@/features/product-links/service", () => ({ furnitureNeedsSize: (t: string) => /โซฟา/.test(t), createProductClip: async () => ({ id: "x", script: {} }), uiRetry: () => false,
  postProductClipToTikTok: async () => null, reviewProductClip: async () => null }));
vi.mock("./library", () => ({ CLOUD_STOP_BYTES: 1e12, storageUsedBytes: async () => 0 }));
const showcase = [
  "ผ้าขนหนูผืนใหญ่ นุ่มมาก ซับน้ำดี",            // no brand, no model: never provable
  "โซฟาเบด ปรับนอนได้ Thames",                      // furniture without sizes
  "VILILY น้ำหอม กลิ่น Pink Bloom 30ml",            // a line already in the run (White Bloom)
  "Glamour Beauty ครีมบำรุงผิว",                     // a brand, no model
  "JisuLife Life10S พัดลมพกพา",                      // brand and model
].map((title, i) => ({ product: { id: `p${i}`, product_id: `id${i}`, title, product_url: "https://x", image_url: null, category: "" }, rank: i + 1, clipStatus: null }));
const asked: Array<boolean> = [];
vi.mock("./auto", () => ({
  affiliateRanking: async (_a: unknown, _o: unknown, _n: unknown, only?: (id: string) => boolean) => { asked.push(!!only); return showcase.filter(p => !only || only(p.product.product_id)); },
  needsClip: () => true,
}));

const owner = "00000000-0000-4000-8000-000000000035", planId = "d4041848-0000-4000-8000-000000000009";
function world(deeper: boolean) {
  files.clear(); asked.length = 0;
  files.set(`owner/${owner}/affiliate-rotation.json`, JSON.stringify({ id: planId, accounts: ["a"], rounds: 10, roundsStarted: 3, gapHours: 1, lengthSeconds: 10, shotSeconds: 5,
    device: "PHONE", socials: ["shopee:shop1"], startedAt: "2026-12-28T07:38:00Z", nextRoundAt: "2026-12-28T12:00:00Z" }));
  files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ items: {}, ...(deeper ? { deeper: "2026-12-28T10:00:00Z" } : {}) }));
  const clips: Row[] = [{ id: "c1", owner_id: owner, status: "PUBLISHED", title: "VILILY น้ำหอม กลิ่น White Bloom 30ml", external_id: "vw", script: { rotation: { plan: planId, round: 0, slot: 0 } } }];
  return fakeDb({ product_link_clips: clips, phone_post_jobs: [], tiktok_shop_products: [] });
}

describe("28 Dec 16:22: what the search ahead looks up", () => {
  it("only names a match can prove, not a line in the run; brand with model first; past the top 30 while places wait", async () => {
    const { claimPrecheck } = await import("./shopee-precheck");
    const now = new Date("2026-12-28T09:30:00Z");
    const first = await claimPrecheck(world(true), owner, now);
    expect(first?.title).toBe("JisuLife Life10S พัดลมพกพา");
    expect(asked).toEqual([true]);
    const db = world(true);
    const state = JSON.parse(files.get(`owner/${owner}/shopee-precheck.json`)!);
    files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ ...state, items: { id4: { at: now.toISOString(), ok: false, error: "NOT_FOUND" } } }));
    expect((await claimPrecheck(db, owner, now))?.title).toBe("Glamour Beauty ครีมบำรุงผิว");
    const third = world(false);
    await claimPrecheck(third, owner, now);
    expect(asked).toEqual([false]);
  });
});
