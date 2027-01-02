import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { sharedFile, sharedState } from "./shared-state";

/**
 * 30 Dec: one change at a time to a small file that both server copies on the PC change (the website queues, the posting
 * copy takes the phones' reports): read, change and save as one step, so neither loses the other's change. A lock file on
 * the PC's own disk ties the two; inside one copy (and off the PC) a plain queue does.
 */
const STALE_MS = 20_000, WAIT_MS = 10_000;
const store = globalThis as typeof globalThis & { __vfLocks?: Map<string, Promise<unknown>> };
const lines = store.__vfLocks ??= new Map();
let dir: string | null | undefined;
export const useLockDir = (next: string | null | undefined) => { dir = next; };
const lockDir = () => dir === undefined ? process.env.VF_POSTING_ONLY !== undefined && process.platform === "win32" ? `${process.env.VF_MAIN_DIR || "D:\\vf-host"}\\state-stamps` : null : dir;

type Free = () => void | Promise<void>;
/** Long enough for a plan's step that picks a product; a server that died lets go after it. */
const SHARED_SECONDS = 90;
async function takeShared(name: string): Promise<Free> {
  const admin = (await import("./supabase/admin")).createAdminClient(), holder = randomUUID();
  for (const until = Date.now() + WAIT_MS; ;) {
    const got = await admin.rpc("take_state_lock", { p_name: name, p_holder: holder, p_seconds: SHARED_SECONDS });
    if (got.error) throw new Error("BUSY_TRY_AGAIN");
    if (got.data === true) return async () => { await admin.rpc("drop_state_lock", { p_name: name, p_holder: holder }); };
    if (Date.now() > until) throw new Error("BUSY_TRY_AGAIN");
    await new Promise(done => setTimeout(done, 400));
  }
}
async function take(name: string): Promise<Free> {
  if (sharedState() && sharedFile(name)) return takeShared(name);
  const at = lockDir();
  if (!at) return () => {};
  // Loaded by name so the build never traces the disk.
  const fs = process.getBuiltinModule("node:fs"), file = `${at}/lock-${createHash("sha256").update(name).digest("hex").slice(0, 40)}`;
  fs.mkdirSync(at, { recursive: true });
  for (const until = Date.now() + WAIT_MS; ;) {
    try { fs.closeSync(fs.openSync(file, "wx")); return () => { try { fs.unlinkSync(file); } catch { /* taken over as stale */ } }; }
    catch (error) {
      // Windows says EPERM for a file that is just being removed.
      if (!["EEXIST", "EPERM", "EACCES"].includes((error as { code?: string }).code ?? "")) throw error;
      try { if (Date.now() - fs.statSync(file).mtimeMs > STALE_MS) { fs.unlinkSync(file); continue; } } catch { /* gone: try again */ }
      if (Date.now() > until) throw new Error("BUSY_TRY_AGAIN");
      await new Promise(done => setTimeout(done, 40));
    }
  }
}
export async function oneAtATime<T>(name: string, change: () => Promise<T>): Promise<T> {
  const before = lines.get(name) ?? Promise.resolve();
  const mine = before.catch(() => {}).then(async () => { const free = await take(name); try { return await change(); } finally { await free(); } });
  lines.set(name, mine);
  try { return await mine; } finally { if (lines.get(name) === mine) lines.delete(name); }
}
