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
 * 30 Dec (Lucky: "ห้ามมีปัญหาเด็ดขาด", Supabase free egress): a check reads no file from Supabase: the clip's sheet comes
 * from the clip maker on the owner's computer, the listing photo from the shop. Only small text goes through the database.
 * At most CHECKS_A_DAY checks a Bangkok day are handed out, for every user together (egress_budget row
 * "meta-check-n-<day>", each try counts); then none until the next day, while making and posting go on as before.
 */
export const CHECKS_A_DAY = 40;
/** A clip whose sheet is not on the computer of the Chrome that asked waits this long before it is offered again. */
const AWAY_MS = 6 * 60 * 60_000;
export const checkDay = (now: Date) => new Date(now.getTime() + 7 * 60 * 60_000).toISOString().slice(0, 10);
/** After a look that found nothing to check, this owner's list is not read again for a while (fewer database reads). */
const IDLE_MS = 30 * 60_000;
const idleStore = globalThis as typeof globalThis & { __vfCheckIdle?: Map<string, number> };
const idleUntil = idleStore.__vfCheckIdle ??= new Map();
export const resetCheckIdle = () => idleUntil.clear();
/** A check was just asked for: this owner's list is read again on the next call. */
export const checkWaits = (owner: string) => { idleUntil.delete(owner); };
/**
 * 30 Dec (coordinator): the 43 clips of 29 Dec the question was tuned on (plan 32192a39, stopped) never count in the
 * trial; only clips finished after it.
 */
const TRIAL_FROM = "2026-12-29T18:00:00Z";
const TUNED_PLAN = "32192a39";
/** Tries per clip file before it is left unchecked. */
const MAX_TRIES = 2;

/** The question (29-30 Dec: tried on 43 clips of 29 Dec, 12 of 15 wrong ones caught). */
/**
 * 30 Dec (phone tests: Meta AI on Android takes one picture per share): "joined" is one picture with the clip's frames on
 * top (labelled CLIP) and the shop photo below (labelled SHOP PHOTO). Its answers are kept apart and never pass or hold a
 * clip until that form has had its own trial (JOINED_ENFORCE).
 */
