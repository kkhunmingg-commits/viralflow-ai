import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClipCheck } from "@/features/affiliate/rotation-plan";
import type { PhoneAccounts, PhoneJobProduct } from "./contracts";
import { joinedChecks, keptClip, postParts, practiceJobs, sameTwice, type JoinedCheck } from "./phone-practice";

/**
 * 30 Dec 2026: real posts by the ViralFlow app on a phone. Three things must all be so, or the post stays the computer's:
 * the owner switched that phone on (phone-auth.ts setPhoneAppLive), the post's account is on that phone, and the clip has a
 * product check that counts. A post goes to one side only: the app's posts are not shown to a computer, and whoever starts
 * a post first holds it (phone_post_jobs.taken_by), so the other's start and reports are refused.
 */
/** A live app phone silent for longer than this leaves its posts to a computer again. */
const AWAY_MS = 45 * 60_000;
/** Said to the phone at its last question before the post button: nothing was posted, the job goes back in line. */
export const APP_BACK_NOTE = "แอปนี้ยังโพสต์จริงไม่ได้ คืนงานเข้าคิว";

type Job = { id: string; clip_id: string; platform: string; account: string; live: boolean; product: PhoneJobProduct | null };
type Device = { serial: string; accounts: PhoneAccounts; connected: boolean; last_seen_at?: string };
export const onPhone = (accounts: PhoneAccounts | undefined, job: { platform: string; account: string }) =>
  !!(accounts as Record<string, string[] | undefined> | undefined)?.[job.platform]?.includes(job.account);
/** A real post: looks, deletions and lists stay with the computer. */
export const isPost = ({ live, product: p }: Pick<Job, "live" | "product">) => live && !p?.checkOf && !p?.checkPost && !p?.checkVideo && !p?.deleteVideo && !p?.deleteTikTok && !p?.surveyVideos && !p?.shopeeOffers;

export type CountedPass = { by: "pc" | "phone" | "owner"; at: string };
/**
 * The product check that lets the app post this clip file: the central check in the owner's Chrome (rotation.checked, written
 * only once that check counts) or this phone's own (its -checks file, `counted` true only once the phone's form is out of its
 * trial). Any counted "no" wins; an answer given during a trial never counts, also later.
 */
export function countedPass(clipId: string, checked: ClipCheck | null | undefined, phoneChecks: JoinedCheck[]): CountedPass | null {
  const pc = checked?.clipId === clipId ? checked : null, own = phoneChecks.find(c => c.clipId === clipId && c.counted === true);
  if ((pc && pc.ok !== true) || (own && own.ok !== true)) return null;
  if (pc?.by === "meta-ai") return { by: "pc", at: pc.at };
  return own ? { by: "phone", at: own.at } : null;
}
export async function countedPasses(admin: SupabaseClient, owner: string, serial: string, clipIds: string[]) {
  const passes = new Map<string, CountedPass>(), ids = [...new Set(clipIds)];
  if (!ids.length) return passes;
  const [made, own] = await Promise.all([admin.from("product_link_clips").select("final_clip_id,checked:script->rotation->checked").eq("owner_id", owner).in("final_clip_id", ids).limit(100),
    joinedChecks(admin, { owner, serial })]);
  if (made.error) throw new Error("product_clips_unavailable");
  const rows = (made.data ?? []) as { final_clip_id: string; checked: ClipCheck | null }[];
  // Only a clip with a product: without one there is nothing that was checked.
  for (const id of ids) {
    const found = rows.filter(r => r.final_clip_id === id).map(r => countedPass(id, r.checked, own));
    if (found.length && found.every(Boolean)) passes.set(id, found[0]!);
  }
  return passes;
}

/**
 * The waiting jobs that are the caller's: an app phone (serial) gets only its own checked posts, a computer everything else.
 * No extra call unless a waiting post's account is on an app phone. If the switch or a check cannot be read, the app gets
 * nothing and the computer goes on as before (the start of a job is still one side's only).
 */
export async function jobsFor<T extends Job>(admin: SupabaseClient, owner: string, devices: Device[], jobs: T[], serial: string | null, now: Date): Promise<T[]> {
  // An account that only app phones have: no computer can open it, so its jobs wait instead of failing there.
  const appOnly = (job: T) => { const on = devices.filter(d => onPhone(d.accounts, job)); return on.length > 0 && on.every(d => d.serial.startsWith("app-")); };
  const mine: T[] = [], taken = new Set<T>(serial ? [] : jobs.filter(job => appOnly(job) || !!job.product?.phoneClip));
  try {
    const phones = devices.filter(d => d.serial.startsWith("app-") && (serial ? d.serial === serial : d.connected && now.getTime() - Date.parse(d.last_seen_at ?? "") < AWAY_MS)
      && jobs.some(job => isPost(job) && onPhone(d.accounts, job)));
    if (!phones.length) return serial ? [] : jobs.filter(job => !taken.has(job));
    const paired = await (await import("./phone-auth")).pairedPhones(admin, owner);
    for (const phone of phones.filter(d => paired[d.serial]?.live === true)) {
      const its = jobs.filter(job => !taken.has(job) && isPost(job) && onPhone(phone.accounts, job)), passes = await countedPasses(admin, owner, phone.serial, its.map(job => job.clip_id));
      for (const job of its) if (passes.has(job.clip_id)) { taken.add(job); mine.push(job); }
      // One pair of hands on a phone: while its app posts, the computer starts nothing for that phone's accounts.
      if (!serial) {
        const busy = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "RUNNING").eq("taken_by", phone.serial);
        if (busy.error || (busy.count ?? 0) > 0) for (const job of jobs) if (onPhone(phone.accounts, job)) taken.add(job);
      }
    }
  } catch (error) { console.error("[phone] app split", error); if (serial) return []; }
  return serial ? mine : jobs.filter(job => !taken.has(job));
}

