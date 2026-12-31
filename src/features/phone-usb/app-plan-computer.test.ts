import { mkdtempSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => files.has(path) ? JSON.parse(files.get(path)!) : null,
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  removeStateFile: async (_: unknown, path: string) => { files.delete(path); }, claimStateFile: async () => true, clipSignedUrl: async () => "https://clip", closeClip: async () => {},
}));
vi.mock("@/features/affiliate/rotation", () => ({ replaceFailedClip: async () => { throw new Error("computer's plan touched"); }, makeShopeeMakeup: async () => null, DUPLICATE_HOLD: "ระงับไว้: สินค้าซ้ำกับคลิปอื่น",
  HOLD_LOOK_CLIPS: ["bad00000"], tiktokRefused: async () => ["refused"], readRotation: async () => null }));
import { fakeDb, type Row } from "@/test/fake-db";
import { appPhones, clipArrived, clipsToSend, computerWorks, readAppPlans, startAppPlan, startTrialPlan, stopAppPlan, tickAppPlan, type AppPlan, type PlanTools } from "./app-plan";
import { COMPUTER, type ComputerLook, type ComputerTools } from "./computer-clips";
import { TIKTOK_SAFE_REV } from "./contracts";
import { phoneAppCall, phoneAppState } from "./phone-app";
import { makePairCode, pairPhone, setPhoneAppLive } from "./phone-auth";
import { saveClipFile, useClipFolder } from "./phone-files";
import { postOnce } from "./phone-live";
import { phoneMemory } from "./phone-memory";
import { phoneQuota, setPhoneQuota, keepClipFile, practiceList, queueKeepTest, queuePractice, queuePracticeCheck } from "./phone-practice";

const owner = "00000000-0000-4000-8000-000000000001", serial = "app-planphone1234", who = { owner, serial }, REV = TIKTOK_SAFE_REV + 6;
const data = new Uint8Array(20_000).fill(7), sha256 = createHash("sha256").update(data).digest("hex"), clip = { clipId: "11111111-1111-4111-8111-111111111111", sha256, bytes: data.byteLength };
let rows: Row[], admin: ReturnType<typeof fakeDb>, clock: number, look: ComputerLook, asked: string[], made: number, dir: string, picked: number;
const computer: ComputerTools = { made: async () => null, make: async () => { look = { state: "MAKING" }; return { row: `row${++made}`, caption: "คำบรรยายจากคอม", hashtags: ["#a"] }; }, look: async () => look,
  ask: async (_a, _o, row) => { asked.push(row); if (look.state === "READY") look = { state: "READY", clip: look.clip }; }, drop: async () => {} };
