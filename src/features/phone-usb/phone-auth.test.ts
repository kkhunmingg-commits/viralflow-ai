import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => files.has(path) ? JSON.parse(files.get(path)!) : null,
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async (_: unknown, path: string, value: unknown) => { if (files.has(path)) return false; files.set(path, JSON.stringify(value)); return true; },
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
    expect(await authorizePhone(ask(a), () => none)).toEqual({ owner, serial });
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
    const phone = { owner, serial };
    expect((await phoneAppState(admin, phone, 188)).body).toMatchObject({ jobs: [{ id: jobs[0].id, localPath: null }] });
    expect((await phoneAppCall(admin, phone, "phone-job", { jobId: jobs[0].id, status: "RUNNING" })).body).toEqual({ ok: true });
    for (const action of ["phone-job", "phone-clip", "phone-hold"]) expect((await phoneAppCall(admin, phone, action, { jobId: jobs[1].id, status: "RUNNING" })).status).toBe(403);
    expect((await phoneAppCall(admin, phone, "phone-devices", { devices: [{ serial: "USB123", connected: true }] })).status).toBe(403);
    for (const action of ["claim", "accounts", "phone-status", "worker-files"]) expect((await phoneAppCall(admin, phone, action, {})).status).toBe(403);
    expect(calls).toHaveLength(1);
  });
});
