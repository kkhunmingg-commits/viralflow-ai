import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 28 Dec 08:43: no Shopee make-up posted all morning (two had no Shopee match, two were held, one timed out at Meta).
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => (files.has(path) ? JSON.parse(files.get(path)!) : null),
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async (_: unknown, path: string, value: unknown) => (files.has(path) ? false : (files.set(path, JSON.stringify(value)), true)),
}));
const made: string[] = [];
const sink: { rows?: Row[] } = {};
const failing = { left: 0 };
vi.mock("@/features/product-links/service", () => ({
  createProductClip: async (_a: unknown, _o: unknown, input: { externalId: string }) => {
    if (failing.left > 0) { failing.left--; throw new Error("NO_USABLE_IMAGE"); }
    await new Promise(r => setTimeout(r, 20)); // Meta takes a while before the clip's row is saved
    made.push(input.externalId); sink.rows?.push({ id: `new-${made.length}`, owner_id: "00000000-0000-4000-8000-000000000004", status: "PRODUCING", external_id: input.externalId, created_at: new Date().toISOString(), script: {} });
    return { id: `new-${made.length}`, script: {} }; },
  furnitureNeedsSize: () => false, uiRetry: () => false, postProductClipToTikTok: async () => null, reviewProductClip: async () => null,
}));
vi.mock("./auto", () => ({
  affiliateRanking: async () => [{ product: { id: "p1", product_id: "cocoa-2", title: "ผงโกโก้ 250 กรัม", product_url: "https://x", image_url: null, category: "" } }],
  needsClip: () => true,
}));
vi.mock("./library", () => ({ CLOUD_STOP_BYTES: 1e12, storageUsedBytes: async () => 0 }));
const postAgain = vi.fn(async () => {});
vi.mock("@/features/phone-usb/service", () => ({ FOCUS_REQUEUED: "x", queuePhoneJob: async () => null, tiktokMissing: async () => new Map(), tiktokFound: async () => new Map(), postAgainOnce: postAgain }));

