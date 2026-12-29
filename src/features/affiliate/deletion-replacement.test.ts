import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 12:19 (Lucky approved the TikTok swipe check and its deletions): a confirmed deletion after the top-ups stopped.
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => (files.has(path) ? JSON.parse(files.get(path)!) : null),
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async (_: unknown, path: string, value: unknown) => (files.has(path) ? false : (files.set(path, JSON.stringify(value)), true)),
}));
const made: { account: string; product: string }[] = [];
const live: { clips: Row[] } = { clips: [] };
vi.mock("@/features/product-links/service", () => ({
  createProductClip: async (_a: unknown, _o: unknown, input: { externalId: string; tiktokAccountId: string }) => {
    made.push({ account: input.tiktokAccountId, product: input.externalId });
    live.clips.push({ id: `new-${made.length}`, owner_id: owner, status: "PRODUCING", tiktok_account_id: input.tiktokAccountId, external_id: input.externalId, script: {} });
    return { id: `new-${made.length}`, script: {} }; },
  furnitureNeedsSize: () => false, uiRetry: () => false, postProductClipToTikTok: async () => null, reviewProductClip: async () => null,
}));
vi.mock("./auto", () => ({
  affiliateRanking: async () => [{ product: { id: "p1", product_id: "lamp-1", title: "โคมไฟตั้งโต๊ะ LED", product_url: "https://x", image_url: null, category: "" } }],
  needsClip: () => true,
}));
vi.mock("./library", () => ({ CLOUD_STOP_BYTES: 1e12, storageUsedBytes: async () => 0 }));
const triesLeft = new Set<string>();
vi.mock("@/features/phone-usb/service", () => ({ WALK_SETTLED: "เดินดูผ่านโพสต์ข้างเคียงแล้ว", FOCUS_REQUEUED: "x", queuePhoneJob: async () => null, listedTikTokTriesLeft: async () => triesLeft }));

const owner = "00000000-0000-4000-8000-000000000011", rosie = "acc-rosie", luna = "acc-luna";
const plan = (id: string, accounts = [rosie, luna]) => ({ id, accounts, rounds: 8, roundsStarted: 8, gapHours: 1, lengthSeconds: 15, shotSeconds: 5, device: "PHONE", socials: [],
  startedAt: "2026-12-27T10:00:00Z", nextRoundAt: "2026-12-27T22:00:00Z" });
const SETTLED = "ลบโพสต์ TikTok ที่ผิดแล้ว · เดินดูผ่านโพสต์ข้างเคียงแล้ว";
function world(deletedAt: string, opts: { deleted?: boolean; settled?: boolean; planId?: string } = {}) {
  made.length = 0; files.clear();
  const planId = opts.planId ?? "86afc539-0000-4000-8000-000000000002";
  const clips: Row[] = [{ id: "suitcase-row", owner_id: owner, status: "PUBLISHED", tiktok_account_id: rosie, final_clip_id: "suitcase", external_id: "case-1", title: "กระเป๋าเดินทาง",
    script: { rotation: { plan: "86afc539-0000-4000-8000-000000000002", round: 3, slot: 0, handedAt: "2026-12-27T20:00:00Z" } } }];
  const jobs: Row[] = [
    { id: "5a4c9bc5-post", owner_id: owner, clip_id: "suitcase", platform: "tiktok", account: "rosierachel._", status: "POSTED", created_at: "2026-12-27T20:00:00Z", updated_at: "2026-12-27T20:10:00Z",
      product: { title: "กระเป๋าเดินทาง", ...(opts.deleted === false ? { postCheck: "missing" } : { deleted: true, pinCheck: "deleted" }) } },
    { id: "del-1", owner_id: owner, clip_id: "suitcase", platform: "tiktok", account: "rosierachel._", status: "DRY_RUN_OK", created_at: deletedAt, updated_at: deletedAt,
      note: opts.settled === false ? "ลบโพสต์ TikTok ที่ผิดแล้ว" : SETTLED, product: { title: "กระเป๋าเดินทาง", checkOf: "5a4c9bc5-post", deleteTikTok: { has: ["a", "b"] } } },
  ];
  live.clips = clips;
  const admin = fakeDb({ product_link_clips: clips, phone_post_jobs: jobs, phone_devices: [{ id: "phone", owner_id: owner, connected: true, accounts: { tiktok: ["rosie"] } }], tiktok_shop_products: [] });
  return { admin, clips, jobs };
}

