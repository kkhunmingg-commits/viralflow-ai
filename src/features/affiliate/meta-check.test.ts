import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/test/fake-db";

vi.mock("server-only", () => ({}));
const links = vi.fn(async (_a: unknown, _b: string, path: string) => `https://x.supabase.co/sign/${path}`);
vi.mock("@/lib/storage-egress", () => ({ countedSignedLink: (...a: [unknown, string, string]) => links(...a) }));
vi.mock("@/features/product-links/service", () => ({ clipSheetPath: (o: string, c: string) => `owner/${o}/clip-sheets/${c}.jpg` }));

const { checkVerdict, claimMetaCheck, reportMetaCheck, checkQuestion, META_CHECK_ENFORCE } = await import("./meta-check");
const OWNER = "79a1dabd-d076-45e4-bd5f-b4edffd75c13";
const now = new Date("2026-12-30T05:00:00Z");
const job = (id: string, final: string, extra: Row = {}, rotation: Row = {}): Row => ({
  id, owner_id: OWNER, final_clip_id: final, title: `สินค้า ${id}`, status: "REVIEW", ready_at: "2026-12-30T04:50:00Z",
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
  beforeEach(() => links.mockClear());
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
    links.mockImplementation(async (_a, _b, path) => (path.includes("clip-sheets") ? null : `https://x/${path}`) as string);
    const rows = [job("d0000000-0000-4000-8000-000000000004", "f0000000-0000-4000-8000-00000000000d")];
    const admin = fakeDb({ product_link_clips: rows });
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull();
    expect((rows[0].script as { rotation: { metaCheck: { skip?: string } } }).rotation.metaCheck.skip).toBe("no clip sheet");
    links.mockImplementation(async (_a, _b, path) => `https://x.supabase.co/sign/${path}`);
  });
});
