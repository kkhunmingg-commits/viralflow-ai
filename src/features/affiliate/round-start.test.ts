import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb } from "@/test/fake-db";

// 28 Dec 17:48: round 4 (due 17:38) waited on 3 Shopee posts, two of them make-ups.
const owner = "00000000-0000-4000-8000-000000000051";
const job = (id: string, platform: string, product: Record<string, unknown> = {}) => ({ id, owner_id: owner, platform, account: platform === "tiktok" ? "lunarissie" : "shop1", status: "QUEUED", product });
const world = (jobs: ReturnType<typeof job>[]) => fakeDb({ phone_post_jobs: jobs, phone_devices: [{ owner_id: owner, connected: true, accounts: { tiktok: ["lunarissie"], shopee: ["shop1"] } }] });

describe("28 Dec 17:48: what holds the next phone round back", () => {
  it("Shopee posts and make-ups alone do not; more than 2 TikTok posts, or more than a round's worth in all, do", async () => {
    const { phoneBusy } = await import("./rotation");
    expect(await phoneBusy(world([job("s1", "shopee"), job("s2", "shopee"), job("s3", "shopee")]), owner)).toBe(false);
    expect(await phoneBusy(world([job("t1", "tiktok"), job("t2", "tiktok"), job("s1", "shopee"), job("s2", "shopee")]), owner)).toBe(false);
    expect(await phoneBusy(world([job("t1", "tiktok"), job("t2", "tiktok"), job("t3", "tiktok")]), owner)).toBe(true);
    expect(await phoneBusy(world([job("t1", "tiktok"), ...["a", "b", "c", "d", "e", "f"].map(x => job(x, "shopee"))]), owner)).toBe(true);
    // Looks and deletions never count.
    expect(await phoneBusy(world([job("t1", "tiktok", { checkPost: {} }), job("t2", "tiktok", { deleteTikTok: {} }), job("t3", "tiktok", { checkPost: {} })]), owner)).toBe(false);
  });
});
