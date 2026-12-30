import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { oneAtATime } from "@/lib/pc-lock";
import { clipSignedUrl, readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { phoneJobUpdateSchema, type PhoneJobProduct, type PhonePlatform } from "./contracts";

/**
 * 30 Dec 2026: practice jobs of phones running the ViralFlow app. A phone is practice only until its owner switches real
 * posts on (phone-live.ts); it can still get practice jobs then. Its jobs are kept here, at most three waiting per phone, handed out one after the
 * other, and never in phone_post_jobs: a computer cannot take one, no plan, count or make-up sees it, and the phone gets
 * nothing from the real queue.
 */
export type PracticeJob = { id: string; clip_id: string; platform: PhonePlatform; account: string; caption: string; live: false; product: PhoneJobProduct | null; created_at: string;
  status: z.infer<typeof phoneJobUpdateSchema>["status"] | "CANCELLED"; note?: string; updated_at: string; /** Part of a plan the phone does by itself (app-plan.ts). */ plan?: string };
/**
 * 30 Dec: a practice clip job. The phone makes one Meta AI clip from a saved take's prompt and the shop's photo, keeps it, and
 * asks Meta AI the central check question about it. Only text reaches the server: no clip or picture passes through
 * Supabase. The rule on the answer is the one every clip gets (affiliate/meta-check.ts). It joins no library, plan or post.
 */
export type PracticeClipJob = { id: string; kind: "metaClip"; live: false; prompt: string; photoUrl: string; question: string; created_at: string; status: "QUEUED" | "RUNNING" | "DONE" | "CHECKED" | "FAILED";
  /** Ended by Meta AI's limit in the phone, not by the product. */ quota?: true; note?: string; clip?: { kept: "phone"; seconds: number; width: number; height: number; /** Of the file kept on the phone. */ sha256?: string; bytes?: number };
  /** The library clip it was made from. */ from?: string; /** Part of a plan the phone does by itself (app-plan.ts): its check counts. */ plan?: string;
  /** 31 Dec: not made by the phone: a computer's finished clip that the phone fetches (phone-files.ts) and keeps as its own (handed out as "keepClip"). */ file?: { clipId: string; sha256: string; bytes: number };
  title: string; check?: { form: "joined"; counted: boolean; word: string; ok: boolean; why: string; answer: string; /** Earlier answers about the same file, oldest first. */ before?: string[] }; updated_at: string };
/**
 * 30 Dec: the check question once more about a clip the phone kept, without making the clip again. The app proves the file
 * by sha256 and bytes, asks Meta AI in the one-picture form and reports CHECKED with the answer (or FAILED). The answer
 * replaces the clip's check; the words before it stay listed. Handed only to an app that says it knows this kind.
 */
export type PracticeCheckJob = { id: string; kind: "metaCheck"; live: false; clipJob: string; sha256: string; bytes: number; photoUrl: string; question: string; title: string; created_at: string; status: "QUEUED" | "RUNNING" | "CHECKED" | "FAILED"; note?: string; updated_at: string; plan?: string };
type Phone = { owner: string; serial: string };
const KEEP_MS = 24 * 3600_000;
/** One file per phone: two phones reporting together never overwrite each other. */
const path = (phone: Phone) => {
  if (!/^[0-9a-f-]{36}$/i.test(phone.owner) || !/^app-[A-Za-z0-9-]{8,56}$/.test(phone.serial)) throw new Error("INVALID_PHONE");
  return `owner/${phone.owner}/phone-practice/${phone.serial}.json`;
};

const clipJobSchema = z.discriminatedUnion("status", [
  z.object({ jobId: z.uuid(), status: z.literal("DONE"), note: z.string().max(300).optional(), kept: z.literal("phone"), sha256: z.string().regex(/^[0-9a-f]{64}$/i).optional(), bytes: z.number().int().positive().optional(), seconds: z.number().min(1).max(120), width: z.number().int().min(100).max(4000), height: z.number().int().min(100).max(4000) }),
  // 30 Dec (d441e506): again: a kept clip asked once more (a new question): its new answer replaces the old one.
  z.object({ jobId: z.uuid(), status: z.literal("CHECKED"), answer: z.string().trim().min(1).max(8000), again: z.boolean().optional() }),
  // 31 Dec (app 0.87): Meta AI's own limit in the phone's app; until: the day it said, or "".
  z.object({ jobId: z.uuid(), status: z.literal("QUOTA"), until: z.string().max(40).optional(), made: z.number().int().min(0).max(10_000).optional(), note: z.string().max(300).optional() }),
  z.object({ jobId: z.uuid(), status: z.enum(["QUEUED", "RUNNING", "FAILED"]), note: z.string().max(300).optional() }),
]);
/** Meta AI's clip limit of one phone, never of the computer's Chrome: no clip is made on it before `until`. Checks go on. */
export interface PhoneQuota { until: string; /** The day came from Meta AI itself. */ said: boolean; made?: number; at: string }
export function quotaFrom(until: string | undefined, made: number | undefined, now: Date): PhoneQuota {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(until ?? "") ? Date.parse(`${until}T00:00:00+07:00`) : NaN, said = day > now.getTime() && day - now.getTime() < 45 * KEEP_MS;
  return { until: new Date(said ? day : now.getTime() + KEEP_MS).toISOString(), said, ...(made === undefined ? {} : { made }), at: now.toISOString() };
}

type Job = PracticeJob | PracticeClipJob | PracticeCheckJob;
const isClip = (job: Job): job is PracticeClipJob => "kind" in job && job.kind === "metaClip";
const isCheck = (job: Job): job is PracticeCheckJob => "kind" in job && job.kind === "metaCheck";
const planOf = (job: Job) => "plan" in job ? job.plan : undefined;
export const MAX_PRACTICE_WAITING = 3;
const KEEP_DONE = 5, /** Clips the phone still has, each can be checked again or posted. */ KEEP_CLIPS = 20;
const waits = (job: Job, now: number) => job.live === false && job.status === "QUEUED" && now - Date.parse(job.created_at) <= KEEP_MS;
const ended = (job: Job) => ["DRY_RUN_OK", "POSTED", "FAILED", "CANCELLED", "CHECKED"].includes(job.status);

/** A phone's practice jobs, the first to go first. Until 30 Dec 18:00 the file held one job by itself: that one counts too. */
export const practiceJobs = async (admin: SupabaseClient, phone: Phone): Promise<Job[]> => (await practiceFile(admin, phone)).jobs;
type PracticeFile = { jobs: Job[]; quota?: PhoneQuota };
async function practiceFile(admin: SupabaseClient, phone: Phone): Promise<PracticeFile> {
  const file = await readStateFile<Job | PracticeFile>(admin, path(phone));
  return !file ? { jobs: [] } : "jobs" in file ? file : { jobs: [file] };
}
/** This phone's clip limit while it lasts. */
export async function phoneQuota(admin: SupabaseClient, phone: Phone, now = Date.now()) { const { quota } = await practiceFile(admin, phone); return quota && Date.parse(quota.until) > now ? quota : null; }
/** A finished clip job whose file the phone kept and can prove (sha256, bytes): it can practise a post with it. */
export const keptClip = (job: Job) => isClip(job) && ["DONE", "CHECKED"].includes(job.status) && job.from && job.clip?.sha256 && job.clip.bytes ? { from: job.from, phoneClip: { jobId: job.id, sha256: job.clip.sha256, bytes: job.clip.bytes } } : null;
/** A clip whose file the phone kept, also one of its plan's: it can be checked again. */
const fileKept = (job: Job) => isClip(job) && ["DONE", "CHECKED"].includes(job.status) && job.clip?.sha256 && job.clip.bytes ? { sha256: job.clip.sha256, bytes: job.clip.bytes } : null;
/** 31 Dec (Cheerlux: DIFFERENT, then SAME for the same file): one answer is not steady enough. A clip is posted only after two
 * SAME answers in a row about the same file, the second from asking again. */
export const sameTwice = (check: { word?: string | null; before?: string[] } | null | undefined) => check?.word === "SAME" && check.before?.at(-1) === "SAME";
const wordsBefore = (check: PracticeClipJob["check"]) => [...(check?.before ?? []), ...(check ? [check.word] : [])].slice(-5);
/** What /phones lists: waiting, running, and the last results. */
export async function practiceList(admin: SupabaseClient, phone: Phone, now = Date.now()) {
  return (await practiceJobs(admin, phone)).filter(job => (!planOf(job) || fileKept(job)) && (job.status !== "QUEUED" || waits(job, now))).map(job => ({ id: job.id, status: job.status, note: job.note ?? null, created_at: job.created_at,
    ...(isClip(job) ? { kind: "metaClip" as const, title: job.title, word: job.check?.word ?? null, why: job.check?.why ?? null, before: job.check?.before ?? [], kept: !!keptClip(job), recheck: !!fileKept(job) } : isCheck(job) ? { kind: "metaCheck" as const, title: job.title, clipJob: job.clipJob } : { kind: "post" as const, platform: job.platform, account: job.account, clip_id: job.clip_id, look: lookKind(job) }) }));
}
/** Read, change and save as one step (pc-lock.ts); `change` returns null to leave the file as it is. */
async function changeJobs<T>(admin: SupabaseClient, phone: Phone, change: (jobs: Job[]) => Promise<{ jobs: Job[] | null; answer: T; quota?: PhoneQuota }>, now: Date): Promise<T> {
  return oneAtATime(path(phone), async () => {
    const file = await practiceFile(admin, phone), { jobs, answer, quota = file.quota } = await change(file.jobs);
    if (jobs) {
      // Small: what waits or runs, and the newest results without the texts they no longer need.
      // Clip jobs apart: each names a file the phone kept, and posts must not push it off the list.
      const newest = (list: Job[], most = KEEP_DONE) => list.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, most).map(job => job.id);
      const done = new Set([...newest(jobs.filter(job => ended(job) && !planOf(job) && !isClip(job))), ...newest(jobs.filter(job => ended(job) && !planOf(job) && isClip(job)), KEEP_CLIPS),
        // A plan's own: for a day, so the plan reads each result and its clips can still be posted.
        ...newest(jobs.filter(job => ended(job) && planOf(job) && now.getTime() - Date.parse(job.updated_at) <= KEEP_MS), 60)]);
      const kept = jobs.filter(job => ended(job) ? done.has(job.id) : job.status === "QUEUED" ? waits(job, now.getTime()) : now.getTime() - Date.parse(job.updated_at) <= KEEP_MS)
        .map(job => !ended(job) ? job : isClip(job) ? { ...job, prompt: "", question: "", ...(job.check ? { check: { ...job.check, answer: job.check.answer.slice(-300) } } : {}) } : isCheck(job) ? { ...job, question: "" } : { ...job, caption: job.caption.slice(0, 100), product: job.product?.deleteTikTok ? { deleteTikTok: { ...job.product.deleteTikTok, has: [], basket: [], near: [] } } : job.product?.checkVideo ? { checkVideo: { ...job.product.checkVideo, has: [], hasNot: [] } } : null });
      await saveStateFile(admin, path(phone), { jobs: kept, ...(quota && Date.parse(quota.until) > now.getTime() ? { quota } : {}) }, "practice_not_saved");
    }
    return answer;
  });
}
const lookKind = (job: PracticeJob) => job.product?.checkVideo ? "look" : job.product?.deleteTikTok ? job.product.deleteTikTok.menuOnly ? "menu" : "look" : null;
const sameWork = (a: Job, b: Job) => isCheck(a) || isCheck(b) ? isCheck(a) && isCheck(b) && a.clipJob === b.clipJob : isClip(a) ? isClip(b) && (a.from && b.from ? a.from === b.from : a.title === b.title && a.photoUrl === b.photoUrl)
  : !isClip(b) && a.clip_id === b.clip_id && a.platform === b.platform && a.account === b.account && lookKind(a) === lookKind(b) && a.product?.phoneClip?.jobId === b.product?.phoneClip?.jobId;
