import { expect, it } from "vitest";
import { bangkokDay, nextBangkokMidnight } from "./shopee-best-plan";
it("Bangkok days", () => {
  expect(bangkokDay(Date.parse("2026-12-29T16:30:00Z"))).toBe("2026-12-29");
  expect(bangkokDay(Date.parse("2026-12-29T17:30:00Z"))).toBe("2026-12-30");
  expect(nextBangkokMidnight(Date.parse("2026-12-29T16:30:00Z"))).toBe("2026-12-29T17:00:00.000Z");
});
