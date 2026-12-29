import { describe, expect, it } from "vitest";
import { CHECK_BEFORE_POST, clipCheck, clipMayPost } from "./rotation-plan";

// 29 Dec 23:40: the check counts only for the clip file it names; waiting for a pass is off until a checker is good enough.
describe("29 Dec: the clip check mark", () => {
  it("passes, fails or is missing for one final clip id", () => {
    const pass = { checked: { clipId: "f1", ok: true, at: "2026-12-29T16:00:00Z", by: "checker" } };
    expect(clipCheck(pass, "f1")).toBe("passed");
    expect(clipCheck(pass, "f2")).toBe("none"); // a remade clip never inherits an old pass
    expect(clipCheck({ checked: { ...pass.checked, ok: false } }, "f1")).toBe("failed");
    expect(clipCheck({}, "f1")).toBe("none");
    expect(CHECK_BEFORE_POST).toBe(false);
    expect(clipMayPost({}, "f1")).toBe(true);
  });
});
