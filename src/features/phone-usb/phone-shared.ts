import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PhoneAccounts } from "./contracts";
import { practiceJobs } from "./phone-practice";

/**
 * 30 Dec 2026 (Lucky: the computer and the phone app work side by side): one phone can be on a computer's cable and run our
 * app at the same time, listed twice (the cable's serial and app-…). A job one side has started there makes the other side
 * wait; the waiting job stays in line. The two rows are taken for one phone when their models are the same or not known.
 */
type Device = { serial: string; model?: string | null; accounts: PhoneAccounts; last_seen_at?: string };
/** A started practice job without any report for this long no longer holds the computer (the longest takes about 15 minutes). */
export const PRACTICE_RUN_MS = 25 * 60_000;
const COMPUTER_RUN_MS = 40 * 60_000, SEEN_MS = 45 * 60_000;
const isApp = (d: Device) => d.serial.startsWith("app-");
const plain = (model: string | null | undefined) => (model ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const samePhone = (a: Device, b: Device) => !plain(a.model) || !plain(b.model) || plain(a.model) === plain(b.model);
const has = (d: Device, job: { platform: string; account: string }) => !!(d.accounts as Record<string, string[] | undefined> | undefined)?.[job.platform]?.includes(job.account);

/** The computer's jobs that may go now: not those on a phone where our app is in the middle of a practice job. */
export async function besidePractice<T extends { platform: string; account: string }>(admin: SupabaseClient, owner: string, devices: Device[], jobs: T[], now = Date.now()): Promise<T[]> {
  if (!jobs.length) return jobs;
  try {
    let left = jobs;
    for (const app of devices.filter(d => isApp(d) && now - Date.parse(d.last_seen_at ?? "") < SEEN_MS)) {
      const cable = devices.filter(d => !isApp(d) && samePhone(app, d));
      if (!left.some(job => cable.some(d => has(d, job)))) continue;
      if ((await practiceJobs(admin, { owner, serial: app.serial })).some(job => job.status === "RUNNING" && now - Date.parse(job.updated_at) < PRACTICE_RUN_MS))
        left = left.filter(job => !cable.some(d => has(d, job)));
    }
    return left;
  } catch (error) { console.error("[phone] beside practice", error); return jobs; } // the computer's posts go on as before
}

/** The same question at a computer's start of one job: the list it works through may be older than the app's start. */
export async function appHasPhone(admin: SupabaseClient, owner: string, jobId: string) {
  const list = await admin.from("phone_devices").select("serial,model,accounts,last_seen_at").eq("owner_id", owner), devices = (list.data ?? []) as Device[];
  if (!devices.some(isApp)) return false;
  const job = (await admin.from("phone_post_jobs").select("platform,account").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as { platform: string; account: string } | null;
  return !!job && !(await besidePractice(admin, owner, devices, [job])).length;
}

/** A computer is in the middle of a job on this app's phone. Not known: yes (the app's job only waits). */
export async function computerHasPhone(admin: SupabaseClient, phone: { owner: string; serial: string }, now = Date.now()) {
  const running = await admin.from("phone_post_jobs").select("platform,account").eq("owner_id", phone.owner).eq("status", "RUNNING").is("taken_by", null).gt("updated_at", new Date(now - COMPUTER_RUN_MS).toISOString()).limit(20);
  if (running.error) return true;
  const jobs = (running.data ?? []) as { platform: string; account: string }[];
  if (!jobs.length) return false;
  const list = await admin.from("phone_devices").select("serial,model,accounts,last_seen_at").eq("owner_id", phone.owner), devices = (list.data ?? []) as Device[], own = devices.find(d => d.serial === phone.serial);
  return !!list.error || !own || jobs.some(job => devices.some(d => !isApp(d) && samePhone(own, d) && has(d, job)));
}
