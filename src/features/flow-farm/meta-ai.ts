import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FACE_PICTURE_MARK } from "@/features/channel-girl/marks";
import { claimedClipTask, expireStaleGenerating, readStateFile, saveStateFile, type ClaimedClip } from "./service";
import { CLIP_ENGINES, DEFAULT_CLIP_ENGINE, type ClipEngine, type MetaLogin } from "./meta-ai-contracts";

/**
 * 9 Dec 2026 (Lucky): Meta AI makes clips too. It has no API, but a subscription makes videos without a limit, so the
 * ViralFlow Chrome extension makes them in the owner's own Chrome on meta.ai, like a person would. Every kind of clip
 * that goes through the clip queue (ads/product clips, drama shots, presenter takes, AI-girl clips) can be made there.
 *
 * The owner picks the maker: Google Flow only (the PC worker, as before), Meta AI only, or both at once (each takes the
 * next queued clip, so the queue empties faster). The choice and Meta AI's sign-in state are one small private file.
 */
/** 14 Dec (Lucky): where the owner works: the computer (Chrome / Flow) or an Android phone on USB (makes and posts everywhere). */
export type WorkDevice = "PC" | "PHONE";
interface EngineFile { engine: ClipEngine; metaLogin?: MetaLogin; device?: WorkDevice; phoneLive?: boolean }
const enginePath = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/clip-engine.json`;
};

async function engineFile(admin: SupabaseClient, owner: string): Promise<EngineFile> {
  const file = await readStateFile<EngineFile>(admin, enginePath(owner)).catch(() => null);
  return { engine: file && CLIP_ENGINES.includes(file.engine) ? file.engine : DEFAULT_CLIP_ENGINE, ...(file?.metaLogin ? { metaLogin: file.metaLogin } : {}),
    ...(file?.device === "PHONE" ? { device: "PHONE" as const } : {}), ...(file?.phoneLive ? { phoneLive: true } : {}) };
}
export async function clipEngine(admin: SupabaseClient, owner: string) {
  const file = await engineFile(admin, owner);
  return { engine: file.engine, metaLogin: file.metaLogin ?? null, device: file.device ?? "PC" as WorkDevice, phoneLive: file.phoneLive === true };
}
export async function setWorkDevice(admin: SupabaseClient, owner: string, device: WorkDevice) {
  const file = await engineFile(admin, owner);
  await saveStateFile(admin, enginePath(owner), { ...file, device }, "clip_engine_not_saved");
}
/** 16 Dec (Lucky: "ถ้าผ่าน เปลี่ยนปุ่มเป็นโพสต์จริง"): phone jobs post for real instead of practice runs. */
export async function setPhoneLive(admin: SupabaseClient, owner: string, live: boolean) {
  const file = await engineFile(admin, owner);
  const { phoneLive: _old, ...rest } = file;
  void _old;
  await saveStateFile(admin, enginePath(owner), live ? { ...rest, phoneLive: true } : rest, "clip_engine_not_saved");
}
export async function setClipEngine(admin: SupabaseClient, owner: string, engine: ClipEngine) {
  const file = await engineFile(admin, owner);
  // Switching Meta AI on again means the owner looked at the sign-in: let the extension try once more.
  const metaLogin = engine !== "GOOGLE" && file.metaLogin?.state === "FAILED" ? undefined : file.metaLogin;
  await saveStateFile(admin, enginePath(owner), { engine, ...(metaLogin ? { metaLogin } : {}), ...(file.device ? { device: file.device } : {}), ...(file.phoneLive ? { phoneLive: true } : {}) }, "clip_engine_not_saved");
}
export async function setMetaLogin(admin: SupabaseClient, owner: string, login: Omit<MetaLogin, "checkedAt"> | null, now = new Date()) {
  const file = await engineFile(admin, owner);
  const next: EngineFile = { engine: file.engine, ...(file.device ? { device: file.device } : {}), ...(file.phoneLive ? { phoneLive: true } : {}), ...(login ? { metaLogin: { ...login, note: login.note?.slice(0, 200) ?? null, checkedAt: now.toISOString() } } : {}) };
  await saveStateFile(admin, enginePath(owner), next, "clip_engine_not_saved");
}

/**
 * 16 Dec (Lucky: Meta AI sat "paused" from one bad answer the night before while meta.ai was fine): a pause lasts one
 * hour, then the extension simply tries the next clip again; a failure pauses it for another hour.
 */
export const META_RETRY_MS = 60 * 60_000;
export const metaPaused = (login: MetaLogin | null | undefined, now = new Date()) =>
  login?.state === "FAILED" && now.getTime() - Date.parse(login.checkedAt) < META_RETRY_MS;
/** A clip Meta AI finished clears an old pause, so the page stops showing it. */
export async function clearMetaPause(admin: SupabaseClient, owner: string, now = new Date()) {
  const file = await engineFile(admin, owner);
  if (file.metaLogin?.state === "FAILED") await setMetaLogin(admin, owner, { state: "READY", note: null }, now);
}

/** Google Flow's PC worker gets no accounts while Meta AI alone makes the clips. */
export const googleMakesClips = (engine: ClipEngine) => engine !== "META";
/** After the PC worker's pass, clips no Google account can make are skipped, unless Meta AI is still making clips. */
export const skipWhenGoogleIsOut = (engine: ClipEngine) => engine === "GOOGLE";

/**
 * The extension's next clip, claimed in the same request as its regular check for posts (no extra calls to the site).
 * Nothing while Meta AI is off, or its sign-in failed until the owner presses "ลองใหม่".
 */
export async function claimMetaClip(admin: SupabaseClient, owner: string) {
  const { engine, metaLogin } = await engineFile(admin, owner);
  if (engine === "GOOGLE" || metaPaused(metaLogin)) return null;
  await expireStaleGenerating(admin, owner);
  await import("@/features/product-links/service").then(m => m.cancelStaleProductQueue(admin, owner)).catch(() => 0);
  const result = await admin.rpc("claim_meta_clip", { p_owner: owner, p_any: engine === "META", p_picture_mark: FACE_PICTURE_MARK, p_lease_seconds: 1500 });
  if (result.error) {
    // Database not updated yet (migration missing): stay quiet, Google Flow still works.
    if (/claim_meta_clip|PGRST202|42883/.test(`${result.error.message} ${(result.error as { code?: string }).code ?? ""}`)) return null;
    throw new Error("claim_failed");
  }
  return claimedClipTask(admin, owner, (result.data as ClaimedClip[] | null)?.[0]);
}

/** A clip claimed by Meta AI (no Google account on it), still being made. */
export async function assertMetaClip(admin: SupabaseClient, owner: string, clipId: string) {
  const row = await admin.from("flow_clips").select("status,flow_account_id").eq("owner_id", owner).eq("id", clipId).maybeSingle();
  const clip = row.data as { status: string; flow_account_id: string | null } | null;
  if (!clip || clip.status !== "GENERATING" || clip.flow_account_id) throw new Error("CLIP_NOT_GENERATING");
}
