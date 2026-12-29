import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { ClipCheck, RotationMark } from "./rotation-plan";

/**
 * 30 Dec (Lucky: "ไม่ทำให้ meta ai ตรวจเองเลยไม่ได้หรอ", "ระบบต้องใช้ได้ทุกเครื่องเหมือนกัน … มีระบบกลางตรวจสอบ"): every
 * finished auto-post clip is checked by Meta AI in the owner's own Chrome, the same on every computer. ViralFlow sends
 * the question and two pictures (the clip's sheet of frames and the listing photo); Meta AI answers in a new chat; the
 * rules that turn the answer into pass or fail are here, one set for everyone.
 *
 * META_CHECK_ENFORCE off: the answer is only kept (rotation.metaCheck) to be compared with what people saw, nothing is
 * held. On: it is also the clip's check (rotation.checked), so a failed clip is held and replaced.
 */
export const META_CHECK_ENFORCE = false;
/** Clips finished within this time are checked (also those already posted, while the check is only being tried). */
const CHECK_SINCE_MS = 24 * 60 * 60_000;
/** A check handed out and not answered is handed out again after this. */
const CLAIM_MS = 10 * 60_000;
/**
 * 30 Dec (Supabase free egress, a posting day under 130 MB): each check reads about 0.2 MB of frames from Supabase; the
 * listing photo comes from the shop (a saved copy of at most 0.4 MB only when that fails). On trial at most this many a day.
 */
export const TRIAL_CHECKS_A_DAY = 40;
/**
 * 30 Dec (coordinator): the 43 clips of 29 Dec the question was tuned on (plan 32192a39, stopped) never count in the
 * trial; only clips finished after it.
 */
const TRIAL_FROM = "2026-12-29T18:00:00Z";
const TUNED_PLAN = "32192a39";
/** A saved listing photo is sent only when it is this small; otherwise the shop's own address is used (no Supabase). */
const SAVED_PHOTO_MAX = 400_000;
/** Tries per clip file before it is left unchecked. */
const MAX_TRIES = 2;