/** At the end of the line; the same work still waiting is replaced where it stands. */
async function put(admin: SupabaseClient, phone: Phone, job: Job, now: Date) {
  const { pairedPhones } = await import("./phone-auth");
  if (!(await pairedPhones(admin, phone.owner))[phone.serial]) throw new Error("PHONE_NOT_PAIRED");
  await changeJobs(admin, phone, async jobs => {
    const at = jobs.findIndex(other => !planOf(other) && waits(other, now.getTime()) && sameWork(other, job));
    if (at >= 0) return { jobs: jobs.map((other, i) => i === at ? job : other), answer: null };
    if (jobs.filter(other => !planOf(other) && waits(other, now.getTime())).length >= MAX_PRACTICE_WAITING) throw new Error("PRACTICE_FULL");
    return { jobs: [...jobs, job], answer: null };
  }, now);
  await (await import("./phone-memory")).phoneChanged(phone.owner, phone.serial);
}
/** Takes one waiting job off the list; one already started stays. */
export const removePractice = (admin: SupabaseClient, phone: Phone, jobId: string, now = new Date()) => changeJobs(admin, phone, async jobs => {
  const left = jobs.filter(job => job.id !== jobId || job.status !== "QUEUED"), removed = left.length < jobs.length;
  return { jobs: removed ? left : null, answer: removed };
}, now);

