import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => files.has(path) ? JSON.parse(files.get(path)!) : null,
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
  removeStateFile: async (_: unknown, path: string) => { files.delete(path); }, claimStateFile: async () => true,
  clipSignedUrl: async () => "https://clip", closeClip: async () => {},
}));
const ranking = vi.fn();
vi.mock("@/features/affiliate/auto", async load => ({ ...await load<object>(), affiliateRanking: ranking }));
let admin: ReturnType<typeof fakeDb> & { rpc: ReturnType<typeof vi.fn> };
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));
import { fakeDb, type Row } from "@/test/fake-db";
import { oneAtATime, useLockDir } from "@/lib/pc-lock";
import { mayRemember } from "@/features/flow-farm/state-memory";
import { rankedForPhone, readAppPlans } from "./app-plan";
import { makePairCode, pairPhone, setPhoneAppLive } from "./phone-auth";
import { phoneMemory } from "./phone-memory";
import { phoneApp } from "./phone-route";

const owner = "00000000-0000-4000-8000-000000000001", serial = "app-serverphone1", acc = "11111111-1111-4111-8111-111111111111";
const KNOWN = new Set(["PLAN_LIVE_CHANGED", "BUSY_TRY_AGAIN", "PHONE_NOT_PAIRED"]);
const locks = new Map<string, string>(), gates = new Map<string, { quiet: boolean; live: boolean; owner: string; serial: string }>();
let token: string, clips: Row[];
const call = async (action: string, body?: unknown, options: { token?: string; gone?: 404 | 410 } = {}) => {
  const response = await phoneApp(new Request(`https://x.test/api/flow-worker/${action}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${options.token ?? token}`, "x-phone-agent": "224" }, body: body ? JSON.stringify(body) : undefined }), action, { headers: {}, known: KNOWN, home: () => "", gone: options.gone });
  return response && { status: response.status, body: await response.json() as Record<string, unknown> };
};
const ranked = (n: number, title = `Brand${n} โคมไฟ รุ่น Q${n}00`) => ({ rank: n, clipStatus: null, product: { product_id: `p${n}`, title, category: null, image_url: null, product_url: null, description: "x".repeat(900) } });

beforeEach(async () => {
  vi.stubEnv("VF_SHARED_STATE", "1"); files.clear(); locks.clear(); gates.clear(); ranking.mockReset(); clips = [];
  for (const map of Object.values(phoneMemory)) map.clear();
  const seen = new Date().toISOString();
  admin = Object.assign(fakeDb({ phone_devices: [{ id: "d1", owner_id: owner, serial, model: "CPH1969", accounts: { tiktok: ["rosie"] }, connected: true, last_seen_at: seen, updated_at: seen }], phone_post_jobs: [], product_link_clips: clips, flow_clips: [], tiktok_shop_products: [], tiktok_accounts: [{ id: acc, owner_id: owner, username: "rosie", display_name: "R" }] }), {
    rpc: vi.fn(async (name: string, p: Record<string, string & boolean>) => {
      if (name === "take_state_lock") { if (locks.has(p.p_name) && locks.get(p.p_name) !== p.p_holder) return { data: false, error: null }; locks.set(p.p_name, p.p_holder); return { data: true, error: null }; }
      if (name === "drop_state_lock") { if (locks.get(p.p_name) === p.p_holder) locks.delete(p.p_name); }
      if (name === "phone_gate_ask") { const g = gates.get(p.p_hash); return { data: g?.quiet ? { quiet: true, live: g.live } : { at: "now" }, error: null }; }
      if (name === "phone_gate_rest") gates.set(p.p_hash, { quiet: true, live: p.p_live, owner: p.p_owner, serial: p.p_serial });
      if (name === "phone_gate_open") for (const g of gates.values()) if (g.owner === p.p_owner && g.serial === p.p_serial) g.quiet = false;
      return { data: null, error: null };
    }),
  }) as unknown as typeof admin;
  token = (await pairPhone(admin, { code: await makePairCode(admin, owner), serial, model: "CPH1969" }))!.token;
  admin.rpc.mockClear();
});
afterEach(() => { vi.unstubAllEnvs(); useLockDir(undefined); });

