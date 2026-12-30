import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
// The listed deletions these rules are about had an end time (31 Dec); the clock stands before it.
vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-30T10:00:00Z") });
import { withOldKera } from "@/test/kera-entries";
import { fakeDb, type Row } from "@/test/fake-db";
import { LOOK_WALK_REV } from "@/features/phone-usb/contracts";

// 29 Dec 21:00 (coordinator): Kera's deletion was never made while the plan kept posts waiting; once an hour a listed
// deletion takes the next turn, Kera's first.
const owner = "00000000-0000-4000-8000-000000000042";
const post = (id: string, at: string, caption: string, account = "lunarissie"): Row => ({ id, owner_id: owner, clip_id: `c-${id}`, platform: "tiktok", account,
  caption, live: true, status: "POSTED", created_at: at, finished_at: at, product: { title: "x" } });

// The Kera entries these were built with (closed 29 Dec 23:40).
let putBack: () => void = () => {};
beforeEach(() => { putBack = withOldKera(); });
afterEach(() => putBack());

describe("29 Dec: the hour's deletion turn", () => {
  // 29 Dec 22:16: Kera is paused until the menu fix; these show the order once it runs again.
  let paused: { paused?: boolean }[] = [];
  beforeEach(async () => { paused = (await import("./service")).LISTED_DELETIONS.filter(e => e.job === "c49f2e1b" && e.paused); for (const e of paused) e.paused = false; });
  afterEach(() => { for (const e of paused) e.paused = true; });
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
    // 29 Dec 22:30: the menu-only run first, on the agent that keeps the row's height.
    expect(added[0].product).toMatchObject({ minRev: 187, deleteTikTok: { menuOnly: true, menuRun: 3, basket: ["Promotion Kera"] } });
  });

  it("once the menu-only run saw ลบ, the real go taps its row", async () => {
    const { queueListedDeletions, resetDeletionTurn } = await import("./service");
    resetDeletionTurn();
    const kera = post("c49f2e1b-0000-4000-8000-000000000001", "2026-12-29T08:19:00Z", "[Promotion Kera 5 กล่อง] Concentrated Liquid Kera\nผมนุ่ม #kera");
    const menuRun: Row = { id: "m1", owner_id: owner, clip_id: kera.clip_id, platform: "tiktok", account: "lunarissie", status: "DRY_RUN_OK", created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      note: "เปิดเมนูโพสต์ที่จะลบแล้ว (แค่เปิดเมนู ยังไม่ลบ) · เห็นปุ่มลบ", product: { checkOf: kera.id, deleteTikTok: { has: ["a", "b"], basket: [], menuOnly: true, menuRun: 3 } } };
    const jobs: Row[] = [kera, menuRun];
    // 29 Dec 22:35: not before a person has read that run's screens.
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs).toHaveLength(2);
    resetDeletionTurn();
    (menuRun.product as Record<string, unknown>).eyeChecked = true;
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    const added = jobs.slice(2);
    expect(added).toHaveLength(1);
    expect(added[0].product).toMatchObject({ checkOf: kera.id, minRev: 187, deleteTikTok: { rowTap: true, checkFirst: true } });
    expect((added[0].product as { deleteTikTok: { menuOnly?: boolean } }).deleteTikTok.menuOnly).toBeUndefined();
  });

  it("a queued TikTok look and the queued survey do not hold it back", async () => {
    const { queueListedDeletions, resetDeletionTurn } = await import("./service");
    resetDeletionTurn();
    const kera = post("c49f2e1b-0000-4000-8000-000000000001", "2026-12-29T08:19:00Z", "[Promotion Kera 5 กล่อง] Concentrated Liquid Kera\nผมนุ่ม #kera");
    const look: Row = { id: "07127bb8-look", owner_id: owner, clip_id: "h", platform: "tiktok", account: "rosie", status: "QUEUED", created_at: "2026-12-29T12:00:00Z",
      product: { checkPost: { of: "x", has: ["HAN RIVER", "b"] } } };
    const survey: Row = { id: "9a7963bc-s", owner_id: owner, clip_id: "s", platform: "shopee", account: "shop1", status: "QUEUED", created_at: "2026-12-29T12:00:00Z",
      product: { checkOf: "19af9b93", surveyVideos: { from: 40, to: 90 } } };
    const waiting: Row = { id: "p-wait", owner_id: owner, clip_id: "c", platform: "tiktok", account: "rosie", status: "QUEUED", created_at: new Date().toISOString(), product: { title: "y" } };
    const jobs: Row[] = [kera, look, survey, waiting];
    await queueListedDeletions(fakeDb({ phone_post_jobs: jobs }), owner);
    expect(jobs.slice(4).map(j => (j.product as { checkOf: string }).checkOf)).toEqual([kera.id]);
  });

  it("the suitcase entries run to midnight on 30 Dec", async () => {
    const { LISTED_DELETIONS } = await import("./service");
    const suit = LISTED_DELETIONS.filter(e => e.job === "5a4c9bc5");
    expect(suit.length).toBeGreaterThan(0);
    for (const e of suit) expect(e.until).toBe(Date.parse("2026-12-30T17:00:00Z"));
  });
});

