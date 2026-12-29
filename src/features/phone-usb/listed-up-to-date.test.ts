import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { withOldKera } from "@/test/kera-entries";
import { fakeDb, type Row } from "@/test/fake-db";

// 29 Dec 22:30 (coordinator): Kera's new data reaches a deletion queued before it, at the hand-out.
const owner = "00000000-0000-4000-8000-000000000046";
const kera = "c49f2e1b-0000-4000-8000-000000000001";
const queued = (): Row => ({ id: "old-del", owner_id: owner, clip_id: "k", platform: "tiktok", account: "lunarissie", status: "QUEUED", created_at: new Date().toISOString(),
  product: { checkOf: kera, minRev: 181, deleteTikTok: { has: ["a", "b"], basket: ["Promotion Kera"], newer: 2 } } });

// The Kera entries these were built with (closed 29 Dec 23:40).
let putBack: () => void = () => {};
beforeEach(() => { putBack = withOldKera(); });
afterEach(() => putBack());

describe("29 Dec 22:30: a queued Kera deletion at the hand-out", () => {
  it("becomes the menu-only run while no menu run has seen ลบ", async () => {
    const { listedUpToDate } = await import("./service");
    const job = queued(), jobs = [job];
    await listedUpToDate(fakeDb({ phone_post_jobs: jobs }), owner, jobs as never);
    expect(job.product).toMatchObject({ minRev: 187, deleteTikTok: { menuOnly: true, menuRun: 3, newer: 2 } });
  });

  it("a menu run that saw ลบ but was not read by a person: still the menu-only run", async () => {
    const { listedUpToDate } = await import("./service");
    const job = queued();
    const seen: Row = { id: "m0", owner_id: owner, clip_id: "k", platform: "tiktok", account: "lunarissie", status: "DRY_RUN_OK", created_at: new Date().toISOString(),
      note: "เปิดเมนูโพสต์ที่จะลบแล้ว (แค่เปิดเมนู ยังไม่ลบ) · เห็นปุ่มลบ", product: { checkOf: kera, deleteTikTok: { has: [], basket: [], menuOnly: true } } };
    await listedUpToDate(fakeDb({ phone_post_jobs: [job, seen] }), owner, [job] as never);
    expect(job.product).toMatchObject({ deleteTikTok: { menuOnly: true } });
  });

  it("after a menu run saw ลบ: keeps the real deletion, with rowTap and the new version", async () => {
    const { listedUpToDate } = await import("./service");
    const job = queued();
    const seen: Row = { id: "m1", owner_id: owner, clip_id: "k", platform: "tiktok", account: "lunarissie", status: "DRY_RUN_OK", created_at: new Date().toISOString(),
      note: "เปิดเมนูโพสต์ที่จะลบแล้ว (แค่เปิดเมนู ยังไม่ลบ) · เห็นปุ่มลบ", product: { checkOf: kera, eyeChecked: true, deleteTikTok: { has: [], basket: [], menuOnly: true } } };
    const jobs = [job, seen];
    await listedUpToDate(fakeDb({ phone_post_jobs: jobs }), owner, [job] as never);
    expect(job.product).toMatchObject({ minRev: 187, deleteTikTok: { rowTap: true, checkFirst: true } });
    expect((job.product as { deleteTikTok: { menuOnly?: boolean } }).deleteTikTok.menuOnly).toBeUndefined();
  });
});