describe("28 Dec 12:19: a confirmed TikTok deletion after the top-ups stopped", () => {
  it("gets one new clip on the same account, once", async () => {
    const { admin, clips } = world("2026-12-28T07:30:00Z");
    const { replaceDeletedTikTok } = await import("./rotation");
    const p = plan("86afc539-0000-4000-8000-000000000002") as never;
    expect(await replaceDeletedTikTok(admin, owner, p, new Date("2026-12-28T08:00:00Z"))).toBe(true);
    expect(made).toEqual([{ account: rosie, product: "lamp-1" }]);
    expect((clips.at(-1)?.script as { rotation: { forDeleted?: string; replaces?: number } } | undefined)?.rotation).toMatchObject({ forDeleted: "5a4c9bc5-post", replaces: 1 });
    await replaceDeletedTikTok(admin, owner, p, new Date("2026-12-28T08:30:00Z"));
    expect(made).toHaveLength(1);
  });

  it("29 Dec: Kera's replacement (c49f2e1b) is made held, for a look before it goes out", async () => {
    const { admin, clips, jobs } = world("2026-12-28T07:30:00Z");
    jobs[0].id = "c49f2e1b-post"; (jobs[1].product as { checkOf: string }).checkOf = "c49f2e1b-post";
    const { replaceDeletedTikTok } = await import("./rotation");
    expect(await replaceDeletedTikTok(admin, owner, plan("86afc539-0000-4000-8000-000000000002") as never, new Date("2026-12-28T09:00:00Z"))).toBe(true);
    expect((clips.at(-1)?.script as { rotation: { forDeleted?: string; hold?: boolean } }).rotation).toMatchObject({ forDeleted: "c49f2e1b-post", hold: true });
  });

  it("leaves a deletion in the top-up window to the top-ups", async () => {
    const { admin, jobs } = world("2026-12-28T05:30:00Z");
    const { replaceDeletedTikTok } = await import("./rotation");
    await replaceDeletedTikTok(admin, owner, plan("86afc539-0000-4000-8000-000000000002") as never, new Date("2026-12-28T08:00:00Z"));
    expect(made).toEqual([]);
    expect((jobs[1].product as { replacedBy?: string }).replacedBy).toBe("topup");
  });

  it("never acts on a post only marked missing, or on a walk that did not settle", async () => {
    const { replaceDeletedTikTok } = await import("./rotation");
    const p = plan("86afc539-0000-4000-8000-000000000002") as never;
    await replaceDeletedTikTok(world("2026-12-28T07:30:00Z", { deleted: false }).admin, owner, p, new Date("2026-12-28T08:00:00Z"));
    await replaceDeletedTikTok(world("2026-12-28T07:30:00Z", { settled: false }).admin, owner, p, new Date("2026-12-28T08:00:00Z"));
    expect(made).toEqual([]);
  });

  it("after 22:00 Bangkok waits for the next run, which makes it on the same account", async () => {
    const { admin } = world("2026-12-28T15:30:00Z");
    const { replaceDeletedTikTok } = await import("./rotation");
    expect(await replaceDeletedTikTok(admin, owner, plan("86afc539-0000-4000-8000-000000000002") as never, new Date("2026-12-28T15:40:00Z"))).toBe(false);
    expect(made).toEqual([]);
    await replaceDeletedTikTok(admin, owner, plan("next-run", [luna]) as never, new Date("2026-12-29T03:00:00Z"));
    expect(made).toEqual([]); // never on the other account
    await replaceDeletedTikTok(admin, owner, { ...plan("next-run"), nextRoundAt: "2026-12-29T12:00:00Z" } as never, new Date("2026-12-29T03:05:00Z"));
    expect(made).toEqual([{ account: rosie, product: "lamp-1" }]);
  });

  it("keeps the run open while a TikTok deletion waits on the phone, until 22:00", async () => {
    const { admin, jobs } = world("2026-12-28T05:30:00Z");
    jobs.push({ id: "del-2", owner_id: owner, clip_id: "x", platform: "tiktok", account: "rosierachel._", status: "QUEUED", created_at: "2026-12-28T12:00:00Z", updated_at: "2026-12-28T12:00:00Z", product: { checkOf: "y", deleteTikTok: { has: [] } } });
    const { replaceDeletedTikTok } = await import("./rotation");
    const p = plan("86afc539-0000-4000-8000-000000000002") as never;
    expect(await replaceDeletedTikTok(admin, owner, p, new Date("2026-12-28T13:00:00Z"))).toBe(true);
    expect(await replaceDeletedTikTok(admin, owner, p, new Date("2026-12-28T15:10:00Z"))).toBe(false);
  });

  it("keeps the run open while a listed deletion's look waits, only with a try left and until 22:00", async () => {
    const { admin, jobs } = world("2026-12-28T05:30:00Z");
    jobs.push({ id: "look-1", owner_id: owner, clip_id: "case2", platform: "tiktok", account: "rosierachel._", status: "QUEUED", created_at: "2026-12-28T12:00:00Z", updated_at: "2026-12-28T12:00:00Z",
      product: { checkPost: { of: "case2-post", has: [] } } });
    const { replaceDeletedTikTok } = await import("./rotation");
    const p = plan("86afc539-0000-4000-8000-000000000002") as never;
    triesLeft.clear();
    expect(await replaceDeletedTikTok(admin, owner, p, new Date("2026-12-28T13:00:00Z"))).toBe(false);
    triesLeft.add("case2-post");
    expect(await replaceDeletedTikTok(admin, owner, p, new Date("2026-12-28T13:00:00Z"))).toBe(true);
    expect(await replaceDeletedTikTok(admin, owner, p, new Date("2026-12-28T15:01:00Z"))).toBe(false);
    triesLeft.clear();
  });
});