const owner = "00000000-0000-4000-8000-000000000004", planId = "86afc539-0000-4000-8000-000000000002", rosie = "acc-rosie";
function world(confirmed: boolean) {
  made.length = 0; files.clear();
  files.set(`owner/${owner}/affiliate-rotation.json`, JSON.stringify({ id: planId, accounts: [rosie], rounds: 1, roundsStarted: 1, gapHours: 1, lengthSeconds: 15, shotSeconds: 5,
    device: "PHONE", socials: ["shopee:shop1"], startedAt: "2026-12-27T10:00:00Z", nextRoundAt: "2026-12-27T22:00:00Z" }));
  if (confirmed) files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ items: { "cocoa-2": { at: "2026-12-28T01:00:00Z", ok: true, match: { itemId: "123456", title: "ผงโกโก้ 250 กรัม", link: "https://s.shopee.co.th/abcd" } } } }));
  const clips: Row[] = [
    // The round's own clip, posted on TikTok; its Shopee post was skipped (job skip-1).
    { id: "orig-row", owner_id: owner, status: "PUBLISHED", tiktok_account_id: rosie, final_clip_id: "orig", external_id: "cocoa-1", script: { rotation: { plan: planId, round: 0, slot: 0, handedAt: "2026-12-27T12:00:00Z" } } },
    // Llamito-like: its one make-up ended unposted (Shopee had no match).
    { id: "mk1-row", owner_id: owner, status: "APPROVED", tiktok_account_id: rosie, final_clip_id: "mk1", external_id: "cocoa-0", created_at: "2026-12-28T00:00:00Z",
      script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-1", account: "shop1" }, handedAt: "2026-12-28T00:51:00Z", error: "Shopee Affiliate ไม่มีสินค้านี้ คลิปชดเชยไม่ได้โพสต์" } } },
    // PLAYBOY-like: made for 70 minutes, never finished.
    { id: "8553a4f3-row", owner_id: owner, status: "PRODUCING", tiktok_account_id: rosie, final_clip_id: null, external_id: "watch", created_at: "2026-12-28T00:30:00Z", shot_clip_ids: [],
      script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-2", account: "shop1" } } } },
  ];
  const jobs: Row[] = [
    { id: "orig-post", owner_id: owner, clip_id: "orig", platform: "tiktok", account: rosie, status: "POSTED", created_at: "2026-12-27T12:00:00Z", updated_at: "2026-12-27T12:10:00Z", product: {} },
    { id: "skip-1", owner_id: owner, clip_id: "orig", platform: "shopee", account: "shop1", status: "CANCELLED", created_at: "2026-12-27T12:00:00Z", finished_at: "2026-12-27T12:10:00Z", note: "ข้าม Shopee: ไม่มีสินค้าตัวนี้", product: {} },
  ];
  return { admin: fakeDb({ product_link_clips: clips, phone_post_jobs: jobs, phone_devices: [{ id: "phone", owner_id: owner, connected: true }], tiktok_shop_products: [] }), clips, jobs };
}

describe("28 Dec: a Shopee make-up only for a product Shopee is known to have", () => {
  it("retries a place whose one make-up ended unposted, with the confirmed product; a clip long at Meta holds nothing back", async () => {
    const { admin, clips } = world(true);
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T01:45:00Z"));
    expect(made).toEqual(["cocoa-2"]);
    expect((clips[2].script as { rotation: { error?: string } }).rotation.error).toBeUndefined();
  });

  it("with no confirmed product makes nothing, looks further down the ranking and writes why", async () => {
    const { admin, jobs } = world(false);
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T01:55:00Z"));
    expect(made).toEqual([]);
    expect(JSON.parse(files.get(`owner/${owner}/shopee-precheck.json`)!).deeper).toBeTruthy();
    expect(String(jobs[1].note)).toMatch(/เติมที่ว่างไม่ได้: สินค้าที่ยืนยันใน Shopee และยังว่าง 0 ชิ้น/);
  });
});

describe("28 Dec: luxury look-alike bags and the Shopee search words", () => {
  it("never picks a chain or quilted bag, in any round", async () => {
    const { preferSafeShapes, luxuryLookalike } = await import("./shape-risk");
    expect(luxuryLookalike("COCOCHIC003 กระเป๋าสะพายข้าง สายโซ่ หนังนิ่ม")).toBe(true);
    expect(luxuryLookalike("กระเป๋าถือ ลายข้าวหลามตัด quilted")).toBe(true);
    expect(luxuryLookalike("กระเป๋าเดินทาง Tpartner 24 นิ้ว")).toBe(false);
    expect(luxuryLookalike("สร้อยคอโซ่ สแตนเลส")).toBe(false);
    const list = [{ product: { title: "COCOCHIC003 กระเป๋าโซ่" } }, { product: { title: "หูฟัง Jeep EW119" } }];
    expect(preferSafeShapes(list).map(p => p.product.title)).toEqual(["หูฟัง Jeep EW119"]);
  });
  it("keeps the bracketed brand and the model number in the search", async () => {
    const { shopeeQuery } = await import("@/features/product-links/shopee-match");
    const q = shopeeQuery("【PLAYBOY】นาฬิกาข้อมือผู้ชาย สายสแตนเลส กันน้ำ หน้าปัดใหญ่ ดีไซน์หรู รุ่นใหม่ล่าสุด 3535");
    expect(q).toMatch(/^PLAYBOY /);
    expect(q).toMatch(/3535/);
  });
});

describe("28 Dec 09:21: reopened once, and two lookups before a make-up is closed", () => {
  it("reopens Llamito and PLAYBOY by their uuid ids, and keeps a make-up after one miss", async () => {
    const { admin, clips } = world(true);
    const closed = (id: string): Row => ({ id, owner_id: owner, status: "APPROVED", tiktok_account_id: rosie, final_clip_id: `${id}-final`, external_id: id, created_at: "2026-12-28T00:00:00Z",
      script: { shopeeTry: { at: "2026-12-28T01:00:00Z", error: "NO_MATCH", lookups: 1 }, rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-1", account: "shop1" }, handedAt: "2026-12-28T01:30:00Z", error: "Shopee Affiliate ไม่มีสินค้านี้ คลิปชดเชยไม่ได้โพสต์" } } });
    clips.push(closed("b9082675-3cc5-4f05-a455-1beaf92b4e7c"), closed("8553a4f3-1111-4000-8000-000000000000"));
    // A make-up after its first miss, ready 20 minutes.
    clips.push({ id: "aaaa0000-1111-4000-8000-000000000000", owner_id: owner, status: "APPROVED", tiktok_account_id: rosie, final_clip_id: "aaaa-final", external_id: "x", created_at: "2026-12-28T01:30:00Z",
      script: { shopeeTry: { at: "2026-12-28T02:00:00Z", error: "NO_MATCH", lookups: 1 }, rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-3", account: "shop1" }, readyAt: "2026-12-28T01:55:00Z" } } });
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T02:15:00Z"));
    const mark = (i: number) => (clips[i].script as { rotation: Record<string, unknown>; shopeeTry?: unknown });
    expect(mark(3).rotation.error).toBeUndefined();
    expect(mark(3).rotation.lookedAgain).toBeTruthy();
    expect(mark(3).shopeeTry).toBeUndefined();
    expect(mark(4).rotation.lookedAgain).toBeTruthy();
    expect(mark(5).rotation.error).toBeUndefined();
  });
});

describe("28 Dec 09:39: search words", () => {
  it("drops bracketed promo words, keeps a real brand, and makes a short second search", async () => {
    const { shopeeQuery, shortShopeeQuery, brandOfTitle } = await import("@/features/product-links/shopee-match");
    const title = "【New Year's Gift】PLAYBOY นาฬิกาผู้หญิง นาฬิกาข้อมือผู้หญิง 3535";
    expect(shopeeQuery(title)).not.toMatch(/Gift|Year/);
    expect(shopeeQuery(title)).toMatch(/^PLAYBOY/);
    expect(shortShopeeQuery(title)).toBe("PLAYBOY 3535");
    expect(brandOfTitle("【New Balance】รองเท้าวิ่ง 574")).toBe("New Balance");
    expect(shortShopeeQuery("Llamito ผงคาเคาออร์แกนิค 250 กรัม")).toBeNull();
  });
});

describe("28 Dec 10:54: a clip that could not be made does not count as taken", () => {
  it("keeps the error in the note, frees the product, and leaves it out only after a second failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { admin, jobs } = world(true);
    const { tickRotation, takenProducts } = await import("./rotation");
    failing.left = 1;
    await tickRotation(admin, owner, new Date("2026-12-28T03:30:00Z"));
    expect(made).toEqual([]);
    const note = String(jobs.find(j => j.id === "skip-1")!.note);
    expect(note).toMatch(/^เติมที่ว่างไม่ได้: ทำคลิปไม่สำเร็จ.*NO_USABLE_IMAGE.* \[10:30\] ¦ /);
    expect((await takenProducts(admin, owner, planId, new Date("2026-12-28T03:31:00Z"))).has("cocoa-2")).toBe(false);
    await tickRotation(admin, owner, new Date("2026-12-28T03:36:00Z"));
    expect(made).toEqual(["cocoa-2"]);
    failing.left = 2; made.length = 0;
    const { noteMakeFailed } = await import("./rotation");
    noteMakeFailed("other", "x", "SCRIPT_REJECTED", new Date("2026-12-28T03:40:00Z"));
    noteMakeFailed("other", "x", "SCRIPT_REJECTED", new Date("2026-12-28T03:41:00Z"));
    expect((await takenProducts(admin, owner, planId, new Date("2026-12-28T03:42:00Z"))).has("other")).toBe(true);
    failing.left = 0;
  });
});

describe("28 Dec 12:21: tries that do not count, and make-ups whose post went away", () => {
  const miss = (id: string, at: string): Row => ({ id, owner_id: owner, status: "APPROVED", tiktok_account_id: rosie, final_clip_id: `${id}-v`, external_id: `x-${id}`, created_at: at,
    script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-1", account: "shop1" }, handedAt: at, error: "Shopee Affiliate ไม่มีสินค้านี้ (ค้นแล้ว 2 ครั้ง)" } } });
  it("an old 'Shopee has no such item' end is not a used try; newer ones are", async () => {
    const { admin, clips } = world(true);
    clips.push(miss("mk0-row", "2026-12-27T23:00:00Z"));
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T05:30:00Z"));
    expect(made).toEqual(["cocoa-2"]);
    const again = world(true);
    again.clips.push(miss("mk5-row", "2026-12-28T03:00:00Z"), miss("mk6-row", "2026-12-28T04:00:00Z"));
    await tickRotation(again.admin, owner, new Date("2026-12-28T06:00:00Z"));
    expect(made).toEqual([]);
    expect(String(again.jobs.find(j => j.id === "skip-1")!.note)).toContain("ลองเติมครบแล้ว");
  });

  it("a make-up whose own Shopee post was deleted leaves its place empty again", async () => {
    const { admin, clips, jobs } = world(true);
    clips[1] = { ...clips[1], script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-1", account: "shop1" }, handedAt: "2026-12-28T00:51:00Z" } } };
    jobs.push({ id: "mk1-post", owner_id: owner, clip_id: "mk1", platform: "shopee", account: "shop1", status: "POSTED", created_at: "2026-12-28T01:00:00Z", product: { deleted: true } });
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T06:30:00Z"));
    expect(made).toEqual(["cocoa-2"]);
    const kept = world(true);
    kept.clips[1] = { ...kept.clips[1], script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-1", account: "shop1" }, handedAt: "2026-12-28T00:51:00Z" } } };
    kept.jobs.push({ id: "mk1-post", owner_id: owner, clip_id: "mk1", platform: "shopee", account: "shop1", status: "POSTED", created_at: "2026-12-28T01:00:00Z", product: {} });
    await tickRotation(kept.admin, owner, new Date("2026-12-28T07:00:00Z"));
    expect(made).toEqual([]);
    expect(String(kept.jobs.find(j => j.id === "skip-1")!.note)).not.toContain("เติมที่ว่างไม่ได้"); // filled: not an empty place
  });
});

describe("28 Dec 12:52: the deeper search while fewer products are free than places are open", () => {
  it("asks for it, ending the idle period, with one free product and two open places", async () => {
    const { admin, clips, jobs } = world(true);
    const pre = JSON.parse(files.get(`owner/${owner}/shopee-precheck.json`)!);
    files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ ...pre, idleUntil: "2026-12-28T09:30:00Z" }));
    clips.push({ id: "mk3-row", owner_id: owner, status: "FAILED", tiktok_account_id: rosie, final_clip_id: null, external_id: "z", created_at: "2026-12-28T04:00:00Z",
      script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-3", account: "shop1" } } } });
    jobs.push({ id: "skip-3", owner_id: owner, clip_id: "orig", platform: "shopee", account: "shop1", status: "CANCELLED", created_at: "2026-12-27T13:00:00Z", finished_at: "2026-12-27T13:10:00Z", note: "ข้าม Shopee" });
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T08:00:00Z"));
    const state = JSON.parse(files.get(`owner/${owner}/shopee-precheck.json`)!);
    expect(state.deeper).toBeTruthy();
    expect(state.idleUntil).toBeUndefined();
  });

  it("leaves the idle period alone with as many free products as open places", async () => {
    const { admin } = world(true);
    const pre = JSON.parse(files.get(`owner/${owner}/shopee-precheck.json`)!);
    files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ ...pre, idleUntil: "2026-12-28T09:30:00Z" }));
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T08:40:00Z"));
    const state = JSON.parse(files.get(`owner/${owner}/shopee-precheck.json`)!);
    expect(state.deeper).toBeUndefined();
    expect(state.idleUntil).toBe("2026-12-28T09:30:00Z");
  });
});

describe("28 Dec 13:59: the place pass also queues the listed posts to go once more", () => {
  it("calls postAgainOnce with the pass, at most every 5 minutes", async () => {
    const { admin } = world(true);
    const { tickRotation } = await import("./rotation");
    postAgain.mockClear();
    await tickRotation(admin, owner, new Date("2026-12-28T09:00:00Z"));
    await tickRotation(admin, owner, new Date("2026-12-28T09:02:00Z"));
    expect(postAgain).toHaveBeenCalledTimes(1);
    await tickRotation(admin, owner, new Date("2026-12-28T09:06:00Z"));
    expect(postAgain).toHaveBeenCalledTimes(2);
  });
});

describe("28 Dec 14:54: a deleted Shopee post of the old run gets its place filled by the new run, between its clips", () => {
  it("waits while the new run's own clip is made, then fills the place once", async () => {
    made.length = 0; files.clear();
    const newPlan = "d4041848-0000-4000-8000-000000000003";
    files.set(`owner/${owner}/affiliate-rotation.json`, JSON.stringify({ id: newPlan, accounts: [rosie], rounds: 10, roundsStarted: 1, gapHours: 1, lengthSeconds: 10, shotSeconds: 5,
      device: "PHONE", socials: ["shopee:shop1"], startedAt: "2026-12-28T07:38:36Z", nextRoundAt: "2026-12-28T13:00:00Z" }));
    files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ items: { "cocoa-2": { at: "2026-12-28T07:00:00Z", ok: true, match: { itemId: "123456", title: "ผงโกโก้ 250 กรัม", link: "https://s.shopee.co.th/abcd" } } } }));
    const clips: Row[] = [
      { id: "qb-row", owner_id: owner, status: "PUBLISHED", tiktok_account_id: rosie, final_clip_id: "qb", external_id: "queenberry", created_at: "2026-12-28T06:00:00Z",
        script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "a35136c7-x", account: "shop1" }, handedAt: "2026-12-28T06:30:00Z" } } },
      { id: "round-row", owner_id: owner, status: "PRODUCING", tiktok_account_id: rosie, final_clip_id: null, external_id: "fan", created_at: "2026-12-28T10:20:00Z", shot_clip_ids: [],
        script: { rotation: { plan: newPlan, round: 0, slot: 0 } } },
    ];
    const jobs: Row[] = [
      { id: "fa3c62cb-x", owner_id: owner, clip_id: "qb", platform: "shopee", account: "shop1", status: "POSTED", created_at: "2026-12-28T06:30:00Z", updated_at: "2026-12-28T07:29:00Z", product: { deleted: true } },
      { id: "del-qb", owner_id: owner, clip_id: "qb", platform: "shopee", account: "shop1", status: "DRY_RUN_OK", created_at: "2026-12-28T07:50:00Z", updated_at: "2026-12-28T07:55:00Z",
        note: "ลบคลิปที่ปักผิดแล้ว · ไม่มีคลิปอื่นให้ลงแทน (x)", product: { checkOf: "fa3c62cb-x", deleteVideo: {}, followUp: "2026-12-28T07:55:00Z" } },
    ];
    const admin = fakeDb({ product_link_clips: clips, phone_post_jobs: jobs, phone_devices: [{ id: "phone", owner_id: owner, connected: true }], tiktok_shop_products: [] });
    sink.rows = clips;
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T10:30:00Z"));
    expect(made).toEqual([]);
    clips[1].status = "PUBLISHED";
    await tickRotation(admin, owner, new Date("2026-12-28T10:36:00Z"));
    expect(made).toEqual(["cocoa-2"]);
    const mk = clips.find(c => (c.script as { rotation?: { shopeeOnly?: { forJob: string } } }).rotation?.shopeeOnly?.forJob === "fa3c62cb-x");
    expect((mk?.script as { rotation: { plan: string } }).rotation.plan).toBe(newPlan);
    await tickRotation(admin, owner, new Date("2026-12-28T10:42:00Z"));
    expect(made).toEqual(["cocoa-2"]);
    sink.rows = undefined;
  });
});