describe("2 Jan 2027: the phone server works without the PC", () => {
  it("an idle phone is answered with one database call once nothing is waiting, until something changes", async () => {
    expect(await call("phone-state")).toMatchObject({ status: 200, body: { jobs: [] } });
    admin.rpc.mockClear();
    expect(await call("phone-state")).toEqual({ status: 200, body: { phoneLive: false, jobs: [] } });
    expect(admin.rpc.mock.calls.map(c => c[0])).toEqual(["phone_gate_ask"]);
    await setPhoneAppLive(admin, owner, serial, true);
    expect((await call("phone-state"))!.body.phoneLive).toBe(true);
  });
  it("without the switch the database is never asked about gates or locks", async () => {
    vi.stubEnv("VF_SHARED_STATE", ""); await call("phone-state"); await call("phone-state");
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(mayRemember(`owner/${owner}/phone-plans.json`)).toBe(true);
  });
  it("the shared files are not remembered on the PC's disk, others still are", () => {
    expect(mayRemember(`owner/${owner}/phone-plans.json`)).toBe(false); expect(mayRemember(`owner/${owner}/clip-stats.json`)).toBe(true);
  });
  it("a shared file's change holds the database lock and lets go, also after a failure; other files do not ask", async () => {
    const name = `owner/${owner}/phone-plans.json`;
    await oneAtATime(name, async () => { expect(locks.has(name)).toBe(true); });
    await expect(oneAtATime(name, async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(locks.size).toBe(0);
    admin.rpc.mockClear(); await oneAtATime(`owner/${owner}/clip-stats.json`, async () => {}); expect(admin.rpc).not.toHaveBeenCalled();
  });
  it("no change is made when the lock cannot be asked for", async () => {
    admin.rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    const change = vi.fn(); await expect(oneAtATime(`owner/${owner}/phone-plans.json`, change)).rejects.toThrow("BUSY_TRY_AGAIN"); expect(change).not.toHaveBeenCalled();
  });
  it("the app starts, sees and stops its own plan", async () => {
    expect(await call("phone-plan")).toMatchObject({ status: 200, body: { plan: null, choices: { live: false } } });
    const started = (await call("phone-plan", { do: "start", accounts: [acc] }))!;
    expect(started).toMatchObject({ status: 200, body: { plan: { running: true, live: false } } });
    const id = (started.body.plan as { id: string }).id;
    expect((await readAppPlans(admin, owner)).plans[serial]).toMatchObject({ id, live: false });
    expect(await call("phone-plan", { do: "stop", id })).toMatchObject({ body: { plan: { running: false } } });
  });
  it("never starts a plan that would post for real unless the app said so, nor a live one with the switch off", async () => {
    expect(await call("phone-plan", { do: "start", live: true, accounts: [acc] })).toEqual({ status: 409, body: { error: "PLAN_LIVE_CHANGED" } });
    await setPhoneAppLive(admin, owner, serial, true);
    expect(await call("phone-plan", { do: "start", accounts: [acc] })).toEqual({ status: 409, body: { error: "PLAN_LIVE_CHANGED" } });
    expect((await readAppPlans(admin, owner)).plans[serial]).toBeUndefined();
  });
  it("refuses another token, and says 410 for something gone so the app does not try the next address", async () => {
    expect((await call("phone-plan", undefined, { token: `vfp_${"z".repeat(43)}` }))!.status).toBe(401);
    expect((await call(`phone-pair`, { code: "ZZZZZZZZ", serial }, { gone: 410 }))!.status).not.toBe(404);
  });
  it("keeps the best products for half a day, without one posted since or another listing of its line", async () => {
    ranking.mockResolvedValue(Array.from({ length: 8 }, (_, i) => ranked(i + 1)));
    const at = new Date("2027-01-02T03:00:00Z"), later = (h: number) => new Date(at.getTime() + h * 3600_000);
    expect(await rankedForPhone(admin, owner, at)).toHaveLength(8);
    clips.push({ id: "c1", owner_id: owner, external_id: "p2", title: "Brand2 โคมไฟ รุ่น Q200", status: "READY", updated_at: later(1).toISOString() });
    expect((await rankedForPhone(admin, owner, later(2))).map(p => p.product.product_id)).toEqual(["p1", "p3", "p4", "p5", "p6", "p7", "p8"]);
    expect(ranking).toHaveBeenCalledTimes(1);
    await rankedForPhone(admin, owner, later(13)); expect(ranking).toHaveBeenCalledTimes(2);
    expect([...files.entries()].find(([k]) => k.includes("shortlist"))![1]).not.toContain("xxxx");
  });
});
