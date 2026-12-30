import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => files.has(path) ? JSON.parse(files.get(path)!) : null,
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async (_: unknown, path: string, value: unknown) => { if (files.has(path)) return false; files.set(path, JSON.stringify(value)); return true; },
  clipSignedUrl: async () => "https://clip",
  removeStateFile: async (_: unknown, path: string) => { files.delete(path); },
}));
const calls: unknown[][] = [];
const jobs = [{ id: "00000000-0000-4000-8000-0000000000a1", platform: "tiktok", account: "mine", live: true, status: "QUEUED" }, { id: "00000000-0000-4000-8000-0000000000a2", platform: "tiktok", account: "other", live: true, status: "QUEUED" }];
vi.mock("./service", () => ({
  workerPhoneState: async () => ({ devices: [], jobs: jobs.map(job => ({ ...job, localPath: "D:\\x.mp4" })) }),
  updatePhoneJob: async (...a: unknown[]) => { calls.push(a); return { ok: true }; },
  phoneJobClipUrl: async () => ({ url: "https://clip" }), phoneJobHeld: async () => ({ hold: false }), savePhoneDump: async () => {},
  syncPhoneDevices: async (...a: unknown[]) => { calls.push(a); return a[2]; },
}));
import { fakeDb } from "@/test/fake-db";
import { authorizePhone, makePairCode, pairPhone, pairedPhones, unpairPhone } from "./phone-auth";
import { checkQuestion } from "@/features/affiliate/meta-check";
import { joinedChecks, queuePractice, queuePracticeClip } from "./phone-practice";
import { phoneAppCall, phoneAppState } from "./phone-app";

const owner = "00000000-0000-4000-8000-000000000001", serial = "app-abcdef123456", none = {} as never;
const ask = (token: string) => new Request("https://x/", { headers: { authorization: `Bearer ${token}` } });
beforeEach(() => { files.clear(); calls.length = 0; });

