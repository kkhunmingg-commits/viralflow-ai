import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>(), slow = () => new Promise(done => setTimeout(done, 5));
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => { await slow(); return files.has(path) ? JSON.parse(files.get(path)!) : null; },
  saveStateFile: async (_: unknown, path: string, value: unknown) => { await slow(); files.set(path, JSON.stringify(value)); },
  clipSignedUrl: async () => "https://clip",
}));
vi.mock("./phone-auth", () => ({ pairedPhones: async () => ({ "app-practice12345": {} }) }));
import { fakeDb } from "@/test/fake-db";
import { oneAtATime, useLockDir as setLockDir } from "@/lib/pc-lock";
import { practiceCall, practiceJobs, practiceList, practiceState, queuePractice, queuePracticeCheck, queuePracticeClip, removePractice } from "./phone-practice";

const owner = "00000000-0000-4000-8000-000000000001", phone = { owner, serial: "app-practice12345" }, file = `owner/${owner}/phone-practice/${phone.serial}.json`;
const clip = (n: number) => `00000000-0000-4000-8000-0000000000c${n}`, photo = "https://p16-oec-sg.ibyteimg.com/a.jpeg";
const real: Record<string, unknown>[] = [];
const admin = fakeDb({ phone_post_jobs: real, tiktok_shop_products: [1, 2, 3, 4].map(n => ({ owner_id: owner, product_id: `p${n}`, image_url: photo })),
  flow_clips: [1, 2, 3, 4].flatMap(n => [{ id: clip(n), owner_id: owner, status: "READY", storage_path: "x.mp4", caption: `c${n}` }, { id: `t${n}`, owner_id: owner, batch_id: `m${n}`, kind: "PRODUCT_SHOT", prompt: `make ${n}` }]),
  product_link_clips: [1, 2, 3, 4].map(n => ({ id: `m${n}`, owner_id: owner, final_clip_id: clip(n), platform: "TIKTOK", external_id: `p${n}`, product_url: null, title: `Product ${n}` })) });
let dir = "";
beforeEach(() => { files.clear(); dir = mkdtempSync(join(tmpdir(), "vf-lock-")); setLockDir(dir); });
afterEach(() => setLockDir(undefined));
const next = async () => (await practiceState(admin, phone))[0]?.id;
const done = { status: "DONE", kept: "phone", seconds: 10, width: 720, height: 1280 };

