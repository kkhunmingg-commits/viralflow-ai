import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
let reads = 0;
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => { reads++; return files.has(path) ? JSON.parse(files.get(path)!) : null; },
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  claimStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); return true; },
  clipSignedUrl: async () => "https://clip", removeStateFile: async (_: unknown, path: string) => { files.delete(path); },
}));
vi.mock("./service", () => ({ workerPhoneState: async () => ({ jobs: [] }), updatePhoneJob: async () => ({}), phoneJobClipUrl: async () => ({}), phoneJobHeld: async () => ({}), savePhoneDump: async () => {}, syncPhoneDevices: async () => [] }));
import { fakeDb } from "@/test/fake-db";
import { authorizePhone, makePairCode, pairPhone, unpairPhone } from "./phone-auth";
import { phoneAppState } from "./phone-app";
import { changesOf, forgetPhone, phoneChanged, phoneKey, phoneMemory, quietKeepMs } from "./phone-memory";
import { queuePractice } from "./phone-practice";

const owner = "00000000-0000-4000-8000-000000000001", serial = "app-memory123456", clipId = "00000000-0000-4000-8000-0000000000c1", none = {} as never, MIN = 60_000;
const ask = (token: string) => new Request("https://x/", { headers: { authorization: `Bearer ${token}` } });
beforeEach(() => { files.clear(); reads = 0; for (const map of Object.values(phoneMemory)) map.clear(); vi.stubEnv("VF_POSTING_ONLY", "1"); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("30 Dec: the PC answers an empty phone check from memory", () => {
  it("a day of checks every 5 minutes costs few database calls, and a queued job is still seen at once", async () => {
    const now = Date.now(), db = fakeDb({ phone_devices: [{ id: "d", owner_id: owner, serial, accounts: {}, connected: true, last_seen_at: new Date(now).toISOString() }],
      flow_clips: [{ id: clipId, owner_id: owner, status: "READY", storage_path: "x.mp4", caption: "c" }], product_link_clips: [] });
    const { token } = (await pairPhone(none, { code: await makePairCode(none, owner), serial }))!;
    const from = vi.spyOn(db as unknown as { from: (t: string) => unknown }, "from");
    reads = 0;
    let checks = 0;
    for (let t = now; t < now + 18 * 60 * MIN; t += 5 * MIN, checks++) {
      const phone = (await authorizePhone(ask(token), () => none, t))!;
      expect((await phoneAppState(db, phone, 0, t)).body).toMatchObject({ jobs: [] });
    }
    expect(checks).toBe(216);
    expect(reads + from.mock.calls.length).toBeLessThan(120);
    const phone = { owner, serial, live: false }, later = now + 18 * 60 * MIN;
    const job = await queuePractice(db, phone, { clipId, account: "a" }, new Date(later));
    expect((await phoneAppState(db, phone, 0, later + 1000)).body).toMatchObject({ jobs: [{ id: job.id }] });
  });
  it("a phone taken off loses its sign-in at once, though its token was remembered", async () => {
    const { token } = (await pairPhone(none, { code: await makePairCode(none, owner), serial }))!;
    expect(await authorizePhone(ask(token), () => none)).toMatchObject({ serial });
    await unpairPhone(none, owner, serial);
    expect(await authorizePhone(ask(token), () => none)).toBeNull();
  });
  it("an answer read before a change is not remembered", async () => {
    const db = fakeDb({ phone_devices: [{ id: "d", owner_id: owner, serial, accounts: {}, connected: true, last_seen_at: new Date().toISOString() }] });
    const asked = phoneAppState(db, { owner, serial, live: false }, 0);
    forgetPhone(owner, serial);
    await asked;
    expect(phoneMemory.quiet.has(phoneKey(owner, serial))).toBe(false);
    expect(changesOf(phoneKey(owner, serial))).toBeGreaterThan(0);
  });
  it("each copy on the PC tells the other; no other server does, and elsewhere or for real posts the memory stays short", async () => {
    vi.stubEnv("FLOW_WORKER_TOKEN", "t".repeat(40));
    const sent = vi.fn(async () => new Response("{}"));
    await phoneChanged(owner, serial, sent as never);
    expect(sent).toHaveBeenCalledWith("http://127.0.0.1:3998/api/flow-worker/phone-changed", expect.objectContaining({ body: JSON.stringify({ owner, serial }) }));
    await phoneChanged(owner, serial, (() => new Promise(() => {})) as never); // the website does not answer: not waited for
    vi.stubEnv("VF_POSTING_ONLY", undefined); sent.mockClear();
    await phoneChanged(owner, serial, sent as never);
    expect(sent).not.toHaveBeenCalled();
    vi.stubEnv("VF_POSTING_ONLY", "0");
    await phoneChanged(owner, serial, sent as never);
    expect(sent).toHaveBeenCalledWith("http://127.0.0.1:3999/api/flow-worker/phone-changed", expect.objectContaining({ body: JSON.stringify({ owner, serial }) }));
    expect(quietKeepMs(true)).toBe(MIN);
    vi.stubEnv("VF_POSTING_ONLY", undefined);
    expect(quietKeepMs(false)).toBe(MIN);
  });
});