const real = { ...COMPUTER };
const tools: PlanTools = { computer, pick: async () => { const n = ++picked; return { id: `p${n}`, title: `Lamp ${n}`, url: "https://shop.tiktok.com/x", photo: "https://p16.ibyteimg.com/x.jpg", caption: "x", hashtags: [] }; }, write: async () => { throw new Error("the phone makes no clip"); } };
const later = (minutes: number) => { clock += minutes * 60_000; vi.setSystemTime(clock); phoneMemory.quiet.clear(); };
const tick = async (minutes = 1) => { later(minutes); await tickAppPlan(admin, who, new Date(clock), tools); };
const plan = async () => (await readAppPlans(admin, owner)).plans[serial] as AppPlan;
type Job = { id: string; kind?: string; live: boolean; sha256?: string; clipJob?: string; product?: Record<string, unknown> };
let live = false;
const jobs = async (canKeep = true) => ((await phoneAppState(admin, { ...who, live }, REV, clock, true, canKeep)).body as { jobs: Job[] }).jobs;
const say = async (jobId: string, body: object) => { const a = await phoneAppCall(admin, { ...who, live }, "phone-job", { jobId, ...body }); await tick(0); return a.body as Record<string, unknown>; };
const says = (word: string) => { look = { state: "READY", clip, word, why: word }; };
const start = (over = {}) => startAppPlan(admin, owner, { serial, makes: "computer", accounts: [{ id: "acc", name: "rosie" }], socials: [], rounds: 1, gapHours: 1, socialGapHours: 3, dailyCap: 10, ...over }, new Date(clock));
const keep = { kept: "phone", sha256, bytes: clip.bytes, seconds: 9, width: 720, height: 1280 };
beforeEach(async () => {
  Object.assign(COMPUTER, computer); // the phone's own calls move the plan on too
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime("2026-12-31T03:00:00Z"); clock = Date.now(); live = false;
  files.clear(); for (const map of Object.values(phoneMemory)) map.clear();
  rows = []; look = { state: "MAKING" }; asked = []; made = 0; picked = 0; dir = mkdtempSync(join(tmpdir(), "vf-clips-")); useClipFolder(dir);
  const seen = new Date().toISOString();
  admin = fakeDb({ phone_devices: [{ id: "d1", owner_id: owner, serial, model: "CPH1969", accounts: { tiktok: ["rosie"] }, connected: true, last_seen_at: seen, updated_at: seen }], phone_post_jobs: rows, product_link_clips: [], flow_clips: [], tiktok_shop_products: [] });
  await pairPhone(admin, { code: await makePairCode(admin, owner), serial, model: "CPH1969" });
});
/** Up to the file on the PC, and the phone's job for it. */
const toPhone = async () => {
  await start(); await tick(); expect((await plan()).items[0]).toMatchObject({ state: "MAKING", pc: { stage: "MAKE", row: "row1" }, product: { caption: "คำบรรยายจากคอม" } });
  expect(await clipsToSend(admin, owner)).toEqual([]);
  look = { state: "READY", clip }; await tick(); expect(await jobs()).toEqual([]);
  expect(await clipsToSend(admin, owner)).toEqual([clip.clipId]); expect(await computerWorks(admin, owner)).toBe(true);
  expect(await clipArrived(admin, owner, clip.clipId, async () => data)).toBe(true); expect(await clipsToSend(admin, owner)).toEqual([]);
  await tick(); return (await jobs())[0];
};
const take = async (job: Job) => { await say(job.id, { status: "RUNNING" }); return say(job.id, { status: "DONE", ...keep }); };
/** The phone's Meta AI answers (or not) about the clip it keeps. */
const answer = async (clipJob: string, word: string | null) => {
  const [q] = await jobs(); expect(q).toMatchObject({ kind: "metaCheck", clipJob, sha256 });
  await say(q.id, { status: "RUNNING" }); await say(q.id, word ? { status: "CHECKED", answer: `RESULT- ${word}` } : { status: "FAILED", note: "Meta AI ไม่ตอบ" });
};

describe("31 Dec: the computer makes the clips, the phone posts them", () => {
  it("the file over the PC's disk, two SAMEs on the phone, then posts from the phone's own copy", async () => {
    await start(); await tick(); look = { state: "READY", clip }; await tick();
    await expect(clipArrived(admin, owner, clip.clipId, async () => new Uint8Array(20_000))).rejects.toThrow("CHECKSUM_MISMATCH"); expect(readdirSync(dir)).toEqual([]);
    expect(await clipArrived(admin, owner, "22222222-2222-4222-8222-222222222222", async () => { throw new Error("read"); })).toBe(false);
    await clipArrived(admin, owner, clip.clipId, async () => data); await tick();
    expect(await jobs(false)).toEqual([]); phoneMemory.quiet.clear(); // an app that does not know the kind
    const [job] = await jobs(); expect(job).toMatchObject({ kind: "keepClip", live: false, sha256, bytes: clip.bytes });
    expect((await keepClipFile(admin, who, job.id))?.byteLength).toBe(clip.bytes); expect(await keepClipFile(admin, { owner, serial: "app-otherphone12" }, job.id)).toBeNull();
    expect(await take(job)).toEqual({ ok: true });
    await answer(job.id, "SAME"); await answer(job.id, "SAME"); const [post] = await jobs();
    expect(post).toMatchObject({ kind: "post", live: false, product: { fromClip: clip.clipId, phoneClip: { jobId: job.id, sha256 } } });
    await say(post.id, { status: "RUNNING" }); await say(post.id, { status: "DRY_RUN_OK" });
    expect((await plan()).finishedAt).toBeTruthy(); expect(rows).toEqual([]); expect(made).toBe(1); expect(asked).toEqual([]);
  });
  it("live: one real post, in the table, with the clip it came from", async () => {
    await setPhoneAppLive(admin, owner, serial, true); live = true;
    const job = await toPhone(); await take(job); await answer(job.id, "SAME"); expect(rows).toEqual([]); await answer(job.id, "SAME"); await tick();
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ live: true, clip_id: job.id, product: { fromClip: clip.clipId } }); await tick(); expect(rows).toHaveLength(1);
  });
  it("another product in the clip: made again", async () => {
    const job = await toPhone(); await take(job); await answer(job.id, "SAME"); await answer(job.id, "DIFFERENT"); await tick();
    expect((await plan()).items[0]).toMatchObject({ clips: 2, state: "MAKING", pc: { row: "row2", stage: "MAKE" } }); expect(picked).toBe(1);
  });
  it("no answer from the phone's Meta AI: the computer's Chrome gives the two SAMEs", async () => {
    const job = await toPhone(); await take(job); for (let i = 0; i < 5; i++) await answer(job.id, null);
    expect((await plan()).items[0].pc?.stage).toBe("CHECK"); expect(asked).toEqual(["row1"]); expect(await jobs()).toEqual([]);
    says("SAME"); await tick(); expect(await jobs()).toEqual([]); expect(asked).toHaveLength(2); says("SAME"); await tick();
    expect((await jobs())[0]).toMatchObject({ kind: "post" });
  });
  it("the computer's Chrome says DIFFERENT: never posted", async () => {
    const job = await toPhone(); await take(job); for (let i = 0; i < 5; i++) await answer(job.id, null);
    says("DIFFERENT"); await tick(); expect((await plan()).items[0]).toMatchObject({ clips: 2, posts: [] }); expect(await jobs()).toEqual([]);
  });
  it("another file on the phone is refused, and the same clip is sent again", async () => {
    const job = await toPhone(); await say(job.id, { status: "RUNNING" }); expect(await say(job.id, { status: "DONE", ...keep, sha256: "b".repeat(64) })).toEqual({ ok: false });
    await tick(); await tick(); const [again] = await jobs(); expect(again.kind).toBe("keepClip"); expect(again.id).not.toBe(job.id); expect(made).toBe(1);
  });
  it("held by a person before the post: another clip", async () => {
    const job = await toPhone(); await take(job); await answer(job.id, "SAME"); look = { state: "FAILED", why: "ระงับไว้: สีผิด" }; await answer(job.id, "SAME"); await tick();
    expect((await plan()).items[0].log?.[0]).toContain("สีผิด"); expect(made).toBe(2);
  });
  it("several places are ordered without waiting for each other; a stopped plan wants no file", async () => {
    await start({ accounts: [{ id: "a", name: "rosie" }, { id: "b", name: "luna" }] }); await tick(); await tick();
    expect((await plan()).items.map(i => i.pc?.row)).toEqual(["row1", "row2"]);
    await stopAppPlan(admin, owner, serial, new Date(clock)); expect(await clipsToSend(admin, owner)).toEqual([]);
  });
});

