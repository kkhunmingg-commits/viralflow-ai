import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => files.has(path) ? JSON.parse(files.get(path)!) : null,
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  removeStateFile: async (_: unknown, path: string) => { files.delete(path); }, claimStateFile: async () => true,
  clipSignedUrl: async () => "https://clip", closeClip: async () => {},
}));
vi.mock("@/features/affiliate/rotation", () => ({ replaceFailedClip: async () => { throw new Error("computer's plan touched"); }, makeShopeeMakeup: async () => null, DUPLICATE_HOLD: "ระงับไว้: สินค้าซ้ำกับคลิปอื่นในรอบนี้", tiktokRefused: async () => [] }));
import { fakeDb, type Row } from "@/test/fake-db";
import { appPhones, heldLately, planPostId, readAppPlans, startAppPlan, stopAppPlan, tickAppPlan, type AppPlan, type PlanTools } from "./app-plan";
import { TIKTOK_SAFE_REV } from "./contracts";
import { phoneAppCall, phoneAppState } from "./phone-app";
import { makePairCode, pairPhone, setPhoneAppLive } from "./phone-auth";
import { phoneMemory } from "./phone-memory";
import { workerPhoneState } from "./service";

const owner = "00000000-0000-4000-8000-000000000001", serial = "app-planphone1234", who = { owner, serial }, sha = "a".repeat(64), REV = TIKTOK_SAFE_REV + 6;
const SAME = "RESULT- SAME", DIFFERENT = "RESULT- DIFFERENT\nREASON- another size";
let rows: Row[], devices: Row[], admin: ReturnType<typeof fakeDb>, clock: number, picked: number;
const tools: PlanTools = {
  pick: async (_a, _o, _p, _i, used) => { const n = ++picked; expect(used).not.toContain(`p${n}`); return { id: `p${n}`, title: `Lamp model ${n}`, url: "https://shop.tiktok.com/x", photo: "https://p16.ibyteimg.com/x.jpg", caption: `โคมไฟ ${n}`, hashtags: ["#lamp"], shopee: { itemId: `${n}`, title: `Lamp model ${n}`, link: "https://s.shopee.co.th/x" } }; },
  write: async (_a, _o, item) => ({ prompt: `make ${item.product?.id}`, question: "same?" }),
};
const tick = () => tickAppPlan(admin, who, new Date(clock), tools);
const plan = async () => (await readAppPlans(admin, owner)).plans[serial] as AppPlan;
type State = { phoneLive: boolean; jobs: { id: string; kind?: string; live: boolean; platform?: string; account?: string; clip_id?: string; product?: { phoneClip?: { jobId: string }; checkPassed?: boolean } }[] };
const live = async () => !!(await (await import("./phone-auth")).pairedPhones(admin, owner))[serial]?.live;
const state = async () => { await tick(); return (await phoneAppState(admin, { ...who, live: await live() }, REV, clock, true)).body as State; };
const say = async (jobId: string, body: object, action = "phone-job") => { const a = (await phoneAppCall(admin, { ...who, live: await live() }, action, { jobId, ...body })).body as Record<string, unknown>; await tick(); return a; };
const start = (over = {}) => startAppPlan(admin, owner, { serial, accounts: [{ id: "acc", name: "rosie" }], socials: [], rounds: 1, gapHours: 1, socialGapHours: 3, dailyCap: 10, ...over }, new Date(clock));
/** The phone makes the waiting clip and answers the check. */
const make = async (answer: string) => {
  const job = (await state()).jobs[0]; expect(job.kind).toBe("metaClip");
  await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "DONE", kept: "phone", sha256: sha, bytes: 5, seconds: 10, width: 720, height: 1280 });
  let said = await say(job.id, { status: "CHECKED", answer });
  if (answer === SAME) said = await askAgain(SAME, job.id);
  return { id: job.id, answer: said };
};
/** The second question about the same file. */
const askAgain = async (answer: string, clipJob: string) => {
  const [again] = (await state()).jobs; expect(again).toMatchObject({ kind: "metaCheck", clipJob, sha256: sha });
  await say(again.id, { status: "RUNNING" }); return say(again.id, answer ? { status: "CHECKED", answer } : { status: "FAILED", note: "Meta AI ไม่ตอบ" });
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime("2026-12-31T03:00:00Z"); clock = Date.now(); picked = 0;
  files.clear(); for (const map of Object.values(phoneMemory)) map.clear();
  const seen = new Date().toISOString(); rows = [];
  devices = [{ id: "d1", owner_id: owner, serial, model: "CPH1969", accounts: {}, connected: true, last_seen_at: seen, updated_at: seen }, { id: "d2", owner_id: owner, serial: "USB1", model: "CPH1969", accounts: { tiktok: ["rosie"], shopee: ["shop"] }, connected: false, last_seen_at: seen, updated_at: seen }];
  admin = fakeDb({ phone_devices: devices, phone_post_jobs: rows, product_link_clips: [], flow_clips: [], tiktok_shop_products: [] });
  await pairPhone(admin, { code: await makePairCode(admin, owner), serial, model: "CPH1969" });
});
const later = (minutes: number) => { clock += minutes * 60_000; vi.setSystemTime(clock); for (const map of [phoneMemory.quiet]) map.clear(); };

