import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 29 Dec 21:00 (coordinator): Kera's deletion was never made while the plan kept posts waiting; once an hour a listed
// deletion takes the next turn, Kera's first.
const owner = "00000000-0000-4000-8000-000000000042";
const post = (id: string, at: string, caption: string, account = "lunarissie"): Row => ({ id, owner_id: owner, clip_id: `c-${id}`, platform: "tiktok", account,
  caption, live: true, status: "POSTED", created_at: at, finished_at: at, product: { title: "x" } });

describe("29 Dec: the hour's deletion turn", () => {
  it("goes to Kera's post ahead of a waiting post and the suitcase", async () => {
    const { queueListedDeletions, resetDeletionTurn } = await import("./service");
    resetDeletionTurn();
    const kera = post("c49f2e1b-0000-4000-8000-000000000001", "2026-12-29T08:19:00Z", "[Promotion Kera 5 กล่อง] Concentrated Liquid Kera\nผมนุ่ม #kera");
    const suit = post("5a4c9bc5-0000-4000-8000-000000000001", "2026-12-27T20:00:00Z", "กระเป๋าเดินทาง Tpartner 20/24/29 นิ้ว\nสายเที่ยวต้องมีติดบ้าน", "rosierachel._");
    const waiting: Row = { id: "p-wait", owner_id: owner, clip_id: "c", platform: "tiktok", account: "rosie", status: "QUEUED", created_at: new Date().toISOString(), product: { title: "y" } };
    const jobs: Row[] = [kera, suit, waiting];
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    const added = jobs.slice(3);
    expect(added).toHaveLength(1);
    expect((added[0].product as { checkOf: string; deleteTikTok?: unknown }).checkOf).toBe(kera.id);
    expect((added[0].product as { deleteTikTok?: unknown }).deleteTikTok).toBeTruthy();
  });

  it("the suitcase entries run to midnight on 30 Dec", async () => {
    const { LISTED_DELETIONS } = await import("./service");
    const suit = LISTED_DELETIONS.filter(e => e.job === "5a4c9bc5");
    expect(suit.length).toBeGreaterThan(0);
    for (const e of suit) expect(e.until).toBe(Date.parse("2026-12-30T17:00:00Z"));
  });
});
