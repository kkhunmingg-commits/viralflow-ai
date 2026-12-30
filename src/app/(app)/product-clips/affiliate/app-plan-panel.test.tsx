import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("server-only", () => ({}));
vi.mock("../clip-cards", () => ({ bangkokTime: (at: string) => at.slice(11, 16) }));
vi.mock("./actions", () => ({ startAppPlanAction: async () => {}, stopAppPlanAction: async () => {} }));
import type { AppPlan } from "@/features/phone-usb/app-plan";
import { AppPlanPanel } from "./app-plan-panel";

const now = Date.parse("2026-12-30T18:00:00Z"), serial = "app-planphone1234", accounts = [{ id: "a", label: "rosie" }, { id: "b", label: "luna" }];
const phone = { serial, model: "CPH1969", live: false, seenAt: "2026-12-30T17:58:00Z", accounts: { tiktok: ["rosie", "luna"], shopee: ["shop"] } };
const plan = (over: Partial<AppPlan> = {}): AppPlan => ({ id: "p", serial, live: false, accounts: [{ id: "a", name: "rosie" }], socials: [], rounds: 1, gapHours: 1, socialGapHours: 3, dailyCap: 10, startedAt: "2026-12-30T17:42:00Z", nextRoundAt: "2026-12-30T18:44:00Z", roundsStarted: 1, finishedAt: "2026-12-30T17:57:00Z",
  items: [{ id: "i", round: 0, slot: 0, accountId: "a", account: "rosie", due: "2026-12-30T17:44:00Z", state: "DONE", product: { id: "1", title: "Orsen E29", url: null, photo: "", caption: "", hashtags: [] }, clips: 1, products: 1, makeFails: 0, posts: [{ platform: "tiktok", account: "rosie", status: "OK", tries: 1, doneAt: "2026-12-30T17:57:00Z" }] }], ...over });
const html = (plans: Record<string, AppPlan>, p = phone) => renderToStaticMarkup(<AppPlanPanel phones={[p]} plans={plans} accounts={accounts} products={[]} now={now} />);
const ticked = (text: string) => [...text.matchAll(/<input[^>]*name="account"[^>]*>/g)].map(m => /checked/.test(m[0]));

describe("the phone's own plan on the affiliate page", () => {
  it("before the first plan: nothing ticked, two hours for several accounts, practice said plainly", () => {
    const text = html({});
    expect(text).toContain("○ ยังไม่เริ่ม"); expect(ticked(text)).toEqual([false, false]); expect(text).toMatch(/name="gapHours"[^>]*value="2"/); expect(text).toContain("เริ่มแผนซ้อม (ไม่โพสต์จริง)");
  });
  it("after a plan: its result with product, account and time, and its choices kept", () => {
    const text = html({ [serial]: plan() });
    expect(text).toContain("✓ เสร็จแล้ว 1/1 (ซ้อม)"); expect(text).not.toContain("ยังไม่เริ่ม"); expect(text).toContain("Orsen E29"); expect(text).toContain("@rosie"); expect(text).toContain("ซ้อมผ่าน"); expect(ticked(text)).toEqual([true, false]);
  });
  it("a place given up says why, and does not count", () => {
    const item = { ...plan().items[0], state: "STOPPED" as const, posts: [], note: "ลองครบ 3 สินค้าแล้ว" }, text = html({ [serial]: plan({ items: [item] }) });
    expect(text).toContain("■ เสร็จแล้ว 0/1 (ซ้อม)"); expect(text).toContain("ลองครบ 3 สินค้าแล้ว");
  });
  it("running: a silent phone and a live plan with the switch off are said", () => {
    const text = html({ [serial]: plan({ live: true, finishedAt: undefined }) }, { ...phone, seenAt: "2026-12-30T16:00:00Z" });
    expect(text).toContain("มือถือเงียบไป"); expect(text).toContain("สวิตช์โพสต์จริงของมือถือปิดอยู่"); expect(text).toContain("🔴 โพสต์จริง");
  });
  it("says how many clips a plan needs, and warns when the phone would make too many", async () => {
    const { needText } = await import("./plan-need");
    expect(needText(2, 3, "computer")).toMatchObject({ warn: false, text: expect.stringContaining("6 คลิป") }); expect(needText(2, 3, "phone").warn).toBe(true); expect(needText(1, 1, "phone").warn).toBe(false);
  });
  it("the computer makes the clips: where each stands, and a computer that is off is said", () => {
    const item = { ...plan().items[0], state: "MAKING" as const, posts: [], pc: { row: "r", stage: "MAKE" as const, since: "2026-12-30T17:00:00Z", words: [] } };
    const text = html({ [serial]: plan({ makes: "computer", finishedAt: undefined, items: [item] }) });
    expect(text).toContain("คอมกำลังทำคลิป"); expect(text).toContain("คอมยังทำคลิปไม่เสร็จเกิน 40 นาทีแล้ว");
  });
});
