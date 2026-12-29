import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { clipSignedUrl, readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { phoneJobUpdateSchema, type PhoneJobProduct } from "./contracts";

/**
 * 30 Dec 2026: practice jobs of phones running the ViralFlow app. A phone is practice only until its pairing entry says
 * live: true, which nothing sets yet. Its job is kept here, one per phone, and never in phone_post_jobs: a computer cannot
 * take it, no plan, count or make-up sees it, and the phone gets nothing from the real queue.
 */
export type PracticeJob = { id: string; clip_id: string; platform: "tiktok"; account: string; caption: string; live: false; product: PhoneJobProduct | null; created_at: string;
  status: z.infer<typeof phoneJobUpdateSchema>["status"] | "CANCELLED"; note?: string; updated_at: string };
/**
 * 30 Dec: a practice clip job. The phone makes one Meta AI clip from a saved take's own photo and prompt and uploads it with
 * a picture sheet it makes itself, so nobody downloads the clip to look at it. It joins no library, plan or post.
 */
export type PracticeClipJob = { id: string; kind: "metaClip"; live: false; prompt: string; photoUrl: string; created_at: string; status: "QUEUED" | "RUNNING" | "DONE" | "FAILED";
  note?: string; clip?: { path: string; bytes: number; seconds: number; width: number; height: number }; updated_at: string };
type Phone = { owner: string; serial: string };
const KEEP_MS = 24 * 3600_000;
/** One file per phone: two phones reporting together never overwrite each other. */
const path = (phone: Phone) => {
  if (!/^[0-9a-f-]{36}$/i.test(phone.owner) || !/^app-[A-Za-z0-9-]{8,56}$/.test(phone.serial)) throw new Error("INVALID_PHONE");
  return `owner/${phone.owner}/phone-practice/${phone.serial}.json`;
};

const BUCKET = "video-assets", MAX_CLIP_BYTES = 20_000_000;
const clipFiles = (phone: Phone, jobId: string) => { const base = `owner/${phone.owner}/phone-clips/${jobId}`; return { clip: `${base}.mp4`, sheet: `${base}.jpg` }; };
const clipJobSchema = z.discriminatedUnion("status", [
  z.object({ jobId: z.uuid(), status: z.literal("DONE"), note: z.string().max(300).optional(), seconds: z.number().min(1).max(120), width: z.number().int().min(100).max(4000), height: z.number().int().min(100).max(4000) }),
  z.object({ jobId: z.uuid(), status: z.enum(["QUEUED", "RUNNING", "FAILED"]), note: z.string().max(300).optional() }),
]);
const uploadSchema = z.object({ jobId: z.uuid(), bytes: z.number().int().min(10_000).max(MAX_CLIP_BYTES) });

export const practiceJob = (admin: SupabaseClient, phone: Phone) => readStateFile<PracticeJob | PracticeClipJob>(admin, path(phone));
const isClip = (job: PracticeJob | PracticeClipJob): job is PracticeClipJob => "kind" in job && job.kind === "metaClip";
/** One job per phone; the files of the practice clip before it go. */
async function put(admin: SupabaseClient, phone: Phone, job: PracticeJob | PracticeClipJob) {
  const { pairedPhones } = await import("./phone-auth");
  if (!(await pairedPhones(admin, phone.owner))[phone.serial]) throw new Error("PHONE_NOT_PAIRED");
  const before = await practiceJob(admin, phone);
  await saveStateFile(admin, path(phone), job, "practice_not_saved");
  if (before && isClip(before)) await admin.storage.from(BUCKET).remove(Object.values(clipFiles(phone, before.id))).catch(() => {});
}

/** The shop's own picture addresses: the phone reads the photo there, so it costs no Supabase egress. */
const SHOP_PHOTO = /^https:\/\/[a-z0-9.-]+\.(?:ibyteimg|byteimg|tiktokcdn|tiktokcdn-us|tiktokcdn-eu|susercontent)\.com\//i;
/** The prompt comes from the first take of an already made product clip, the photo from its product. */
export async function queuePracticeClip(admin: SupabaseClient, phone: Phone, input: { clipId: string }, now = new Date()) {
  const made = (await admin.from("product_link_clips").select("id,external_id").eq("owner_id", phone.owner).eq("final_clip_id", input.clipId).limit(1).maybeSingle()).data as { id: string; external_id: string | null } | null;
  const take = made && (await admin.from("flow_clips").select("prompt").eq("owner_id", phone.owner).eq("batch_id", made.id).eq("kind", "PRODUCT_SHOT")
    .order("created_at", { ascending: true }).limit(1).maybeSingle()).data as { prompt: string } | null;
  const photo = made?.external_id && ((await admin.from("tiktok_shop_products").select("image_url").eq("owner_id", phone.owner).eq("product_id", made.external_id).limit(1).maybeSingle()).data as { image_url: string | null } | null)?.image_url;
  if (!take?.prompt || !photo || !SHOP_PHOTO.test(photo)) throw new Error("TAKE_NOT_FOUND");
  const at = now.toISOString();
  const job: PracticeClipJob = { id: crypto.randomUUID(), kind: "metaClip", live: false, prompt: take.prompt, photoUrl: photo, created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job);
  return job;
}

export async function queuePractice(admin: SupabaseClient, phone: Phone, input: { clipId: string; account: string }, now = new Date()) {
  const clip = (await admin.from("flow_clips").select("id,caption").eq("owner_id", phone.owner).eq("id", input.clipId).in("status", ["READY", "SCHEDULED"]).not("storage_path", "is", null).maybeSingle()).data as { id: string; caption: string | null } | null;
  if (!clip) throw new Error("CLIP_NOT_IN_LIBRARY");
  const made = (await admin.from("product_link_clips").select("platform,external_id,product_url,title").eq("owner_id", phone.owner).eq("final_clip_id", clip.id).limit(1).maybeSingle()).data as
    { platform: string; external_id: string | null; product_url: string | null; title: string } | null;
  const { shopeeQuery } = await import("@/features/product-links/shopee-match");
  const product: PhoneJobProduct | null = made?.platform === "TIKTOK" ? { ...(made.external_id ? { tiktokId: made.external_id } : {}),
    ...(made.product_url?.startsWith("https://") ? { tiktokUrl: made.product_url.slice(0, 600) } : {}), title: made.title.slice(0, 200), query: shopeeQuery(made.title) } : null;
  const at = now.toISOString();
  const job: PracticeJob = { id: crypto.randomUUID(), clip_id: clip.id, platform: "tiktok", account: input.account, caption: (clip.caption ?? "").slice(0, 2200), live: false, product, created_at: at, status: "QUEUED", updated_at: at };
  await put(admin, phone, job);
  return job;
}

/** phone-state of a practice-only phone: its one waiting practice job, or nothing. */
export async function practiceState(admin: SupabaseClient, phone: Phone, now = Date.now()) {
  const job = await practiceJob(admin, phone);
  if (!job || job.live !== false || job.status !== "QUEUED" || now - Date.parse(job.created_at) > KEEP_MS) return [];
  if (isClip(job)) return [{ id: job.id, kind: job.kind, live: job.live, prompt: job.prompt, photoUrl: job.photoUrl, created_at: job.created_at }];
  const { status: _s, note: _n, updated_at: _u, ...sent } = job; void _s; void _n; void _u;
  return [{ kind: "post" as const, ...sent, localPath: null }];
}

/** phone-job, phone-clip, phone-hold and phone-clip-upload of a practice-only phone: null when the job is not its own practice job. */
export async function practiceCall(admin: SupabaseClient, phone: Phone, action: string, jobId: string, body: unknown, now = new Date()) {
  const job = await practiceJob(admin, phone);
  if (!job || job.id !== jobId || job.live !== false) return null;
  if (isClip(job)) return clipCall(admin, phone, job, action, body, now);
  if (action === "phone-clip-upload") return null;
  // Asked just before the final post button: a practice job is always held there.
  if (action === "phone-hold") return { hold: true, why: "งานซ้อม ไม่กดโพสต์" };
  if (action === "phone-clip") return { url: await clipSignedUrl(admin, phone.owner, job.clip_id, true) };
  const { status, note } = phoneJobUpdateSchema.parse(body);
  await saveStateFile(admin, path(phone), { ...job, status, note, updated_at: now.toISOString() } satisfies PracticeJob, "practice_not_saved");
  return { ok: true };
}

async function clipCall(admin: SupabaseClient, phone: Phone, job: PracticeClipJob, action: string, body: unknown, now: Date) {
  const files = clipFiles(phone, job.id), store = admin.storage.from(BUCKET);
  if (action === "phone-clip-upload") {
    uploadSchema.parse(body);
    if (job.status !== "RUNNING") return null;
    const { CLOUD_STOP_BYTES, storageUsedBytes } = await import("@/features/affiliate/library");
    const used = await storageUsedBytes(admin);
    if (used === null || used > CLOUD_STOP_BYTES) return null;
    const [clip, sheet] = await Promise.all([store.createSignedUploadUrl(files.clip, { upsert: true }), store.createSignedUploadUrl(files.sheet, { upsert: true })]);
    if (!clip.data || !sheet.data) throw new Error("UPLOAD_URL_UNAVAILABLE");
    return { uploadUrl: clip.data.signedUrl, sheetUrl: sheet.data.signedUrl, path: files.clip };
  }
  if (action !== "phone-job") return null;
  const input = clipJobSchema.parse(body);
  // The app repeats a report it got no answer to: the same answer, and a finished job never goes back.
  if (job.status === "DONE") return input.status === "DONE" ? { ok: true } : null;
  let clip: PracticeClipJob["clip"];
  if (input.status === "DONE") {
    // Size only: the clip itself is never downloaded (Supabase free egress).
    const bytes = Number((await store.info(files.clip)).data?.size ?? 0);
    if (bytes < 10_000 || bytes > MAX_CLIP_BYTES) return { ok: false, error: "clip_not_uploaded" };
    clip = { path: files.clip, bytes, seconds: input.seconds, width: input.width, height: input.height };
  }
  await saveStateFile(admin, path(phone), { ...job, status: input.status, note: input.note, ...(clip ? { clip } : {}), updated_at: now.toISOString() } satisfies PracticeClipJob, "practice_not_saved");
  return { ok: true };
}
