import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb } from "@/test/fake-db";
import { ACCOUNT_SAFE_REV, YT_DAILY_LIMIT } from "./contracts";

const owner = "00000000-0000-4000-8000-000000000032";

describe("30 Dec (18 Dec: two clips refused for YouTube's daily limit were marked posted)", () => {
  it("an account YouTube refused today waits for tomorrow; another account and other platforms go on", async () => {
    const now = new Date().toISOString(), ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const db = fakeDb({
      phone_devices: [{ owner_id: owner, serial: "s1", connected: true, updated_at: now, accounts: { youtube: ["KairiszaAi", "Other"], instagram: ["runarisie"] } }],
      phone_post_jobs: [
        { id: "refused", owner_id: owner, clip_id: "a", platform: "youtube", account: "KairiszaAi", status: "FAILED", live: true, caption: "a", note: `YouTube ไม่รับคลิปนี้: ${YT_DAILY_LIMIT}`, created_at: ago(30), updated_at: ago(1), product: { title: "a" } },
        { id: "yt-next", owner_id: owner, clip_id: "b", platform: "youtube", account: "KairiszaAi", status: "QUEUED", live: true, caption: "b", created_at: ago(20), product: { title: "b" } },
        { id: "yt-other", owner_id: owner, clip_id: "c", platform: "youtube", account: "Other", status: "QUEUED", live: true, caption: "c", created_at: ago(19), product: { title: "c" } }],
      product_link_clips: [], flow_clips: [], tiktok_shop_products: [],
    });
    const { workerPhoneState } = await import("./service");
    const ids = (await workerPhoneState(db, owner, ACCOUNT_SAFE_REV))?.jobs.map(j => j.id);
    expect(ids).toEqual(["yt-other"]);
  });
});
