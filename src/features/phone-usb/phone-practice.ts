import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { clipSignedUrl, readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { phoneJobUpdateSchema, type PhoneJobProduct, type PhonePlatform } from "./contracts";

/**
 * 30 Dec 2026: practice jobs of phones running the ViralFlow app. A phone is practice only until its pairing entry says
 * live: true, which nothing sets yet. Its job is kept here, one per phone, and never in phone_post_jobs: a computer cannot
 * take it, no plan, count or make-up sees it, and the phone gets nothing from the real queue.
 */
export type PracticeJob = { id: string; clip_id: string; platform: PhonePlatform; account: string; caption: string; live: false; product: PhoneJobProduct | null; created_at: string;
  status: z.infer<typeof phoneJobUpdateSchema>["status"] | "CANCELLED"; note?: string; updated_at: string };
/**
 * 30 Dec: a practice clip job. The phone makes one Meta AI clip from a saved take's prompt and the shop's photo, keeps it, and
 * asks Meta AI the central check question about it. Only text reaches the server: no clip or picture passes through
 * Supabase. The rule on the answer is the one every clip gets (affiliate/meta-check.ts). It joins no library, plan or post.
 */
export type PracticeClipJob = { id: string; kind: "metaClip"; live: false; prompt: string; photoUrl: string; question: string; created_at: string; status: "QUEUED" | "RUNNING" | "DONE" | "CHECKED" | "FAILED";
  note?: string; clip?: { kept: "phone"; seconds: number; width: number; height: number };
  title: string; check?: { form: "joined"; word: string; ok: boolean; why: string; answer: string }; updated_at: string };
type Phone = { owner: string; serial: string };
const KEEP_MS = 24 * 3600_000;
/** One file per phone: two phones reporting together never overwrite each other. */
const path = (phone: Phone) => {
  if (!/^[0-9a-f-]{36}$/i.test(phone.owner) || !/^app-[A-Za-z0-9-]{8,56}$/.test(phone.serial)) throw new Error("INVALID_PHONE");
  return `owner/${phone.owner}/phone-practice/${phone.serial}.json`;
};

const clipJobSchema = z.discriminatedUnion("status", [
  z.object({ jobId: z.uuid(), status: z.literal("DONE"), note: z.string().max(300).optional(), kept: z.literal("phone"), seconds: z.number().min(1).max(120), width: z.number().int().min(100).max(4000), height: z.number().int().min(100).max(4000) }),
  z.object({ jobId: z.uuid(), status: z.literal("CHECKED"), answer: z.string().trim().min(1).max(8000) }),
  z.object({ jobId: z.uuid(), status: z.enum(["QUEUED", "RUNNING", "FAILED"]), note: z.string().max(300).optional() }),
]);

export const practiceJob = (admin: SupabaseClient, phone: Phone) => readStateFile<PracticeJob | PracticeClipJob>(admin, path(phone));
const isClip = (job: PracticeJob | PracticeClipJob): job is PracticeClipJob => "kind" in job && job.kind === "metaClip";
/** One job per phone: a new one takes the place of the one before. */
async function put(admin: SupabaseClient, phone: Phone, job: PracticeJob | PracticeClipJob) {
  const { pairedPhones } = await import("./phone-auth");
  if (!(await pairedPhones(admin, phone.owner))[phone.serial]) throw new Error("PHONE_NOT_PAIRED");
  await saveStateFile(admin, path(phone), job, "practice_not_saved");
  await (await import("./phone-memory")).phoneChanged(phone.owner, phone.serial);
}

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
  const at = now.toISOString();
  const job: PracticeClipJob = { id: crypto.randomUUID(), kind: "metaClip", live: false, title: made.title.slice(0, 160), prompt: take.prompt, photoUrl: photo, question: checkQuestion(made.title, "joined"), created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job);
  return job;
}

/** 30 Dec: every app the phone posts to. The job carries what a real post of the clip does; Shopee only with a confirmed item. */
export async function queuePractice(admin: SupabaseClient, phone: Phone, input: { clipId: string; account: string; platform?: PhonePlatform }, now = new Date()) {
  const platform = input.platform ?? "tiktok", tiktok = platform === "tiktok";
  const clip = (await admin.from("flow_clips").select("id,caption,hashtags").eq("owner_id", phone.owner).eq("id", input.clipId).in("status", ["READY", "SCHEDULED"]).not("storage_path", "is", null).maybeSingle()).data as { id: string; caption: string | null; hashtags: string[] | null } | null;
  if (!clip) throw new Error("CLIP_NOT_IN_LIBRARY");
  const made = (await admin.from("product_link_clips").select("platform,external_id,product_url,title,shopee:script->shopee,words:script->>caption").eq("owner_id", phone.owner).eq("final_clip_id", clip.id)
    .order("created_at", { ascending: false }).limit(1).maybeSingle()).data as { platform: string; external_id: string | null; product_url: string | null; title: string; words?: string | null; shopee?: { itemId: string; title: string; link: string; price?: number; rate?: number } | null } | null;
  const { clipJobProduct, shopeeCaption, socialCaption } = await import("./phone-product");
  const carried = made ? await clipJobProduct({ ...made, script: made.shopee ? { shopee: made.shopee } : null }) : null;
  if (platform === "shopee" && !carried?.shopee) throw new Error("SHOPEE_NOT_CONFIRMED");
  const product = tiktok && made && carried ? await (await import("./service")).withLookalikes(admin, phone.owner, carried.product, made, now) : carried?.product ?? null;
  const base = clip.caption ?? "", tags = (clip.hashtags ?? []).filter(tag => !base.includes(tag)).join(" ");
  const whole = [base, tags].filter(Boolean).join("\n").slice(0, 2200);
  const caption = tiktok ? whole : platform === "shopee" ? shopeeCaption(whole) : carried?.shopee ? await socialCaption(made?.words ?? whole, carried.shopee.link) : whole;
  const at = now.toISOString();
  const job: PracticeJob = { id: crypto.randomUUID(), clip_id: clip.id, platform, account: input.account, caption, live: false, product, created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job);
  return job;
}

