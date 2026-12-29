import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { clipSignedUrl, readStateFile, saveStateFile } from "@/features/flow-farm/service";
import type { phoneJobUpdateSchema, PhoneJobProduct } from "./contracts";

/**
 * 30 Dec 2026: practice jobs of phones running the ViralFlow app. A phone is practice only until its pairing entry says
 * live: true, which nothing sets yet. Its job is kept here, one per phone, and never in phone_post_jobs: a computer cannot
 * take it, no plan, count or make-up sees it, and the phone gets nothing from the real queue.
 */
export type PracticeJob = { id: string; clip_id: string; platform: "tiktok"; account: string; caption: string; live: false; product: PhoneJobProduct | null; created_at: string;
  status: z.infer<typeof phoneJobUpdateSchema>["status"] | "CANCELLED"; note?: string; updated_at: string };
type Phone = { owner: string; serial: string };
const KEEP_MS = 24 * 3600_000;
/** One file per phone: two phones reporting together never overwrite each other. */
const path = (phone: Phone) => {
  if (!/^[0-9a-f-]{36}$/i.test(phone.owner) || !/^app-[A-Za-z0-9-]{8,56}$/.test(phone.serial)) throw new Error("INVALID_PHONE");
  return `owner/${phone.owner}/phone-practice/${phone.serial}.json`;
};

export const practiceJob = (admin: SupabaseClient, phone: Phone) => readStateFile<PracticeJob>(admin, path(phone));

export async function queuePractice(admin: SupabaseClient, phone: Phone, input: { clipId: string; account: string }, now = new Date()) {
  const { pairedPhones } = await import("./phone-auth");
  if (!(await pairedPhones(admin, phone.owner))[phone.serial]) throw new Error("PHONE_NOT_PAIRED");
  const clip = (await admin.from("flow_clips").select("id,caption").eq("owner_id", phone.owner).eq("id", input.clipId).in("status", ["READY", "SCHEDULED"]).not("storage_path", "is", null).maybeSingle()).data as { id: string; caption: string | null } | null;
  if (!clip) throw new Error("CLIP_NOT_IN_LIBRARY");
  const made = (await admin.from("product_link_clips").select("platform,external_id,product_url,title").eq("owner_id", phone.owner).eq("final_clip_id", clip.id).limit(1).maybeSingle()).data as
    { platform: string; external_id: string | null; product_url: string | null; title: string } | null;
  const { shopeeQuery } = await import("@/features/product-links/shopee-match");
  const product: PhoneJobProduct | null = made?.platform === "TIKTOK" ? { ...(made.external_id ? { tiktokId: made.external_id } : {}),
    ...(made.product_url?.startsWith("https://") ? { tiktokUrl: made.product_url.slice(0, 600) } : {}), title: made.title.slice(0, 200), query: shopeeQuery(made.title) } : null;
  const at = now.toISOString();
  const job: PracticeJob = { id: crypto.randomUUID(), clip_id: clip.id, platform: "tiktok", account: input.account, caption: (clip.caption ?? "").slice(0, 2200), live: false, product, created_at: at, status: "QUEUED", updated_at: at };
  await saveStateFile(admin, path(phone), job, "practice_not_saved");
  return job;
}

/** phone-state of a practice-only phone: its one waiting practice job, or nothing. */
export async function practiceState(admin: SupabaseClient, phone: Phone, now = Date.now()) {
  const job = await practiceJob(admin, phone);
  if (!job || job.live !== false || job.status !== "QUEUED" || now - Date.parse(job.created_at) > KEEP_MS) return [];
  const { status: _s, note: _n, updated_at: _u, ...sent } = job; void _s; void _n; void _u;
  return [{ ...sent, localPath: null }];
}

/** phone-job, phone-clip and phone-hold of a practice-only phone: null when the job is not its own practice job. */
export async function practiceCall(admin: SupabaseClient, phone: Phone, action: string, jobId: string, update: () => z.infer<typeof phoneJobUpdateSchema>, now = new Date()) {
  const job = await practiceJob(admin, phone);
  if (!job || job.id !== jobId || job.live !== false) return null;
  // Asked just before the final post button: a practice job is always held there.
  if (action === "phone-hold") return { hold: true, why: "งานซ้อม ไม่กดโพสต์" };
  if (action === "phone-clip") return { url: await clipSignedUrl(admin, phone.owner, job.clip_id, true) };
  const { status, note } = update();
  await saveStateFile(admin, path(phone), { ...job, status, note, updated_at: now.toISOString() } satisfies PracticeJob, "practice_not_saved");
  return { ok: true };
}
