import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb } from "@/test/fake-db";
import { COMPUTER_POST_REV } from "@/features/phone-usb/contracts";
import { postOrder, SHOPEE_MAX_WAIT_MS } from "./rotation-plan";

// 28 Dec 16:20 (Lucky: one TikTok account posted in an hour; the vinegar's retries waited behind RAD and KATHY on Shopee).
const t0 = Date.parse("2026-12-28T09:20:00Z");
const job = (id: string, platform: string, account: string, clip: string, minsAgo: number) => ({ id, platform, account, clip_id: clip, created_at: new Date(t0 - minsAgo * 60_000).toISOString() });
const info = (o: Partial<Parameters<typeof postOrder>[1]> = {}) => ({ failedTikTok: new Map<string, number>(), tiktokOut: new Set<string>(), makeups: new Set<string>(), postedByAccount: new Map<string, number>(), ...o });

describe("28 Dec 16:20: the order the phone takes posts", () => {
  it("TikTok retry, then TikTok (fewer posts first), then Shopee of a clip out on TikTok, then other Shopee, make-ups last", () => {
    const jobs = [job("kathy-makeup", "shopee", "shop1", "kathy", 20), job("rad-shopee", "shopee", "shop1", "rad", 18), job("rosie-tt", "tiktok", "rosierachel._", "fan", 10),
      job("luna-tt", "tiktok", "lunarissie", "lamp", 9), job("vinegar-retry", "tiktok", "lunarissie", "vinegar", 2), job("fan-shopee", "shopee", "shop1", "fan", 8)];
    const order = postOrder(jobs, info({ failedTikTok: new Map([["vinegar|lunarissie", 2]]), tiktokOut: new Set(["rad"]), makeups: new Set(["kathy"]),
      postedByAccount: new Map([["rosierachel._", 3], ["lunarissie", 1]]) }), t0).map(j => j.id);
    expect(order).toEqual(["vinegar-retry", "luna-tt", "rosie-tt", "rad-shopee", "fan-shopee", "kathy-makeup"]);
  });

  it("a Shopee post never waits more than the limit, and a retry that failed 3 times is a plain post", () => {
    const jobs = [job("tt-1", "tiktok", "a", "c1", 5), job("old-shopee", "shopee", "shop1", "c9", SHOPEE_MAX_WAIT_MS / 60_000 + 1), job("bad-retry", "tiktok", "b", "c2", 1)];
    const order = postOrder(jobs, info({ failedTikTok: new Map([["c2|b", 3]]) }), t0).map(j => j.id);
    expect(order).toEqual(["old-shopee", "tt-1", "bad-retry"]);
  });
});

describe("28 Dec 16:20: the phone's waiting list", () => {
  it("hands the TikTok retry out first, ahead of older Shopee posts", async () => {
    const owner = "00000000-0000-4000-8000-000000000034", now = new Date().toISOString(), ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const db = fakeDb({
      phone_devices: [{ owner_id: owner, serial: "s1", connected: true, updated_at: now, accounts: { tiktok: ["lunarissie", "rosierachel._"], shopee: ["shop1"] } }],
      phone_post_jobs: [
        { id: "kathy", owner_id: owner, clip_id: "kathy", platform: "shopee", account: "shop1", status: "QUEUED", caption: "k", live: true, created_at: ago(20), product: { title: "KATHY" } },
        { id: "rad", owner_id: owner, clip_id: "rad", platform: "shopee", account: "shop1", status: "QUEUED", caption: "r", live: true, created_at: ago(18), product: { title: "RAD" } },
        { id: "retry", owner_id: owner, clip_id: "vinegar", platform: "tiktok", account: "lunarissie", status: "QUEUED", caption: "v", live: true, created_at: ago(2), product: { title: "ปิ๊งปิ๊ง" } },
        { id: "first-try", owner_id: owner, clip_id: "vinegar", platform: "tiktok", account: "lunarissie", status: "FAILED", caption: "v", live: true, created_at: ago(30), finished_at: ago(25), product: { title: "ปิ๊งปิ๊ง" } }],
      product_link_clips: [{ owner_id: owner, final_clip_id: "kathy", script: { shopee: { link: "https://s.shopee.co.th/kathy1" }, rotation: { shopeeOnly: { forJob: "x", account: "shop1" } } } }],
      flow_clips: [], tiktok_shop_products: [],
    });
    const { workerPhoneState } = await import("@/features/phone-usb/service");
    const state = await workerPhoneState(db, owner, 173);
    // 30 Dec: a live post on any platform needs the agent that checks the signed-in account (192); an older one gets none.
    expect(state?.jobs.map(j => j.id)).toEqual([]);
    // 28 Dec 16:55: a PC on rev 174 on asks again right after each run, so it gets one job, the first in the current order.
    expect((await workerPhoneState(db, owner, COMPUTER_POST_REV))?.jobs.map(j => j.id)).toEqual(["retry"]);
  });
});
