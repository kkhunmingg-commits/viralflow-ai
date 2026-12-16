import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { scheduleTimes } from "./service";

describe("post schedule times", () => {
  const now = new Date("2026-12-16T07:00:00Z");
  it("one clip posts N hours from now", () => {
    expect(scheduleTimes(1, 2, 1, now).map(d => d.toISOString())).toEqual(["2026-12-16T09:00:00.000Z"]);
  });
  it("a batch starts in N hours and spaces each clip M hours apart", () => {
    expect(scheduleTimes(3, 1, 3, now).map(d => d.toISOString())).toEqual(["2026-12-16T08:00:00.000Z", "2026-12-16T11:00:00.000Z", "2026-12-16T14:00:00.000Z"]);
  });
  it("refuses hours outside the limits", () => {
    expect(() => scheduleTimes(2, -1, 3, now)).toThrow("SCHEDULE_HOURS_INVALID");
    expect(() => scheduleTimes(2, 1, 0.1, now)).toThrow("SCHEDULE_HOURS_INVALID");
  });
});
