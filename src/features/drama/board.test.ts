import { describe, expect, it } from "vitest";
import { clock, episodeTakes, qcOf, takePosition, type BoardShot, type TakeClip } from "./board";

const clip = (id: string, title: string, status: string, extra: Partial<TakeClip> = {}): TakeClip => ({ id, title, status, error: null, flow_account_id: null,
  required_flow_account_id: null, duration_seconds: null, created_at: `2026-12-10T10:0${id}:00Z`, ready_at: null, updated_at: `2026-12-10T10:0${id}:00Z`, ...extra });
const shot = (position: number, status: string, flow_clip_id: string | null): BoardShot => ({ id: `s${position}`, position, status, flow_clip_id, error: null,
  retry_after: null, duration_seconds: 9.5, subtitle: "" });

describe("drama production board", () => {
  it("reads the shot and repair mark from a take's title", () => {
    expect(takePosition("ละคร ฝนตก EP.3 ช็อต 2/5")).toEqual({ position: 2, repair: false });
    expect(takePosition("ละคร ช็อต 1 EP.3 ช็อต 4/5 (ซ่อม)")).toEqual({ position: 4, repair: true });
    expect(takePosition("คลิปสินค้า")).toBeNull();
  });
  it("numbers takes per shot and tells pass, QC fail and in progress apart", () => {
    const takes = episodeTakes([
      clip("1", "ละคร X EP.1 ช็อต 1/2", "DISCARDED", { error: "ตรวจไม่ผ่าน: ภาพค้างทั้งช็อต" }),
      clip("2", "ละคร X EP.1 ช็อต 1/2 (ซ่อม)", "READY"),
      clip("3", "ละคร X EP.1 ช็อต 2/2", "GENERATING"),
    ], [shot(1, "DONE", "2"), shot(2, "QUEUED", "3")]);
    const first = takes.get(1)!;
    expect(first.map(t => [t.number, t.verdict, t.maker])).toEqual([[1, "QC_FAIL", "META"], [2, "PASS", "META"]]);
    expect(qcOf(first[0])).toEqual(["PASS", "PASS", "PASS", "PASS", "FAIL"]);
    expect(qcOf(first[1])).toEqual(["PASS", "PASS", "PASS", "PASS", "PASS"]);
    expect(takes.get(2)![0].verdict).toBe("MAKING");
  });
  it("formats m:ss without a 60", () => expect(clock(59.6)).toBe("1:00"));
});
