import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb, type Row } from "@/test/fake-db";
import { UNCONFIRMED_POST_NOTE, shopeeWallToday, thaiMidnight, unconfirmedPost } from "./contracts";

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

  it("two in a row today pause Shopee; a confirmed one in between, or other failures, do not count", () => {
    const no = { status: "FAILED", note }, ok = { status: "POSTED", note: "โพสต์จริงแล้ว" }, other = { status: "FAILED", note: "หาปุ่มคลังภาพไม่เจอ" };
    expect(shopeeWallToday([no])).toBe(false);
    expect(shopeeWallToday([no, no])).toBe(true);
    expect(shopeeWallToday([no, other, no, ok])).toBe(true);
    expect(shopeeWallToday([no, ok, no])).toBe(false);
    expect(shopeeWallToday([ok, no, no])).toBe(false);
    expect(thaiMidnight(new Date("2026-12-29T11:34:00Z")).toISOString()).toBe("2026-12-28T17:00:00.000Z");
    expect(thaiMidnight(new Date("2026-12-29T17:30:00Z")).toISOString()).toBe("2026-12-29T17:00:00.000Z");
  });

  it("the survey goes only as the sole job with nothing running", async () => {
    const { surveyMayGo } = await import("./service");
    const sv = { product: { surveyVideos: { from: 40, to: 90 } } }, post = { product: { title: "x" } };
    expect(surveyMayGo([sv], 0)).toBe(true);
    expect(surveyMayGo([sv, post], 0)).toBe(false);
    expect(surveyMayGo([sv], 1)).toBe(false);
  });
});

describe("29 Dec 19:45: the look-only best-seller read", () => {
  it("is queued late evening or early morning Thai time only", async () => {
    const { offersWindow } = await import("./service");
    expect(offersWindow(Date.parse("2026-12-29T15:30:00Z"))).toBe(true);   // 22:30 Thai
    expect(offersWindow(Date.parse("2026-12-29T16:50:00Z"))).toBe(false);  // 23:50 Thai
    expect(offersWindow(Date.parse("2026-12-29T23:00:00Z"))).toBe(true);   // 06:00 Thai
    expect(offersWindow(Date.parse("2026-12-29T12:45:00Z"))).toBe(false);  // 19:45 Thai
  });

  it("waits for the survey to end and for Kera, then is made once, and goes only alone", async () => {
    const { queueShopeeOffers, surveyMayGo } = await import("./service");
    const owner2 = "00000000-0000-4000-8000-000000000034";
    const at = Date.parse("2026-12-29T15:30:00Z");
    const survey: Row = { id: "sv", owner_id: owner2, clip_id: "lefant", platform: "shopee", account: "shop1", status: "QUEUED", note: null, created_at: "2026-12-29T12:00:00Z",
      product: { checkOf: "19af9b93-0000-4000-8000-000000000001", surveyVideos: { from: 40, to: 90 } } };
    const jobs: Row[] = [survey];
    await queueShopeeOffers(fakeDb({ phone_post_jobs: jobs }), owner2, at);
    expect(jobs).toHaveLength(1);                                     // the survey has not ended
    survey.status = "DRY_RUN_OK";
    await queueShopeeOffers(fakeDb({ phone_post_jobs: jobs }), owner2, Date.parse("2026-12-29T12:45:00Z"));
    expect(jobs).toHaveLength(1);                                     // not at 19:45
    await queueShopeeOffers(fakeDb({ phone_post_jobs: jobs }), owner2, at);
    expect(jobs).toHaveLength(2);
    expect(jobs[1]).toMatchObject({ platform: "shopee", account: "shop1", live: false });
    expect(jobs[1].product).toMatchObject({ shopeeOffers: { screens: 6 }, minRev: 185 });
    await queueShopeeOffers(fakeDb({ phone_post_jobs: jobs }), owner2, at);
    expect(jobs).toHaveLength(2);                                     // one waits already
    expect(surveyMayGo([{ product: jobs[1].product as never }], 0)).toBe(true);
    expect(surveyMayGo([{ product: jobs[1].product as never }, { product: { title: "post" } }], 0)).toBe(false);
  });
});

describe("29 Dec 22:15: no add-product row on the caption page", () => {
  it("two in a row, or one beside a not-confirmed post, pause Shopee; a post in between resets it", async () => {
    const { NO_ADD_ROW_NOTE, UNCONFIRMED_POST_NOTE: U, shopeeWallToday: wall } = await import("./contracts");
    const miss = { status: "FAILED", note: `${NO_ADD_ROW_NOTE} (รอแล้วและเปิดหน้าใหม่แล้ว) จึงไม่โพสต์` };
    expect(wall([miss, miss])).toBe(true);
    expect(wall([miss, { status: "FAILED", note: U }])).toBe(true);
    expect(wall([miss, { status: "POSTED", note: null }, miss])).toBe(false);
    expect(wall([miss, { status: "FAILED", note: "หาปุ่มโพสต์ไม่เจอ" }])).toBe(false);
  });
});