export const planPractice = (job: Pick<PracticeJob, "id" | "clip_id" | "platform" | "account" | "caption" | "product"> & { plan: string }, now: Date): PracticeJob => ({ ...job, live: false, created_at: now.toISOString(), status: "QUEUED", updated_at: now.toISOString() });
/** One job of a plan, once: the same id is never put in line twice. The caller tells the phone (phoneChanged). */
export const putPlanJob = (admin: SupabaseClient, phone: Phone, job: Job, now: Date) => changeJobs(admin, phone, async jobs => jobs.some(other => other.id === job.id) ? { jobs: null, answer: false } : { jobs: [...jobs, job], answer: true }, now);
/** Takes a plan's waiting jobs off the line (all, or those named); started ones stay. Returns how many. */
export const endPlanJobs = (admin: SupabaseClient, phone: Phone, plan: string, ids: string[] | null, now: Date) => changeJobs(admin, phone, async jobs => {
  const left = jobs.filter(job => planOf(job) !== plan || job.status !== "QUEUED" || (ids && !ids.includes(job.id))), gone = jobs.length - left.length;
  return { jobs: gone ? left : null, answer: gone };
}, now);

/** The shop's own picture addresses: the phone reads the photo there, so it costs no Supabase egress. */
const SHOP_PHOTO = /^https:\/\/[a-z0-9.-]+\.(?:ibyteimg|byteimg|tiktokcdn|tiktokcdn-us|tiktokcdn-eu|susercontent)\.com\//i;
/** The prompt comes from the first take of an already made product clip, the photo from its product. */
export async function queuePracticeClip(admin: SupabaseClient, phone: Phone, input: { clipId: string }, now = new Date()) {
  const made = (await admin.from("product_link_clips").select("id,title,external_id").eq("owner_id", phone.owner).eq("final_clip_id", input.clipId).limit(1).maybeSingle()).data as { id: string; title: string; external_id: string | null } | null;
  const take = made && (await admin.from("flow_clips").select("prompt").eq("owner_id", phone.owner).eq("batch_id", made.id).eq("kind", "PRODUCT_SHOT")
    .order("created_at", { ascending: true }).limit(1).maybeSingle()).data as { prompt: string } | null;
  const photo = made?.external_id && ((await admin.from("tiktok_shop_products").select("image_url").eq("owner_id", phone.owner).eq("product_id", made.external_id).limit(1).maybeSingle()).data as { image_url: string | null } | null)?.image_url;
  if (!made || !take?.prompt || !photo || !SHOP_PHOTO.test(photo)) throw new Error("TAKE_NOT_FOUND");
  const { checkQuestion } = await import("@/features/affiliate/meta-check");
  const { currentSize } = await import("@/features/product-links/script");
  const at = now.toISOString();
  const job: PracticeClipJob = { id: crypto.randomUUID(), kind: "metaClip", from: input.clipId, live: false, title: made.title.slice(0, 160), prompt: currentSize(take.prompt, made.title), photoUrl: photo, question: checkQuestion(made.title, "joined"), created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job, now);
  return job;
}

