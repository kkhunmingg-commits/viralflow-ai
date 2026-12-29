import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";

// 29 Dec 21:50 (coordinator: PUMA Caven Mix f74c56f7 was cut off by a restart with Post never tapped): the phone marks
// a job just before it taps Post; a cut-off job without the mark is queued once more, never twice.
const owner = "00000000-0000-4000-8000-000000000044";
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const job = (id: string, product: Record<string, unknown>, extra: Partial<Row> = {}): Row => ({ id, owner_id: owner, clip_id: "puma", platform: "shopee", account: "shop1",
  caption: "PUMA Caven Mix", live: true, status: "RUNNING", created_at: ago(60), updated_at: ago(45), product: { title: "PUMA Caven Mix", shopeeLink: "https://s.shopee.co.th/x", ...product }, ...extra });
const device = { owner_id: owner, serial: "s1", connected: true, updated_at: new Date().toISOString(), accounts: { shopee: ["shop1"] } };
const state = (jobs: Row[], clips: Row[] = []) => fakeDb({ phone_devices: [device], phone_post_jobs: jobs, product_link_clips: clips, flow_clips: [], tiktok_shop_products: [] });

describe("29 Dec: the mark before Post", () => {
  it("a cut-off job from a marking agent with no mark is queued once more as it was", async () => {
    const jobs = [job("cut-1", { tapMarks: true, pinnedTitle: "PUMA", pinCheck: "ok" })];
    const { workerPhoneState } = await import("./service");
    await workerPhoneState(state(jobs), owner, 187);
    expect(jobs[0].status).toBe("FAILED");
    const copies = jobs.filter(j => (j.product as { againOf?: string }).againOf === "cut-1");
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ clip_id: "puma", account: "shop1", caption: "PUMA Caven Mix", live: true });
    expect(copies[0].product).toMatchObject({ title: "PUMA Caven Mix", shopeeLink: "https://s.shopee.co.th/x" });
    expect((copies[0].product as Record<string, unknown>).pinnedTitle).toBeUndefined();
    expect((jobs[0].product as { cutAgain?: string }).cutAgain).toBeTruthy();
    // The copy cut off as well: never a third time.
    copies[0].status = "RUNNING"; copies[0].updated_at = ago(45); (copies[0].product as Record<string, unknown>).tapMarks = true;
    await workerPhoneState(state(jobs), owner, 187);
    expect(jobs.filter(j => (j.product as { againOf?: string }).againOf)).toHaveLength(1);
  });

  it("a job marked as tapping, an older agent's job, or a place already filled: not queued again", async () => {
    const { workerPhoneState } = await import("./service");
    for (const [jobs, clips] of [
      [[job("cut-2", { tapMarks: true, tapping: ago(46) })], []],
      [[job("cut-3", {})], []],
      [[job("cut-4", { tapMarks: true })], [{ id: "mk", owner_id: owner, status: "REVIEW", script: { rotation: { shopeeOnly: { forJob: "cut-4" } } } }]],
      [[job("cut-5", { tapMarks: true }), job("posted", {}, { status: "POSTED", updated_at: ago(5) })], []],
    ] as [Row[], Row[]][]) {
      await workerPhoneState(state(jobs, clips), owner, 187);
      expect(jobs[0].status).toBe("FAILED");
      expect(jobs.filter(j => (j.product as { againOf?: string }).againOf)).toHaveLength(0);
    }
  });

  it("the mark is taken only by a running job; a failed mark (Post not tapped) queues it once more", async () => {
    const { markPostTapping, updatePhoneJob } = await import("./service");
    const { TAP_MARK_FAILED_NOTE } = await import("./contracts");
    const jobs = [job("q-1", {}, { status: "QUEUED" })];
    const db = state(jobs);
    expect(await markPostTapping(db, owner, "q-1")).toEqual({ ok: false });
    await updatePhoneJob(db, owner, { jobId: "q-1", status: "RUNNING", marks: true });
    expect((jobs[0].product as { tapMarks?: boolean }).tapMarks).toBe(true);
    expect(await markPostTapping(db, owner, "q-1")).toEqual({ ok: true });
    expect((jobs[0].product as { tapping?: string }).tapping).toBeTruthy();
    const other = [job("q-2", {}, { status: "RUNNING" })];
    await updatePhoneJob(state(other), owner, { jobId: "q-2", status: "FAILED", note: `${TAP_MARK_FAILED_NOTE}: no answer` });
    expect(other.filter(j => (j.product as { againOf?: string }).againOf === "q-2")).toHaveLength(1);
  });
});
