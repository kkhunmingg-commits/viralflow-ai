import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/test/fake-db";

vi.mock("server-only", () => ({}));
// The shared counters (egress_budget rows), as spend_video_egress keeps them.
const counters = new Map<string, number>();
const spend = async (_a: unknown, period: string, amount: number, cap: number) => {
  const used = counters.get(period) ?? 0;
  if (used + amount > cap) return false;
  counters.set(period, used + amount);
  return true;
};
vi.mock("@/lib/storage-egress", () => ({ spendShared: (...a: [unknown, string, number, number]) => spend(...a) }));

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
  it("30 Dec (d441e506): keeps a short reason with every answer", () => {
    const d441 = "Step 1 / Step 2:\n• Cheerlux C10NE Pro projector: NOT SHOWN • Wide oval black body with very large lens on the left: NO • U-shaped stand/handle underneath for free-standing tilt: YES \nStep 3:\nRESULT-DIFFERENT";
    expect(checkVerdict(d441)).toMatchObject({ word: "DIFFERENT", reason: "Wide oval black body with very large lens on the left: NO" });
    expect(checkVerdict("1. Brand: YES\n2. Shape: NO (frames 3, 4)\nRESULT- DIFFERENT\nREASON- the body is round, not square, frames 3-4").reason).toBe("the body is round, not square, frames 3-4");
    expect(checkVerdict("1. Brand: YES\nRESULT- SAME\nREASON- none").why).toBe("Meta AI: SAME · none");
    const q = checkQuestion("x", "joined");
    expect(q).toContain("Step 4. Reply REASON-");
    expect(q).toMatch(/model, shape, count or size/);
  });
  it("asks feature by feature with the listing name", () => {
    const q = checkQuestion('ชุด "2 ชิ้น"\nใหม่');
    expect(q).toContain('Listing name: "ชุด 2 ชิ้น ใหม่"');
    expect(q).not.toMatch(/RESULT-\s*(SAME|DIFFERENT|UNSURE)/); // the question never answers itself
  });
});

const shopRows = (rows: Row[]) => rows.map(r => ({ owner_id: r.owner_id, product_id: r.external_id, image_url: `https://p16-oec-sg.ibyteimg.com/tos/${String(r.id).slice(0, 8)}.jpeg` }));
const db = (rows: Row[], extra: Row[] = shopRows(rows)) => {
  const admin = fakeDb({ product_link_clips: rows, tiktok_shop_products: extra });
  // Storage is never touched by a check.
  (admin as unknown as { storage: unknown }).storage = { from: () => { throw new Error("storage read"); } };
  return admin;
};