/** The limit a phone's app already knows but could not report (31 Dec 01:37: the site did not know the word yet). */
export const setPhoneQuota = (admin: SupabaseClient, phone: Phone, until: string, now = new Date()) => changeJobs(admin, phone, async jobs => { const quota = quotaFrom(until, undefined, now); return { jobs, answer: quota, quota }; }, now);
/** 31 Dec: one finished clip whose file already lies on this PC, handed to the phone to keep, as a plan would. Practice only: it
 * names no library clip of the phone's owner, so no post, practice or real, can be made of it. */
export async function queueKeepTest(admin: SupabaseClient, phone: Phone, clipId: string, now = new Date()) {
  const file = (await admin.from("flow_clips").select("owner_id,video_sha256,video_bytes").eq("id", clipId).maybeSingle()).data as { owner_id: string; video_sha256: string | null; video_bytes: number | null } | null;
  const made = file && (await admin.from("product_link_clips").select("title,external_id").eq("owner_id", file.owner_id).eq("final_clip_id", clipId).limit(1).maybeSingle()).data as { title: string; external_id: string | null } | null;
  const photo = made?.external_id && ((await admin.from("tiktok_shop_products").select("image_url").eq("owner_id", file!.owner_id).eq("product_id", made.external_id).limit(1).maybeSingle()).data as { image_url: string | null } | null)?.image_url;
  if (!file?.video_sha256 || !file.video_bytes || !made || !photo || !SHOP_PHOTO.test(photo)) throw new Error("CLIP_NOT_IN_LIBRARY");
  const bytes = Number(file.video_bytes), data = await (await import("./phone-files")).readClipFile(clipId);
  if (!data || data.byteLength !== bytes || createHash("sha256").update(data).digest("hex") !== file.video_sha256) throw new Error("CHECKSUM_MISMATCH");
  const { checkQuestion } = await import("@/features/affiliate/meta-check"), at = now.toISOString();
  const job: PracticeClipJob = { id: crypto.randomUUID(), kind: "metaClip", live: false, title: made.title.slice(0, 160), prompt: "", photoUrl: photo, question: checkQuestion(made.title, "joined"), file: { clipId, sha256: file.video_sha256, bytes }, created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job, now);
  return job.id;
}

