import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/test/fake-db";

vi.mock("server-only", () => ({}));
const links = vi.fn(async (_a: unknown, _b: string, path: string, _max?: number, _day?: unknown) => `https://x.supabase.co/sign/${path}` as string | null);
// The shared counters (egress_budget rows), as spend_video_egress keeps them.
const counters = new Map<string, number>();
const spend = async (_a: unknown, period: string, amount: number, cap: number) => {
  const used = counters.get(period) ?? 0;
  if (used + amount > cap) return false;
  counters.set(period, used + amount);
  return true;
};
vi.mock("@/lib/storage-egress", () => ({ countedSignedLink: (...a: [unknown, string, string, number, unknown]) => links(...a), spendShared: (...a: [unknown, string, number, number]) => spend(...a) }));
vi.mock("@/features/product-links/service", () => ({ clipSheetPath: (o: string, c: string) => `owner/${o}/clip-sheets/${c}.jpg` }));

const { checkVerdict, claimMetaCheck, reportMetaCheck, checkQuestion, META_CHECK_ENFORCE, CHECKS_A_DAY, resetCheckIdle } = await import("./meta-check");
const OWNER = "79a1dabd-d076-45e4-bd5f-b4edffd75c13";
const now = new Date("2026-12-30T05:00:00Z");
const job = (id: string, final: string, extra: Row = {}, rotation: Row = {}): Row => ({
  id, owner_id: OWNER, external_id: `tt-${id}`, final_clip_id: final, title: `สินค้า ${id}`, status: "REVIEW", ready_at: "2026-12-30T04:50:00Z",
  image_paths: [`owner/${OWNER}/product-links/${id}/1.jpg`], script: { caption: "c", rotation: { plan: "p1", round: 1, slot: 0, ...rotation } }, ...extra,
});

describe("30 Dec: ViralFlow's rule on Meta AI's answer", () => {
  it("takes the last RESULT- word; only SAME passes", () => {
    expect(checkVerdict("Brand - YES\nRESULT- SAME, it matches").ok).toBe(true);
    expect(checkVerdict("RESULT- **DIFFERENT** the logo is another brand").word).toBe("DIFFERENT");
    expect(checkVerdict("RESULT- UNSURE").ok).toBe(false);
    expect(checkVerdict("I think they look alike").word).toBe("UNSURE"); // no word: not passed
  });
  it("a set, count or contents the listing promises and the video does not show is UNSURE", () => {
    expect(checkVerdict("1. Brand - YES\n2. Set of 2 pieces - NOT SHOWN\nRESULT- SAME").word).toBe("UNSURE");
    expect(checkVerdict("1. Brownies in the box - NOT SHOWN\nRESULT- SAME").ok).toBe(false);
    // another feature not shown (an angle) does not stop it
    expect(checkVerdict("1. Back side - NOT SHOWN\n2. Brand - YES\nRESULT- SAME").ok).toBe(true);
  });
  it("asks feature by feature with the listing name", () => {
    const q = checkQuestion('ชุด "2 ชิ้น"\nใหม่');
    expect(q).toContain('Listing name: "ชุด 2 ชิ้น ใหม่"');
    expect(q).not.toMatch(/RESULT-\s*(SAME|DIFFERENT|UNSURE)/); // the question never answers itself
  });
});