describe("30 Dec: a phone with the app signs in with its own token", () => {
  it("a code works once, for ten minutes, however it is typed", async () => {
    const code = await makePairCode(none, owner);
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
    expect(await pairPhone(none, { code, serial }, Date.now() + 11 * 60_000)).toBeNull();
    const both = await Promise.all([pairPhone(none, { code: `${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase(), serial }), pairPhone(none, { code, serial: "app-zzzzzz999999" })]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await pairPhone(none, { code, serial })).toBeNull();
    expect(await pairPhone(none, { code: "../../x", serial })).toBeNull();
  });
  it("each phone has its own token: pairing or removing one leaves the others alone", async () => {
    const pair = async (s: string) => (await pairPhone(none, { code: await makePairCode(none, owner), serial: s }))!.token;
    const a = await pair(serial), b = await pair("app-zzzzzz999999");
    expect(await authorizePhone(ask(a), () => none)).toEqual({ owner, serial, live: false });
    const a2 = await pair(serial);
    expect(await authorizePhone(ask(a), () => none)).toBeNull();
    await unpairPhone(none, owner, serial);
    expect(await authorizePhone(ask(a2), () => none)).toBeNull();
    expect((await authorizePhone(ask(b), () => none))?.serial).toBe("app-zzzzzz999999");
    expect(Object.keys(await pairedPhones(none, owner))).toEqual(["app-zzzzzz999999"]);
    expect([...files.values()].join()).not.toContain(b);
    expect(await authorizePhone(ask("vfw_computer"), () => none)).toBeUndefined();
    expect(await authorizePhone(ask("vfp_short"), () => none)).toBeNull();
  });
  it("sees and touches only its own accounts' jobs, and reports only itself", async () => {
    const admin = fakeDb({ phone_devices: [{ id: "d", owner_id: owner, serial, accounts: { tiktok: ["mine"] }, connected: true, last_seen_at: new Date().toISOString() }], phone_post_jobs: jobs.map(job => ({ ...job, owner_id: owner })) });
    const phone = { owner, serial, live: true };
    // Real posts have their own tests (phone-live.test.ts): here no clip has a product check that counts.
    expect((await phoneAppState(admin, phone, 188)).body).toMatchObject({ phoneLive: true, jobs: [] });
    for (const job of jobs) expect((await phoneAppCall(admin, phone, "phone-job", { jobId: job.id, status: "RUNNING" })).body).toEqual({ ok: false });
    for (const job of jobs) expect((await phoneAppCall(admin, phone, "phone-clip", { jobId: job.id })).status).toBe(403);
    expect((await phoneAppCall(admin, phone, "phone-devices", { devices: [{ serial: "USB123", connected: true }] })).status).toBe(403);
    for (const action of ["claim", "accounts", "phone-status", "worker-files"]) expect((await phoneAppCall(admin, phone, action, {})).status).toBe(403);
    expect(calls).toHaveLength(0);
  });
  it("is practice only by default: its own practice job, never the real queue, and always held before the post button", async () => {
    const clipId = "00000000-0000-4000-8000-0000000000c1", serial2 = "app-practice12345";
    const real = [{ ...jobs[0], owner_id: owner }];
    const admin = fakeDb({ phone_devices: [{ id: "d", owner_id: owner, serial: serial2, accounts: { tiktok: ["mine"] }, connected: true, last_seen_at: new Date().toISOString() }], phone_post_jobs: real,
      flow_clips: [{ id: clipId, owner_id: owner, status: "READY", storage_path: "x.mp4", caption: "c" }], product_link_clips: [] });
    const { token } = (await pairPhone(none, { code: await makePairCode(none, owner), serial: serial2 }))!;
    const phone = (await authorizePhone(ask(token), () => none))!;
    expect(phone.live).toBe(false);
    // The real job is of an account this phone has, and still does not reach it.
    expect((await phoneAppState(admin, phone, 188, 1)).body).toMatchObject({ practiceOnly: true, jobs: [] });
    expect((await phoneAppCall(admin, phone, "phone-job", { jobId: jobs[0].id, status: "RUNNING" })).body).toEqual({ ok: false });
    expect((await phoneAppCall(admin, phone, "phone-job", { jobId: jobs[0].id, status: "POSTED" })).status).toBe(403);
    expect((await phoneAppCall(admin, phone, "phone-clip", { jobId: jobs[0].id })).status).toBe(403);
    expect((await phoneAppCall(admin, phone, "phone-hold", { jobId: jobs[0].id })).body).toMatchObject({ hold: true });
    const job = await queuePractice(admin, phone, { clipId, account: "tester" });
    expect(real).toHaveLength(1);
    expect((await phoneAppState(admin, phone, 188)).body).toMatchObject({ jobs: [{ id: job.id, live: false, account: "tester", platform: "tiktok" }] });
    expect((await phoneAppCall(admin, phone, "phone-hold", { jobId: job.id })).body).toMatchObject({ hold: true });
    expect((await phoneAppCall(admin, phone, "phone-clip", { jobId: job.id })).body).toEqual({ url: "https://clip" });
    expect((await phoneAppCall(admin, phone, "phone-job", { jobId: job.id, status: "DRY_RUN_OK" })).body).toEqual({ ok: true });
    expect((await phoneAppState(admin, phone, 188, Date.now() + 61_000)).body).toMatchObject({ jobs: [] });
    await phoneAppCall(admin, phone, "phone-devices", { devices: [{ serial: serial2, connected: true, accounts: { tiktok: ["mine"] }, foundAccounts: { tiktok: ["mine"] } }] });
    expect(calls.at(-1)?.[2]).toEqual([{ serial: serial2, connected: true }]);
    await expect(queuePractice(admin, { owner, serial: "app-notpaired999" }, { clipId, account: "a" })).rejects.toThrow("PHONE_NOT_PAIRED");
  });
  it("a practice clip job: the clip stays on the phone, only text comes back, judged by the one central rule", async () => {
    const final = "00000000-0000-4000-8000-0000000000f1", phone = { owner, serial: "app-clipmaker1234", live: false }, photo = "https://p16-oec-sg.ibyteimg.com/a.jpeg";
    // No storage on this database: any file read or upload would throw.
    const admin = fakeDb({ phone_devices: [{ id: "d", owner_id: owner, serial: phone.serial, accounts: {}, connected: true, last_seen_at: new Date().toISOString() }],
      product_link_clips: [{ id: "job1", owner_id: owner, final_clip_id: final, external_id: "p1", title: "Fan 2 pcs" }], tiktok_shop_products: [{ owner_id: owner, product_id: "p1", image_url: photo }],
      flow_clips: [{ id: "t", owner_id: owner, batch_id: "job1", kind: "PRODUCT_SHOT", prompt: "make it" }] });
    await pairPhone(none, { code: await makePairCode(none, owner), serial: phone.serial });
    const start = async () => { const job = await queuePracticeClip(admin, phone, { clipId: final }); return (body: object, action = "phone-job") => phoneAppCall(admin, phone, action, { jobId: job.id, ...body }); };
    const done = { status: "DONE", kept: "phone", seconds: 10, width: 720, height: 1280 };
    let send = await start();
    expect((await phoneAppState(admin, phone, 188)).body).toMatchObject({ jobs: [{ kind: "metaClip", live: false, prompt: "make it", photoUrl: photo, question: checkQuestion("Fan 2 pcs", "joined") }] });
    expect((await send({ status: "RUNNING" })).body).toEqual({ ok: true });
    expect((await send({ status: "CHECKED", answer: "RESULT- SAME" })).status).toBe(403); // no clip yet
    for (const action of ["phone-clip", "phone-clip-upload"]) expect((await send({}, action)).status).toBe(403);
    expect((await send({}, "phone-hold")).body).toMatchObject({ hold: true });
    expect((await send(done)).body).toEqual({ ok: true });
    expect((await send(done)).body).toEqual({ ok: true });
    expect((await send({ status: "QUEUED" })).status).toBe(403);
    expect((await send({ status: "CHECKED", answer: "Set of 2 pieces: NOT SHOWN\nRESULT- SAME" })).body).toMatchObject({ ok: true, word: "UNSURE", pass: false, trial: true });
    // 30 Dec (d441e506): the answer carries its reason, for the app's log
    expect(((await send({ status: "CHECKED", answer: "RESULT- SAME" })).body as { why?: string }).why).toMatch(/^Meta AI: UNSURE · Set of 2 pieces: NOT SHOWN/);
    expect((await send({ status: "CHECKED", answer: "RESULT- SAME" })).body).toMatchObject({ ok: true, word: "UNSURE", pass: false, trial: true }); // the first answer stands
    send = await start();
    await send({ status: "RUNNING" }); await send(done);
    expect((await send({ status: "CHECKED", answer: "Brand: YES\nRESULT- SAME" })).body).toMatchObject({ ok: true, word: "SAME", pass: false, trial: true });
    expect((await joinedChecks(admin, phone)).map(c => [c.word, c.title])).toEqual([["SAME", "Fan 2 pcs"], ["UNSURE", "Fan 2 pcs"]]);
    // 30 Dec (d441e506): a kept clip asked again with the new question: the new answer replaces this clip's old one
    expect((await send({ status: "CHECKED", again: true, answer: "Shape: NO, frames 2-3\nRESULT- DIFFERENT\nREASON- the body is round, frames 2-3" })).body)
      .toMatchObject({ ok: true, word: "DIFFERENT", why: "Meta AI: DIFFERENT · the body is round, frames 2-3" });
    expect((await joinedChecks(admin, phone)).map(c => [c.word, c.title])).toEqual([["DIFFERENT", "Fan 2 pcs"], ["UNSURE", "Fan 2 pcs"]]);
  });
});
