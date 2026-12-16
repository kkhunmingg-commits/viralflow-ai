import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { staleQueueCutoff } from "./service";

describe("stale product queue cutoff", () => {
  it("is today's Bangkok midnight once the day is 6 hours old", () => {
    expect(staleQueueCutoff(new Date("2026-12-16T05:53:00Z")).toISOString()).toBe("2026-12-15T17:00:00.000Z");
  });
  it("keeps clips ordered late last night until they are 6 hours old", () => {
    expect(staleQueueCutoff(new Date("2026-12-15T18:00:00Z")).toISOString()).toBe("2026-12-15T12:00:00.000Z");
  });
});
