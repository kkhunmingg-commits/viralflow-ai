import "server-only";
import { createHash } from "node:crypto";

/**
 * 31 Dec 2026 ("คอมทำคลิป มือถือโพสต์"): a finished clip goes from the computer that made it to the phone through the PC that
 * serves ViralFlow, on its own disk, never through Supabase. Kept three days, only on that PC (elsewhere: nothing is kept).
 */
const KEEP_MS = 3 * 86_400_000;
export const MAX_CLIP_BYTES = 40_000_000;
let place: string | null | undefined;
export const useClipFolder = (next: string | null | undefined) => { place = next; };
const folder = () => place === undefined ? process.env.VF_POSTING_ONLY !== undefined && process.platform === "win32" ? `${process.env.VF_MAIN_DIR || "D:\\vf-host"}\\phone-clips` : null : place;
// Loaded by name so the build never traces the disk.
const disk = () => process.getBuiltinModule("node:fs");
const nameOf = (clipId: string) => { if (!/^[0-9a-f-]{36}$/i.test(clipId)) throw new Error("INVALID_CLIP"); return `${clipId.toLowerCase()}.mp4`; };

export function hasClipFile(clipId: string, bytes: number) {
  const at = folder();
  if (!at) return false;
  try { return disk().statSync(`${at}/${nameOf(clipId)}`).size === bytes; } catch { return false; }
}
export async function readClipFile(clipId: string): Promise<Uint8Array | null> {
  const at = folder();
  return at ? disk().promises.readFile(`${at}/${nameOf(clipId)}`).then(b => new Uint8Array(b), () => null) : null;
}
/** Only the very file the plan asked for. */
export async function saveClipFile(clip: { clipId: string; sha256: string; bytes: number }, data: Uint8Array, now = Date.now()) {
  const at = folder(), fs = disk().promises;
  if (!at) throw new Error("NO_CLIP_FOLDER");
  if (data.byteLength !== clip.bytes || createHash("sha256").update(data).digest("hex") !== clip.sha256.toLowerCase()) throw new Error("CHECKSUM_MISMATCH");
  await fs.mkdir(at, { recursive: true });
  const path = `${at}/${nameOf(clip.clipId)}`, part = `${path}.${crypto.randomUUID()}.part`;
  await fs.writeFile(part, data);
  try { await fs.rename(part, path); } catch (error) { await fs.rm(part, { force: true }); throw error; }
  for (const name of await fs.readdir(at)) {
    if (!/^[0-9a-f-]{36}\.mp4(\..*\.part)?$/.test(name)) continue; // only files this module wrote
    const old = await fs.stat(`${at}/${name}`).then(s => now - s.mtimeMs > KEEP_MS, () => false);
    if (old) await fs.rm(`${at}/${name}`, { force: true }).catch(() => {});
  }
}
