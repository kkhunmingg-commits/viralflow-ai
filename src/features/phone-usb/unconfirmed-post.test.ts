import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";
import { UNCONFIRMED_POST_NOTE, unconfirmedPost } from "./contracts";

// 29 Dec (coordinator): nine of 28 Dec's Shopee posts were still on the caption page after Post and never showed.
const owner = "00000000-0000-4000-8000-000000000033";
const note = `${UNCONFIRMED_POST_NOTE} ยืนยันไม่ได้ว่าโพสต์ออกไป (ไม่กดซ้ำ ไม่ลงแทนเอง) (รอ 120 วินาที) · จอ: เลือกวิดีโอไม่ได้ ระงับก่อนกดโพสต์`;

describe("29 Dec: a Shopee post tapped but not confirmed", () => {
  it("is known by its note, the same words the phone writes", () => {
    expect(unconfirmedPost(note)).toBe(true);
    expect(unconfirmedPost("หาปุ่มโพสต์ไม่เจอ")).toBe(false);
    expect(readFileSync("workers/phone-usb/phone_agent.py", "utf8")).toContain(`SHOPEE_UNCONFIRMED_NOTE = "${UNCONFIRMED_POST_NOTE}`);
  });

  it("ends failed, is never queued again, and nothing is made to replace it, even when its screen names an early stop", async () => {
    const { shopeeEarlyStop, updatePhoneJob } = await import("./service");
    expect(shopeeEarlyStop(note)).toBe(false);
    expect(shopeeEarlyStop("เลือกวิดีโอไม่ได้")).toBe(true);
    const jobs: Row[] = [{ id: "ce660bd9-2222-4000-8000-000000000001", owner_id: owner, clip_id: "lefant", platform: "shopee", account: "shop1", caption: "Lefant", live: true,
      status: "RUNNING", note: null, created_at: "2026-12-29T11:00:00Z", updated_at: "2026-12-29T11:05:00Z", product: { title: "Lefant M3", shopeeItemId: "1" } }];
    const clips: Row[] = [];
    await updatePhoneJob(fakeDb({ phone_post_jobs: jobs, product_link_clips: clips }), owner, { jobId: jobs[0].id as string, status: "FAILED", note });
    expect(jobs[0].status).toBe("FAILED");
    expect(jobs).toHaveLength(1);
    expect(clips).toHaveLength(0);
  });

  it("still holds its place, so no make-up replaces it", () => {
    expect(readFileSync("src/features/affiliate/rotation.ts", "utf8")).toMatch(/j\.status === "FAILED" && unconfirmedPost\(j\.note\)/);
  });
});