describe("30 Dec: checks handed out and answered", () => {
  it("takes the listing photo from the shop's own address first, a small saved copy only on the second try, and never the 43 tuning clips", async () => {
    const rows = [job("e0000000-0000-4000-8000-000000000005", "f0000000-0000-4000-8000-00000000000e"),
      job("e0000000-0000-4000-8000-000000000006", "f0000000-0000-4000-8000-00000000000f", {}, { plan: "32192a39-aaaa" }),
      job("e0000000-0000-4000-8000-000000000007", "f0000000-0000-4000-8000-000000000010", { ready_at: "2026-12-29T15:00:00Z" })];
    const shop = [{ owner_id: OWNER, product_id: "tt-e0000000-0000-4000-8000-000000000005", image_url: "https://p16-oec-sg.ibyteimg.com/tos/x.jpeg" }];
    const admin = fakeDb({ product_link_clips: rows, tiktok_shop_products: shop });
    const first = await claimMetaCheck(admin, OWNER, now);
    expect(first).toMatchObject({ jobId: "e0000000-0000-4000-8000-000000000005", photoUrl: "https://p16-oec-sg.ibyteimg.com/tos/x.jpeg", photoFromShop: true });
    expect(links.mock.calls.map(c => c[2])).toEqual([`owner/${OWNER}/clip-sheets/f0000000-0000-4000-8000-00000000000e.jpg`]); // only the sheet from Supabase
    await reportMetaCheck(admin, OWNER, { jobId: first!.jobId, clipId: first!.clipId, error: "META_IMAGE: shop photo" }, now);
    const second = await claimMetaCheck(admin, OWNER, now);
    expect(second?.photoFromShop).toBeUndefined();
    expect(links.mock.calls.at(-1)?.slice(1, 4)).toEqual(["video-assets", `owner/${OWNER}/product-links/e0000000-0000-4000-8000-000000000005/1.jpg`, 400_000]);
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull(); // the tuning plan's clip and the one before the trial never come
  });
  beforeEach(() => { links.mockClear(); counters.clear(); resetCheckIdle(); });
  it("hands out an unposted clip first, once, and keeps the answer without holding it while on trial", async () => {
    const rows = [job("a0000000-0000-4000-8000-000000000001", "f0000000-0000-4000-8000-00000000000a", {}, { handedAt: "2026-12-30T04:55:00Z" }),
      job("b0000000-0000-4000-8000-000000000002", "f0000000-0000-4000-8000-00000000000b")];
    const admin = fakeDb({ product_link_clips: rows });
    const task = await claimMetaCheck(admin, OWNER, now);
    expect(task?.jobId).toBe("b0000000-0000-4000-8000-000000000002");
    expect(task?.sheetUrl).toContain("clip-sheets/f0000000-0000-4000-8000-00000000000b.jpg");
    // the same moment, a second Chrome gets the other clip, never the same one
    const other = await claimMetaCheck(admin, OWNER, now);
    expect(other?.jobId).toBe("a0000000-0000-4000-8000-000000000001");
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull();
    const saved = await reportMetaCheck(admin, OWNER, { jobId: task!.jobId, clipId: task!.clipId, reply: "Brand - NO\nRESULT- DIFFERENT another brand" }, now);
    expect(saved).toEqual({ ok: true, word: "DIFFERENT" });
    const rotation = (rows[1].script as { rotation: Record<string, unknown> }).rotation;
    expect(rotation.metaCheck).toMatchObject({ word: "DIFFERENT", ok: false });
    expect(META_CHECK_ENFORCE).toBe(false);
    expect(rotation.checked).toBeUndefined(); // nothing held while the check is on trial
    // a second answer for the same check changes nothing
    expect((await reportMetaCheck(admin, OWNER, { jobId: task!.jobId, clipId: task!.clipId, reply: "RESULT- SAME" }, now)).ok).toBe(false);
  });
  it("a check with no answer is handed out again after its time, twice in all", async () => {
    const rows = [job("c0000000-0000-4000-8000-000000000003", "f0000000-0000-4000-8000-00000000000c")];
    const admin = fakeDb({ product_link_clips: rows });
    const first = await claimMetaCheck(admin, OWNER, now);
    await reportMetaCheck(admin, OWNER, { jobId: first!.jobId, clipId: first!.clipId, error: "META_TIMEOUT" }, now);
    const again = await claimMetaCheck(admin, OWNER, now);
    expect(again?.jobId).toBe(first!.jobId);
    expect(await claimMetaCheck(admin, OWNER, new Date(now.getTime() + 11 * 60_000))).toBeNull(); // two tries used
  });
  it("a clip with no sheet is passed over and noted", async () => {
    links.mockImplementation(async (_a, _b, path) => (path.includes("clip-sheets") ? null : `https://x/${path}`));
    const rows = [job("d0000000-0000-4000-8000-000000000004", "f0000000-0000-4000-8000-00000000000d")];
    const admin = fakeDb({ product_link_clips: rows });
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull();
    expect((rows[0].script as { rotation: { metaCheck: { skip?: string } } }).rotation.metaCheck.skip).toMatch(/^no clip sheet/);
    links.mockImplementation(async (_a, _b, path) => `https://x.supabase.co/sign/${path}`);
  });
});

describe("30 Dec (Lucky: no risk to Supabase): one limit for every user together", () => {
  beforeEach(() => { links.mockClear(); counters.clear(); resetCheckIdle(); });
  it("hands out at most CHECKS_A_DAY checks a Bangkok day across all owners, then reads nothing more", async () => {
    const other = "00000000-0000-4000-8000-0000000000aa";
    const rows: Row[] = [];
    for (let i = 0; i < CHECKS_A_DAY + 5; i++) {
      const id = `a${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`, owner = i % 2 ? other : OWNER;
      rows.push({ ...job(id, `f${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`), owner_id: owner,
        image_paths: [`owner/${owner}/product-links/${id}/1.jpg`] });
    }
    const admin = fakeDb({ product_link_clips: rows });
    let given = 0;
    for (let i = 0; i < CHECKS_A_DAY + 10; i++) if (await claimMetaCheck(admin, i % 2 ? other : OWNER, now)) given++;
    expect(given).toBe(CHECKS_A_DAY);
    expect(counters.get("meta-check-n-2026-12-30")).toBe(CHECKS_A_DAY);
    // at the limit not even the list is read: a db that throws is never touched
    const throwing = { from: () => { throw new Error("read"); } } as unknown as typeof admin;
    expect(await claimMetaCheck(throwing, OWNER, now)).toBeNull();
    // the next Bangkok day starts again
    counters.clear();
    expect(await claimMetaCheck(admin, OWNER, new Date("2026-12-30T17:10:00Z"))).not.toBeNull();
  });
  it("every Supabase picture goes through the counted link with the shared day byte budget", async () => {
    const rows = [job("b1000000-0000-4000-8000-000000000001", "f1000000-0000-4000-8000-000000000001")];
    await claimMetaCheck(fakeDb({ product_link_clips: rows }), OWNER, now);
    for (const call of links.mock.calls) expect(call[4]).toEqual({ period: "meta-check-bytes-2026-12-30", cap: 10_000_000 });
    expect(links.mock.calls[0][3]).toBe(600_000); // a sheet bigger than 0.6 MB is never sent
  });
  it("with the byte budget used up, no check is handed out", async () => {
    counters.set("meta-check-bytes-2026-12-30", 10_000_001);
    const rows = [job("b2000000-0000-4000-8000-000000000002", "f2000000-0000-4000-8000-000000000002")];
    expect(await claimMetaCheck(fakeDb({ product_link_clips: rows }), OWNER, now)).toBeNull();
    expect(links).not.toHaveBeenCalled();
  });
  it("an owner with nothing to check is not looked up again for 15 minutes", async () => {
    const admin = fakeDb({ product_link_clips: [] });
    const from = vi.spyOn(admin, "from");
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull();
    expect(await claimMetaCheck(admin, OWNER, new Date(now.getTime() + 10 * 60_000))).toBeNull();
    expect(from).toHaveBeenCalledTimes(1);
  });
});
