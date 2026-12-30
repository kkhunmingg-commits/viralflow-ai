import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import { claimStateFile, readStateFile, removeStateFile, saveStateFile } from "./service";
import { mayRemember, useStampDisk as setStampDisk } from "./state-memory";

const files = new Map<string, string>(), stamps = new Map<string, string>();
let downloads = 0, during: (() => void) | null = null;
const admin = { storage: { from: () => ({
  download: async (path: string) => { downloads++; const text = files.get(path); during?.(); return text === undefined ? { data: null, error: { message: "not found" } } : { data: new Blob([text]), error: null }; },
  upload: async (path: string, body: string, options: { upsert: boolean }) => { if (!options.upsert && files.has(path)) return { error: { message: "exists" } }; files.set(path, body); return { error: null }; },
  remove: async (paths: string[]) => { for (const p of paths) files.delete(p); return { error: null }; },
  info: async () => ({ data: null }),
}) } } as unknown as SupabaseClient;
const disk = { read: (n: string) => stamps.get(n) ?? "none", write: (n: string, v: string) => { stamps.set(n, v); } };
const path = "owner/x/channel-girl.json";
beforeEach(() => { files.clear(); stamps.clear(); downloads = 0; during = null; setStampDisk(disk); });
afterEach(() => { setStampDisk(undefined); vi.useRealTimers(); });

describe("30 Dec: state files remembered on the PC", () => {
  it("reads an unchanged file once, and never hands out a shared object", async () => {
    await saveStateFile(admin, path, { round: 1 }, "x");
    const first = await readStateFile<{ round: number }>(admin, path);
    first!.round = 99;
    expect(await readStateFile(admin, path)).toEqual({ round: 1 });
    expect(downloads).toBe(1);
  });
  it("sees a save, a claim and a removal at once, also one made by the other copy of the server", async () => {
    await saveStateFile(admin, path, { round: 1 }, "x"); await readStateFile(admin, path);
    await saveStateFile(admin, path, { round: 2 }, "x");
    expect(await readStateFile(admin, path)).toEqual({ round: 2 });
    // The other copy: its own memory, the same disk and store.
    files.set(path, JSON.stringify({ round: 3 })); for (const name of stamps.keys()) stamps.set(name, "other copy");
    expect(await readStateFile(admin, path)).toEqual({ round: 3 });
    await removeStateFile(admin, path);
    expect(await readStateFile(admin, path)).toBeNull();
    expect(await claimStateFile(admin, path, { at: 1 })).toBe(true);
    expect(await claimStateFile(admin, path, { at: 2 })).toBe(false);
    expect(await readStateFile(admin, path)).toEqual({ at: 1 });
  });
  it("does not keep what was read while someone was saving", async () => {
    files.set(path, JSON.stringify({ round: 1 }));
    const read = disk.read; let asked = "";
    setStampDisk({ ...disk, read: n => { asked = n; return read(n); } });
    during = () => { during = null; files.set(path, JSON.stringify({ round: 2 })); stamps.set(asked, "changed"); };
    expect(await readStateFile(admin, path)).toEqual({ round: 1 });
    expect(await readStateFile(admin, path)).toEqual({ round: 2 });
  });
  it("always reads fresh what decides a post or a stop", async () => {
    for (const fresh of ["affiliate-rotation.json", "affiliate-socials.json", "clip-engine.json", "rotation-locks/p-1.json", "phone-tokens.json", "something-new.json"].map(n => `owner/x/${n}`)) {
      expect(mayRemember(fresh)).toBe(false);
      await saveStateFile(admin, fresh, { stoppedAt: null }, "x"); await readStateFile(admin, fresh);
      // Pressed from anywhere, also another server that knows nothing of this PC's stamps.
      files.set(fresh, JSON.stringify({ stoppedAt: "now" }));
      expect(await readStateFile(admin, fresh)).toEqual({ stoppedAt: "now" });
    }
  });
  it("asks again after three minutes, and always without the PC's disk or when it fails", async () => {
    vi.useFakeTimers({ now: Date.now() });
    await saveStateFile(admin, path, { round: 1 }, "x"); await readStateFile(admin, path);
    files.set(path, JSON.stringify({ round: 2 }));
    vi.setSystemTime(Date.now() + 181_000);
    expect(await readStateFile(admin, path)).toEqual({ round: 2 });
    for (const none of [null, { read: () => { throw new Error("EIO"); }, write: () => { throw new Error("EIO"); } }]) {
      setStampDisk(none); downloads = 0;
      const said = vi.spyOn(console, "error").mockImplementation(() => {});
      await saveStateFile(admin, path, { round: 5 }, "x");
      await readStateFile(admin, path); await readStateFile(admin, path);
      expect(downloads).toBe(2);
      said.mockRestore();
    }
  });
});
