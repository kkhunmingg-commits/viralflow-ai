import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { sharedFile, sharedState } from "@/lib/shared-state";

/**
 * 30 Dec (Supabase free log allowance): the small state files were most of the server's storage calls, read again on every
 * check though they rarely change. On the owner's PC both server copies (website and posting) now keep a file's text and read
 * it again only after a change. What makes that safe is a stamp per file on the PC's own disk: every save, claim or removal
 * writes a new stamp before and after, whichever copy does it, and a remembered text counts only while its stamp is the same.
 * Three minutes at most, for a change made from anywhere else. Elsewhere, or when the disk does not answer: no memory at all.
 *
 * Only the files listed here. Everything that decides a post or a stop is read fresh every time: the plans
 * (affiliate-rotation.json, affiliate-socials.json), clip-engine.json, the claims in rotation-locks and phone tokens.
 */
const REMEMBERED = [/^tokens\/[^/]+\.json$/, /^owner\/[^/]+\/(worker-token|flow-logins|channel-girl|clip-stats|custom-presenters|product-presenters|photo-picks|shopee-precheck)\.json$/,
  /^owner\/[^/]+\/shopee-offers\/[^/]+\.json$/, /^owner\/[^/]+\/phone-practice\/[^/]+\.json$/,
  // A phone's own plan: every change goes through the PC's stamps, and the switch that lets it post is read fresh.
  /^owner\/[^/]+\/phone-plans\.json$/, /^owner\/[^/]+\/phone-use\.json$/];
export const mayRemember = (path: string) => !(sharedState() && sharedFile(path)) && REMEMBERED.some(p => p.test(path));
const MAX_AGE_MS = 3 * 60_000, MAX_FILES = 300;
type Kept = { text: string; stamp: string; at: number };
const store = globalThis as typeof globalThis & { __vfState?: Map<string, Kept> };
const kept = store.__vfState ??= new Map();

export interface StampDisk { read(name: string): string; write(name: string, value: string): void }
let disk: StampDisk | null | undefined;
/** Loaded by name so the build never traces the disk. */
function pcDisk(): StampDisk | null {
  if (process.env.VF_POSTING_ONLY === undefined || process.platform !== "win32") return null;
  try {
    const fs = process.getBuiltinModule("node:fs"), dir = `${process.env.VF_MAIN_DIR || "D:\\vf-host"}\\state-stamps`;
    fs.mkdirSync(dir, { recursive: true });
    return {
      read: name => { try { return fs.readFileSync(`${dir}\\${name}`, "utf8"); } catch (error) { if ((error as { code?: string }).code === "ENOENT") return "none"; throw error; } },
      write: (name, value) => fs.writeFileSync(`${dir}\\${name}`, value),
    };
  } catch { return null; }
}
const theDisk = () => disk === undefined ? disk = pcDisk() : disk;
export function useStampDisk(next: StampDisk | null | undefined) { disk = next; kept.clear(); }
const nameOf = (path: string) => createHash("sha256").update(path).digest("hex").slice(0, 40);

/** The file's stamp now, or null when this server keeps nothing. Taken before the file is read. */
export function stateStamp(path: string) {
  if (!mayRemember(path)) return null;
  try { return theDisk()?.read(nameOf(path)) || null; } catch { return null; }
}
export function rememberedState(path: string, stamp: string | null, now = Date.now()) {
  const hit = stamp ? kept.get(path) : undefined;
  return hit && hit.stamp === stamp && now - hit.at < MAX_AGE_MS && now >= hit.at ? hit.text : null;
}
/** Only when nothing was saved while it was being read. */
export function rememberState(path: string, stamp: string | null, text: string, now = Date.now()) {
  if (!stamp || stateStamp(path) !== stamp) return;
  if (kept.size >= MAX_FILES) kept.clear();
  kept.set(path, { text, stamp, at: now });
}
/** Around every change of a state file, also one that failed (it may have reached the store). */
export async function changingState<T>(path: string, change: () => Promise<T>): Promise<T> {
  if (!mayRemember(path)) return change();
  const mark = () => {
    kept.delete(path);
    try { theDisk()?.write(nameOf(path), randomUUID()); } catch (error) { console.error("[state] stamp not written", (error as { code?: string }).code ?? ""); }
  };
  mark();
  try { return await change(); } finally { mark(); }
}
