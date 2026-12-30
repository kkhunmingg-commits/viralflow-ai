import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";
import { COMPUTER_POST_REV, WAITS_FOR_AGENT_NOTE } from "./contracts";
import { workerPhoneState } from "./service";

const owner = "00000000-0000-4000-8000-000000000001";
let jobs: Row[], db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  const at = new Date().toISOString();
  const job = (id: string, platform: string, live: boolean) => ({ id, owner_id: owner, clip_id: `c-${id}`, platform, account: "a", caption: "x", live, status: "QUEUED", product: { title: "Lamp", shopeeTitle: "Lamp" }, note: null, created_at: at, updated_at: at });
  jobs = [job("g1", "tiktok", true), job("g2", "shopee", true), job("g3", "tiktok", false), job("g4", "facebook", true)];
  db = fakeDb({ phone_devices: [{ owner_id: owner, serial: "USB1", model: "m", accounts: { tiktok: ["a"], shopee: ["a"], facebook: ["a"] }, connected: true, updated_at: at, last_seen_at: at }], phone_post_jobs: jobs });
});
it("an older phone program on a computer gets no TikTok or Shopee post, real or practice: they wait and say why", async () => {
  expect((await workerPhoneState(db, owner, COMPUTER_POST_REV - 1))!.jobs.map(j => j.id)).toEqual(["g4"]);
  for (const job of jobs.slice(0, 3)) expect(job).toMatchObject({ status: "QUEUED", note: WAITS_FOR_AGENT_NOTE });
  expect(jobs[3].note).toBeNull();
  expect((await workerPhoneState(db, owner, COMPUTER_POST_REV))!.jobs.map(j => j.id)).toEqual(["g1"]);
});
