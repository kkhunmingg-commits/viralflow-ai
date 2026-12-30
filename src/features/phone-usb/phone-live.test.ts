import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
let broken = false;
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => { if (broken) throw new Error("down"); return files.has(path) ? JSON.parse(files.get(path)!) : null; },
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  removeStateFile: async (_: unknown, path: string) => { files.delete(path); }, claimStateFile: async () => true,
  clipSignedUrl: async () => "https://clip", closeClip: async () => {},
}));
vi.mock("@/features/affiliate/rotation", () => ({ replaceFailedClip: async () => null, makeShopeeMakeup: async () => null }));
import { fakeDb, type Row } from "@/test/fake-db";
import { authorizePhone, pairPhone, makePairCode, pairedPhones, setPhoneAppLive } from "./phone-auth";
import { phoneAppCall, phoneAppState } from "./phone-app";
import { APP_BACK_NOTE, countedPass, isPost, ONCE_MS, postOnce } from "./phone-live";
import { phoneMemory } from "./phone-memory";
import { TIKTOK_SAFE_REV } from "./contracts";
import { queuePractice, queuePracticeLook } from "./phone-practice";
import { updatePhoneJob, workerPhoneState } from "./service";

const owner = "00000000-0000-4000-8000-000000000001", serial = "app-livephone1234", REV = TIKTOK_SAFE_REV;
const id = (n: number) => `00000000-0000-4000-8000-0000000000${n}`, file = id(71);
const phone = (live: boolean) => ({ owner, serial, live });
let rows: Row[], clips: Row[], devices: Row[], admin: ReturnType<typeof fakeDb>;
const pass = (clip: string, ok = true) => ({ clipId: clip, ok, at: "2026-12-30T10:00:00Z", by: "meta-ai" });
const post = (n: number, over: Row = {}): Row => ({ id: id(n), owner_id: owner, clip_id: file, platform: "facebook", account: "shop", caption: "x", live: true, status: "QUEUED", taken_by: null, product: null, note: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...over });
beforeEach(async () => {
  files.clear(); broken = false; for (const map of Object.values(phoneMemory)) map.clear();
  (globalThis as { __vfPhoneFull?: Map<string, number> }).__vfPhoneFull?.clear();
  rows = [post(11)]; clips = [{ id: "m", owner_id: owner, final_clip_id: file, title: "Lamp", script: { rotation: { checked: pass(file) } } }];
  const seen = new Date().toISOString();
  devices = [{ id: "d1", owner_id: owner, serial, accounts: { facebook: ["shop"] }, connected: true, last_seen_at: seen, updated_at: seen }, { id: "d2", owner_id: owner, serial: "USB1", accounts: { facebook: ["shop", "usb"] }, connected: true, last_seen_at: seen, updated_at: seen }];
  admin = fakeDb({ phone_devices: devices, phone_post_jobs: rows, product_link_clips: clips, flow_clips: [] });
  await pairPhone(admin, { code: await makePairCode(admin, owner), serial });
});
const app = async (live = true) => ((await phoneAppState(admin, phone(live), REV)).body as { jobs: { id: string; product: unknown }[] }).jobs;
const pc = async () => (await workerPhoneState(admin, owner, REV))!.jobs.map(j => j.id);
const say = async (body: object, action = "phone-job", live = true) => (await phoneAppCall(admin, phone(live), action, { jobId: id(11), ...body })).body as Record<string, unknown>;

