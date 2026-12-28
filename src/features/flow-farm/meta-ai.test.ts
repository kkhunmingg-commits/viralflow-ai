import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { metaReportSchema } from "./meta-ai-contracts";
import { googleMakesClips, skipWhenGoogleIsOut } from "./meta-ai";
import { flowErrorLabel } from "./contracts";

describe("Meta AI clip maker (9 Dec)", () => {
  it("keeps Google Flow's PC worker out only when Meta AI alone makes clips", () => {
    expect(googleMakesClips("GOOGLE")).toBe(true);
    expect(googleMakesClips("BOTH")).toBe(true);
    expect(googleMakesClips("META")).toBe(false);
  });
  it("skips queued clips for lack of Google credits only when Meta AI is off", () => {
    expect(skipWhenGoogleIsOut("GOOGLE")).toBe(true);
    expect(skipWhenGoogleIsOut("BOTH")).toBe(false);
    expect(skipWhenGoogleIsOut("META")).toBe(false);
  });
  it("accepts the extension's reports and nothing else", () => {
    const id = "6f1c2a52-8b8e-4a43-9d7e-2f0a3c1b5e11";
    expect(metaReportSchema.safeParse({ action: "complete", clipId: id, sha256: "a".repeat(64), width: 720, height: 1280, durationSeconds: 8 }).success).toBe(true);
    expect(metaReportSchema.safeParse({ action: "fail", clipId: id, reason: "META_LOGIN", notStarted: true }).success).toBe(true);
    expect(metaReportSchema.safeParse({ action: "login", state: "READY" }).success).toBe(true);
    expect(metaReportSchema.safeParse({ action: "complete", clipId: id, sha256: "nope", width: 1, height: 1, durationSeconds: 1 }).success).toBe(false);
    expect(metaReportSchema.safeParse({ action: "claim" }).success).toBe(false);
  });
  it("explains Meta AI failures in Thai before the Google ones", () => {
    expect(flowErrorLabel("META_LOGIN")).toMatch(/Meta AI/);
    expect(flowErrorLabel("META_NO_VIDEO")).not.toMatch(/สมัครสมาชิก/);
    expect(flowErrorLabel("รอลองใหม่: META_NO_VIDEO")).toBe(flowErrorLabel("META_NO_VIDEO"));
  });
});