export async function queuePracticeCheck(admin: SupabaseClient, phone: Phone, clipJob: string, now = new Date()) {
  const made = (await practiceJobs(admin, phone)).find(job => job.id === clipJob), own = made && fileKept(made);
  if (!made || !isClip(made) || !own) throw new Error("CLIP_NOT_KEPT");
  const { checkQuestion } = await import("@/features/affiliate/meta-check"), at = now.toISOString();
  const job: PracticeCheckJob = { id: crypto.randomUUID(), kind: "metaCheck", live: false, clipJob, sha256: own.sha256, bytes: own.bytes, photoUrl: made.photoUrl, question: checkQuestion(made.title, "joined"), title: made.title, created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job, now);
  return job;
}

/** With clipJob: the clip the phone made and kept, its text and product from the library clip it was made from.
 * 30 Dec: every app the phone posts to. The job carries what a real post of the clip does; Shopee only with a confirmed item. */
export async function queuePractice(admin: SupabaseClient, phone: Phone, input: { clipId?: string; clipJob?: string; account: string; platform?: PhonePlatform }, now = new Date()) {
  const own = input.clipJob ? (await practiceJobs(admin, phone)).filter(job => job.id === input.clipJob).map(keptClip)[0] : null, clipId = own?.from ?? input.clipId;
  if (!clipId || (input.clipJob && !own)) throw new Error("CLIP_NOT_IN_LIBRARY");
  const platform = input.platform ?? "tiktok", at = now.toISOString(), parts = await postParts(admin, phone, clipId, platform, !!own, now);
  const job: PracticeJob = { id: crypto.randomUUID(), clip_id: clipId, platform, account: input.account, caption: parts.caption, live: false, product: own ? { ...parts.product, phoneClip: own.phoneClip } : parts.product, created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job, now);
  return job;
}
/** The caption and product a post of this library clip carries. textOnly: the file is not needed (the phone has its own). */
export async function postParts(admin: SupabaseClient, phone: Phone, clipId: string, platform: PhonePlatform, textOnly: boolean, now: Date) {
  const ask = admin.from("flow_clips").select("id,caption,hashtags").eq("owner_id", phone.owner).eq("id", clipId);
  const clip = (await (textOnly ? ask : ask.in("status", ["READY", "SCHEDULED"]).not("storage_path", "is", null)).maybeSingle()).data as { id: string; caption: string | null; hashtags: string[] | null } | null;
  if (!clip) throw new Error("CLIP_NOT_IN_LIBRARY");
  const made = (await admin.from("product_link_clips").select("platform,external_id,product_url,title,shopee:script->shopee,words:script->>caption").eq("owner_id", phone.owner).eq("final_clip_id", clip.id)
    .order("created_at", { ascending: false }).limit(1).maybeSingle()).data as { platform: string; external_id: string | null; product_url: string | null; title: string; words?: string | null; shopee?: { itemId: string; title: string; link: string; price?: number; rate?: number } | null } | null;
  return partsOf(admin, phone.owner, { ...clip, words: made?.words }, made, platform, now);
}
type MadeClip = { platform: string; external_id: string | null; product_url: string | null; title: string; shopee?: { itemId: string; title: string; link: string; price?: number; rate?: number } | null };
export async function partsOf(admin: SupabaseClient, owner: string, clip: { caption: string | null; hashtags: string[] | null; words?: string | null }, made: MadeClip | null, platform: PhonePlatform, now: Date) {
  const tiktok = platform === "tiktok", { clipJobProduct, shopeeCaption, socialCaption } = await import("./phone-product");
  const carried = made ? await clipJobProduct({ ...made, script: made.shopee ? { shopee: made.shopee } : null }) : null;
  if (platform === "shopee" && !carried?.shopee) throw new Error("SHOPEE_NOT_CONFIRMED");
  const product = tiktok && made && carried ? await (await import("./service")).withLookalikes(admin, owner, carried.product, made, now) : carried?.product ?? null;
  const base = clip.caption ?? "", tags = (clip.hashtags ?? []).filter(tag => !base.includes(tag)).join(" ");
  const whole = [base, tags].filter(Boolean).join("\n").slice(0, 2200);
  const caption = tiktok ? whole : platform === "shopee" ? shopeeCaption(whole) : carried?.shopee ? await socialCaption(clip.words ?? whole, carried.shopee.link) : whole;
  return { caption, product };
}

/**
 * 30 Dec: practice for deletions on a post that is up (Shopee: only the look, its basket read): "look" finds it on the profile and says so, "menu" also opens
 * its menu and backs out. Neither presses ลบ; the job is never live, and its result changes nothing about the post.
 */