describe("30 Dec: real posts by the app, off until the owner switches a phone on", () => {
  it("off by default and after pairing again: the computer gets the post, the app nothing, and cannot start it", async () => {
    expect(await app(false)).toEqual([]); expect(await pc()).toEqual([id(11)]);
    expect(await say({ status: "RUNNING" }, "phone-job", false)).toEqual({ ok: false });
    // Even with an old memory of "on": the start reads the switch again.
    expect(await say({ status: "RUNNING" })).toEqual({ ok: false });
    await setPhoneAppLive(admin, owner, serial, true);
    await pairPhone(admin, { code: await makePairCode(admin, owner), serial });
    expect((await pairedPhones(admin, owner))[serial].live).toBeUndefined();
  });
  it("on: a checked post goes to the app alone, held to its end by the app alone", async () => {
    await setPhoneAppLive(admin, owner, serial, true);
    expect(await pc()).toEqual([]);
    expect(await app()).toMatchObject([{ id: id(11), live: true, product: { checkPassed: true, checkBy: "pc" } }]);
    expect(rows[0].product).toBeNull(); // told, never saved
    expect(await say({}, "phone-hold")).toMatchObject({ hold: true }); // not started
    expect(await say({ status: "RUNNING" })).toEqual({ ok: true });
    expect(rows[0]).toMatchObject({ status: "RUNNING", taken_by: serial });
    expect(await updatePhoneJob(admin, owner, { jobId: id(11), status: "RUNNING" })).toEqual({ ok: false });
    expect(await updatePhoneJob(admin, owner, { jobId: id(11), status: "FAILED" })).toEqual({ ok: false });
    expect(await say({}, "phone-hold")).toEqual({ hold: false });
    expect(await say({}, "phone-clip")).toEqual({ url: "https://clip" });
    expect(await say({ status: "POSTED" })).toEqual({ ok: true });
    expect(rows[0].status).toBe("POSTED");
  });
  it("a post the computer started is refused to the app, and nothing else starts on that phone meanwhile", async () => {
    await setPhoneAppLive(admin, owner, serial, true);
    await updatePhoneJob(admin, owner, { jobId: id(11), status: "RUNNING" });
    expect(await say({ status: "RUNNING" })).toEqual({ ok: false });
    expect(await say({}, "phone-hold")).toMatchObject({ hold: true });
    expect((await phoneAppCall(admin, phone(true), "phone-job", { jobId: id(11), status: "POSTED" })).status).toBe(403);
    rows.push(post(12)); expect(await app()).toEqual([]);
    Object.assign(rows[0], { taken_by: serial }); Object.assign(rows[1], { clip_id: id(99) });
    expect(await pc()).toEqual([]);
  });
  it("switched off in the middle: held before the button and back in line for the computer; a result still counts", async () => {
    await setPhoneAppLive(admin, owner, serial, true);
    await say({ status: "RUNNING" }); await setPhoneAppLive(admin, owner, serial, false);
    expect(await say({}, "phone-hold", false)).toEqual({ hold: true, why: APP_BACK_NOTE });
    expect(await say({ status: "FAILED", note: `ระงับก่อนกดโพสต์: ${APP_BACK_NOTE}` }, "phone-job", false)).toEqual({ ok: true });
    expect(rows[0]).toMatchObject({ status: "QUEUED", taken_by: null }); expect(await pc()).toEqual([id(11)]);
    await setPhoneAppLive(admin, owner, serial, true); await say({ status: "RUNNING" }); await setPhoneAppLive(admin, owner, serial, false);
    expect(await say({ status: "POSTED" }, "phone-job", false)).toEqual({ ok: true });
  });
  it("no check, a trial answer, a failed check or another file: the computer posts it as before", async () => {
    await setPhoneAppLive(admin, owner, serial, true);
    for (const checked of [undefined, pass(file, false), pass(id(98)), { ...pass(file), by: "someone" }]) {
      clips[0].script = { rotation: { checked } }; phoneMemory.quiet.clear();
      expect(await app()).toEqual([]); expect(await pc()).toEqual([id(11)]); expect(await say({ status: "RUNNING" })).toEqual({ ok: false });
    }
    expect((await phoneAppCall(admin, phone(true), "phone-check", { clipId: file, answer: "RESULT- SAME" })).body).toMatchObject({ ok: true, word: "SAME", pass: false, trial: true });
    clips[0].script = {}; phoneMemory.quiet.clear();
    expect(await app()).toEqual([]);
    const own = { clipId: file, at: "t", title: "", word: "SAME", ok: true, why: "", answer: "" };
    expect(countedPass(file, null, [{ ...own, counted: false }])).toBeNull();
    expect(countedPass(file, null, [{ ...own, counted: true }])).toEqual({ by: "phone", at: "t" });
    expect(countedPass(file, pass(file), [{ ...own, counted: true, ok: false }])).toBeNull();
  });
  it("cannot be read: the app gets nothing and is held, the computer goes on", async () => {
    await setPhoneAppLive(admin, owner, serial, true); await say({ status: "RUNNING" });
    broken = true;
    expect(await say({}, "phone-hold")).toEqual({ hold: true, why: APP_BACK_NOTE });
    Object.assign(rows[0], { status: "QUEUED", taken_by: null });
    expect(await pc()).toEqual([id(11)]);
  });
  it("old programs get no real post, looks and deletions stay with the computer, an app-only account waits", async () => {
    await setPhoneAppLive(admin, owner, serial, true);
    expect((await phoneAppState(admin, phone(true), 199)).body).toMatchObject({ jobs: [] });
    for (const product of [{ checkOf: "x" }, { deleteTikTok: { has: [], basket: [] } }, { surveyVideos: { from: 0, to: 1 } }]) expect(isPost({ live: true, product })).toBe(false);
    expect(isPost({ live: false, product: null })).toBe(false);
    devices[1].accounts = {}; clips[0].script = {};
    expect(await pc()).toEqual([]);
  });
  it("a phone away for 45 minutes leaves its posts to the computer; no app phone costs no extra call", async () => {
    await setPhoneAppLive(admin, owner, serial, true);
    devices[0].last_seen_at = new Date(Date.now() - 46 * 60_000).toISOString();
    expect(await pc()).toEqual([id(11)]);
    const from = vi.spyOn(admin as unknown as { from: (t: string) => unknown }, "from");
    const count = async () => { from.mockClear(); await pc(); return from.mock.calls.length; };
    const away = await count(); devices.shift();
    expect(away).toBe(await count());
  });
  it("an empty check of a switched-on phone costs one small read of the queue", async () => {
    await setPhoneAppLive(admin, owner, serial, true); rows.length = 0;
    await app(); phoneMemory.quiet.clear();
    const from = vi.spyOn(admin as unknown as { from: (t: string) => unknown }, "from");
    await app(); expect(from.mock.calls.map(c => c[0])).toEqual(["phone_devices", "phone_post_jobs"]);
  });
  it("a practice post of the clip the phone kept names its file; one without proof is refused", async () => {
    const path = `owner/${owner}/phone-practice/${serial}.json`, at = new Date().toISOString();
    const job = { id: id(41), kind: "metaClip", live: false, title: "Lamp", from: file, prompt: "", photoUrl: "", question: "", created_at: at, updated_at: at, status: "DONE", clip: { kept: "phone", seconds: 10, width: 720, height: 1280 } };
    const db = fakeDb({ phone_devices: devices, phone_post_jobs: rows, product_link_clips: clips, flow_clips: [{ id: file, owner_id: owner, status: "READY", storage_path: "x", caption: "c" }] });
    files.set(path, JSON.stringify({ jobs: [job] }));
    await expect(queuePractice(db, phone(false), { clipJob: id(41), account: "shop", platform: "facebook" })).rejects.toThrow("CLIP_NOT_IN_LIBRARY");
    files.set(path, JSON.stringify({ jobs: [{ ...job, status: "RUNNING", clip: undefined }] }));
    await phoneAppCall(db, phone(false), "phone-job", { jobId: id(41), status: "DONE", kept: "phone", seconds: 10, width: 720, height: 1280, sha256: "a".repeat(64), bytes: 1234 });
    await queuePractice(db, phone(false), { clipJob: id(41), account: "shop", platform: "facebook" });
    expect(((await phoneAppState(db, phone(false), REV)).body as { jobs: unknown[] }).jobs).toMatchObject([{ live: false, clip_id: file, product: { phoneClip: { jobId: id(41), sha256: "a".repeat(64), bytes: 1234 } } }]);
  });
  it("the owner's one post: that job alone reaches the phone, once, with the switch off and both checks on trial", async () => {
    const path = `owner/${owner}/phone-practice/${serial}.json`, at = new Date().toISOString(), made = id(41);
    const setup = async () => {
      rows.length = 0; rows.push(post(11), post(12, { platform: "tiktok", account: "rosie" }));
      const db = fakeDb({ phone_devices: devices, phone_post_jobs: rows, tiktok_shop_products: [], flow_clips: [{ id: file, owner_id: owner, status: "POSTED", storage_path: null, caption: "Lamp ดีมาก" }],
        product_link_clips: [{ id: "m", owner_id: owner, final_clip_id: file, platform: "TIKTOK", external_id: "p1", product_url: null, title: "Lamp", status: "APPROVED", script: {} }] });
      files.set(path, JSON.stringify({ jobs: [{ id: made, kind: "metaClip", live: false, title: "Lamp", from: file, created_at: at, updated_at: at, status: "CHECKED", check: { word: "SAME", answer: "", before: ["SAME"] }, clip: { kept: "phone", seconds: 10, width: 720, height: 1280, sha256: "a".repeat(64), bytes: 9 } }] }));
      const { token } = (await pairPhone(db, { code: await makePairCode(db, owner), serial }))!;
      const me = async (now = Date.now()) => (await authorizePhone(new Request("https://x/", { headers: { authorization: `Bearer ${token}` } }), () => db, now))!;
      const state = async (rev = REV) => (await phoneAppState(db, await me(), rev)).body as { phoneLive: boolean; jobs: { id: string; clip_id: string; product: unknown }[] };
      const tell = async (jobId: string, body: object = {}, action = "phone-job") => phoneAppCall(db, await me(), action, { jobId, ...body });
      return { db, me, state, tell };
    };
    let { db, me, state, tell } = await setup();
    expect(await state()).toMatchObject({ phoneLive: false, jobs: [] });
    const listed = files.get(path)!, wrong = JSON.parse(listed); wrong.jobs[0].check = { word: "SAME" }; files.set(path, JSON.stringify(wrong));
    await expect(postOnce(db, { owner, serial }, { clipJob: made, account: "rosie" })).rejects.toThrow("CLIP_DIFFERENT");
    files.set(path, listed); expect(rows).toHaveLength(2);
    const postId = await postOnce(db, { owner, serial }, { clipJob: made, account: "rosie" });
    expect(rows).toHaveLength(3); expect(rows[2]).toMatchObject({ clip_id: made, live: true, account: "rosie", product: { tiktokId: "p1", phoneClip: { jobId: made } } });
    expect((await pairedPhones(db, owner))[serial].live).toBeUndefined();
    expect((await workerPhoneState(db, owner, REV))!.jobs.map(j => j.id)).not.toContain(postId); // never a computer's
    await expect(postOnce(db, { owner, serial }, { clipJob: made, account: "rosie" })).rejects.toThrow("ALREADY_SENT");
    expect(await state(REV - 1)).toMatchObject({ phoneLive: true, jobs: [] }); // too old a program
    expect(await state()).toMatchObject({ phoneLive: true, jobs: [{ id: postId, product: { checkPassed: true, checkBy: "owner" } }] });
    for (const other of [id(11), id(12)]) { expect((await tell(other, { status: "RUNNING" })).body).toEqual({ ok: false }); expect((await tell(other, {}, "phone-hold")).body).toMatchObject({ hold: true }); }
    expect((await tell(postId, { status: "RUNNING" })).body).toEqual({ ok: true });
    expect(await state()).toMatchObject({ phoneLive: true, jobs: [] });
    expect((await tell(postId, {}, "phone-clip")).status).toBe(403); // only the kept file
    expect((await tell(postId, {}, "phone-hold")).body).toEqual({ hold: false });
    expect((await tell(postId, { status: "POSTED" })).body).toEqual({ ok: true });
    expect(await state()).toMatchObject({ phoneLive: false, jobs: [] }); expect(rows).toHaveLength(3);
    expect((await tell(postId, { status: "RUNNING" })).body).toEqual({ ok: false });
    await expect(postOnce(db, { owner, serial }, { clipJob: made, account: "other" })).rejects.toThrow("ALREADY_SENT");
    // A failure makes no other job; switched off, cancelled or out of time, the phone gets nothing and is held.
    ({ db, me, state, tell } = await setup());
    const second = await postOnce(db, { owner, serial }, { clipJob: made, account: "rosie" });
    expect((await me(Date.now() + ONCE_MS + 1)).once).toBeUndefined();
    phoneMemory.tokens.clear();
    await tell(second, { status: "RUNNING" });
    await setPhoneAppLive(db, owner, serial, false);
    expect((await tell(second, {}, "phone-hold")).body).toMatchObject({ hold: true });
    expect((await tell(second, { status: "FAILED", note: "ช่องที่จะพิมพ์ไม่ได้อยู่ในโฟกัส" })).body).toEqual({ ok: true });
    expect(rows).toHaveLength(3); expect(await state()).toMatchObject({ phoneLive: false, jobs: [] });
    // Five later practice results do not push the kept clip off the list.
    for (let i = 0; i < 7; i++) await tell((await queuePractice(db, { owner, serial }, { clipJob: made, account: `a${i}` })).id, { status: "DRY_RUN_OK" });
    expect((JSON.parse(files.get(path)!) as { jobs: { id: string }[] }).jobs.map(j => j.id)).toContain(made);
  });
  it("switching off takes the phone's accounts off the list, and on again brings them back", async () => {
    await setPhoneAppLive(admin, owner, serial, true); await setPhoneAppLive(admin, owner, serial, false);
    expect(devices[0].accounts).toEqual({}); expect(await pc()).toEqual([id(11)]);
    await setPhoneAppLive(admin, owner, serial, true);
    expect(devices[0].accounts).toEqual({ facebook: ["shop"] });
  });
  it("practice for deletions only looks or opens the menu, and never touches the post", async () => {
    rows.push(post(13, { platform: "tiktok", status: "POSTED", caption: "โคมไฟตั้งโต๊ะ ปรับแสงได้ #x", product: { title: "BASEUS Lamp" }, finished_at: new Date().toISOString() }));
    rows.push(post(14, { platform: "shopee", status: "POSTED", caption: "โคมไฟตั้งโต๊ะ ปรับแสงได้ #x", product: { title: "BASEUS Lamp" }, finished_at: new Date().toISOString() }));
    const before = JSON.stringify(rows);
    await queuePracticeLook(admin, phone(false), { postId: id(13) }); await queuePracticeLook(admin, phone(false), { postId: id(13), menuOnly: true });
    const [job] = await app(false);
    expect(job).toMatchObject({ live: false, product: { checkOf: id(13), deleteTikTok: { look: true, basket: ["BASEUS"] } } });
    await phoneAppCall(admin, phone(false), "phone-job", { jobId: job.id, status: "DRY_RUN_OK" });
    expect((await app(false))[0].product).toMatchObject({ deleteTikTok: { menuOnly: true } });
    await queuePracticeLook(admin, phone(false), { postId: id(14) });
    await phoneAppCall(admin, phone(false), "phone-job", { jobId: (await app(false))[0].id, status: "DRY_RUN_OK" });
    expect((await app(false))[0]).toMatchObject({ platform: "shopee", live: false, product: { checkOf: id(14), checkVideo: { basket: "BASEUS", at: 1 } } });
    await expect(queuePracticeLook(admin, phone(false), { postId: id(14), menuOnly: true })).rejects.toThrow("POST_NOT_FOUND");
    expect(JSON.stringify(rows)).toBe(before);
    await expect(queuePracticeLook(admin, phone(false), { postId: id(11) })).rejects.toThrow("POST_NOT_FOUND");
  });
});
