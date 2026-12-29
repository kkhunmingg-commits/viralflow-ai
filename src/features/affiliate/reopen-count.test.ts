import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
vi.mock("server-only", () => ({}));

// 28 Dec 06:28 (run 86afc539): rosierachel._'s table post f7a2500a was deleted, and the clip also has two look rows
// (product.checkPost, DRY_RUN_OK, no deleted mark). They counted as a post, so the account read 15 instead of 14 and the
// reopened run closed in the same tick.
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => (files.has(path) ? JSON.parse(files.get(path)!) : null),
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async (_: unknown, path: string, value: unknown) => (files.has(path) ? false : (files.set(path, JSON.stringify(value)), true)),
}));
const made: string[] = [];
vi.mock("@/features/product-links/service", () => ({
  createProductClip: async (_a: unknown, _o: unknown, input: { tiktokAccountId: string }) => { made.push(input.tiktokAccountId); return { id: `new-${made.length}`, script: {} }; },
  furnitureNeedsSize: () => false, uiRetry: async <T,>(f: () => Promise<T>) => f(), postProductClipToTikTok: async () => null, reviewProductClip: async () => null,
}));
vi.mock("./auto", () => ({
  affiliateRanking: async () => [{ product: { id: "p1", product_id: "new-product", title: "โต๊ะพับ", product_url: "https://x", image_url: null, category: "" } }],
  needsClip: () => true,
}));
vi.mock("./library", () => ({ CLOUD_STOP_BYTES: 1e12, storageUsedBytes: async () => 0 }));
vi.mock("@/features/phone-usb/service", () => ({ FOCUS_REQUEUED: "x", queuePhoneJob: async () => null, tiktokMissing: async () => new Map(), tiktokFound: async () => new Map() }));

import { fakeDb, type Row } from "@/test/fake-db";

describe("28 Dec: a deleted post with two DRY_RUN_OK looks", () => {
  it("reopens the run, counts 14, makes a top-up and keeps the run open", async () => {
    const owner = "00000000-0000-4000-8000-000000000001", rosie = "acc-rosie", lunar = "acc-lunar";
    const planId = "86afc539-0000-4000-8000-000000000000";
    const plan = { id: planId, accounts: [rosie, lunar], rounds: 15, roundsStarted: 15, gapHours: 1, lengthSeconds: 15, shotSeconds: 5, device: "PHONE", socials: [],
      startedAt: "2026-12-27T10:00:00Z", nextRoundAt: "2026-12-27T22:00:00Z", finishedAt: "2026-12-27T23:28:05Z", reopenedAt: "2026-12-27T22:51:00Z" };
    files.set(`owner/${owner}/affiliate-rotation.json`, JSON.stringify(plan));
    const clips: Row[] = [], jobs: Row[] = [];
    for (const [slot, account] of [rosie, lunar].entries()) for (let round = 0; round < 15; round++) {
      const final = account === rosie && round === 3 ? "f7a2500a-final" : `${account}-${round}`;
      clips.push({ id: `${final}-row`, owner_id: owner, status: "PUBLISHED", tiktok_account_id: account, final_clip_id: final, external_id: `prod-${slot}-${round}`, title: "x",
        script: { rotation: { plan: planId, round, slot, handedAt: "2026-12-27T12:00:00Z" } }, updated_at: "2026-12-27T12:00:00Z" });
      jobs.push({ id: `${final}-post`, owner_id: owner, clip_id: final, platform: "tiktok", account, status: "POSTED", updated_at: "2026-12-27T12:10:00Z", created_at: "2026-12-27T12:00:00Z",
        product: final.startsWith("f7a2500a") ? { title: "โต๊ะ", deleted: true } : { title: "x" } });
    }
    // The table's two look rows, finished, with no deleted mark.
    for (const n of [1, 2]) jobs.push({ id: `look-${n}`, owner_id: owner, clip_id: "f7a2500a-final", platform: "tiktok", account: rosie, status: "DRY_RUN_OK",
      updated_at: "2026-12-27T21:00:00Z", created_at: "2026-12-27T20:00:00Z", product: { title: "โต๊ะ", checkPost: { of: "f7a2500a-post" } } });
    const admin = fakeDb({ product_link_clips: clips, phone_post_jobs: jobs, phone_devices: [{ id: "phone", owner_id: owner, connected: true, accounts: { tiktok: ["rosie"] } }], tiktok_shop_products: [] });
    const { tickRotation, readRotation } = await import("./rotation");
    const now = new Date("2026-12-27T23:40:00Z");
    await tickRotation(admin, owner, now);
    const after = await readRotation(admin, owner) as unknown as Record<string, unknown>;
    expect(after.reopenedAgainAt).toBe(now.toISOString());
    expect(after.finishedAt).toBeUndefined();
    expect(made).toEqual([rosie]);
  });

  it("a queued look does not hold back the short account's top-up, and keeps the run open", async () => {
    made.length = 0; files.clear();
    const owner = "00000000-0000-4000-8000-000000000002", rosie = "acc-rosie", lunar = "acc-lunar";
    const planId = "86afc539-0000-4000-8000-000000000001";
    files.set(`owner/${owner}/affiliate-rotation.json`, JSON.stringify({ id: planId, accounts: [rosie, lunar], rounds: 15, roundsStarted: 15, gapHours: 1, lengthSeconds: 15, shotSeconds: 5,
      device: "PHONE", socials: [], startedAt: "2026-12-27T10:00:00Z", nextRoundAt: "2026-12-27T22:00:00Z" }));
    const clips: Row[] = [], jobs: Row[] = [];
    for (const [slot, account] of [rosie, lunar].entries()) for (let round = 0; round < 15; round++) {
      const final = `${account}-${round}`, gone = account === rosie && round === 3;
      clips.push({ id: `${final}-row`, owner_id: owner, status: "PUBLISHED", tiktok_account_id: account, final_clip_id: final, external_id: `prod-${slot}-${round}`,
        script: { rotation: { plan: planId, round, slot, handedAt: "2026-12-27T12:00:00Z" } } });
      jobs.push({ id: `${final}-post`, owner_id: owner, clip_id: final, platform: "tiktok", account, status: "POSTED", updated_at: "2026-12-27T12:10:00Z", created_at: "2026-12-27T12:00:00Z",
        product: gone ? { deleted: true } : {} });
    }
    // A look at another post (Jeep), queued seconds ago.
    jobs.push({ id: "1789b22e-look", owner_id: owner, clip_id: `${lunar}-7`, platform: "tiktok", account: lunar, status: "QUEUED", updated_at: "2026-12-27T23:52:00Z",
      created_at: "2026-12-27T23:52:00Z", product: { checkOf: `${lunar}-7-post`, deleteTikTok: { has: ["a", "b"], basket: [], look: true } } });
    const admin = fakeDb({ product_link_clips: clips, phone_post_jobs: jobs, phone_devices: [{ id: "phone", owner_id: owner, connected: true, accounts: { tiktok: ["rosie"] } }], tiktok_shop_products: [] });
    const { tickRotation, readRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-27T23:55:00Z"));
    expect(made).toEqual([rosie]);
    expect((await readRotation(admin, owner) as unknown as Record<string, unknown>).finishedAt).toBeUndefined();
  });
});