export async function queuePracticeLook(admin: SupabaseClient, phone: Phone, input: { postId: string; menuOnly?: boolean }, now = new Date()) {
  const post = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,title:product->>title,deleted:product->>deleted").eq("owner_id", phone.owner).eq("id", input.postId)
    .in("platform", ["tiktok", "shopee"]).eq("status", "POSTED").eq("live", true).maybeSingle()).data as { id: string; platform: "tiktok" | "shopee"; clip_id: string; account: string; caption: string; title: string | null; deleted: string | null } | null;
  const { brandOf, checkPhrases } = await import("./pin-check"), has = checkPhrases(post?.caption ?? ""), basket = [brandOf(post?.title ?? "")].filter(Boolean);
  if (!post || post.deleted === "true" || has.length < 2 || !basket.length || (input.menuOnly && post.platform !== "tiktok")) throw new Error("POST_NOT_FOUND");
  const asked: { product: PhoneJobProduct | null }[] = [{ product: { title: post.title ?? undefined, checkOf: post.id, ...(post.platform === "shopee" ? { checkVideo: { has, hasNot: [], basket: basket[0], at: 1 } } : { deleteTikTok: { has, basket, ...(input.menuOnly ? { menuOnly: true } : { look: true }), newer: 0 } }) } }];
  await (await import("./service")).freshCounts(admin, phone.owner, asked);
  const at = now.toISOString();
  const job: PracticeJob = { id: crypto.randomUUID(), clip_id: post.clip_id, platform: post.platform, account: post.account, caption: post.caption, live: false, product: asked[0].product, created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job, now);
  return job;
}

/** phone-state of a practice-only phone: the first of its waiting practice jobs, or nothing. */
export async function practiceState(admin: SupabaseClient, phone: Phone, now = Date.now(), canCheck = false, canKeep = false) {
  const waiting = (await practiceJobs(admin, phone)).filter(one => waits(one, now) && (canCheck || !isCheck(one)) && (canKeep || !isClip(one) || !one.file));
  // A plan's post has its time: before clips still to be made.
  const job = waiting.find(one => planOf(one) && !isClip(one)) ?? waiting[0];
  if (!job) return [];
  if (isCheck(job)) return [{ id: job.id, kind: job.kind, live: job.live, clipJob: job.clipJob, sha256: job.sha256, bytes: job.bytes, photoUrl: job.photoUrl, question: job.question, created_at: job.created_at }];
  if (isClip(job) && job.file) return [{ id: job.id, kind: "keepClip" as const, live: job.live, title: job.title, sha256: job.file.sha256, bytes: job.file.bytes, photoUrl: job.photoUrl, question: job.question, created_at: job.created_at }];
  if (isClip(job)) return [{ id: job.id, kind: job.kind, live: job.live, prompt: job.prompt, photoUrl: job.photoUrl, question: job.question, created_at: job.created_at }];
  const { status: _s, note: _n, updated_at: _u, plan: _p, ...sent } = job; void _s; void _n; void _u; void _p;
  return [{ kind: "post" as const, ...sent, localPath: null }];
}

/** phone-job, phone-clip and phone-hold of a practice-only phone: null when the job is not its own practice job. */
export async function practiceCall(admin: SupabaseClient, phone: Phone, action: string, jobId: string, body: unknown, now = new Date()): Promise<Record<string, unknown> | null> {
  const mine = (jobs: Job[]) => jobs.find(job => job.id === jobId && job.live === false);
  if (action !== "phone-job") {
    const job = mine(await practiceJobs(admin, phone));
    if (!job || isClip(job) || isCheck(job)) return null;
    // Asked just before the final post button: a practice job is always held there.
    return action === "phone-hold" ? { hold: true, why: "งานซ้อม ไม่กดโพสต์" } : { url: await clipSignedUrl(admin, phone.owner, job.clip_id, true) };
  }
  return changeJobs<Record<string, unknown> | null>(admin, phone, async jobs => {
    const job = mine(jobs), saved = (next: Job) => jobs.map(other => other.id === jobId ? { ...next, updated_at: now.toISOString() } : other);
    if (!job) return { jobs: null, answer: null };
    if (isClip(job)) { const { next, answer, quota } = await clipReport(admin, phone, job, body, now); return { jobs: next ? saved(next) : null, answer, quota }; }
    if (isCheck(job)) {
      const input = clipJobSchema.parse(body), { checkVerdict, JOINED_ENFORCE: enforced } = await import("@/features/affiliate/meta-check"), JOINED_ENFORCE = enforced || !!job.plan, clip = jobs.find(other => other.id === job.clipJob);
      const said = (check: { word: string; ok: boolean; why: string }) => ({ ok: true, word: check.word, why: check.why, pass: JOINED_ENFORCE && check.ok, trial: !JOINED_ENFORCE });
      if (input.status === "DONE" || input.status === "QUOTA") return { jobs: null, answer: null };
      // A repeated report gets the same answer; an ended check is not started again.
      if (ended(job)) return { jobs: null, answer: input.status === "CHECKED" && job.status === "CHECKED" && clip && isClip(clip) && clip.check ? said(clip.check) : { ok: input.status === job.status } };
      if (input.status !== "CHECKED") return { jobs: saved({ ...job, status: input.status, note: input.note }), answer: { ok: true } };
      if (!clip || !isClip(clip) || clip.clip?.sha256 !== job.sha256) return { jobs: saved({ ...job, status: "FAILED", note: "ไม่มีคลิปนี้ในรายการแล้ว" }), answer: { ok: false } };
      const verdict = checkVerdict(input.answer), answer = input.answer.slice(-2000), before = wordsBefore(clip.check);
      await keepCheck(admin, phone, { jobId: clip.id, counted: JOINED_ENFORCE, at: now.toISOString(), title: clip.title, ...verdict, answer });
      const next: PracticeClipJob = { ...clip, status: "CHECKED", updated_at: now.toISOString(), check: { form: "joined", counted: JOINED_ENFORCE, ...verdict, answer, ...(before.length ? { before } : {}) } };
      return { jobs: saved({ ...job, status: "CHECKED" }).map(other => other.id === clip.id ? next : other), answer: { ...said(verdict), ...(job.plan ? { pass: sameTwice(next.check) } : {}) } };
    }
    const { status, note } = phoneJobUpdateSchema.parse(body);
    // An ended job is not handed out again; a repeated report gets the same answer.
    if (ended(job) && (status === "QUEUED" || status === "RUNNING")) return { jobs: null, answer: { ok: false } };
    return { jobs: saved({ ...job, status, note }), answer: { ok: true } };
  }, now);
}

