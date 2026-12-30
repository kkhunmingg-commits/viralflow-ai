import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { limitEnds, limitPause } from "./meta-ai-contracts";

// 30 Dec (coordinator; the phone: "โควต้าสร้างสื่อหมด" until 2 Jan): Meta's quota answer pauses making, never blames the take.
const now = new Date("2026-12-30T18:30:00Z"); // 31 Dec 01:30 in Bangkok
const bangkok = (d: Date | null) => d && new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 16);

describe("Meta AI quota", () => {
  it("reads until when, in Thai or English, as Bangkok midnight of that day", () => {
    expect(bangkok(limitEnds("โควต้าสร้างสื่อหมดแล้ว ใช้ได้อีกครั้งในวันที่ 2 ม.ค.", now))).toBe("2027-01-02T00:00");
    expect(bangkok(limitEnds("คุณใช้งานถึงขีดจำกัดแล้ว ลองใหม่ได้ 2 มกราคม", now))).toBe("2027-01-02T00:00");
    expect(bangkok(limitEnds("You've reached your limit. Try again on January 2", now))).toBe("2027-01-02T00:00");
    expect(bangkok(limitEnds("You can create more on 2 Jan", now))).toBe("2027-01-02T00:00");
    expect(limitEnds("Try again in 5 hours", now)?.toISOString()).toBe("2026-12-30T23:30:00.000Z");
    expect(bangkok(limitEnds("ลองใหม่พรุ่งนี้", now))).toBe("2027-01-01T00:00");
    expect(limitEnds("โควต้าสร้างสื่อหมด", now)).toBeNull();
    expect(limitEnds("ใช้ได้ 1080p 4K", now)).toBeNull();
  });
  it("without an end, waits 30 minutes, then 1, 2, 4 and 8 hours, never longer", () => {
    let login: Parameters<typeof limitPause>[0] = null;
    const waits: number[] = [];
    let at = now;
    for (let i = 0; i < 7; i++) {
      const p = limitPause(login, "โควต้าสร้างสื่อหมด", at);
      waits.push((Date.parse(p.until) - at.getTime()) / 60_000);
      login = { state: "FAILED", note: "META_LIMIT: x", checkedAt: at.toISOString(), until: p.until, streak: p.streak };
      at = new Date(p.until);
    }
    expect(waits).toEqual([30, 60, 120, 240, 480, 480, 480]);
    // Another kind of pause before it does not count toward the row.
    expect(limitPause({ state: "FAILED", note: "META_NO_VIDEO", checkedAt: now.toISOString(), streak: 3 }, "", now).streak).toBe(1);
  });
  it("the extension knows the quota words and sends Meta's own line; the route pauses instead of failing the take", () => {
    const ext = readFileSync(new URL("../../../workers/flow-browser/extension.mjs", import.meta.url), "utf8");
    const src = /const LIMIT = (\/.*\/);/.exec(ext)![1];
    const LIMIT = new RegExp(src.slice(1, -1));
    for (const line of ["โควต้าสร้างสื่อหมด", "คุณใช้งานถึงขีดจำกัดแล้ว", "You've reached your limit for today", "You're out of free video generations", "You've hit the generation limit"]) expect(LIMIT.test(line), line).toBe(true);
    expect(ext).toContain("fail(`META_LIMIT: ${limitLine(text)}`");
    const route = readFileSync(new URL("../../app/api/social-post/browser/route.ts", import.meta.url), "utf8");
    expect(route).toMatch(/\/\^META_LIMIT\/\.test\(report\.reason\)\) await meta\.pauseForLimit/);
  });
});