describe("30 Dec: up to three practice jobs of a phone wait in line", () => {
  it("clip and post jobs go out in order, once each, each with its own result, and never into the real queue", async () => {
    const a = await queuePracticeClip(admin, phone, { clipId: clip(1) }), b = await queuePractice(admin, phone, { clipId: clip(1), account: "me", platform: "youtube" }), c = await queuePracticeClip(admin, phone, { clipId: clip(2) });
    await expect(queuePractice(admin, phone, { clipId: clip(2), account: "me" })).rejects.toThrow("PRACTICE_FULL");
    const say = (id: string, body: object) => practiceCall(admin, phone, "phone-job", id, { jobId: id, ...body });
    expect(await next()).toBe(a.id);
    await say(a.id, { status: "RUNNING" }); expect(await next()).toBe(b.id);
    await say(a.id, done); await say(a.id, { status: "CHECKED", answer: "Brand: YES\nRESULT- SAME" });
    await say(b.id, { status: "RUNNING" }); await say(b.id, { status: "FAILED", note: "no button" });
    expect(await say(b.id, { status: "QUEUED" })).toEqual({ ok: false });
    expect(await next()).toBe(c.id);
    expect((await practiceList(admin, phone)).map(j => [j.id, j.status, j.note, "word" in j ? j.word : undefined])).toEqual([[a.id, "CHECKED", null, "SAME"], [b.id, "FAILED", "no button", undefined], [c.id, "QUEUED", null, null]]);
    expect(real).toHaveLength(0);
  });
  it("the same clip to the same place replaces the waiting one where it stands, another place does not", async () => {
    await queuePractice(admin, phone, { clipId: clip(1), account: "me" }); const other = await queuePractice(admin, phone, { clipId: clip(1), account: "me", platform: "facebook" });
    const again = await queuePractice(admin, phone, { clipId: clip(1), account: "me" });
    expect((await practiceJobs(admin, phone)).map(j => j.id)).toEqual([again.id, other.id]);
  });
  it("the job that waited in the old one-job file stays first and works to its end", async () => {
    const at = new Date().toISOString(), old = { id: "00000000-0000-4000-8000-0000000000aa", kind: "metaClip", live: false, title: "HAN RIVER 12L", prompt: "p", photoUrl: photo, question: "q", created_at: at, status: "QUEUED", updated_at: at };
    files.set(file, JSON.stringify(old));
    expect(await practiceState(admin, phone)).toMatchObject([{ id: old.id, kind: "metaClip", prompt: "p", photoUrl: photo, question: "q" }]);
    const second = await queuePracticeClip(admin, phone, { clipId: clip(2) });
    expect(await next()).toBe(old.id);
    expect(await practiceCall(admin, phone, "phone-job", old.id, { jobId: old.id, status: "RUNNING" })).toEqual({ ok: true });
    expect(await practiceCall(admin, phone, "phone-job", old.id, { jobId: old.id, ...done })).toEqual({ ok: true });
    expect(await next()).toBe(second.id);
  });
  it("a kept clip is checked again without being made again, only by an app that knows how, and its last answer counts", async () => {
    const a = await queuePracticeClip(admin, phone, { clipId: clip(1) }), sha256 = "a".repeat(64);
    const say = (id: string, body: object) => practiceCall(admin, phone, "phone-job", id, { jobId: id, ...body });
    await expect(queuePracticeCheck(admin, phone, a.id)).rejects.toThrow("CLIP_NOT_KEPT");
    await say(a.id, { status: "RUNNING" }); await say(a.id, { ...done, sha256, bytes: 9 }); await say(a.id, { status: "CHECKED", answer: "Size: NO\nRESULT- DIFFERENT" });
    const c = await queuePracticeCheck(admin, phone, a.id);
    expect(await practiceState(admin, phone)).toEqual([]); // an app that does not know the kind never sees it
    expect(await practiceState(admin, phone, Date.now(), true)).toMatchObject([{ id: c.id, kind: "metaCheck", live: false, clipJob: a.id, sha256, bytes: 9, photoUrl: photo }]);
    expect(await practiceCall(admin, phone, "phone-clip", c.id, { jobId: c.id })).toBeNull(); // no file from the library
    expect(await say(c.id, { status: "RUNNING" })).toEqual({ ok: true });
    const answer = { status: "CHECKED", answer: "Size: YES\nRESULT- SAME" };
    expect(await say(c.id, answer)).toMatchObject({ ok: true, word: "SAME", trial: true, pass: false });
    expect(await say(c.id, answer)).toMatchObject({ ok: true, word: "SAME" }); // repeated: the same answer, counted once
    expect(await say(c.id, { status: "RUNNING" })).toEqual({ ok: false });
    expect((await practiceList(admin, phone)).find(j => j.id === a.id)).toMatchObject({ word: "SAME", before: ["DIFFERENT"], kept: true });
    const d = await queuePracticeCheck(admin, phone, a.id);
    await say(d.id, { status: "FAILED", note: "no file" });
    expect((await practiceList(admin, phone)).find(j => j.id === a.id)).toMatchObject({ word: "SAME", before: ["DIFFERENT"] });
    expect(real).toHaveLength(0);
  });
  it("a waiting job can be taken off, one that started cannot", async () => {
    const a = await queuePractice(admin, phone, { clipId: clip(1), account: "me" }), b = await queuePractice(admin, phone, { clipId: clip(2), account: "me" });
    await practiceCall(admin, phone, "phone-job", a.id, { jobId: a.id, status: "RUNNING" });
    expect(await removePractice(admin, phone, a.id)).toBe(false);
    expect(await removePractice(admin, phone, b.id)).toBe(true);
    expect(await practiceState(admin, phone)).toEqual([]);
    expect(await practiceCall(admin, phone, "phone-hold", b.id, {})).toBeNull();
  });
  it("a report and a new job at the same moment both stay", async () => {
    const a = await queuePractice(admin, phone, { clipId: clip(1), account: "me" });
    await Promise.all([practiceCall(admin, phone, "phone-job", a.id, { jobId: a.id, status: "RUNNING" }), queuePractice(admin, phone, { clipId: clip(2), account: "me" }), queuePracticeClip(admin, phone, { clipId: clip(3) })]);
    expect((await practiceJobs(admin, phone)).map(j => j.status).sort()).toEqual(["QUEUED", "QUEUED", "RUNNING"]);
    expect(readdirSync(dir)).toEqual([]);
  });
  it("keeps the file small: five results, no long texts", async () => {
    for (let i = 0; i < 8; i++) { const j = await queuePractice(admin, phone, { clipId: clip(1), account: `a${i}` }, new Date(Date.now() + i)); await practiceCall(admin, phone, "phone-job", j.id, { jobId: j.id, status: "DRY_RUN_OK" }, new Date(Date.now() + i)); }
    expect((await practiceJobs(admin, phone)).map(j => "account" in j && j.account)).toEqual(["a3", "a4", "a5", "a6", "a7"]);
  });
});
describe("the lock between the two copies on the PC", () => {
  it("waits for the other copy, and takes over a lock left by one that stopped", async () => {
    let name = ""; await oneAtATime("x", async () => { name = readdirSync(dir)[0]; });
    writeFileSync(join(dir, name), "");
    let ran = false; const waiting = oneAtATime("x", async () => { ran = true; });
    await new Promise(r => setTimeout(r, 100)); expect(ran).toBe(false);
    utimesSync(join(dir, name), new Date(Date.now() - 30_000), new Date(Date.now() - 30_000));
    await waiting; expect(ran).toBe(true); expect(readdirSync(dir)).toEqual([]);
  });
});
