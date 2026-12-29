import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { withOldKera } from "@/test/kera-entries";
import { fakeDb, type Row } from "@/test/fake-db";

// 29 Dec 17:57 (Kera 435c6729): 3rd newest on lunarissie, but the walk began at the 5th (a floor of 6).
const owner = "00000000-0000-4000-8000-000000000041";
const post = (id: string, at: string, caption = "BBM แชมพู 🔥", extra: Partial<Row> = {}): Row => ({ id, owner_id: owner, clip_id: `c-${id}`, platform: "tiktok", account: "lunarissie",
  caption, live: true, status: "POSTED", created_at: at, finished_at: at, product: { title: "x" }, ...extra });

// The Kera entries these were built with (closed 29 Dec 23:40).
let putBack: () => void = () => {};
beforeEach(() => { putBack = withOldKera(); });
afterEach(() => putBack());

describe("29 Dec: a listed TikTok deletion handed out", () => {
  it("walks from its real count and with the entry's basket words, also when it was queued with the old ones", async () => {
    const kera = post("c49f2e1b-0000-4000-8000-000000000001", "2026-12-29T08:19:00Z", "Concentrated Liquid Kera 🔥");
    const jobs: Row[] = [kera, post("p2", "2026-12-29T09:00:00Z"), post("p3", "2026-12-29T09:30:00Z"),
      { id: "del", owner_id: owner, clip_id: kera.clip_id, platform: "tiktok", account: "lunarissie", caption: kera.caption, live: false, status: "QUEUED", created_at: "2026-12-29T10:00:00Z",
        product: { title: "x", checkOf: kera.id, deleteTikTok: { has: ["Concentrated Liquid Kera"], basket: ["Liquid Kera"], newer: 6 } } }];
    const { freshCounts } = await import("./service");
    const queued = [jobs[3] as { product: Record<string, unknown> | null }];
    await freshCounts(fakeDb({ phone_post_jobs: jobs }), owner, queued as never);
    expect((queued[0].product as { deleteTikTok: { newer: number; basket: string[] } }).deleteTikTok).toMatchObject({ newer: 2, basket: ["Promotion Kera"] });
  });

  it("the suitcase keeps its own floor of 6", async () => {
    const suit = post("5a4c9bc5-0000-4000-8000-000000000001", "2026-12-27T20:00:00Z", "กระเป๋าเดินทาง Tpartner", { account: "rosierachel._" });
    const del: Row = { id: "del2", owner_id: owner, clip_id: suit.clip_id, platform: "tiktok", account: "rosierachel._", caption: suit.caption, live: false, status: "QUEUED",
      created_at: "2026-12-29T10:00:00Z", product: { title: "x", checkOf: suit.id, deleteTikTok: { has: ["a", "b"], basket: ["Tpartner กระเป๋าเดินทาง"], newer: 6 } } };
    const { freshCounts } = await import("./service");
    const queued = [del as { product: Record<string, unknown> | null }];
    await freshCounts(fakeDb({ phone_post_jobs: [suit, del] }), owner, queued as never);
    expect((queued[0].product as { deleteTikTok: { newer: number } }).deleteTikTok.newer).toBe(6);
  });
});