/** The phone's one-picture answers, kept apart for that form's own trial: the newest 60 of one phone. */
/** counted: given once this form was out of its trial. Only then can it let the app post (phone-live.ts), never afterwards. */
export type JoinedCheck = { jobId?: string; clipId?: string; counted?: boolean; at: string; title: string; word: string; ok: boolean; why: string; answer: string };
const checksPath = (phone: Phone) => path(phone).replace(/\.json$/, "-checks.json");
export const joinedChecks = async (admin: SupabaseClient, phone: Phone) => await readStateFile<JoinedCheck[]>(admin, checksPath(phone)) ?? [];

const keepCheck = (admin: SupabaseClient, phone: Phone, check: JoinedCheck) => oneAtATime(checksPath(phone), async () => {
  const kept = (await joinedChecks(admin, phone)).filter(c => check.jobId ? c.jobId !== check.jobId : c.clipId !== check.clipId);
  await saveStateFile(admin, checksPath(phone), [check, ...kept].slice(0, 60), "practice_not_saved");
});
export const phoneCheckSchema = z.object({ clipId: z.uuid(), answer: z.string().trim().min(1).max(8000) });
/** phone-check: the phone asked Meta AI about a library clip. Judged by the central rule and kept as text, null for another's clip. */
export async function phoneCheck(admin: SupabaseClient, phone: Phone, body: unknown, now = new Date()) {
  const input = phoneCheckSchema.parse(body);
  const made = (await admin.from("product_link_clips").select("title").eq("owner_id", phone.owner).eq("final_clip_id", input.clipId).limit(1).maybeSingle()).data as { title: string } | null;
  if (!made) return null;
  const { checkVerdict, JOINED_ENFORCE } = await import("@/features/affiliate/meta-check"), verdict = checkVerdict(input.answer);
  await keepCheck(admin, phone, { clipId: input.clipId, counted: JOINED_ENFORCE, at: now.toISOString(), title: made.title.slice(0, 160), ...verdict, answer: input.answer.slice(-2000) });
  return { ok: true, word: verdict.word, why: verdict.why, pass: JOINED_ENFORCE && verdict.ok, trial: !JOINED_ENFORCE };
}

