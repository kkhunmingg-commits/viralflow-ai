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
import { onUnpluggedPhone, TIKTOK_SAFE_REV } from "./contracts";
import { makePairCode, pairPhone } from "./phone-auth";
import { phoneAppCall, phoneAppState } from "./phone-app";
import { phoneMemory } from "./phone-memory";
import { queuePractice } from "./phone-practice";
import { appHasPhone, samePhone } from "./phone-shared";
import { updatePhoneJob, workerPhoneState } from "./service";

const owner = "00000000-0000-4000-8000-000000000001", serial = "app-shared123456", clip = "00000000-0000-4000-8000-000000000071", job = "00000000-0000-4000-8000-000000000011";
const phone = { owner, serial, live: false };
let rows: Row[], devices: Row[], admin: ReturnType<typeof fakeDb>;
beforeEach(async () => {
  files.clear(); broken = false; for (const map of Object.values(phoneMemory)) map.clear();
  const at = new Date().toISOString();
  const device = (id: string, name: string, model: string, accounts: object): Row => ({ id, owner_id: owner, serial: name, model, accounts, connected: true, last_seen_at: at, updated_at: at });
  rows = [{ id: job, owner_id: owner, clip_id: clip, platform: "facebook", account: "shop", caption: "x", live: true, status: "QUEUED", taken_by: null, product: null, note: null, created_at: at, updated_at: at }];
  devices = [device("d1", serial, "CPH1969", {}), device("d2", "USB1", "CPH1969", { facebook: ["shop"] })];
  admin = fakeDb({ phone_devices: devices, phone_post_jobs: rows, product_link_clips: [], flow_clips: [{ id: clip, owner_id: owner, caption: "x", hashtags: [], status: "READY", storage_path: "p" }] });
  await pairPhone(admin, { code: await makePairCode(admin, owner), serial, model: "CPH1969" });
});
const pc = async () => (await workerPhoneState(admin, owner, TIKTOK_SAFE_REV))!.jobs.map(j => j.id);
const app = async () => ((await phoneAppState(admin, phone, TIKTOK_SAFE_REV)).body as { jobs: { id: string }[] }).jobs.map(j => j.id);

describe("30 Dec (Lucky): the computer and the phone app side by side on one phone", () => {
  it("an app that is there but does nothing changes nothing for the computer", async () => {
    expect(await pc()).toEqual([job]); expect(await appHasPhone(admin, owner, job)).toBe(false);
  });
  it("a practice job that runs makes the computer wait, also with an older list, and lets go afterwards", async () => {
    const mine = await queuePractice(admin, phone, { clipId: clip, account: "shop" });
    expect(await pc()).toEqual([job]); // waiting only
    await phoneAppCall(admin, phone, "phone-job", { jobId: mine.id, status: "RUNNING" });
    expect(await pc()).toEqual([]); expect(await appHasPhone(admin, owner, job)).toBe(true); expect(rows[0].status).toBe("QUEUED");
    const path = [...files.keys()].find(p => p.includes("phone-practice"))!, kept = files.get(path)!;
    files.set(path, kept.replace(/"updated_at":"[^"]+"/g, `"updated_at":"${new Date(Date.now() - 26 * 60_000).toISOString()}"`));
    expect(await pc()).toEqual([job]); // silent for too long
    files.set(path, kept);
    await phoneAppCall(admin, phone, "phone-job", { jobId: mine.id, status: "DRY_RUN_OK" });
    expect(await pc()).toEqual([job]); expect(await appHasPhone(admin, owner, job)).toBe(false);
  });
  it("another model on the cable goes on; a file that can't be read never stops the computer", async () => {
    const mine = await queuePractice(admin, phone, { clipId: clip, account: "shop" });
    await phoneAppCall(admin, phone, "phone-job", { jobId: mine.id, status: "RUNNING" });
    devices[1].model = "SM-A145F"; expect(await pc()).toEqual([job]);
    devices[1].model = "CPH1969"; broken = true; expect(await pc()).toEqual([job]);
    expect(samePhone({ serial: "a", model: "OPPO CPH1969", accounts: {} }, { serial: "b", model: null, accounts: {} })).toBe(true);
  });
  it("the app's practice waits while the computer posts there, and comes right after", async () => {
    const mine = await queuePractice(admin, phone, { clipId: clip, account: "shop" });
    await updatePhoneJob(admin, owner, { jobId: job, status: "RUNNING" });
    expect(await app()).toEqual([]);
    await updatePhoneJob(admin, owner, { jobId: job, status: "POSTED" });
    expect(await app()).toEqual([mine.id]);
  });
  it("a practice-only app is no other phone that could post", () => {
    const cable = { accounts: { facebook: ["shop"] }, connected: false } as Parameters<typeof onUnpluggedPhone>[1][number];
    expect(onUnpluggedPhone({ platform: "facebook", account: "shop" }, [cable, { accounts: {}, connected: true } as typeof cable])).toBe(false);
    expect(onUnpluggedPhone({ platform: "facebook", account: "shop" }, [cable, { ...cable, accounts: { facebook: ["b"] }, connected: true } as typeof cable])).toBe(true);
  });
});