/** phone-state of a practice-only phone: its one waiting practice job, or nothing. */
export async function practiceState(admin: SupabaseClient, phone: Phone, now = Date.now()) {
  const job = await practiceJob(admin, phone);
  if (!job || job.live !== false || job.status !== "QUEUED" || now - Date.parse(job.created_at) > KEEP_MS) return [];
  if (isClip(job)) return [{ id: job.id, kind: job.kind, live: job.live, prompt: job.prompt, photoUrl: job.photoUrl, question: job.question, created_at: job.created_at }];
  const { status: _s, note: _n, updated_at: _u, ...sent } = job; void _s; void _n; void _u;
  return [{ kind: "post" as const, ...sent, localPath: null }];
}

/** phone-job, phone-clip and phone-hold of a practice-only phone: null when the job is not its own practice job. */
export async function practiceCall(admin: SupabaseClient, phone: Phone, action: string, jobId: string, body: unknown, now = new Date()) {
  const job = await practiceJob(admin, phone);
  if (!job || job.id !== jobId || job.live !== false) return null;
  if (isClip(job)) return action === "phone-job" ? clipReport(admin, phone, job, body, now) : null;
  // Asked just before the final post button: a practice job is always held there.
  if (action === "phone-hold") return { hold: true, why: "งานซ้อม ไม่กดโพสต์" };
  if (action === "phone-clip") return { url: await clipSignedUrl(admin, phone.owner, job.clip_id, true) };
  const { status, note } = phoneJobUpdateSchema.parse(body);
  await saveStateFile(admin, path(phone), { ...job, status, note, updated_at: now.toISOString() } satisfies PracticeJob, "practice_not_saved");
  return { ok: true };
}

/** The phone's one-picture answers, kept apart for that form's own trial: the newest 60 of one phone. */
export type JoinedCheck = { jobId: string; at: string; title: string; word: string; ok: boolean; why: string; answer: string };
const checksPath = (phone: Phone) => path(phone).replace(/\.json$/, "-checks.json");
export const joinedChecks = async (admin: SupabaseClient, phone: Phone) => await readStateFile<JoinedCheck[]>(admin, checksPath(phone)) ?? [];

async function clipReport(admin: SupabaseClient, phone: Phone, job: PracticeClipJob, body: unknown, now: Date) {
  const input = clipJobSchema.parse(body);
  const save = (change: Partial<PracticeClipJob>) => saveStateFile(admin, path(phone), { ...job, ...change, updated_at: now.toISOString() } satisfies PracticeClipJob, "practice_not_saved");
  const { checkVerdict, JOINED_ENFORCE } = await import("@/features/affiliate/meta-check");
  // The app repeats a report it got no answer to: the same answer, and a made or checked clip never goes back.
  if (job.status === "CHECKED") return input.status === "CHECKED" ? { ok: true, word: job.check?.word, pass: JOINED_ENFORCE && job.check?.ok === true, trial: !JOINED_ENFORCE } : input.status === "DONE" ? { ok: true } : null;
  if (input.status === "CHECKED") {
    if (job.status !== "DONE") return null;
    const verdict = checkVerdict(input.answer), answer = input.answer.slice(-2000);
    const kept = (await joinedChecks(admin, phone)).filter(c => c.jobId !== job.id);
    await saveStateFile(admin, checksPath(phone), [{ jobId: job.id, at: now.toISOString(), title: job.title, ...verdict, answer }, ...kept].slice(0, 60), "practice_not_saved");
    await save({ status: "CHECKED", check: { form: "joined", ...verdict, answer } });
    // Until this form has had its own trial its answer neither passes nor holds a clip.
    return { ok: true, word: verdict.word, pass: JOINED_ENFORCE && verdict.ok, trial: !JOINED_ENFORCE };
  }
  if (job.status === "DONE") return input.status === "DONE" ? { ok: true } : null;
  await save({ status: input.status, note: input.note, ...(input.status === "DONE" ? { clip: { kept: input.kept, seconds: input.seconds, width: input.width, height: input.height } } : {}) });
  return { ok: true };
}