/** Asked fresh, never from memory: may this phone post this clip for real right now? */
export async function mayPostNow(admin: SupabaseClient, owner: string, serial: string, job: Job): Promise<CountedPass | null> {
  if (!isPost(job)) return null;
  const paired = await (await import("./phone-auth")).pairedPhones(admin, owner);
  // The owner's one post: this job and no other, and a phone's own clip goes out no other way.
  const once = paired[serial]?.once;
  if (job.product?.appPlan) return paired[serial]?.live === true ? (await import("./app-plan")).planLetsPost(admin, { owner, serial }, job) : null;
  if (job.product?.phoneClip) return once?.postId === job.id && once.until > Date.now() ? { by: "owner", at: new Date().toISOString() } : null;
  if (paired[serial]?.live !== true) return null;
  return (await countedPasses(admin, owner, serial, [job.clip_id])).get(job.clip_id) ?? null;
}

/** How long the phone may take to start and finish the owner's one post. */
export const ONCE_MS = 3 * 3600_000;
/**
 * 30 Dec: one real TikTok post of one clip the phone made and still has, sent by the owner's own press on /phones after
 * looking at the clip. Nothing else changes: the phone's switch stays off, both product checks stay on trial, and no other
 * waiting post is shown to the phone. The post carries the clip job's id as its clip, so it touches no library clip; it is
 * never made again or replaced by itself (service.ts updatePhoneJob), and the same clip is never sent twice.
 */
export async function postOnce(admin: SupabaseClient, phone: { owner: string; serial: string }, input: { clipJob: string; account: string }, now = new Date()) {
  const made = (await practiceJobs(admin, phone)).find(job => job.id === input.clipJob), own = made && keptClip(made);
  if (!own) throw new Error("CLIP_NOT_KEPT");
  // Only a clip the phone's own check called SAME twice in a row, not even by the owner's press (Cheerlux ff96c771: wrong size; Madame Fin
  // df2856f9: UNSURE, one bottle in another colour).
  if (!("check" in made) || !sameTwice(made.check)) throw new Error("CLIP_DIFFERENT");
  const before = await admin.from("phone_post_jobs").select("clip_id,status,note").eq("owner_id", phone.owner).eq("live", true).not("product->phoneClip", "is", null).is("product->appPlan", null).limit(200);
  if (before.error) throw new Error("phone_jobs_unavailable");
  const { mayBeOut } = await import("./service");
  for (const row of (before.data ?? []) as { clip_id: string; status: string; note: string | null }[])
    if (["QUEUED", "RUNNING"].includes(row.status) || (row.clip_id === input.clipJob && (row.status === "POSTED" || mayBeOut(row.note)))) throw new Error("ALREADY_SENT");
  const { caption, product } = await postParts(admin, phone, own.from, "tiktok", true, now), postId = crypto.randomUUID();
  if (!product?.tiktokId || (await import("./caption-check")).captionKindClash(product.title ?? "", caption)) throw new Error("PRODUCT_NOT_SURE");
  const saved = await admin.from("phone_post_jobs").insert({ id: postId, owner_id: phone.owner, clip_id: input.clipJob, platform: "tiktok", account: input.account, caption, live: true, status: "QUEUED", product: { ...product, phoneClip: own.phoneClip } });
  if ((saved as { error?: unknown } | undefined)?.error) throw new Error("phone_job_not_saved");
  try { await (await import("./phone-auth")).setPhoneOnce(admin, phone.owner, phone.serial, { postId, until: now.getTime() + ONCE_MS }); }
  catch (error) { await admin.from("phone_post_jobs").update({ status: "CANCELLED" }).eq("owner_id", phone.owner).eq("id", postId).eq("status", "QUEUED"); throw error; }
  return postId;
}

/** The owner's one post for this phone: null once it is over; no jobs while it runs or the phone program is too old for it. */
export async function onceJob(admin: SupabaseClient, phone: { owner: string; serial: string }, postId: string, agentRev: number, now: number) {
  const row = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,live,product,created_at,status,updated_at").eq("owner_id", phone.owner).eq("id", postId).maybeSingle()).data as
    Job & { caption: string; created_at: string; status: string; updated_at: string } | null;
  if (!row || !["QUEUED", "RUNNING"].includes(row.status)) return null;
  if (row.status === "RUNNING") {
    if (now - Date.parse(row.updated_at) < 40 * 60_000) return [];
    // Like a computer's: never reported, so it may be out, and is not posted again.
    await admin.from("phone_post_jobs").update({ status: "FAILED", note: "เกิดข้อผิดพลาดหลังกดโพสต์หรือมือถือหยุดกลางทาง เช็กในแอปว่าโพสต์ไปแล้วหรือยัง", finished_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() })
      .eq("owner_id", phone.owner).eq("id", postId).eq("status", "RUNNING");
    return null;
  }
  const { TIKTOK_SAFE_REV } = await import("./contracts"), pass = agentRev >= TIKTOK_SAFE_REV ? await mayPostNow(admin, phone.owner, phone.serial, row) : null;
  if (!pass) return [];
  const { status: _s, updated_at: _u, ...job } = row; void _s; void _u;
  return [{ ...job, product: { ...job.product, checkPassed: true, checkBy: pass.by }, localPath: null }];
}
