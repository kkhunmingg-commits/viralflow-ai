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
const jobs = [{ id: "00000000-0000-4000-8000-0000000000a1", platform: "tiktok", account: "mine" }, { id: "00000000-0000-4000-8000-0000000000a2", platform: "tiktok", account: "other" }];
vi.mock("./service", () => ({
  workerPhoneState: async () => ({ devices: [], jobs: jobs.map(job => ({ ...job, localPath: "D:\\x.mp4" })) }),
  updatePhoneJob: async (...a: unknown[]) => { calls.push(a); return { ok: true }; },
  phoneJobClipUrl: async () => ({ url: "https://clip" }), phoneJobHeld: async () => ({ hold: false }), savePhoneDump: async () => {},
  syncPhoneDevices: async (...a: unknown[]) => { calls.push(a); return a[2]; },
}));
import { fakeDb } from "@/test/fake-db";
import { authorizePhone, makePairCode, pairPhone, pairedPhones, unpairPhone } from "./phone-auth";
import { queuePractice, queuePracticeClip } from "./phone-practice";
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
    expect((await phoneAppState(admin, phone, 188)).body).toMatchObject({ jobs: [{ id: jobs[0].id, localPath: null }] });
    expect((await phoneAppCall(admin, phone, "phone-job", { jobId: jobs[0].id, status: "RUNNING" })).body).toEqual({ ok: true });
    for (const action of ["phone-job", "phone-clip", "phone-hold"]) expect((await phoneAppCall(admin, phone, action, { jobId: jobs[1].id, status: "RUNNING" })).status).toBe(403);
    expect((await phoneAppCall(admin, phone, "phone-devices", { devices: [{ serial: "USB123", connected: true }] })).status).toBe(403);
    for (const action of ["claim", "accounts", "phone-status", "worker-files"]) expect((await phoneAppCall(admin, phone, action, {})).status).toBe(403);
    expect(calls).toHaveLength(1);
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
    for (const action of ["phone-job", "phone-clip", "phone-hold"]) expect((await phoneAppCall(admin, phone, action, { jobId: jobs[0].id, status: "RUNNING" })).status).toBe(403);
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
  it("a practice clip job: photo and prompt out, clip and sheet in by signed links, never downloaded", async () => {
    const final = "00000000-0000-4000-8000-0000000000f1", phone = { owner, serial: "app-clipmaker1234", live: false }, removed: string[][] = [];
    const photo = "https://p16-oec-sg.ibyteimg.com/a.jpeg";
    let size = 0;
    const db = fakeDb({ phone_devices: [{ id: "d", owner_id: owner, serial: phone.serial, accounts: {}, connected: true, last_seen_at: new Date().toISOString() }],
      product_link_clips: [{ id: "job1", owner_id: owner, final_clip_id: final, external_id: "p1" }], tiktok_shop_products: [{ owner_id: owner, product_id: "p1", image_url: photo }],
      flow_clips: [{ id: "t", owner_id: owner, batch_id: "job1", kind: "PRODUCT_SHOT", prompt: "make it" }] });
    const admin = Object.assign(db, { rpc: async () => ({ data: 1000 }), storage: { from: () => ({
      createSignedUploadUrl: async (p: string) => ({ data: { signedUrl: `put:${p}` } }),
      info: async () => ({ data: { size } }), remove: async (p: string[]) => { removed.push(p); return {}; } }) } }) as unknown as typeof db;
    await pairPhone(none, { code: await makePairCode(none, owner), serial: phone.serial });
    const job = await queuePracticeClip(admin, phone, { clipId: final }), base = `owner/${owner}/phone-clips/${job.id}`;
    const send = async (action: string, body: object) => phoneAppCall(admin, phone, action, { jobId: job.id, ...body });
    expect((await phoneAppState(admin, phone, 188)).body).toMatchObject({ jobs: [{ id: job.id, kind: "metaClip", live: false, prompt: "make it", photoUrl: photo }] });
    expect((await send("phone-clip-upload", { bytes: 4_000_000 })).status).toBe(403); // not claimed yet
    expect((await send("phone-job", { status: "RUNNING" })).body).toEqual({ ok: true });
    expect((await send("phone-clip-upload", { bytes: 4_000_000 })).body).toEqual({ uploadUrl: `put:${base}.mp4`, sheetUrl: `put:${base}.jpg`, path: `${base}.mp4` });
    await expect(send("phone-clip-upload", { bytes: 90_000_000 })).rejects.toThrow();
    const done = { status: "DONE", seconds: 10, width: 720, height: 1280 };
    expect((await send("phone-job", done)).body).toEqual({ ok: false, error: "clip_not_uploaded" });
    size = 4_000_000;
    expect((await send("phone-job", done)).body).toEqual({ ok: true });
    expect((await send("phone-job", done)).body).toEqual({ ok: true });
    expect((await send("phone-job", { status: "QUEUED" })).status).toBe(403);
    expect((await phoneAppCall(admin, { ...phone, live: true }, "phone-clip-upload", { jobId: job.id, bytes: 20_000 })).status).toBe(403);
    await queuePracticeClip(admin, phone, { clipId: final });
    expect(removed).toEqual([[`${base}.mp4`, `${base}.jpg`]]);
  });
});
