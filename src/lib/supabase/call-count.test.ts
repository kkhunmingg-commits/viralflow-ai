import { describe, expect, it, vi } from "vitest";
import { callKind, countedFetch, countingOptions, noteCall } from "./call-count";

const B = "https://x.supabase.co";
describe("Supabase calls counted on the PC", () => {
  it("names the table or service, never an id, a filter or a path", () => {
    expect(callKind("get", `${B}/rest/v1/flow_clips?select=id&owner_id=eq.secret`)).toBe("GET rest/flow_clips");
    expect(callKind("POST", `${B}/rest/v1/rpc/spend_video_egress`)).toBe("POST rpc/spend_video_egress");
    expect(callKind("GET", `${B}/storage/v1/object/flow-farm-state/owner/abc/phone.json`)).toBe("GET state/abc/phone.json");
    expect(callKind("GET", `${B}/storage/v1/object/flow-farm-state/owner/79a1dabd-d076-45e4-bd5f-b4edffd75c13/rotation.json`)).toBe("GET state/owner/rotation.json");
    expect(callKind("GET", `${B}/storage/v1/object/flow-farm-state/tokens/${"a1".repeat(32)}.json`)).toBe("GET state/tokens/*");
    expect(callKind("GET", `${B}/storage/v1/object/info/flow-farm-state/owner/79a1dabd-d076-45e4-bd5f-b4edffd75c13/plan.json`)).toBe("GET state/info/owner/plan.json");
    expect(callKind("GET", `${B}/storage/v1/object/other-secret/owner`)).toBe("GET storage/object");
    expect(callKind("GET", `${B}/auth/v1/user`)).toBe("GET auth/user");
  });
  it("writes one line every 10 minutes", () => {
    const log = vi.fn();
    noteCall("GET rest/a", 1_000, log); noteCall("GET rest/a", 2_000, log); noteCall("GET rest/b", 3_000, log);
    expect(log).not.toHaveBeenCalled();
    noteCall("GET rest/a", 1_000 + 600_000, log);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('"total":3,"kinds":{"GET rest/a":2,"GET rest/b":1}');
  });
  it("passes the call on unchanged, and is off outside the PC", async () => {
    const real = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    const init = { method: "PATCH", headers: { a: "b" } };
    await countedFetch(`${B}/rest/v1/t`, init);
    expect(real).toHaveBeenCalledWith(`${B}/rest/v1/t`, init);
    real.mockRestore();
    vi.stubEnv("VF_POSTING_ONLY", undefined); expect(countingOptions()).toEqual({});
    vi.stubEnv("VF_POSTING_ONLY", "0"); expect(countingOptions()).toEqual({ global: { fetch: countedFetch } });
    vi.unstubAllEnvs();
  });
});
