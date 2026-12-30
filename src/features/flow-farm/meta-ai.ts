import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FACE_PICTURE_MARK } from "@/features/channel-girl/marks";
import { claimedClipTask, expireStaleGenerating, readStateFile, saveStateFile, type ClaimedClip } from "./service";
import { CLIP_ENGINES, DEFAULT_CLIP_ENGINE, META_RETRY_MS, metaPauseEnds, noVideoPause, otherBrowserWorks, type ClipEngine, type MetaLogin, type MetaMaker } from "./meta-ai-contracts";
import { simplePrompt } from "@/features/product-links/retry";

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
export { META_RETRY_MS };
export const metaPaused = (login: MetaLogin | null | undefined, now = new Date()) => {
  const ends = metaPauseEnds(login);
  return ends !== null && now.getTime() < ends;
};
/** A clip Meta AI finished clears an old pause, so the page stops showing it. */
export async function clearMetaPause(admin: SupabaseClient, owner: string, now = new Date()) {
  const file = await engineFile(admin, owner);
  if (file.metaLogin?.state === "FAILED") await setMetaLogin(admin, owner, { state: "READY", note: null }, now);
}

/**
 * Meta AI answered "no video" to this take. On a short pause the take goes to the back of the queue, so the next one
 * tried shows whether it was that prompt or the account; its mark keeps this answer out of the take's own two-strikes
 * rule (failClip), and a 60 s take ("ONE PLACE") goes again with the shorter prompt.
 */
export async function pauseForNoVideo(admin: SupabaseClient, owner: string, clipId: string, reason: string, before: string | null, now = new Date()) {
  const since = new Date(now.getTime() - 3 * 60 * 60_000).toISOString();
  const lately = await admin.from("flow_clips").select("id").eq("owner_id", owner).is("flow_account_id", null)
    .in("kind", ["PRODUCT_SHOT", "DRAMA_SHOT"]).gte("ready_at", since).limit(1);
  const file = await engineFile(admin, owner);
  const pause = noVideoPause(file.metaLogin, !!lately.data?.length, now);
  await setMetaLogin(admin, owner, { state: "FAILED", note: reason, until: pause.until, streak: pause.streak }, now);
  if (!pause.short || /META_NO_VIDEO/.test(before ?? "")) return;
  const row = (await admin.from("flow_clips").select("prompt").eq("owner_id", owner).eq("id", clipId).maybeSingle()).data as { prompt: string } | null;
  await admin.from("flow_clips").update({ error: `รอลองใหม่: ${reason}`.slice(0, 300), created_at: now.toISOString(),
    ...(row?.prompt.includes("\nONE PLACE:") ? { prompt: simplePrompt(row.prompt) } : {}) }).eq("owner_id", owner).eq("id", clipId).eq("status", "QUEUED");
}

/**
 * 30 Dec (coordinator): Meta AI said its quota for making media is used up. Clip making on this sign-in pauses until the
 * end it gives (else a growing wait, see limitPause); the take goes back to the queue in its place, not counted as a try,
 * so neither it nor its product is blamed. The reason is shown with the pause (metaLogin.note) and on the take.
 */