describe("31 Dec: Meta AI's clip limit in the phone", () => {
  const phoneMakes: PlanTools = { ...tools, write: async () => ({ prompt: "make", question: "same?" }) };
  const go = async (minutes = 1) => { later(minutes); await tickAppPlan(admin, who, new Date(clock), phoneMakes); };
  const quota = async (body: object) => { await start({ makes: undefined }); await go(); const [job] = await jobs(); expect(job.kind).toBe("metaClip"); await phoneAppCall(admin, { ...who, live }, "phone-job", { jobId: job.id, status: "RUNNING" });
    return (await phoneAppCall(admin, { ...who, live }, "phone-job", { jobId: job.id, ...body })).body; };
  it("waits for the day, blames no product and tries no other", async () => {
    expect(await quota({ status: "QUOTA", until: "2027-01-02", made: 10, note: "หมดโควตา" })).toEqual({ ok: true }); await go();
    const p = await plan(); expect(p.quota).toEqual({ until: "2027-01-01T17:00:00.000Z", said: true });
    expect(p.items[0]).toMatchObject({ state: "MAKE", clips: 0, makeFails: 0, products: 1, product: { id: "p1" } }); expect(p.items[0].log).toBeUndefined();
    await go(60); expect(await jobs()).toEqual([]); expect((await appPhones(admin, owner))[0].quotaUntil).toBe("2027-01-01T17:00:00.000Z");
    clock = Date.parse("2027-01-01T17:01:00Z"); await go(0); expect((await jobs())[0]).toMatchObject({ kind: "metaClip" }); expect(picked).toBe(1); expect((await plan()).quota).toBeUndefined();
  });
  it("no date, or the older word for it: tried again after a day", async () => {
    expect(await quota({ status: "FAILED", note: "QUOTA: หมดแล้ว" })).toEqual({ ok: true }); await go();
    expect((await plan()).quota).toMatchObject({ said: false }); expect((await plan()).items[0].makeFails).toBe(0);
  });
  it("the day in the older word for it, or written down from the phone", async () => {
    await quota({ status: "FAILED", note: "QUOTA: 2027-01-02 โควต้าหมด" }); expect((await phoneQuota(admin, who))?.until).toBe("2027-01-01T17:00:00.000Z");
    files.delete(`owner/${owner}/phone-practice/${serial}.json`); await setPhoneQuota(admin, who, "2027-01-02"); expect(await phoneQuota(admin, who)).toMatchObject({ until: "2027-01-01T17:00:00.000Z", said: true });
  });
  it("does not touch a plan whose clips the computer makes", async () => {
    await quota({ status: "QUOTA", until: "2027-01-02" }); await stopAppPlan(admin, owner, serial, new Date(clock));
    await toPhone(); expect((await plan()).quota).toBeUndefined();
  });
});

