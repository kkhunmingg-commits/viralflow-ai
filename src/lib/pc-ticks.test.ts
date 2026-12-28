import { afterEach, beforeEach, expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { tickedOnPc } from "./pc-ticks";

const OWNER = "11111111-1111-4111-8111-111111111111", HOST = "https://pc.tail1.ts.net";
beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 2000 }); vi.stubEnv("FLOW_WORKER_TOKEN", "t".repeat(64)); vi.stubEnv("FLOW_WORKER_OWNER_ID", OWNER); vi.stubEnv("VF_POSTING_ONLY", ""); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
const answers = (...list: Array<Response | null>) => vi.fn(async () => { const next = list.shift(); if (!next) throw new Error("down"); return next; });

test("the PC takes the round work while it answers", async () => {
  const pc = answers(Response.json({ ticked: true }));
  expect(await tickedOnPc(OWNER, pc as never, HOST)).toBe(true);
  expect(pc).toHaveBeenCalledWith(`${HOST}/api/flow-worker/tick`, expect.objectContaining({ headers: { authorization: `Bearer ${"t".repeat(64)}` } }));
});
test("a PC in the middle of a swap is asked once more", async () => {
  expect(await tickedOnPc(OWNER, answers(new Response("", { status: 502 }), Response.json({ ticked: true })) as never, HOST)).toBe(true);
});
test("Vercel does the work itself when the PC is off, does not know the call, or belongs to someone else", async () => {
  expect(await tickedOnPc(OWNER, answers(null, null) as never, HOST)).toBe(false);
  expect(await tickedOnPc(OWNER, answers(Response.json({ accounts: [] })) as never, HOST)).toBe(false);
  const pc = answers(Response.json({ ticked: true }));
  expect(await tickedOnPc("22222222-2222-4222-8222-222222222222", pc as never, HOST)).toBe(false);
  expect(await tickedOnPc(OWNER, pc as never, "")).toBe(false);
  vi.stubEnv("VF_POSTING_ONLY", "1"); // the PC itself
  expect(await tickedOnPc(OWNER, pc as never, HOST)).toBe(false);
  expect(pc).not.toHaveBeenCalled();
});
