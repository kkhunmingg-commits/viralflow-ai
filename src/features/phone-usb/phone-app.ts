import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { phoneDevicesSchema, phoneDumpSchema, phoneJobRefSchema, phoneJobUpdateSchema, type PhoneAccounts } from "./contracts";
import { practiceCall, practiceState } from "./phone-practice";
import { phoneJobClipUrl, phoneJobHeld, savePhoneDump, syncPhoneDevices, updatePhoneJob, workerPhoneState } from "./service";

type Phone = { owner: string; serial: string; live: boolean };
type Answer = { body: unknown; status?: number };
const SEEN_MS = 10 * 60_000;
const quiet = new Map<string, number>();

async function accountsOf(admin: SupabaseClient, phone: Phone) {
  const row = (await admin.from("phone_devices").select("accounts,connected,last_seen_at").eq("owner_id", phone.owner).eq("serial", phone.serial).maybeSingle()).data as
    { accounts: PhoneAccounts; connected: boolean; last_seen_at: string } | null;
  return row;
}
const has = (accounts: PhoneAccounts | undefined, job: { platform: string; account: string }) =>
  !!(accounts as Record<string, string[] | undefined> | undefined)?.[job.platform]?.includes(job.account);

/** GET phone-state: this phone's waiting jobs. A quiet answer is kept 60 s, so an eager app costs no database reads. */
export async function phoneAppState(admin: SupabaseClient, phone: Phone, agentRev: number, now = Date.now()): Promise<Answer> {
  const key = `${phone.owner}|${phone.serial}`;
  if ((quiet.get(key) ?? 0) > now) return { body: { jobs: [] } };
  const device = await accountsOf(admin, phone);
  if (!device) return { body: { jobs: [], register: true } }; // phone-devices first
  if (!device.connected || now - Date.parse(device.last_seen_at) > SEEN_MS)
    await admin.from("phone_devices").update({ connected: true, last_seen_at: new Date(now).toISOString() }).eq("owner_id", phone.owner).eq("serial", phone.serial);
  // Practice only: its own practice job, and the real queue is not even read.
  if (!phone.live) {
    const jobs = await practiceState(admin, phone, now);
    if (quiet.size > 2000) quiet.clear();
    if (jobs.length) quiet.delete(key); else quiet.set(key, now + 60_000);
    return { body: { practiceOnly: true, accounts: device.accounts, jobs } };
  }
  const state = await workerPhoneState(admin, phone.owner, agentRev);
  const jobs = (state?.jobs ?? []).filter(job => has(device.accounts, job)).map(job => ({ ...job, localPath: null }));
  if (quiet.size > 2000) quiet.clear();
  if (jobs.length) quiet.delete(key); else quiet.set(key, now + 60_000);
  return { body: { accounts: device.accounts, jobs } };
}

/** The few calls a phone may make, for itself and its own accounts' jobs only. */
export async function phoneAppCall(admin: SupabaseClient, phone: Phone, action: string, body: unknown): Promise<Answer> {
  if (action === "phone-devices") {
    // A practice-only phone's accounts are not listed by itself, so the queue and the plans never count on it.
    const mine = phoneDevicesSchema.parse(body).devices.filter(device => device.serial === phone.serial);
    if (mine.length !== 1) return { body: { error: "forbidden" }, status: 403 };
    const devices = await syncPhoneDevices(admin, phone.owner, phone.live ? mine : mine.map(({ accounts: _a, foundAccounts: _f, ...device }) => { void _a; void _f; return device; }), new Date(), phone.serial);
    quiet.delete(`${phone.owner}|${phone.serial}`);
    return { body: { devices: devices.filter(d => d.serial === phone.serial).map(d => ({ serial: d.serial, accounts: d.accounts })) } };
  }
  if (action === "phone-dump") { await savePhoneDump(admin, phone.owner, phoneDumpSchema.parse(body)); return { body: { ok: true } }; }
  if (!["phone-job", "phone-clip", "phone-hold", ...(phone.live ? [] : ["phone-clip-upload"])].includes(action)) return { body: { error: "forbidden" }, status: 403 };
  const { jobId } = phoneJobRefSchema.parse({ jobId: (body as { jobId?: unknown } | null)?.jobId });
  if (!phone.live) {
    const answer = await practiceCall(admin, phone, action, jobId, body);
    return answer ? { body: answer } : { body: { error: "forbidden" }, status: 403 };
  }
  const [job, device] = await Promise.all([admin.from("phone_post_jobs").select("platform,account").eq("owner_id", phone.owner).eq("id", jobId).maybeSingle(), accountsOf(admin, phone)]);
  if (!job.data || !has(device?.accounts, job.data as { platform: string; account: string })) return { body: { error: "forbidden" }, status: 403 };
  if (action === "phone-clip") return { body: await phoneJobClipUrl(admin, phone.owner, jobId) };
  if (action === "phone-hold") return { body: await phoneJobHeld(admin, phone.owner, jobId) };
  return { body: await updatePhoneJob(admin, phone.owner, phoneJobUpdateSchema.parse(body)) };
}