describe("31 Dec: a plan the phone does by itself", () => {
  it("knows the accounts the same phone showed on the cable, with its own switch off", async () => {
    expect(await appPhones(admin, owner)).toMatchObject([{ serial, live: false, accounts: { tiktok: ["rosie"], shopee: ["shop"] } }]);
  });
  it("practice: clip, SAME, then each app in turn with the kept clip, and never a real job", async () => {
    await start({ socials: ["shopee:shop", "facebook:page"] });
    const clip = await make(SAME);
    expect(clip.answer).toMatchObject({ word: "SAME", pass: true, trial: false });
    for (const platform of ["tiktok", "shopee", "facebook"]) {
      const { jobs, phoneLive } = await state();
      expect(phoneLive).toBe(false); expect(jobs).toMatchObject([{ kind: "post", live: false, platform, clip_id: clip.id, product: { phoneClip: { jobId: clip.id, sha256: sha } } }]);
      await say(jobs[0].id, { status: "RUNNING" });
      expect(await say(jobs[0].id, {}, "phone-hold")).toMatchObject({ hold: true });
      await say(jobs[0].id, { status: "DRY_RUN_OK" });
    }
    expect((await plan()).finishedAt).toBeTruthy(); expect((await state()).jobs).toEqual([]); expect(rows).toEqual([]);
  });
  it("only SAME counts: two remakes, then another product, then the place is given up", async () => {
    await start();
    for (let i = 0; i < 9; i++) await make(i % 2 ? DIFFERENT : "อ่านไม่ออก");
    expect(picked).toBe(3);
    expect(await plan()).toMatchObject({ finishedAt: expect.any(String), items: [{ state: "STOPPED", posts: [] }] });
    expect((await plan()).items[0].log).toHaveLength(9); expect(rows).toEqual([]);
  });
  it("no answer to the check: the same clip is asked about again, not made again", async () => {
    await start(); const [job] = (await state()).jobs;
    await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "DONE", kept: "phone", sha256: sha, bytes: 5, seconds: 10, width: 720, height: 1280 });
    expect(await say(job.id, { status: "FAILED", note: "ไม่มีคำตอบ" })).toEqual({ ok: true });
    await askAgain("", job.id); await askAgain(SAME, job.id); await askAgain("", job.id); await askAgain(SAME, job.id);
    expect((await state()).jobs).toMatchObject([{ kind: "post", clip_id: job.id }]); expect(picked).toBe(1);
  });
  it("a made clip whose check never got an answer: asked again after a few minutes, by the phone's own next call", async () => {
    await start(); const [job] = (await state()).jobs;
    await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "DONE", kept: "phone", sha256: sha, bytes: 5, seconds: 10, width: 720, height: 1280 });
    const call = async (minutes: number) => { clock += minutes * 60_000; vi.setSystemTime(clock); return ((await phoneAppState(admin, { ...who, live: false }, REV, clock, true)).body as State).jobs; }; // quiet memory left as it is
    expect(await call(1)).toEqual([]); await call(5);
    const [again] = await call(5); expect(again).toMatchObject({ kind: "metaCheck", clipJob: job.id });
    // The first answer comes late after all: it counts, and the waiting question is the second one.
    await say(job.id, { status: "CHECKED", answer: SAME }); await askAgain(SAME, job.id);
    expect((await state()).jobs).toMatchObject([{ kind: "post", clip_id: job.id }]);
  });
  it("SAME, then another answer about the same file: not passed, a new clip", async () => {
    await start(); const [job] = (await state()).jobs;
    await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "DONE", kept: "phone", sha256: sha, bytes: 5, seconds: 10, width: 720, height: 1280 });
    await say(job.id, { status: "CHECKED", answer: SAME }); expect(await askAgain(DIFFERENT, job.id)).toMatchObject({ pass: false });
    const [next] = (await state()).jobs; expect(next.kind).toBe("metaClip"); expect(next.id).not.toBe(job.id); expect(picked).toBe(1); expect((await plan()).items[0]).toMatchObject({ clips: 2, posts: [] });
  });
  it("a practice plan stays practice when the switch is turned on later", async () => {
    await start(); await make(SAME); await setPhoneAppLive(admin, owner, serial, true);
    expect((await state()).jobs).toMatchObject([{ kind: "post", live: false }]); expect(rows).toEqual([]);
  });
  it("live: posts once from the kept clip; the computer never sees it; the switch stops it at the last question", async () => {
    await setPhoneAppLive(admin, owner, serial, true); await start();
    const clip = await make(SAME), { jobs } = await state();
    expect(jobs).toMatchObject([{ id: planPostId(clip.id, "tiktok", "rosie", 1), live: true, platform: "tiktok", account: "rosie", product: { checkPassed: true, phoneClip: { jobId: clip.id } } }]);
    expect((await workerPhoneState(admin, owner, REV))!.jobs).toEqual([]);
    expect(await say(jobs[0].id, { status: "RUNNING" })).toEqual({ ok: true }); expect((await state()).jobs).toEqual([]);
    expect(await say(jobs[0].id, {}, "phone-hold")).toEqual({ hold: false });
    await setPhoneAppLive(admin, owner, serial, false);
    expect(await say(jobs[0].id, {}, "phone-hold")).toMatchObject({ hold: true });
    expect((await phoneAppCall(admin, { ...who, live: true }, "phone-clip", { jobId: jobs[0].id })).status).toBe(403);
    await setPhoneAppLive(admin, owner, serial, true);
    await say(jobs[0].id, { status: "POSTED" });
    expect((await plan()).finishedAt).toBeTruthy(); expect((await state()).jobs).toEqual([]); expect(rows).toHaveLength(1);
  });
  it("live: a post that may be out is never sent again; one stopped before the button goes once more", async () => {
    await setPhoneAppLive(admin, owner, serial, true); await start(); await make(SAME);
    let [job] = (await state()).jobs; await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "FAILED", note: "หาปุ่มคลังภาพไม่เจอ" });
    [job] = (await state()).jobs; expect(rows).toHaveLength(2);
    await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "FAILED", note: "เกิดข้อผิดพลาดหลังกดโพสต์" });
    expect((await plan()).items[0].posts[0].status).toBe("UNSURE"); expect((await state()).jobs).toEqual([]); expect(rows).toHaveLength(2);
  });
  it("live: a started post without a report is closed, not repeated", async () => {
    await setPhoneAppLive(admin, owner, serial, true); await start(); await make(SAME);
    const [job] = (await state()).jobs; await say(job.id, { status: "RUNNING" });
    later(41); expect((await state()).jobs).toEqual([]);
    expect(rows).toMatchObject([{ status: "FAILED" }]); expect((await plan()).items[0].posts[0].status).toBe("UNSURE");
  });
  it("stopping takes back what waits and holds what runs, for good", async () => {
    await setPhoneAppLive(admin, owner, serial, true); await start(); await make(SAME);
    const [job] = (await state()).jobs; await say(job.id, { status: "RUNNING" });
    await stopAppPlan(admin, owner, serial);
    const held = await say(job.id, {}, "phone-hold"); expect(held).toMatchObject({ hold: true });
    await say(job.id, { status: "FAILED", note: `ระงับก่อนกดโพสต์: ${held.why}` });
    expect(rows).toMatchObject([{ status: "FAILED" }]); expect((await state()).jobs).toEqual([]);
    await start(); await tick(); await stopAppPlan(admin, owner, serial); expect((await state()).jobs).toEqual([]);
  });
  it("a refused product gives the place another one", async () => {
    await start(); await make(SAME);
    const [job] = (await state()).jobs; await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "FAILED", note: "TikTok ไม่ให้ปักสินค้านี้" });
    expect((await state()).jobs).toMatchObject([{ kind: "metaClip" }]); expect(picked).toBe(2);
  });
  const MISSING = "สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป ไม่โพสต์ (ต้องการ 'Lamp' แต่เจอ 'JSNB'; สินค้านี้อาจไม่มีในโชว์เคสของบัญชีนี้)";
  const end = async (body: object) => { const [job] = (await state()).jobs; await say(job.id, { status: "RUNNING" }); await say(job.id, body); return job; };
  const OK = { status: "DRY_RUN_OK" }, two = { accounts: [{ id: "a", name: "rosie" }, { id: "b", name: "luna" }] };
  it("not in the account's showcase, twice: another product for the account, and the good clip still goes to the other apps", async () => {
    await start({ socials: ["shopee:shop"] }); const first = await make(SAME);
    for (let i = 0; i < 2; i++) expect(await end({ status: "FAILED", note: MISSING })).toMatchObject({ platform: "tiktok", clip_id: first.id });
    const second = await make(SAME); expect(picked).toBe(2); expect(second.id).not.toBe(first.id);
    expect(await end(OK)).toMatchObject({ platform: "tiktok", account: "rosie", clip_id: second.id });
    expect([(await end(OK)).clip_id, (await end(OK)).clip_id].sort()).toEqual([first.id, second.id].sort()); expect((await plan()).finishedAt).toBeTruthy(); expect(rows).toEqual([]);
  });
  it("three products at most for one account", async () => {
    await start(); for (let n = 0; n < 3; n++) { await make(SAME); await end({ status: "FAILED", note: MISSING }); await end({ status: "FAILED", note: MISSING }); }
    expect(picked).toBe(3); expect((await state()).jobs).toEqual([]); expect((await plan()).items).toHaveLength(3); expect((await plan()).finishedAt).toBeTruthy();
  });
  it("another stop before the button orders no other product", async () => {
    await start(); await make(SAME); await end({ status: "FAILED", note: "หาปุ่มสร้าง (+) ไม่เจอ" }); await end({ status: "FAILED", note: "หาปุ่มสร้าง (+) ไม่เจอ" });
    expect(picked).toBe(1); expect((await plan()).finishedAt).toBeTruthy();
  });
  it("every account's TikTok first, then the other apps, and no app twice within its hours", async () => {
    await start({ ...two, socials: ["shopee:shop", "facebook:page"] }); const done: string[] = [];
    for (let i = 0; i < 2; i++) { await make(SAME); const j = await end(OK); done.push(`${j.platform}:${j.account}`); }
    for (let j; (j = (await state()).jobs[0]);) { done.push(j.platform!); await end(OK); }
    expect(done.slice(0, 2)).toEqual(["tiktok:rosie", "tiktok:luna"]); expect(done.slice(2).sort()).toEqual(["facebook", "shopee", "shopee"]); expect((await plan()).finishedAt).toBeTruthy();
  });
  it("an account whose clip does not come holds the other apps up for 90 minutes at most", async () => {
    await start({ ...two, socials: ["shopee:shop"] }); await make(SAME); await end(OK);
    expect((await state()).jobs).toMatchObject([{ kind: "metaClip" }]); later(80); expect((await state()).jobs[0]?.kind).not.toBe("post");
    later(11); expect((await state()).jobs).toMatchObject([{ kind: "post", platform: "shopee" }]);
  });
  it("the next round's clip is made ahead and posted at its time", async () => {
    await start({ rounds: 2, gapHours: 2 }); await make(SAME);
    const [job] = (await state()).jobs; await say(job.id, { status: "RUNNING" }); await say(job.id, { status: "DRY_RUN_OK" });
    expect((await state()).jobs).toEqual([]);
    later(76); await make(SAME); expect((await state()).jobs).toEqual([]);
    later(45); expect((await state()).jobs).toMatchObject([{ kind: "post" }]);
  });
  it("a product held lately for a reason is left out, one held as our own double is not", async () => {
    const clip = (external_id: string, rotation: object, created_at = "2026-12-30T00:00:00Z") => ({ owner_id: owner, external_id, created_at, script: { rotation } });
    const db = fakeDb({ product_link_clips: [clip("shape", { error: "ระงับไว้: รูปทรงไม่ตรง" }), clip("why", { hold: true, holdWhy: "คนละรุ่น", error: "ยกเลิก" }), clip("double", { error: "ระงับไว้: สินค้าซ้ำกับคลิปอื่นในรอบนี้ (1)" }), clip("fine", {}), clip("old", { error: "ระงับไว้: x" }, "2026-12-01T00:00:00Z")] });
    expect([...await heldLately(db, owner, new Date(clock))].sort()).toEqual(["shape", "why"]);
  });
  it("a second start while one runs is refused", async () => { await start(); await expect(start()).rejects.toThrow("PLAN_RUNNING"); });
});