describe("one clip handed to the phone without a plan", () => {
  it("is kept and checked twice, and no post can be made of it", async () => {
    const other = "00000000-0000-4000-8000-000000000009";
    admin = Object.assign(fakeDb({ phone_devices: [{ id: "d1", owner_id: owner, serial, model: "CPH1969", accounts: { tiktok: ["rosie"] }, connected: true, last_seen_at: new Date().toISOString() }], phone_post_jobs: rows, flow_clips: [{ id: clip.clipId, owner_id: other, video_sha256: sha256, video_bytes: clip.bytes }],
      product_link_clips: [{ owner_id: other, final_clip_id: clip.clipId, title: "Duchess", external_id: "x" }], tiktok_shop_products: [{ owner_id: other, product_id: "x", image_url: "https://p16.ibyteimg.com/x.jpg" }] }));
    await expect(queueKeepTest(admin, who, clip.clipId)).rejects.toThrow("CHECKSUM_MISMATCH");
    await saveClipFile(clip, data); const id = await queueKeepTest(admin, who, clip.clipId);
    const [job] = await jobs(); expect(job).toMatchObject({ id, kind: "keepClip" }); await take(job);
    for (let i = 0; i < 2; i++) { await queuePracticeCheck(admin, who, id); await answer(id, "SAME"); }
    expect((await practiceList(admin, who)).find(j => j.id === id)).toMatchObject({ word: "SAME", before: ["SAME"], recheck: true, kept: false });
    await expect(queuePractice(admin, who, { clipJob: id, account: "rosie" })).rejects.toThrow(); await expect(postOnce(admin, who, { clipJob: id, account: "rosie" })).rejects.toThrow("CLIP_NOT_KEPT"); expect(rows).toEqual([]);
  });
});

describe("the whole way with one named clip while the computer is off", () => {
  const maker = "00000000-0000-4000-8000-000000000009";
  const db = (over: Row = {}) => fakeDb({ phone_devices: [{ id: "d1", owner_id: owner, serial, model: "CPH1969", accounts: { tiktok: ["rosie"], shopee: ["shop"] }, connected: true, last_seen_at: new Date().toISOString() }], phone_post_jobs: rows,
    flow_clips: [{ id: clip.clipId, owner_id: maker, video_sha256: sha256, video_bytes: clip.bytes, storage_path: null }], product_link_clips: [{ id: "row9", owner_id: maker, platform: "TIKTOK", status: "POSTED", final_clip_id: clip.clipId, title: "Lamp", external_id: "x", product_url: "u", script: { caption: "c", hashtags: ["#a"] }, ...over }],
    tiktok_shop_products: [{ owner_id: maker, product_id: "x", image_url: "https://p16.ibyteimg.com/x.jpg" }] });
  const go = () => startTrialPlan(admin, owner, { serial, clipId: clip.clipId, accounts: ["rosie"], socials: [] }, new Date(clock));
  beforeEach(() => { look = { state: "READY", clip }; Object.assign(COMPUTER, { ...computer, look: real.look }); });
  it("kept, checked twice, practice post; no clip ordered, no product used, no clip marked", async () => {
    admin = db(); await expect(go()).rejects.toThrow("VIDEO_UNAVAILABLE"); await saveClipFile(clip, data);
    expect((await go()).live).toBe(false); await tick(); await tick(); const [job] = await jobs(); expect(job.kind).toBe("keepClip"); await take(job); await answer(job.id, "SAME"); await answer(job.id, "SAME");
    const [post] = await jobs(); expect(post).toMatchObject({ kind: "post", live: false }); await say(post.id, { status: "RUNNING" }); await say(post.id, { status: "DRY_RUN_OK" });
    expect((await plan()).finishedAt).toBeTruthy(); expect(rows).toEqual([]); expect(made).toBe(0); expect((await readAppPlans(admin, owner)).used).toEqual([]);
    expect((await admin.from("product_link_clips").select("script").eq("id", "row9").maybeSingle()).data).toEqual({ script: { caption: "c", hashtags: ["#a"] } });
  });
  it("DIFFERENT, or no answer at all, ends it", async () => {
    for (const words of [["SAME", "DIFFERENT"], [null, null, null, null, null]]) {
      files.delete(`owner/${owner}/phone-plans.json`); admin = Object.assign(admin, db()); await saveClipFile(clip, data); await go(); await tick(); await tick(); const [job] = await jobs(); await take(job);
      for (const w of words) await answer(job.id, w); await tick(); await tick();
      expect((await plan()).items[0]).toMatchObject({ state: "STOPPED", posts: [] }); expect((await plan()).finishedAt).toBeTruthy(); expect(made).toBe(0); expect(asked).toEqual([]); expect(await jobs()).toEqual([]);
    }
  });
  it("not with the phone's live switch on, nor for an account it does not have", async () => {
    admin = Object.assign(admin, db()); await saveClipFile(clip, data); await expect(startTrialPlan(admin, owner, { serial, clipId: clip.clipId, accounts: ["other"], socials: [] })).rejects.toThrow("PHONE_ACCOUNT_UNKNOWN");
    await setPhoneAppLive(admin, owner, serial, true); await expect(go()).rejects.toThrow("PHONE_LIVE");
  });
});