describe("30 Dec: checks handed out and answered, nothing read from Supabase Storage", () => {
  beforeEach(() => { counters.clear(); resetCheckIdle(); });
  it("hands out an unposted clip first, once, with the shop's own photo, and keeps the answer without holding it while on trial", async () => {
    const rows = [job("a0000000-0000-4000-8000-000000000001", "f0000000-0000-4000-8000-00000000000a", {}, { handedAt: "2026-12-30T04:55:00Z" }),
      job("b0000000-0000-4000-8000-000000000002", "f0000000-0000-4000-8000-00000000000b")];
    const admin = db(rows);
    const task = await claimMetaCheck(admin, OWNER, now);
    expect(task).toMatchObject({ jobId: "b0000000-0000-4000-8000-000000000002", photoUrl: "https://p16-oec-sg.ibyteimg.com/tos/b0000000.jpeg" });
    expect(Object.keys(task!).sort()).toEqual(["clipId", "jobId", "photoUrl", "question", "title"]); // no Supabase link at all
    const other = await claimMetaCheck(admin, OWNER, now);
    expect(other?.jobId).toBe("a0000000-0000-4000-8000-000000000001");
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull();
    const saved = await reportMetaCheck(admin, OWNER, { jobId: task!.jobId, clipId: task!.clipId, reply: "Brand - NO\nRESULT- DIFFERENT another brand" }, now);
    expect(saved).toEqual({ ok: true, word: "DIFFERENT" });
    const rotation = (rows[1].script as { rotation: Record<string, unknown> }).rotation;
    expect(rotation.metaCheck).toMatchObject({ word: "DIFFERENT", ok: false });
    expect(META_CHECK_ENFORCE).toBe(false);
    expect(rotation.checked).toBeUndefined(); // nothing held while the check is on trial
    expect((await reportMetaCheck(admin, OWNER, { jobId: task!.jobId, clipId: task!.clipId, reply: "RESULT- SAME" }, now)).ok).toBe(false);
  });
  it("a check with no answer is handed out again after its time, twice in all", async () => {
    const rows = [job("c0000000-0000-4000-8000-000000000003", "f0000000-0000-4000-8000-00000000000c")];
    const admin = db(rows);
    const first = await claimMetaCheck(admin, OWNER, now);
    await reportMetaCheck(admin, OWNER, { jobId: first!.jobId, clipId: first!.clipId, error: "META_TIMEOUT" }, now);
    expect((await claimMetaCheck(admin, OWNER, now))?.jobId).toBe(first!.jobId);
    resetCheckIdle();
    expect(await claimMetaCheck(admin, OWNER, new Date(now.getTime() + 11 * 60_000))).toBeNull(); // two tries used
  });
  it("a clip whose sheet is on another computer: the try does not count, and it waits 6 hours", async () => {
    const rows = [job("c1000000-0000-4000-8000-000000000003", "f1000000-0000-4000-8000-00000000000c")];
    const admin = db(rows);
    const first = await claimMetaCheck(admin, OWNER, now);
    await reportMetaCheck(admin, OWNER, { jobId: first!.jobId, clipId: first!.clipId, error: "NOT_HERE: no sheet on this computer" }, now);
    expect(await claimMetaCheck(admin, OWNER, new Date(now.getTime() + 60 * 60_000))).toBeNull();
    resetCheckIdle();
    const later = await claimMetaCheck(admin, OWNER, new Date(now.getTime() + 7 * 60 * 60_000 - 1));
    expect(later?.jobId).toBe(first!.jobId);
    expect((rows[0].script as { rotation: { metaCheck: { tries: number } } }).rotation.metaCheck.tries).toBe(1);
  });
  it("30 Dec: a clip goes only to the computer that has its file; another computer of the owner neither takes nor delays it", async () => {
    const admin = db([job("b0000000-0000-4000-8000-000000000014", "f1234567-0000-4000-8000-000000000014")]);
    expect(await claimMetaCheck(admin, OWNER, now, [])).toBeNull();
    expect(await claimMetaCheck(admin, OWNER, now, ["1eb1cb43"])).toBeNull();
    expect((await claimMetaCheck(admin, OWNER, now, ["1eb1cb43", "f1234567"]))?.jobId).toBe("b0000000-0000-4000-8000-000000000014");
  });
  it("30 Dec (Madame Fin): formatting marks in the listing's name never reach the question", () => {
    const q = checkQuestion("**NEW Package** Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml.", "joined");
    expect(q).toContain('"NEW Package Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml."');
    expect(q).not.toContain("**");
  });
  it("30 Dec: with the switch on, only DIFFERENT writes a failed check; UNSURE writes none", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("./meta-check.ts", import.meta.url), "utf8");
    expect(src).toMatch(/META_CHECK_ENFORCE && \(!joined \|\| JOINED_ENFORCE\) && verdict\.word !== "UNSURE"/);
  });
  it("30 Dec: a clip the owner marked metaCheckAsk is checked first, whatever its plan or age", async () => {
    const rows = [job("b0000000-0000-4000-8000-000000000012", "f0000000-0000-4000-8000-000000000012"),
      job("e0000000-0000-4000-8000-000000000013", "f0000000-0000-4000-8000-000000000013", { ready_at: "2026-12-20T15:00:00Z", status: "PUBLISHED" }, { plan: "32192a39-aaaa", metaCheckAsk: true })];
    const admin = db(rows);
    expect((await claimMetaCheck(admin, OWNER, now))?.jobId).toBe("e0000000-0000-4000-8000-000000000013");
    expect((await claimMetaCheck(admin, OWNER, now))?.jobId).toBe("b0000000-0000-4000-8000-000000000012");
  });
  it("no shop photo: never checked, and no Supabase copy instead; the 43 tuning clips never come", async () => {
    const rows = [job("d0000000-0000-4000-8000-000000000004", "f0000000-0000-4000-8000-00000000000d"),
      job("e0000000-0000-4000-8000-000000000006", "f0000000-0000-4000-8000-00000000000f", {}, { plan: "32192a39-aaaa" }),
      job("e0000000-0000-4000-8000-000000000007", "f0000000-0000-4000-8000-000000000010", { ready_at: "2026-12-29T15:00:00Z" })];
    const admin = db(rows, []);
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull();
    expect((rows[0].script as { rotation: { metaCheck: { skip?: string } } }).rotation.metaCheck.skip).toBe("no shop photo");
    expect((rows[1].script as { rotation: Record<string, unknown> }).rotation.metaCheck).toBeUndefined();
    expect((rows[2].script as { rotation: Record<string, unknown> }).rotation.metaCheck).toBeUndefined();
    expect(counters.get("meta-check-n-2026-12-30") ?? 0).toBe(0);
  });
});

