import { beforeAll, describe, expect, it } from "vitest";

let isDiagnosticPage: (pathname: string) => boolean;
beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test_test_test_test";
  ({ isDiagnosticPage } = await import("./proxy"));
});

describe("isDiagnosticPage", () => {
  it("lets every owner open their own income page and its report upload", () => {
    expect(isDiagnosticPage("/analytics/finance")).toBe(false);
    expect(isDiagnosticPage("/analytics/finance/")).toBe(false);
    expect(isDiagnosticPage("/analytics/import")).toBe(false);
  });
  it("keeps the other analytics pages and run details internal", () => {
    for (const path of ["/analytics", "/analytics/videos/1", "/analytics/accounts/1", "/analytics/finance-x", "/auto/runs/1"]) {
      expect(isDiagnosticPage(path)).toBe(true);
    }
    expect(isDiagnosticPage("/auto")).toBe(false);
  });
});