describe("29 Dec 21:09: the one TikTok walk slot", () => {
  // 29 Dec 22:16: Kera is paused until the menu fix; these show the order once it runs again.
  let paused: { paused?: boolean }[] = [];
  beforeEach(async () => { paused = (await import("./service")).LISTED_DELETIONS.filter(e => e.job === "c49f2e1b" && e.paused); for (const e of paused) e.paused = false; });
  afterEach(() => { for (const e of paused) e.paused = true; });
  it("goes to Kera's deletion ahead of an older queued look", async () => {
    const owner = "00000000-0000-4000-8000-000000000043", now = new Date().toISOString(), ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const db = fakeDb({
      phone_devices: [{ owner_id: owner, serial: "s1", connected: true, updated_at: now, accounts: { tiktok: ["lunarissie", "rosierachel._"], shopee: ["shop1"] } }],
      phone_post_jobs: [
        { id: "07127bb8-look", owner_id: owner, clip_id: "h", platform: "tiktok", account: "rosierachel._", status: "QUEUED", caption: "h", live: false, created_at: ago(60),
          product: { title: "HAN RIVER", checkOf: "han", checkPost: { has: ["HAN RIVER", "b"] } } },
        { id: "kera-del", owner_id: owner, clip_id: "k", platform: "tiktok", account: "lunarissie", status: "QUEUED", caption: "k", live: false, created_at: ago(1),
          product: { title: "Kera", checkOf: "c49f2e1b-0000-4000-8000-000000000001", deleteTikTok: { has: ["a", "b"], basket: ["Promotion Kera"] } } }],
      product_link_clips: [], flow_clips: [], tiktok_shop_products: [],
    });
    const { workerPhoneState } = await import("@/features/phone-usb/service");
    const state = await workerPhoneState(db, owner, LOOK_WALK_REV);
    expect(state?.jobs.map(j => j.id)).toEqual(["kera-del"]);
    // Queued before the menu fix: it goes as the menu-only run first.
    expect(state?.jobs[0].product).toMatchObject({ deleteTikTok: { menuOnly: true, menuRun: 3 } });
  });
});

describe("29 Dec 22:16: the midnight trap", () => {
  it("a queued listed deletion survives the day-end clean-up", async () => {
    const { workerPhoneState } = await import("./service");
    const owner = "00000000-0000-4000-8000-000000000045", yesterday = new Date(Date.now() - 30 * 3_600_000).toISOString();
    const jobs: Row[] = [
      { id: "kera-q", owner_id: owner, clip_id: "k", platform: "tiktok", account: "lunarissie", status: "QUEUED", caption: "k", live: false, created_at: yesterday,
        product: { title: "Kera", checkOf: "c49f2e1b-0000-4000-8000-000000000001", deleteTikTok: { has: ["a", "b"], basket: ["Promotion Kera"] } } },
      { id: "post-q", owner_id: owner, clip_id: "p", platform: "tiktok", account: "lunarissie", status: "QUEUED", caption: "p", live: true, created_at: yesterday, product: { title: "x" } }];
    await workerPhoneState(fakeDb({ phone_devices: [{ owner_id: owner, serial: "s1", connected: true, updated_at: new Date().toISOString(), accounts: { tiktok: ["lunarissie"] } }],
      phone_post_jobs: jobs, product_link_clips: [], flow_clips: [], tiktok_shop_products: [] }), owner, 186);
    expect(jobs.find(j => j.id === "kera-q")?.status).toBe("QUEUED");
    expect(jobs.find(j => j.id === "post-q")?.status).toBe("CANCELLED");
  });
});