describe("30 Dec (Lucky: no risk to Supabase): one limit for every user together", () => {
  beforeEach(() => { counters.clear(); resetCheckIdle(); });
  it("hands out at most CHECKS_A_DAY checks a Bangkok day across all owners, then reads nothing more", async () => {
    const other = "00000000-0000-4000-8000-0000000000aa";
    const rows: Row[] = [];
    for (let i = 0; i < CHECKS_A_DAY + 5; i++) {
      const id = `a${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`;
      rows.push({ ...job(id, `f${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`), owner_id: i % 2 ? other : OWNER });
    }
    const admin = db(rows);
    let given = 0;
    for (let i = 0; i < CHECKS_A_DAY + 10; i++) if (await claimMetaCheck(admin, i % 2 ? other : OWNER, now)) given++;
    expect(given).toBe(CHECKS_A_DAY);
    expect(counters.get("meta-check-n-2026-12-30")).toBe(CHECKS_A_DAY);
    const throwing = { from: () => { throw new Error("read"); } } as unknown as typeof admin;
    expect(await claimMetaCheck(throwing, OWNER, now)).toBeNull(); // at the limit not even the list is read
    counters.clear();
    expect(await claimMetaCheck(admin, OWNER, new Date("2026-12-30T17:10:00Z"))).not.toBeNull(); // the next Bangkok day
  });
  it("an owner with nothing to check is not looked up again for 30 minutes", async () => {
    const admin = db([]);
    const from = vi.spyOn(admin, "from");
    expect(await claimMetaCheck(admin, OWNER, now)).toBeNull();
    expect(await claimMetaCheck(admin, OWNER, new Date(now.getTime() + 25 * 60_000))).toBeNull();
    expect(from).toHaveBeenCalledTimes(2); // the day's list and the clips the owner asked for
  });
});

describe("30 Dec: database traffic of one check (what Supabase sends back), with a real 30-second script", async () => {
  const { writeProductClip } = await import("@/features/product-links/script");
  it("is measured and stays small", async () => {
    counters.clear(); resetCheckIdle();
    const script = writeProductClip({ platform: "TIKTOK_SHOP" as never, link: "https://shop.tiktok.com/view/product/1", title: "เครื่องปั่นน้ำผลไม้ไร้สาย แบบพกพา USB ชาร์จได้ 6 ใบมีด 380ml ปั่นน้ำแข็งได้",
      facts: ["ไร้สาย", "6 ใบมีด", "380ml"], imageCount: 2, lengthSeconds: 30 as never, shotSeconds: 10, now });
    const rows = Array.from({ length: 40 }, (_, i) => {
      const id = `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`;
      return { ...job(id, `f${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`), title: "เครื่องปั่นน้ำผลไม้ไร้สาย แบบพกพา USB ชาร์จได้ 6 ใบมีด 380ml ปั่นน้ำแข็งได้",
        script: { ...JSON.parse(JSON.stringify(script)), rotation: { plan: "p1", round: 1, slot: 0 } } };
    });
    const admin = db(rows);
    let bytes = 0, calls = 0;
    const from = admin.from.bind(admin);
    (admin as unknown as { from: unknown }).from = (table: string) => {
      const q = from(table) as unknown as Record<string, unknown>;
      const then = q.then as (ok: (v: unknown) => void) => void;
      q.then = (ok: (v: { data: unknown }) => void) => then((v: unknown) => { calls++; bytes += JSON.stringify((v as { data: unknown }).data ?? null).length; ok(v as { data: unknown }); });
      return q as never;
    };
    const task = await claimMetaCheck(admin, OWNER, now);
    const claimBytes = bytes, claimCalls = calls;
    await reportMetaCheck(admin, OWNER, { jobId: task!.jobId, clipId: task!.clipId, reply: "1. Kind - YES\n2. Cordless - YES\n3. 6 blades - NOT SHOWN\nRESULT- SAME it is the same blender" }, now);
    const scriptBytes = JSON.stringify(rows[0].script).length;
    console.log(`one check: hand-out ${claimCalls} reads ${claimBytes} B (list of 40 + the row's script ${scriptBytes} B), answer ${calls - claimCalls} reads ${bytes - claimBytes} B`);
    expect(claimBytes).toBeLessThan(40 * 400 + scriptBytes + 2000);
    expect(bytes).toBeLessThan(40 * 400 + 2 * scriptBytes + 4000);
  });
});

describe("30 Dec: the phone's one-picture form", () => {
  it("names the two labelled parts and keeps the same steps and answer word", () => {
    const q = checkQuestion("ชุด 2 ชิ้น", "joined");
    expect(q).toMatch(/^The picture has two parts\. Top, labelled CLIP: .* Bottom, labelled SHOP PHOTO: /);
    expect(q).toContain("Step 3. Reply RESULT- and one word.");
    expect(checkQuestion("x")).toMatch(/^Picture 1: frames/);
  });
  it("is kept apart and never becomes the clip's check", async () => {
    counters.clear(); resetCheckIdle();
    const rows = [job("90000000-0000-4000-8000-000000000009", "f9000000-0000-4000-8000-000000000009")];
    const admin = db(rows);
    const task = await claimMetaCheck(admin, OWNER, now);
    await reportMetaCheck(admin, OWNER, { jobId: task!.jobId, clipId: task!.clipId, reply: "RESULT- DIFFERENT", form: "joined" }, now);
    const rotation = (rows[0].script as { rotation: Record<string, unknown> }).rotation;
    expect(rotation.metaCheck).toMatchObject({ word: "DIFFERENT", form: "joined" });
    expect(rotation.checked).toBeUndefined();
  });
});