/** The question (29-30 Dec: tried on 43 clips of 29 Dec, 12 of 15 wrong ones caught). */
export function checkQuestion(listingName: string) {
  const name = listingName.replace(/["\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  return "Picture 1: frames of a short advertising video. Picture 2: the real photo from the shop listing. Listing name: " +
    `"${name}". ` +
    "Step 1. From the listing name and photo, write the 3 features a buyer cares about most (for example: brand, kind of " +
    "product, corded or cordless, how many pieces in the set, shoe style, what is in the box). " +
    "Step 2. For each feature write one line: the feature, then YES, NO or NOT SHOWN (does the video show the same?). " +
    "Step 3. Reply RESULT- and one word. DIFFERENT if the brand is different, or it is another kind of product or model, or " +
    "a feature from step 1 is clearly NO (it would mislead a buyer). SAME if they match and only small things differ " +
    "(colour shade, pattern, angle, light, background, button places, a slightly different bottle shape). UNSURE only if " +
    "the pictures cannot tell. Do not make a picture or a video.";
}

/** What a buyer is told the listing holds: a count, a set, a pack, what is in the box. */
const CONTENTS = /\b(set|sets|pieces?|pcs|pack|packs|pair|pairs|count|quantity|contents?|in the box|inside|bundle|units?|items?)\b|ชิ้น|เซ็ต|ชุด|แพ็ค|กล่อง|คู่/i;

export type CheckWord = "SAME" | "DIFFERENT" | "UNSURE";
/**
 * ViralFlow's rule on Meta AI's answer. The last RESULT- word counts. 29 Dec: Meta said SAME while the video never showed
 * the set of 2 or the brownies in the box ("NOT SHOWN"): a count, set or contents the listing promises and the video does
 * not show is UNSURE here. Only SAME passes.
 */
export function checkVerdict(reply: string): { word: CheckWord; ok: boolean; why: string } {
  const text = String(reply ?? "");
  const words = [...text.toUpperCase().matchAll(/RESULT-\s*\**\s*(SAME|DIFFERENT|UNSURE)/g)].map(m => m[1] as CheckWord);
  let word: CheckWord = words.length ? words[words.length - 1] : "UNSURE";
  const unshown = text.split(/\n|(?<=\.)\s+/).find(line => /NOT\s+SHOWN/i.test(line) && CONTENTS.test(line));
  if (word === "SAME" && unshown) word = "UNSURE";
  const reason = (word === "UNSURE" && unshown ? unshown : (/RESULT-[^\n]*/i.exec(text)?.[0] ?? (words.length ? "" : "no RESULT- word")))
    .replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
  return { word, ok: word === "SAME", why: `Meta AI: ${word}${reason ? ` · ${reason}` : ""}`.slice(0, 160) };
}

/** Meta AI's answer, kept on the clip (rotation.metaCheck). */
export interface MetaCheckMark { clipId: string; at: string; tries: number; claimedAt?: string; word?: CheckWord; ok?: boolean; why?: string; reply?: string; skip?: string }

interface Row { id: string; final_clip_id: string | null; title: string; image_paths: string[] | null; ready_at: string | null; handed: string | null; mc: MetaCheckMark | null;
  external_id: string | null; plan: string | null }

/**
 * The next clip for Meta AI to check, asked on the extension's regular check (no extra calls). Unposted clips first,
 * newest first. Returns the question and two short links, or null.
 */
export async function claimMetaCheck(admin: SupabaseClient, owner: string, now = new Date()) {
  const since = new Date(Math.max(now.getTime() - CHECK_SINCE_MS, Date.parse(TRIAL_FROM))).toISOString();
  const rows = ((await admin.from("product_link_clips").select("id,final_clip_id,title,image_paths,external_id,ready_at,plan:script->rotation->>plan,handed:script->rotation->>handedAt,mc:script->rotation->metaCheck")
    .eq("owner_id", owner).not("script->rotation->>plan", "is", null).not("final_clip_id", "is", null).gte("ready_at", since)
    .in("status", ["REVIEW", "APPROVED", "PUBLISHING", "PUBLISHED"]).is("script->rotation->>error", null)
    .order("ready_at", { ascending: false }).limit(60)).data ?? []) as unknown as Row[];
  const open = (r: Row) => {
    const mc = r.mc && r.mc.clipId === r.final_clip_id ? r.mc : null;
    if (!mc) return true;
    if (mc.word || mc.skip || mc.tries >= MAX_TRIES) return false;
    return !mc.claimedAt || now.getTime() - Date.parse(mc.claimedAt) > CLAIM_MS;
  };
  if (!META_CHECK_ENFORCE && rows.filter(r => r.mc && Date.parse(r.mc.at) > now.getTime() - CHECK_SINCE_MS).length >= TRIAL_CHECKS_A_DAY) return null;
  const list = rows.filter(r => r.final_clip_id && !String(r.plan ?? "").startsWith(TUNED_PLAN) && open(r)).sort((a, b) => Number(!!a.handed) - Number(!!b.handed));
  const { countedSignedLink } = await import("@/lib/storage-egress");
  const { clipSheetPath } = await import("@/features/product-links/service");
  for (const row of list.slice(0, 3)) {
    const before = row.mc && row.mc.clipId === row.final_clip_id ? row.mc : null;
    const mark: MetaCheckMark = { clipId: row.final_clip_id!, at: now.toISOString(), tries: (before?.tries ?? 0) + 1, claimedAt: now.toISOString() };
    if (!(await saveMark(admin, owner, row.id, mark, before?.claimedAt ?? null))) continue;
    const sheetUrl = await countedSignedLink(admin, "video-assets", clipSheetPath(owner, row.final_clip_id!)).catch(() => null);
    // The listing photo from the shop's own address (the owner's Chrome downloads it, nothing from Supabase); a saved copy
    // only when the shop has none, or its address failed on the first try, and only a small one.
    const shop = mark.tries === 1 ? await shopPhoto(admin, owner, row.external_id).catch(() => null) : null;
    const saved = (row.image_paths ?? []).find(p => p.startsWith(`owner/${owner}/`));
    const photoUrl = !sheetUrl ? null : shop ?? (saved ? await countedSignedLink(admin, "video-assets", saved, SAVED_PHOTO_MAX).catch(() => null) : null);
    if (!sheetUrl || !photoUrl) {
      await saveMark(admin, owner, row.id, { ...mark, claimedAt: undefined, skip: !sheetUrl ? "no clip sheet" : "no listing photo" }, mark.claimedAt!).catch(() => false);
      continue;
    }
    return { jobId: row.id, clipId: row.final_clip_id!, title: row.title.slice(0, 160), question: checkQuestion(row.title), sheetUrl, photoUrl, ...(shop ? { photoFromShop: true } : {}) };
  }
  return null;
}

/** The showcase's photo of the product (TikTok's own image address), when it is one the extension may download. */
async function shopPhoto(admin: SupabaseClient, owner: string, productId: string | null) {
  if (!productId) return null;
  const row = (await admin.from("tiktok_shop_products").select("image_url").eq("owner_id", owner).eq("product_id", productId).limit(1).maybeSingle()).data as { image_url: string | null } | null;
  const url = row?.image_url ?? "";
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.port && !u.username && SHOP_IMAGE_HOSTS.test(u.hostname) ? url : null;
  } catch { return null; }
}
/** The image hosts the extension may download from (workers/flow-browser/extension.mjs SHOP_IMAGES). */
export const SHOP_IMAGE_HOSTS = /(^|\.)(ibyteimg\.com|byteimg\.com|tiktokcdn\.com|tiktokcdn-(?:us|eu)\.com|susercontent\.com)$/i;

/** Writes rotation.metaCheck when the one before is still the one read (two Chromes never take the same check). */
async function saveMark(admin: SupabaseClient, owner: string, jobId: string, mark: MetaCheckMark, claimedBefore: string | null, checked?: ClipCheck) {
  const row = (await admin.from("product_link_clips").select("script").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as
    { script: Record<string, unknown> & { rotation?: RotationMark & { metaCheck?: MetaCheckMark } } } | null;
  const rotation = row?.script.rotation;
  if (!rotation) return false;
  const was = rotation.metaCheck && rotation.metaCheck.clipId === mark.clipId ? rotation.metaCheck.claimedAt ?? null : null;
  if (was !== claimedBefore) return false;
  const clean = Object.fromEntries(Object.entries(mark).filter(([, v]) => v !== undefined)) as unknown as MetaCheckMark;
  let query = admin.from("product_link_clips").update({ script: { ...row.script, rotation: { ...rotation, metaCheck: clean, ...(checked ? { checked } : {}) } } })
    .eq("owner_id", owner).eq("id", jobId);
  query = claimedBefore ? query.eq("script->rotation->metaCheck->>claimedAt", claimedBefore) : query;
  const saved = (await query.select("id")).data as unknown[] | null;
  return Boolean(saved?.length);
}

export const metaCheckReportSchema = z.object({
  jobId: z.uuid(), clipId: z.uuid(),
  reply: z.string().max(8000).optional(),
  error: z.string().trim().max(300).optional(),
});

/** Meta AI's answer (or why there was none) for a check this Chrome took. */
export async function reportMetaCheck(admin: SupabaseClient, owner: string, input: z.infer<typeof metaCheckReportSchema>, now = new Date()) {
  const row = (await admin.from("product_link_clips").select("final_clip_id,mc:script->rotation->metaCheck").eq("owner_id", owner).eq("id", input.jobId).maybeSingle()).data as
    { final_clip_id: string | null; mc: MetaCheckMark | null } | null;
  const mc = row?.mc;
  if (!row || row.final_clip_id !== input.clipId || !mc || mc.clipId !== input.clipId || !mc.claimedAt || mc.word) return { ok: false };
  if (!input.reply?.trim()) {
    // No answer: handed out again later (MAX_TRIES in all).
    await saveMark(admin, owner, input.jobId, { clipId: mc.clipId, at: now.toISOString(), tries: mc.tries, why: (input.error ?? "no answer").slice(0, 160) }, mc.claimedAt);
    return { ok: true };
  }
  const verdict = checkVerdict(input.reply);
  const mark: MetaCheckMark = { clipId: mc.clipId, at: now.toISOString(), tries: mc.tries, word: verdict.word, ok: verdict.ok, why: verdict.why, reply: input.reply.slice(-600) };
  const checked: ClipCheck | undefined = META_CHECK_ENFORCE ? { clipId: mc.clipId, ok: verdict.ok, at: now.toISOString(), by: "meta-ai", ...(verdict.ok ? {} : { why: verdict.why }) } : undefined;
  const saved = await saveMark(admin, owner, input.jobId, mark, mc.claimedAt, checked);
  return { ok: saved, word: verdict.word };
}