describe("28 Dec 16:12: a make-up held for a wrong-brand match is not a used try", () => {
  it("the place that used the vinegar, the Navis bag (a twin) and the AENXRD bike still gets another product", async () => {
    const { admin, clips } = world(true);
    clips[1].created_at = "2026-12-28T05:00:00Z"; // the vinegar: Shopee had no match, a real try
    const mark = (forJob: string) => ({ plan: planId, round: 0, slot: 0, shopeeOnly: { forJob, account: "shop1" } });
    clips.push({ id: "navis-row", owner_id: owner, status: "APPROVED", tiktok_account_id: rosie, final_clip_id: "navis", external_id: "navis", created_at: "2026-12-28T08:00:00Z",
      script: { rotation: { ...mark("skip-1"), handedAt: "2026-12-28T08:30:00Z", error: "ระงับไว้: สินค้าซ้ำกับคลิปอื่นในรอบนี้ · ข้าม Shopee" } } });
    clips.push({ id: "62b7b86c-0000-4000-8000-000000000001", owner_id: owner, status: "APPROVED", tiktok_account_id: rosie, final_clip_id: "bike", external_id: "bike", created_at: "2026-12-28T08:40:00Z",
      script: { rotation: { ...mark("skip-1"), handedAt: "2026-12-28T09:05:00Z", error: "ระงับไว้: จักรยานคนละยี่ห้อ" } } });
    const { makeShopeeMakeup } = await import("./rotation");
    const made0 = made.length;
    expect(await makeShopeeMakeup(admin, owner, { jobId: "skip-1", clipId: "orig", account: "shop1" }, new Date("2026-12-28T11:30:00Z"))).toBeTruthy();
    expect(made.length).toBe(made0 + 1);
  });
});

