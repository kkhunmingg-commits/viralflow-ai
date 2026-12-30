import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => files.has(path) ? JSON.parse(files.get(path)!) : null,
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  clipSignedUrl: async () => "https://clip",
}));
vi.mock("./phone-auth", () => ({ pairedPhones: async () => ({ "app-practice12345": {} }) }));
import { fakeDb } from "@/test/fake-db";
import { practiceCall, practiceState, queuePractice } from "./phone-practice";
import { queuePhoneJob } from "./service";

const owner = "00000000-0000-4000-8000-000000000001", clipId = "00000000-0000-4000-8000-0000000000c1", phone = { owner, serial: "app-practice12345" };
const shopee = { itemId: "123456789", title: "Fan 2 pcs", link: "https://s.shopee.co.th/abc", price: 99, rate: 12 };
const db = (found: unknown, showcase: Record<string, unknown>[] = [], title = "Fan 2 pcs") => {
  const real: Record<string, unknown>[] = [];
  return { real, admin: fakeDb({ tiktok_shop_products: showcase, phone_post_jobs: real, phone_devices: [{ id: "d", owner_id: owner, serial: phone.serial, accounts: { tiktok: ["shop"], shopee: ["shop"], facebook: ["shop"], instagram: ["shop"], youtube: ["shop"] }, connected: true, last_seen_at: new Date().toISOString() }],
    flow_clips: [{ id: clipId, owner_id: owner, status: "READY", storage_path: "x.mp4", caption: "ดี #TikTokShop", hashtags: ["#fan"] }],
    product_link_clips: [{ id: "j", owner_id: owner, final_clip_id: clipId, platform: "TIKTOK", external_id: "p1", product_url: "https://shop/1", title, script: { shopee: found, caption: "คำขาย #TikTokShop" }, shopee: found, words: "คำขาย #TikTokShop", created_at: "2026-12-30" }] }) };
};
beforeEach(() => files.clear());

describe("30 Dec: a Shopee practice job of a phone with the app", () => {
  it("carries what a real Shopee post of the clip does, reaches no real queue, and is held before the post button", async () => {
    const { admin, real } = db(shopee), job = await queuePractice(admin, phone, { clipId, account: "shop", platform: "shopee" });
    expect(real).toHaveLength(0);
    expect(job).toMatchObject({ platform: "shopee", live: false, product: { shopeeItemId: "123456789", shopeeLink: shopee.link, shopeePrice: 99, shopeeRate: 12 } });
    expect(job.caption).not.toMatch(/tiktokshop/i);
    await queuePhoneJob(admin, owner, { clipId, target: "shopee:shop", caption: "" });
    expect({ product: job.product, caption: job.caption }).toEqual({ product: real[0].product, caption: real[0].caption });
    expect(await practiceState(admin, phone)).toMatchObject([{ kind: "post", platform: "shopee", live: false }]);
    expect(await practiceState(admin, phone, Date.now() + 25 * 3600_000)).toEqual([]);
    expect(await practiceCall(admin, phone, "phone-hold", job.id, {})).toMatchObject({ hold: true });
  });
  it("is refused without a confirmed Shopee item", async () => {
    const { admin } = db(null);
    await expect(queuePractice(admin, phone, { clipId, account: "shop", platform: "shopee" })).rejects.toThrow("SHOPEE_NOT_CONFIRMED");
    expect(files.size).toBe(0);
  });
  it.each(["facebook", "instagram", "youtube"] as const)("%s: the same text, link and product as a real post, with and without a Shopee item", async platform => {
    for (const found of [shopee, null]) {
      const { admin, real } = db(found), job = await queuePractice(admin, phone, { clipId, account: "shop", platform });
      expect(real).toHaveLength(0);
      await queuePhoneJob(admin, owner, { clipId, target: `${platform}:shop`, caption: "" });
      expect({ product: job.product, caption: job.caption }).toEqual({ product: real[0].product, caption: real[0].caption });
      expect(job.caption.includes(shopee.link)).toBe(found !== null);
      expect(job).toMatchObject({ platform, live: false });
      expect(await practiceCall(admin, phone, "phone-hold", job.id, {})).toMatchObject({ hold: true });
    }
  });
  it("tiktok: the showcase's look-alike names come along as in a real post", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-30T06:00:00Z") });
    const { admin, real } = db(shopee, [{ owner_id: owner, product_id: "p1", in_showcase: true, title: "UGREEN Fast Charger Set 65W" }, { owner_id: owner, product_id: "p2", in_showcase: true, title: "UGREEN Fast Charger Set 130W" }], "UGREEN Fast Charger Set 65W");
    const job = await queuePractice(admin, phone, { clipId, account: "shop" });
    await queuePhoneJob(admin, owner, { clipId, target: "tiktok:shop", caption: "" });
    vi.useRealTimers();
    expect({ product: job.product, caption: job.caption }).toEqual({ product: real[0].product, caption: real[0].caption });
    expect(job.product).toMatchObject({ tiktokId: "p1", otherStarts: ["UGREEN Fast Charger Set 130W"], twins: ["UGREEN Fast Charger Set 130W"] });
  });
});
