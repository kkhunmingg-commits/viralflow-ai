import { describe, expect, it } from "vitest";
import { shotNote } from "./shot-note";

describe("28 Dec: the card says why a take is waiting", () => {
  const note = (status: string, error: string | null, attempts = 1) => shotNote({ status, error, updated_at: "2026-12-28T10:00:00Z" }, attempts, 3, 10 * 60_000);
  it("names the state, the reason and the next try", () => {
    expect(note("READY", null)).toBeNull();
    expect(note("GENERATING", null, 2)).toBe("กำลังสร้าง (ครั้งที่ 2/3)");
    expect(note("QUEUED", null)).toContain("รอคิว");
    expect(note("FAILED", "META_TIMEOUT: waiting")).toMatch(/รอวิดีโอจาก Meta AI นานเกิน.*ครั้งที่ 2\/3 หลัง 17:10/);
    expect(note("QUEUED", "ยังไม่ได้สร้าง: META_IMAGE_UPLOAD")).toContain("ใส่รูปสินค้าใน Meta AI ไม่สำเร็จ");
    expect(note("FAILED", "META_TIMEOUT", 3)).toContain("ครบ 3 ครั้ง");
  });
});
