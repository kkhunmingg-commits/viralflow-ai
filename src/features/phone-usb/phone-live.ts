import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClipCheck } from "@/features/affiliate/rotation-plan";
import type { PhoneAccounts, PhoneJobProduct } from "./contracts";
import { joinedChecks, type JoinedCheck } from "./phone-practice";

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

export type CountedPass = { by: "pc" | "phone"; at: string };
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
  const mine: T[] = [], taken = new Set<T>(serial ? [] : jobs.filter(appOnly));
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
  if (paired[serial]?.live !== true) return null;
  return (await countedPasses(admin, owner, serial, [job.clip_id])).get(job.clip_id) ?? null;
}