/** On a plan's made clip: its check ended without an answer. */
export const CHECK_AGAIN = "ตรวจแล้วไม่ได้คำตอบ จะถามใหม่";
async function clipReport(admin: SupabaseClient, phone: Phone, job: PracticeClipJob, body: unknown, now: Date): Promise<{ next?: PracticeClipJob; answer: Record<string, unknown> | null; quota?: PhoneQuota }> {
  const input = clipJobSchema.parse(body);
  // Meta AI's limit: nothing is wrong with the product, and this phone makes no clip until then. A repeated report changes nothing.
  if (input.status === "QUOTA" || (input.status === "FAILED" && input.note?.startsWith("QUOTA:"))) {
    if (job.quota) return { answer: { ok: true } };
    if (!["QUEUED", "RUNNING"].includes(job.status)) return { answer: { ok: false } };
    const quota = input.status === "QUOTA" ? quotaFrom(input.until, input.made, now) : quotaFrom(/\d{4}-\d{2}-\d{2}/.exec(input.note ?? "")?.[0], undefined, now);
    return { next: { ...job, status: "FAILED", quota: true, note: input.note || "Meta AI ในมือถือหมดโควตาทำคลิป" }, answer: { ok: true }, quota };
  }
  const { checkVerdict, JOINED_ENFORCE: enforced } = await import("@/features/affiliate/meta-check"), JOINED_ENFORCE = enforced || !!job.plan; // a plan's own clips: only SAME is posted

  // The app repeats a report it got no answer to: the same answer, and a made or checked clip never goes back.
  if (job.status === "CHECKED" && input.status === "CHECKED" && input.again) {
    const verdict = checkVerdict(input.answer), answer = input.answer.slice(-2000);
    await keepCheck(admin, phone, { jobId: job.id, counted: JOINED_ENFORCE, at: now.toISOString(), title: job.title, ...verdict, answer });
    return { next: { ...job, check: { form: "joined", counted: JOINED_ENFORCE, ...verdict, answer, before: wordsBefore(job.check) } }, answer: { ok: true, word: verdict.word, why: verdict.why, pass: JOINED_ENFORCE && verdict.ok, trial: !JOINED_ENFORCE } };
  }
  if (job.status === "CHECKED") return { answer: input.status === "CHECKED" ? { ok: true, word: job.check?.word, why: job.check?.why, pass: JOINED_ENFORCE && job.check?.ok === true, trial: !JOINED_ENFORCE } : input.status === "DONE" ? { ok: true } : null };
  if (input.status === "CHECKED") {
    if (job.status !== "DONE") return { answer: null };
    const verdict = checkVerdict(input.answer), answer = input.answer.slice(-2000);
    await keepCheck(admin, phone, { jobId: job.id, counted: JOINED_ENFORCE, at: now.toISOString(), title: job.title, ...verdict, answer });
    // Until this form has had its own trial its answer neither passes nor holds a clip.
    return { next: { ...job, status: "CHECKED", check: { form: "joined", counted: JOINED_ENFORCE, ...verdict, answer } }, answer: { ok: true, word: verdict.word, why: verdict.why, pass: JOINED_ENFORCE && verdict.ok, trial: !JOINED_ENFORCE } };
  }
  // 31 Dec: the check got no answer (Meta AI said nothing readable): the clip is still good; a plan asks again about it, a practice clip can be checked again on /phones.
  if (job.status === "DONE" && input.status === "FAILED") return { next: { ...job, note: CHECK_AGAIN }, answer: { ok: true } };
  if (job.status === "DONE") return { answer: input.status === "DONE" ? { ok: true } : null };
  // Only the very file that was sent.
  if (job.file && input.status === "DONE" && (input.sha256?.toLowerCase() !== job.file.sha256.toLowerCase() || input.bytes !== job.file.bytes)) return { next: { ...job, status: "FAILED", note: "ไฟล์ที่มือถือได้ไม่ตรงกับคลิปในคอม" }, answer: { ok: false } };
  if (job.status === "FAILED" && input.status !== "DONE") return { answer: { ok: input.status === "FAILED" } };
  return { next: { ...job, status: input.status, note: input.note, ...(input.status === "DONE" ? { clip: { kept: input.kept, seconds: input.seconds, width: input.width, height: input.height, sha256: input.sha256, bytes: input.bytes } } : {}) }, answer: { ok: true } };
}

/** phone-file: the clip a keepClip job of this phone names, from the PC's disk. */
export async function keepClipFile(admin: SupabaseClient, phone: Phone, jobId: string) {
  const job = (await practiceJobs(admin, phone)).find(one => one.id === jobId);
  return job && isClip(job) && job.file && ["QUEUED", "RUNNING"].includes(job.status) ? (await import("./phone-files")).readClipFile(job.file.clipId) : null;
}

/** The product check of a clip on the phone, answered SAME twice in the computer's Chrome instead (the phone's Meta AI gave no answer). */
export const passInComputer = (admin: SupabaseClient, phone: Phone, jobId: string, now: Date) => changeJobs(admin, phone, async jobs => {
  const job = jobs.find(one => one.id === jobId);
  if (!job || !isClip(job) || !fileKept(job)) return { jobs: null, answer: null };
  const next: PracticeClipJob = { ...job, status: "CHECKED", updated_at: now.toISOString(), check: { form: "joined", counted: true, word: "SAME", ok: true, why: "ตรวจในคอมแล้ว SAME 2 ครั้ง", answer: "", before: ["SAME"] } };
  return { jobs: jobs.map(one => one.id === jobId ? next : one), answer: next };
}, now);