describe("28 Dec 16:55: the running run's waiting Shopee places", () => {
  const newPlan = "d4041848-0000-4000-8000-000000000004";
  function running(confirmed: boolean) {
    made.length = 0; files.clear();
    files.set(`owner/${owner}/affiliate-rotation.json`, JSON.stringify({ id: newPlan, accounts: [rosie], rounds: 10, roundsStarted: 3, gapHours: 1, lengthSeconds: 10, shotSeconds: 5,
      device: "PHONE", socials: ["shopee:shop1"], startedAt: "2026-12-28T07:38:36Z", nextRoundAt: "2026-12-28T23:00:00Z" }));
    files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ items: confirmed ? { "cocoa-2": { at: "2026-12-28T09:00:00Z", ok: true, match: { itemId: "123456", title: "ผงโกโก้ 250 กรัม", link: "https://s.shopee.co.th/abcd" } } } : {} }));
    const clips: Row[] = [
      { id: "tp-row", owner_id: owner, status: "PUBLISHED", tiktok_account_id: rosie, final_clip_id: "tp", external_id: "timephoria", created_at: "2026-12-28T08:00:00Z",
        script: { rotation: { plan: newPlan, round: 1, slot: 0, handedAt: "2026-12-28T08:30:00Z" } } },
    ];
    const jobs: Row[] = [
      // TIME PHORIA's Shopee post, skipped as a twin of an earlier post; no confirmed product was free then.
      { id: "twin-place", owner_id: owner, clip_id: "tp", platform: "shopee", account: "shop1", status: "CANCELLED", created_at: "2026-12-28T08:30:00Z", finished_at: "2026-12-28T08:30:00Z",
        note: "ข้าม Shopee: สินค้าเดียวกันลง Shopee บัญชีนี้แล้วใน 3 วัน (งาน 11111111)", product: { twinOf: "11111111-x" } },
      // A post of the run still waits on the phone: main work.
      { id: "round-post", owner_id: owner, clip_id: "fan", platform: "tiktok", account: rosie, status: "QUEUED", created_at: "2026-12-28T09:40:00Z", product: {} },
    ];
    return { admin: fakeDb({ product_link_clips: clips, phone_post_jobs: jobs, phone_devices: [{ id: "phone", owner_id: owner, connected: true }], tiktok_shop_products: [] }), clips, jobs };
  }

  it("keeps the search ahead going while posts wait, and fills a twin's place in the gap once a product is confirmed", async () => {
    const { admin, jobs } = running(false);
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T13:00:00Z"));
    expect(made).toEqual([]);
    expect(JSON.parse(files.get(`owner/${owner}/shopee-precheck.json`)!).deeper).toBeTruthy();
    // A product is confirmed, but a post still waits: nothing is made.
    files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ items: { "cocoa-2": { at: "2026-12-28T13:02:00Z", ok: true, match: { itemId: "123456", title: "ผงโกโก้ 250 กรัม", link: "https://s.shopee.co.th/abcd" } } } }));
    await tickRotation(admin, owner, new Date("2026-12-28T13:06:00Z"));
    expect(made).toEqual([]);
    expect(String(jobs[0].note)).toContain("รอช่วงว่างระหว่างคลิปของรอบ");
    // The post went out: the gap fills the place.
    jobs[1].status = "POSTED";
    await tickRotation(admin, owner, new Date("2026-12-28T13:12:00Z"));
    expect(made).toEqual(["cocoa-2"]);
  });

  it("marks a place a make-up could not fill, so a later pass comes back to it", async () => {
    const { admin, jobs } = running(false);
    jobs[0] = { ...jobs[0], id: "held-place", note: "ระงับไว้", product: {} };
    jobs[1].status = "POSTED";
    const { makeShopeeMakeup } = await import("./rotation");
    expect(await makeShopeeMakeup(admin, owner, { jobId: "held-place", clipId: "tp", account: "shop1" }, new Date("2026-12-28T14:00:00Z"))).toBeNull();
    expect((jobs[0].product as { placeWaits?: string }).placeWaits).toBe("2026-12-28T14:00:00.000Z");
    files.set(`owner/${owner}/shopee-precheck.json`, JSON.stringify({ items: { "cocoa-2": { at: "2026-12-28T14:02:00Z", ok: true, match: { itemId: "123456", title: "ผงโกโก้ 250 กรัม", link: "https://s.shopee.co.th/abcd" } } } }));
    const { tickRotation } = await import("./rotation");
    await tickRotation(admin, owner, new Date("2026-12-28T14:20:00Z"));
    expect(made).toEqual(["cocoa-2"]);
  });
});

