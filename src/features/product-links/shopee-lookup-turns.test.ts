import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 09:21: three closed make-ups with "UI: no link" came due every 10 minutes and took every lookup turn, and a
// claim wiped the lookups count, so the two-lookup limit never came.
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => (files.has(path) ? JSON.parse(files.get(path)!) : null),
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async () => true, clipStoragePath: () => "x", clipSignedUrl: async () => null, closeClip: async () => null, removeStateFile: async () => null,
}));
vi.mock("@/features/affiliate/auto", () => ({
  affiliateRanking: async () => [{ product: { id: "p-ahead", product_id: "ahead-1", title: "หูฟัง Jeep EW119", price: 299 } }], needsClip: () => true,
}));

const owner = "00000000-0000-4000-8000-000000000005";
const uuid = (n: number) => `8553a4f3-0000-4000-8000-00000000000${n}`;
const clip = (id: string, script: Row, created = "2026-12-28T01:00:00Z"): Row => ({ id, owner_id: owner, platform: "TIKTOK", status: "APPROVED", title: "【PLAYBOY】นาฬิกาข้อมือ 3535", external_id: null, created_at: created, script });

describe("Shopee lookup turns", () => {
  it("never takes a held or closed clip, and keeps lookups and uiTries when it claims", async () => {
    files.clear();
    const rows = [
      clip("87444a27-0000-4000-8000-000000000001", { rotation: { error: "Shopee Affiliate ไม่มีสินค้านี้", shopeeOnly: {} }, shopeeTry: { at: "2026-12-28T00:00:00Z", error: "UI: no link", uiTries: 1 } }),
      clip("49d9994f-0000-4000-8000-000000000001", { rotation: { hold: true }, shopeeTry: { at: "2026-12-28T00:00:00Z", error: "UI: no link", uiTries: 1 } }),
      clip(uuid(1), { rotation: { shopeeOnly: { forJob: "x" } }, shopeeTry: { at: "2026-12-28T01:00:00Z", error: "NO_MATCH", lookups: 1 } }, "2026-12-28T00:30:00Z"),
    ];
    const admin = fakeDb({ product_link_clips: rows, tiktok_shop_products: [] });
    const { claimShopeeLookup, reportShopeeLookup } = await import("./service");
    const got = await claimShopeeLookup(admin, owner, new Date("2026-12-28T02:20:00Z"));
    expect(got?.job).toBe(uuid(1));
    expect(got?.query).toMatch(/PLAYBOY.*3535|3535/);
    const tried = (rows[2].script as { shopeeTry: Record<string, unknown> }).shopeeTry;
    expect(tried.lookups).toBe(1);
    expect(tried.query).toBe(got?.query);
    await reportShopeeLookup(admin, owner, uuid(1), { ok: false, error: "NO_MATCH", seen: 77 }, new Date("2026-12-28T02:22:00Z"));
    const after = (rows[2].script as { shopeeTry: Record<string, unknown> }).shopeeTry;
    expect(after.lookups).toBe(2);
    expect(after.query).toBe(got?.query);
    // The first claim above was its second lookup: the short "PLAYBOY 3535".
    expect(got?.query).toBe("PLAYBOY 3535");
    expect(after.short).toBe(true);
  });
});

describe("28 Dec 10:20: the search ahead looks VILILY up once more", () => {
  it("makes an old miss due again once, with the filler-free words", async () => {
    files.clear();
    const owner2 = "00000000-0000-4000-8000-000000000006";
    files.set(`owner/${owner2}/affiliate-rotation.json`, JSON.stringify({ id: "86afc539-0000-4000-8000-000000000009", accounts: ["a"], rounds: 1, roundsStarted: 1, gapHours: 1,
      lengthSeconds: 15, shotSeconds: 5, device: "PHONE", socials: ["shopee:shop1"], startedAt: "2026-12-27T10:00:00Z", nextRoundAt: "2026-12-27T22:00:00Z" }));
    files.set(`owner/${owner2}/shopee-precheck.json`, JSON.stringify({ items: { "ahead-1": { at: "2026-12-28T03:07:00Z", ok: false, error: "SHOPEE_OTHER_MODEL" } } }));
    vi.doMock("@/features/affiliate/auto", () => ({
      affiliateRanking: async () => [{ product: { id: "p-v", product_id: "ahead-1", title: "ร้านเจ้าของแบรนด์ VILILY White Bloom น้ำหอม 30ml", price: 390 } }], needsClip: () => true,
    }));
    vi.resetModules();
    const { claimPrecheck, reportPrecheck } = await import("@/features/affiliate/shopee-precheck");
    const admin = fakeDb({ product_link_clips: [] });
    const got = await claimPrecheck(admin, owner2, new Date("2026-12-28T03:30:00Z"));
    expect(got?.job).toBe("p-v");
    expect(got?.query).toMatch(/^VILILY White Bloom/);
    await reportPrecheck(admin, owner2, "p-v", { ok: false, error: "NO_MATCH" }, new Date("2026-12-28T03:31:00Z"));
    // Answered again: not made due a second time.
    expect(await claimPrecheck(admin, owner2, new Date("2026-12-28T03:40:00Z"))).toBeNull();
  });
});