describe("finished clips never posted", () => {
  const id = (n: number) => `${n}`.repeat(8) + "-0000-4000-8000-000000000000";
  const row = (n: number, over: Row = {}): Row => ({ id: id(n), owner_id: owner, platform: "TIKTOK", status: "APPROVED", final_clip_id: `f${id(n).slice(1)}`, external_id: `x${n}`, title: `T${n}`, product_url: "u", posts: [], created_at: "2026-12-28", script: { caption: "c", hashtags: [], rotation: { plan: "old" } }, ...over });
  const db = (clips: Row[], posts: Row[] = []) => fakeDb({ product_link_clips: clips, phone_post_jobs: posts, flow_clips: clips.map(c => ({ id: c.final_clip_id, owner_id: owner, video_sha256: sha256, video_bytes: 5, local_path: "C:\\x.mp4", local_removed_at: null })), tiktok_shop_products: clips.map(c => ({ owner_id: owner, product_id: c.external_id, image_url: "https://p16.ibyteimg.com/x.jpg" })) });
  const post = (over: Row): Row => ({ owner_id: owner, platform: "tiktok", live: true, status: "POSTED", clip_id: "z", product: {}, updated_at: "2026-12-31T00:00:00Z", ...over });
  const made = (a: ReturnType<typeof fakeDb>, used: string[] = []) => real.made(a, owner, { id: "plan" } as AppPlan, used, new Date());
  const mark = (rotation: Row) => ({ script: { caption: "c", hashtags: [], rotation } });
  it("takes a clean one and marks it", async () => {
    const one = row(1), got = await made(db([one])); expect(got).toMatchObject({ row: id(1), product: { id: "x1", photo: "https://p16.ibyteimg.com/x.jpg" } }); expect((one.script as { rotation: Row }).rotation).toMatchObject({ plan: "old", appPlan: "plan" });
  });
  it("a double pick, or Shopee without the product, may still go to TikTok", async () => {
    expect(await made(db([row(2, mark({ error: "Shopee Affiliate ไม่มีสินค้านี้" }))]))).toBeTruthy(); expect(await made(db([row(3, mark({ error: "ระงับไว้: สินค้าซ้ำกับคลิปอื่น" }))]))).toBeTruthy();
  });
  it("leaves held, failed, refused, wrong-looking, used and posted ones", async () => {
    for (const bad of [row(1, mark({ error: "ระงับไว้: รูปทรง" })), row(1, mark({ holdWhy: "x" })), row(1, mark({ hold: true })), row(1, mark({ checked: { ok: false } })), row(1, { external_id: "refused" }), row(1, { final_clip_id: "bad00000-0000-4000-8000-000000000000" }), row(1, { external_id: "used" })]) expect(await made(db([bad]), ["used"])).toBeNull();
    const file = `f${id(1).slice(1)}`;
    for (const j of [post({ clip_id: file }), post({ product: { fromClip: file } }), post({ product: { tiktokId: "x1" } })]) expect(await made(db([row(1)], [j]))).toBeNull();
    expect(await made(db([row(1)], [post({ clip_id: file, status: "CANCELLED" })]))).toBeTruthy();
  });
});