describe("29 Dec 22:37: one make-up per place (two DongC clips were made for 9c5d7903)", () => {
  // The earlier tests leave the rotation's in-memory reads behind (taken products): a fresh module each time.
  beforeEach(() => { vi.resetModules(); });
  it("two calls that meet make one clip", async () => {
    const { admin, clips } = world(true);
    sink.rows = clips;
    const { makeShopeeMakeup, resetMaking } = await import("./rotation");
    resetMaking();
    const at = new Date("2026-12-28T01:45:00Z"), place = { jobId: "skip-1", clipId: "orig", account: "shop1" };
    const said = await Promise.all([makeShopeeMakeup(admin, owner, place, at), makeShopeeMakeup(admin, owner, place, at)]);
    expect(said.filter(Boolean)).toHaveLength(1);
    expect(made).toEqual(["cocoa-2"]);
    sink.rows = undefined;
  });

  it("two server copies (a restart in between, nothing shared in memory) make one clip: the place's claim on its job", async () => {
    const { admin, clips, jobs } = world(true);
    sink.rows = clips;
    const a = await import("./rotation");
    vi.resetModules();
    const b = await import("./rotation");
    expect(a).not.toBe(b);
    const at = new Date("2026-12-28T01:45:00Z"), place = { jobId: "skip-1", clipId: "orig", account: "shop1" };
    const said = await Promise.all([a.makeShopeeMakeup(admin, owner, place, at), b.makeShopeeMakeup(admin, owner, place, at)]);
    expect(made).toEqual(["cocoa-2"]);
    expect(said.filter(Boolean)).toHaveLength(1);
    expect((jobs[1].product as { makingAt?: string }).makingAt).toBeTruthy();
    sink.rows = undefined;
  });

  it("TikTok: two server copies replacing one held clip make one replacement", async () => {
    const { admin, clips } = world(true);
    sink.rows = clips;
    const a = await import("./rotation");
    vi.resetModules();
    const b = await import("./rotation");
    const at = new Date("2026-12-28T01:45:00Z");
    await Promise.all([a.replaceFailedClip(admin, owner, "orig", at), b.replaceFailedClip(admin, owner, "orig", at)]);
    expect(made).toHaveLength(1);
    sink.rows = undefined;
  });

  it("a product already made for the place is not made for it again, held or not", async () => {
    const { admin, clips } = world(true);
    clips.push({ id: "dongc-1", owner_id: owner, status: "APPROVED", tiktok_account_id: rosie, final_clip_id: "d1", external_id: "cocoa-2", created_at: "2026-12-28T01:00:00Z",
      script: { rotation: { plan: planId, round: 0, slot: 0, shopeeOnly: { forJob: "skip-1", account: "shop1" }, hold: true, error: "ระงับไว้: สินค้าไม่ตรง" } } });
    const { makeShopeeMakeup, resetMaking } = await import("./rotation");
    resetMaking();
    await makeShopeeMakeup(admin, owner, { jobId: "skip-1", clipId: "orig", account: "shop1" }, new Date("2026-12-28T01:45:00Z"));
    expect(made).toEqual([]);
  });
});
