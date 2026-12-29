import { describe, expect, it, vi, beforeAll, afterAll } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 07:27: TikTok look 5efeda4f waits for a person's eye check (never handed out meanwhile); the five Shopee
// deletions behind it were not queued, because any QUEUED job stopped queueListedDeletions.
const owner = "00000000-0000-4000-8000-000000000003";
const shopeePost = (id: string, at: string): Row => ({ id, owner_id: owner, clip_id: `${id}-clip`, platform: "shopee", account: "shop1", status: "POSTED", finished_at: at,
  created_at: at, caption: "Mellow Line Collection เดรสผ้าฝ้าย ใส่สบาย", product: { title: "Mellow Line Collection เดรส" }, live: true });
const heldLook: Row = { id: "5efeda4f-look", owner_id: owner, clip_id: "tt-clip", platform: "tiktok", account: "lunarissie", status: "QUEUED", created_at: "2026-12-28T00:10:00Z",
  product: { checkPost: { of: "tt-post", has: ["a", "b"] } } };

// The listed deletions end on 30 Dec 00:00 Bangkok (LISTED_UNTIL): these run on the day they were written for.
beforeAll(() => { vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00Z"), toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); });

describe("a TikTok look held for the eye check", () => {
  it("does not stop the next Shopee deletion from being queued", async () => {
    const jobs = [heldLook, shopeePost("82d96fc1-post", "2026-12-27T10:00:00Z")];
    const { queueListedDeletions } = await import("./service");
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    const added = jobs.filter(j => (j.product as { checkOf?: string }).checkOf === "82d96fc1-post");
    expect(added).toHaveLength(1);
    expect((added[0].product as { deleteVideo?: unknown }).deleteVideo).toBeTruthy();
  });

  // 29 Dec 21:00 (coordinator: Kera's deletion starved behind the plan's posts): once an hour a deletion takes the next turn.
  it("a post waiting: a deletion made within the hour keeps it waiting", async () => {
    const { queueListedDeletions, resetDeletionTurn } = await import("./service");
    resetDeletionTurn();
    const post: Row = { id: "p-wait", owner_id: owner, clip_id: "c", platform: "tiktok", account: "rosie", status: "QUEUED", created_at: "2026-12-28T00:20:00Z", product: { title: "x" } };
    const recent: Row = { id: "d-done", owner_id: owner, clip_id: "c", platform: "shopee", account: "shop1", status: "FAILED", created_at: new Date(Date.now() - 20 * 60_000).toISOString(),
      product: { checkOf: "other", deleteVideo: { has: ["a", "b"] } } };
    const jobs = [heldLook, post, recent, shopeePost("82d96fc1-post", "2026-12-27T10:00:00Z")];
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs).toHaveLength(4);
  });

  it("a post waiting and no deletion for an hour: one deletion is queued ahead of it, then none for the next hour", async () => {
    const { queueListedDeletions, resetDeletionTurn } = await import("./service");
    resetDeletionTurn();
    const post: Row = { id: "p-wait", owner_id: owner, clip_id: "c", platform: "tiktok", account: "rosie", status: "QUEUED", created_at: "2026-12-28T00:20:00Z", product: { title: "x" } };
    const jobs = [heldLook, post, shopeePost("82d96fc1-post", "2026-12-27T10:00:00Z")];
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    const added = jobs.filter(j => (j.product as { checkOf?: string }).checkOf === "82d96fc1-post");
    expect(added).toHaveLength(1);
    // It ran and failed; the post still waits: no second one this hour.
    added[0].status = "FAILED";
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs.filter(j => (j.product as { checkOf?: string }).checkOf === "82d96fc1-post")).toHaveLength(1);
  });

  it("a post waiting and a deletion already queued: no second one", async () => {
    const { queueListedDeletions, resetDeletionTurn } = await import("./service");
    resetDeletionTurn();
    const post: Row = { id: "p-wait", owner_id: owner, clip_id: "c", platform: "tiktok", account: "rosie", status: "QUEUED", created_at: "2026-12-28T00:20:00Z", product: { title: "x" } };
    const queuedDel: Row = { id: "d-q", owner_id: owner, clip_id: "c", platform: "shopee", account: "shop1", status: "QUEUED", created_at: "2026-12-28T00:20:00Z",
      product: { checkOf: "other", deleteVideo: { has: ["a", "b"] } } };
    const jobs = [heldLook, post, queuedDel, shopeePost("82d96fc1-post", "2026-12-27T10:00:00Z")];
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs).toHaveLength(4);
  });

  it("a held look and a RUNNING Shopee deletion: still one at a time", async () => {
    (await import("./service")).resetDeletionTurn();
    const running: Row = { id: "d-run", owner_id: owner, clip_id: "c", platform: "shopee", account: "shop1", status: "RUNNING", created_at: "2026-12-28T00:20:00Z",
      product: { checkOf: "x", deleteVideo: { has: ["a", "b"] } } };
    const jobs = [heldLook, running, shopeePost("82d96fc1-post", "2026-12-27T10:00:00Z")];
    const { queueListedDeletions } = await import("./service");
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs).toHaveLength(3);
  });
});

describe("28 Dec 10:33: a pinned title that is the stored match", () => {
  it("is the same item, filler and a cut end aside", async () => {
    const { sameShopeeTitle } = await import("./service");
    expect(sameShopeeTitle("Withat Parfum น้ำหอม Withat กลิ่น Lovely 30ml ส่งเร็ว", "Withat Parfum น้ำหอม Withat กลิ่น Lovely 30ml")).toBe(true);
    expect(sameShopeeTitle("Withat Parfum น้ำหอม Withat กลิ่น Lovely 30ml", "Withat Parfum น้ำหอม Withat กลิ่น Lov...")).toBe(true);
    expect(sameShopeeTitle("Withat Parfum น้ำหอม Withat กลิ่น Lovely 30ml", "Withat Parfum น้ำหอม Withat กลิ่น Sweet 30ml")).toBe(false);
    expect(sameShopeeTitle(undefined, "Withat")).toBe(false);
  });
});
