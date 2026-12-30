import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/features/flow-farm/meta-ai", () => ({ clipEngine: async () => ({ phoneLive: true }) }));
import { fakeDb } from "@/test/fake-db";
import { queuePhoneJob } from "./service";

const owner = "00000000-0000-4000-8000-000000000031", clipId = "00000000-0000-4000-8000-0000000000d1";
const db = (jobs: Record<string, unknown>[]) => fakeDb({
  phone_post_jobs: jobs, tiktok_shop_products: [], product_link_clips: [],
  phone_devices: [{ id: "d", owner_id: owner, serial: "s1", connected: true, updated_at: new Date().toISOString(), accounts: { youtube: ["KairiszaAi"], instagram: ["runarisie"] } }],
  flow_clips: [{ id: clipId, owner_id: owner, status: "READY", storage_path: "x.mp4", caption: "ดี", hashtags: [] }],
});
const job = (status: string, extra: Record<string, unknown> = {}) => ({ id: `j-${status}`, owner_id: owner, clip_id: clipId, platform: "youtube", account: "KairiszaAi",
  caption: "ดี", live: true, status, created_at: "2026-12-18T05:00:00Z", product: null, ...extra });

describe("30 Dec (17-18 Dec: one YouTube clip went out four times): one clip, one live post per account", () => {
  it.each(["POSTED", "QUEUED", "RUNNING"])("a clip already %s there is not queued again", async status => {
    const jobs = [job(status)];
    await queuePhoneJob(db(jobs), owner, { clipId, target: "youtube:KairiszaAi", caption: "" });
    expect(jobs).toHaveLength(1);
  });
  it("a failed post may be tried again, and another account or platform is its own", async () => {
    const jobs = [job("FAILED"), job("POSTED", { id: "ig", platform: "instagram", account: "runarisie" })];
    await queuePhoneJob(db(jobs), owner, { clipId, target: "youtube:KairiszaAi", caption: "" });
    expect(jobs).toHaveLength(3);
  });
  it("a failed post that may be out blocks it; a stop before the final button or YouTube's limit refusal does not", async () => {
    const { UNCONFIRMED_POST_NOTE, YT_DAILY_LIMIT } = await import("./contracts");
    for (const [note, blocked] of [[`${UNCONFIRMED_POST_NOTE} (ไม่กดซ้ำ ไม่ลงแทนเอง) · หยุดหลังกดโพสต์: x`, true], ["ค้างเพราะคอมรีสตาร์ตระหว่างโพสต์ เช็กในแอป", true],
      [`YouTube ไม่รับคลิปนี้: ${YT_DAILY_LIMIT}`, false], ["หาปุ่มสร้างไม่เจอ", false]] as const) {
      const jobs = [job("FAILED", { note })];
      await queuePhoneJob(db(jobs), owner, { clipId, target: "youtube:KairiszaAi", caption: "" });
      expect(jobs.length, note).toBe(blocked ? 1 : 2);
    }
  });
  it("a look or deletion of the post does not count as a post", async () => {
    const jobs = [job("POSTED", { product: { checkVideo: { at: "x" } } })];
    await queuePhoneJob(db(jobs), owner, { clipId, target: "youtube:KairiszaAi", caption: "" });
    expect(jobs).toHaveLength(2);
  });
});

describe("30 Dec: every note that can follow the final button keeps the clip from being queued again", () => {
  it("as cmd_web_run writes them, on all five apps, and a stop before the button does not", async () => {
    const { mayBeOut } = await import("./service");
    const { YT_DAILY_LIMIT } = await import("./contracts");
    const unconfirmed = "กดโพสต์แล้วแต่ยังค้างหน้าแคปชัน ยืนยันไม่ได้ว่าโพสต์ออกไป (ไม่กดซ้ำ ไม่ลงแทนเอง)"; // SHOPEE_UNCONFIRMED_NOTE
    const after = [
      unconfirmed,                                                                                      // Shopee: page never left
      `${unconfirmed} · หยุดหลังกดโพสต์: เกิดข้อผิดพลาดหลังกดโพสต์ (OSError) ไม่ได้กดอะไรต่อ`,             // any app, error after the tap
      `${unconfirmed} · หยุดหลังกดโพสต์: กดอัปโหลด Shorts แล้ว แต่ไม่เห็นคลิปใหม่ในช่อง (ยืนยันไม่ได้)`,   // YouTube, not seen
      `${unconfirmed} · หยุดหลังกดโพสต์: Traceback`,                                                      // TikTok, Instagram, Facebook
      `${unconfirmed} · มือถือค้างหลังกดโพสต์`,                                                            // hang after the tap
      "ค้างเพราะคอมรีสตาร์ตระหว่างโพสต์ เช็กในแอปว่าโพสต์ไปแล้วหรือยัง ถ้ายังให้สั่งใหม่",                  // PC restarted mid-run
      "เกิดข้อผิดพลาดหลังกดโพสต์ (x) ไม่ได้กดอะไรต่อ",                                                    // the phone's own line alone
    ];
    for (const note of after) expect(mayBeOut(note), note).toBe(true);
    for (const note of [`YouTube ไม่รับคลิปนี้: ${YT_DAILY_LIMIT} (คลิปไม่ได้ขึ้นช่อง)`, "เกิดข้อผิดพลาดก่อนกดโพสต์ (x) ถอยออกและทิ้งโพสต์แล้ว ไม่ได้โพสต์",
      "TikTok ไม่ให้ปักสินค้านี้", "มือถือค้างเกิน 15 นาที (หน้าจอดับหรือแอปค้าง) ลองใหม่อีกครั้ง", null]) expect(mayBeOut(note), String(note)).toBe(false);
  });
});