export type CheckForm = "two" | "joined";
export const JOINED_ENFORCE = false;
export function checkQuestion(listingName: string, form: CheckForm = "two") {
  // 30 Dec (Madame Fin "**NEW Package**"): formatting marks go, or Meta AI shows them as bold and the app cannot tell
  // the question from the answer.
  const name = listingName.replace(/[*_`~#]+/g, " ").replace(/["\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  const pictures = form === "joined"
    ? "The picture has two parts. Top, labelled CLIP: frames of a short advertising video. Bottom, labelled SHOP PHOTO: the real photo from the shop listing. Listing name: "
    : "Picture 1: frames of a short advertising video. Picture 2: the real photo from the shop listing. Listing name: ";
  return pictures +
    `"${name}". ` +
    "Step 1. From the listing name and photo, write the 3 features a buyer cares about most (for example: brand, kind of " +
    "product, corded or cordless, how many pieces in the set, shoe style, what is in the box). " +
    "Step 2. For each feature write one line: the feature, then YES, NO or NOT SHOWN (does the video show the same?); after " +
    "a NO, the video frames where it differs (count the frames left to right, top to bottom, from 1). " +
    "Step 3. Reply RESULT- and one word. DIFFERENT if the brand is different, or it is another kind of product, model, shape, " +
    "count or size, or a feature from step 1 is clearly NO (it would mislead a buyer). SAME if they match and only small things " +
    "differ (colour shade, pattern, angle, light, background, button places, a slightly different bottle shape, slightly " +
    "rounder or squarer corners, a thin trim or edge line missing, one blurred moment or unreadable small letters). UNSURE " +
    "only if the pictures cannot tell. Step 4. Reply REASON- and one short line: the feature that differs and its frames, or " +
    "none. Do not make a picture or a video.";
}

/** What a buyer is told the listing holds: a count, a set, a pack, what is in the box. */
const CONTENTS = /\b(set|sets|pieces?|pcs|pack|packs|pair|pairs|count|quantity|contents?|in the box|inside|bundle|units?|items?)\b|ชิ้น|เซ็ต|ชุด|แพ็ค|กล่อง|คู่/i;

export type CheckWord = "SAME" | "DIFFERENT" | "UNSURE";
/**
 * ViralFlow's rule on Meta AI's answer. The last RESULT- word counts. 29 Dec: Meta said SAME while the video never showed
 * the set of 2 or the brownies in the box ("NOT SHOWN"): a count, set or contents the listing promises and the video does
 * not show is UNSURE here. Only SAME passes.
 */
export function checkVerdict(reply: string): { word: CheckWord; ok: boolean; why: string; reason: string } {
  const text = String(reply ?? "");
  const words = [...text.toUpperCase().matchAll(/RESULT-\s*\**\s*(SAME|DIFFERENT|UNSURE)/g)].map(m => m[1] as CheckWord);
  let word: CheckWord = words.length ? words[words.length - 1] : "UNSURE";
  const unshown = text.split(/\n|(?<=\.)\s+/).find(line => /NOT\s+SHOWN/i.test(line) && CONTENTS.test(line));
  if (word === "SAME" && unshown) word = "UNSURE";
  const reason = (word === "UNSURE" && unshown ? unshown : (/RESULT-[^\n]*/i.exec(text)?.[0] ?? (words.length ? "" : "no RESULT- word")))
    .replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
  // 30 Dec (d441e506): every answer keeps a short reason: Meta AI's own REASON- line, else the first feature it marked NO,
  // else the line behind the word (which feature differs, and in which frames when it says).
  const clean = (t: string) => t.replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
  const said = /REASON-\s*([^\n]+)/i.exec(text)?.[1];
  const no = text.split(/\n|•/).find(line => /[:\-–]\s*\**\s*NO\b/.test(line) && !/NOT\s+SHOWN/i.test(line));
  const because = clean(said ?? no ?? reason).slice(0, 200);
  return { word, ok: word === "SAME", why: `Meta AI: ${word}${because ? ` · ${because}` : reason ? ` · ${reason}` : ""}`.slice(0, 220), reason: because };
}

/** Meta AI's answer, kept on the clip (rotation.metaCheck). */
export interface MetaCheckMark { clipId: string; at: string; tries: number; claimedAt?: string; notHereAt?: string; form?: CheckForm; word?: CheckWord; ok?: boolean; why?: string; reply?: string; skip?: string }

const COLUMNS = "id,final_clip_id,external_id,ready_at,plan:script->rotation->>plan,handed:script->rotation->>handedAt," +
  "mcClip:script->rotation->metaCheck->>clipId,mcTries:script->rotation->metaCheck->>tries,mcClaimed:script->rotation->metaCheck->>claimedAt," +
  "mcWord:script->rotation->metaCheck->>word,mcSkip:script->rotation->metaCheck->>skip,mcAway:script->rotation->metaCheck->>notHereAt";
interface Row { asked?: boolean; id: string; final_clip_id: string | null; external_id: string | null; ready_at: string | null; handed: string | null; plan: string | null;
  mcClip: string | null; mcTries: string | null; mcClaimed: string | null; mcWord: string | null; mcSkip: string | null; mcAway: string | null }

/**
 * The next clip for Meta AI to check, asked on the extension's regular check (no extra calls). Unposted clips first,
 * newest first. Returns the question and two short links, or null. Never throws past the route (its caller catches).
 */
/** have: the first 8 letters of the finished clips on the computer that asks. A clip that is not there is left for the
 * computer that has it (30 Dec: PC Luck's Chrome would have put every clip of the laptop off for 6 hours). */
export async function claimMetaCheck(admin: SupabaseClient, owner: string, now = new Date(), have?: string[]) {
  if (have && !have.length) return null;
  if ((idleUntil.get(owner) ?? 0) > now.getTime()) return null;
  const { spendShared } = await import("@/lib/storage-egress");
  const count = { period: `meta-check-n-${checkDay(now)}`, cap: CHECKS_A_DAY };
  // Room left under the day limit (adding 0 counts nothing); otherwise not even the list is read.
  if (!(await spendShared(admin, count.period, 0, count.cap - 1))) return null;
  const since = new Date(Math.max(now.getTime() - CHECK_SINCE_MS, Date.parse(TRIAL_FROM))).toISOString();
  // Small columns only (no script, no title): about 300 bytes a row.
  const rows = ((await admin.from("product_link_clips").select(COLUMNS)
    .eq("owner_id", owner).not("script->rotation->>plan", "is", null).not("final_clip_id", "is", null).gte("ready_at", since)
    .in("status", ["REVIEW", "APPROVED", "PUBLISHING", "PUBLISHED"]).is("script->rotation->>error", null)
    .order("ready_at", { ascending: false }).limit(40)).data ?? []) as unknown as Row[];
  // 30 Dec (coordinator: numbers sooner): clips the owner marked rotation.metaCheckAsk (older ones, ones known to be
  // wrong) are checked first, whatever their plan or age; their sheet still comes only from the computer's own copy.
  const asked = ((await admin.from("product_link_clips").select(COLUMNS).eq("owner_id", owner).eq("script->rotation->>metaCheckAsk", "true")
    .not("final_clip_id", "is", null).limit(40)).data ?? []) as unknown as Row[];
  rows.unshift(...asked.filter(a => !rows.some(r => r.id === a.id)).map(a => ({ ...a, asked: true })));
  const mine = (r: Row) => !!r.mcClip && r.mcClip === r.final_clip_id;
  const open = (r: Row) => {
    if (!mine(r)) return true;
    if (r.mcWord || r.mcSkip || Number(r.mcTries ?? 0) >= MAX_TRIES) return false;
    if (r.mcAway && now.getTime() - Date.parse(r.mcAway) < AWAY_MS) return false;
    return !r.mcClaimed || now.getTime() - Date.parse(r.mcClaimed) > CLAIM_MS;
  };
  const list = rows.filter(r => r.final_clip_id && (r.asked || !String(r.plan ?? "").startsWith(TUNED_PLAN)) && open(r))
    .sort((a, b) => Number(!a.asked) - Number(!b.asked) || Number(!!a.handed) - Number(!!b.handed));
  if (!list.length) { idleUntil.set(owner, now.getTime() + IDLE_MS); return null; }
  const here = have ? list.filter(r => have.includes(r.final_clip_id!.slice(0, 8).toLowerCase())) : list;
  for (const row of here.slice(0, 3)) {
    const tries = mine(row) ? Number(row.mcTries ?? 0) : 0;
    const mark: MetaCheckMark = { clipId: row.final_clip_id!, at: now.toISOString(), tries: tries + 1, claimedAt: now.toISOString() };
    // The listing photo only from the shop's own address (the owner's Chrome downloads it). None: never checked.
    const photoUrl = await shopPhoto(admin, owner, row.external_id).catch(() => null);
    if (!photoUrl) {
      await saveMark(admin, owner, row.id, { clipId: mark.clipId, at: mark.at, tries, skip: "no shop photo" }, mine(row) ? row.mcClaimed ?? null : null).catch(() => null);
      continue;
    }
    // One of today's checks for everyone; none left: stop here.
    if (!(await spendShared(admin, count.period, 1, count.cap))) return null;
    const job = await saveMark(admin, owner, row.id, mark, mine(row) ? row.mcClaimed ?? null : null);
    if (!job) continue;
    // No picture from Supabase: the clip's sheet comes from the clip maker on the owner's computer (the extension asks it).
    return { jobId: row.id, clipId: row.final_clip_id!, title: job.title.slice(0, 160), question: checkQuestion(job.title), photoUrl };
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
  const row = (await admin.from("product_link_clips").select("script,title").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as
    { script: Record<string, unknown> & { rotation?: RotationMark & { metaCheck?: MetaCheckMark } }; title: string } | null;
  const rotation = row?.script.rotation;
  if (!row || !rotation) return null;
  const was = rotation.metaCheck && rotation.metaCheck.clipId === mark.clipId ? rotation.metaCheck.claimedAt ?? null : null;
  if (was !== claimedBefore) return null;
  const clean = Object.fromEntries(Object.entries(mark).filter(([, v]) => v !== undefined)) as unknown as MetaCheckMark;
  let query = admin.from("product_link_clips").update({ script: { ...row.script, rotation: { ...rotation, metaCheck: clean, ...(checked ? { checked } : {}) } } })
    .eq("owner_id", owner).eq("id", jobId);
  query = claimedBefore ? query.eq("script->rotation->metaCheck->>claimedAt", claimedBefore) : query;
  const saved = (await query.select("id")).data as unknown[] | null;
  return saved?.length ? { title: row.title } : null;
}

export const metaCheckReportSchema = z.object({
  jobId: z.uuid(), clipId: z.uuid(),
  reply: z.string().max(8000).optional(),
  error: z.string().trim().max(300).optional(),
  /** How the pictures went to Meta AI (the phone: "joined"). */
  form: z.enum(["two", "joined"]).optional(),
});

/** Meta AI's answer (or why there was none) for a check this Chrome took. */
export async function reportMetaCheck(admin: SupabaseClient, owner: string, input: z.infer<typeof metaCheckReportSchema>, now = new Date()) {
  const row = (await admin.from("product_link_clips").select("final_clip_id,mc:script->rotation->metaCheck").eq("owner_id", owner).eq("id", input.jobId).maybeSingle()).data as
    { final_clip_id: string | null; mc: MetaCheckMark | null } | null;
  const mc = row?.mc;
  if (!row || row.final_clip_id !== input.clipId || !mc || mc.clipId !== input.clipId || !mc.claimedAt || mc.word) return { ok: false };
  if (!input.reply?.trim()) {
    // No answer: handed out again later (MAX_TRIES in all). Not on this computer (its sheet is on another one): the try
    // does not count, and the clip waits AWAY_MS before it is offered again.
    const away = /^NOT_HERE/.test(input.error ?? "");
    await saveMark(admin, owner, input.jobId, { clipId: mc.clipId, at: now.toISOString(), tries: away ? Math.max(0, mc.tries - 1) : mc.tries,
      ...(away ? { notHereAt: now.toISOString() } : {}), why: (input.error ?? "no answer").slice(0, 160) }, mc.claimedAt);
    return { ok: true };
  }
  const verdict = checkVerdict(input.reply);
  const joined = input.form === "joined";
  const mark: MetaCheckMark = { clipId: mc.clipId, at: now.toISOString(), tries: mc.tries, word: verdict.word, ok: verdict.ok, why: verdict.why, reply: input.reply.slice(-600), ...(joined ? { form: "joined" as const } : {}) };
  // 30 Dec (coordinator, switch prepared, still off): only DIFFERENT holds (and the clip's place gets another product);
  // UNSURE never blocks: it writes no check, so the clip goes as unchecked.
  const checked: ClipCheck | undefined = META_CHECK_ENFORCE && (!joined || JOINED_ENFORCE) && verdict.word !== "UNSURE" ? { clipId: mc.clipId, ok: verdict.ok, at: now.toISOString(), by: "meta-ai", ...(verdict.ok ? {} : { why: verdict.why }) } : undefined;
  const saved = await saveMark(admin, owner, input.jobId, mark, mc.claimedAt, checked);
  return { ok: !!saved, word: verdict.word };
}