export async function pauseForLimit(admin: SupabaseClient, owner: string, clipId: string, reason: string, now = new Date()) {
  const { limitPause } = await import("./meta-ai-contracts");
  const file = await engineFile(admin, owner);
  const line = reason.replace(/^META_LIMIT:?\s*/, "");
  const pause = limitPause(file.metaLogin, line, now);
  const ends = new Date(pause.until).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const note = `META_LIMIT: Meta AI แจ้งว่าโควต้าสร้างคลิปหมด หยุดสร้างถึง ${ends}${pause.dated ? "" : " แล้วลองใหม่"}${line ? ` (${line.slice(0, 120)})` : ""}`;
  await setMetaLogin(admin, owner, { state: "FAILED", note, until: pause.until, streak: pause.streak }, now);
  const saved = await admin.from("flow_clips").update({ status: "QUEUED", flow_account_id: null, lease_until: null, error: `รอโควต้า Meta AI ถึง ${ends}`.slice(0, 300), updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("id", clipId).eq("status", "GENERATING");
  if (saved.error) throw new Error("flow_clip_not_saved");
  return pause;
}

const makerPath = (owner: string) => enginePath(owner).replace("clip-engine", "meta-maker");
export async function noteMadeBy(admin: SupabaseClient, owner: string, id: string, now = new Date()) {
  await saveStateFile(admin, makerPath(owner), { id, at: now.toISOString(), handed: 0 } satisfies MetaMaker, "meta_maker_not_saved");
}
/**
 * "No video" or signed out from a copy of the extension while another one is working: the take goes back to the end of
 * the queue, is not counted as a try, and nothing is paused. False: handle it as always.
 */
export async function handToWorkingBrowser(admin: SupabaseClient, owner: string, clipId: string, reason: string, id: string | null, now = new Date()) {
  if (!id) return false;
  const maker = await readStateFile<MetaMaker>(admin, makerPath(owner)).catch(() => null);
  if (!otherBrowserWorks(maker, id, now)) return false;
  await saveStateFile(admin, makerPath(owner), { ...maker!, handed: maker!.handed + 1 }, "meta_maker_not_saved");
  const saved = await admin.from("flow_clips").update({ status: "QUEUED", flow_account_id: null, lease_until: null, error: `รอลองใหม่: ${reason}`.slice(0, 300),
    created_at: now.toISOString(), updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", clipId).eq("status", "GENERATING");
  if (saved.error) throw new Error("flow_clip_not_saved");
  return true;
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
  const row = (result.data as Array<ClaimedClip & { tiktok_account_id?: string }> | null)?.[0];
  const task = await claimedClipTask(admin, owner, row);
  if (!task || !row) return task;
  const thread = await metaThreadFor(admin, owner, row).catch(() => null);
  return thread ? { ...task, thread } : task;
}

/** The presenter's words in a product take (the PERSON line of Meta's prompt, or the PRESENTER line of Flow's). */
export function presenterWords(prompt: string) {
  return (/^(?:PERSON|PRESENTER \(identical in every shot\)): ([^;.\n]{5,300})/m.exec(prompt)?.[1] ?? "").trim() || null;
}
/**
 * 24 Dec (Lucky: "ไม่เปลี่ยนโพส เพื่อให้พรีเซนเตอร์คนนี้ล็อคกับบัญชีนี้"): every product take of one account and one
 * presenter goes into the same Meta AI chat. The key changes when the account's presenter changes (other words), so a
 * new presenter starts a new chat, which first shows Meta AI who she is. `face`: she is a presenter made on the AI-girl
 * page, so the chat starts with a picture from her approved sample clip.
 */
async function metaThreadFor(admin: SupabaseClient, owner: string, clip: ClaimedClip & { tiktok_account_id?: string }) {
  if (clip.kind !== "PRODUCT_SHOT" || !clip.tiktok_account_id) return null;
  const who = presenterWords(clip.prompt);
  if (!who) return null;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${clip.tiktok_account_id}:${who}`)));
  const key = [...digest.slice(0, 10)].map(b => b.toString(16).padStart(2, "0")).join("");
  const own = await import("@/features/product-links/presenter-choice").then(m => m.accountCustomPresenter(admin, owner, clip.tiktok_account_id!)).catch(() => null);
  return { key, who, face: !!own && own.description.replace(/[;"“”]/g, ",").replace(/\s+/g, " ").trim() === who };
}

/** A signed link to the sample clip of the presenter a Meta take shows (null when she has none, or the video budget is used up). */
export async function presenterFaceLink(admin: SupabaseClient, owner: string, clipId: string) {
  const row = await admin.from("flow_clips").select("tiktok_account_id,kind").eq("owner_id", owner).eq("id", clipId).maybeSingle();
  const clip = row.data as { tiktok_account_id: string; kind: string } | null;
  if (!clip || clip.kind !== "PRODUCT_SHOT") return null;
  const own = await import("@/features/product-links/presenter-choice").then(m => m.accountCustomPresenter(admin, owner, clip.tiktok_account_id)).catch(() => null);
  if (!own) return null;
  const sample = await import("@/features/custom-presenters/service").then(m => m.presenterSampleClip(admin, owner, own.id)).catch(() => null);
  if (!sample) return null;
  // Counted toward the cycle's video budget like any preview (src/lib/storage-egress.ts rules); refused past it.
  return import("./service").then(m => m.clipSignedUrl(admin, owner, sample, false, true)).catch(() => null);
}

/** A clip claimed by Meta AI (no Google account on it), still being made. */
export async function assertMetaClip(admin: SupabaseClient, owner: string, clipId: string) {
  const row = await admin.from("flow_clips").select("status,flow_account_id").eq("owner_id", owner).eq("id", clipId).maybeSingle();
  const clip = row.data as { status: string; flow_account_id: string | null } | null;
  if (!clip || clip.status !== "GENERATING" || clip.flow_account_id) throw new Error("CLIP_NOT_GENERATING");
}
