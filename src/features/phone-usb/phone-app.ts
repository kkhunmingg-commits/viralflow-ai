import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { phoneDevicesSchema, phoneDumpSchema, phoneJobRefSchema, phoneJobUpdateSchema, type PhoneAccounts, type PhoneJobProduct } from "./contracts";
import { changesOf, gateKeepMs, phoneChanged, phoneKey, phoneMemory, quietKeepMs, restGate, type Gate, type OnePost } from "./phone-memory";
import { APP_BACK_NOTE, isPost, mayPostNow, onceJob, onPhone } from "./phone-live";
import { appPlanRunning, planPost, readAppPlans, tickAppPlan } from "./app-plan";
import { computerHasPhone } from "./phone-shared";
import { phoneCheck, practiceCall, practiceState } from "./phone-practice";
import { phoneJobClipUrl, phoneJobHeld, savePhoneDump, syncPhoneDevices, updatePhoneJob, workerPhoneState } from "./service";

type Phone = { owner: string; serial: string; live: boolean; once?: OnePost };
type Answer = { body: unknown; status?: number };
const SEEN_MS = 10 * 60_000;
/** /phones shows a phone as calling in for 30 minutes after this. */
const SEEN_QUIET_MS = 20 * 60_000;
const { quiet, seen } = phoneMemory;

async function accountsOf(admin: SupabaseClient, phone: Phone) {
  const row = (await admin.from("phone_devices").select("accounts,connected,last_seen_at").eq("owner_id", phone.owner).eq("serial", phone.serial).maybeSingle()).data as
    { accounts: PhoneAccounts; connected: boolean; last_seen_at: string } | null;
  return row;
}
/** Overdue jobs are closed and follow-ups queued by the full check; with no computer running, the app's own does it this often. */
const FULL_MS = 30 * 60_000;
const store = globalThis as typeof globalThis & { __vfPhoneFull?: Map<string, number> };
const fullAt = store.__vfPhoneFull ??= new Map();

/** A switched-on phone's next real post, or none. One small read tells whether the full check is worth its calls. */
async function realJobs(admin: SupabaseClient, phone: Phone, accounts: PhoneAccounts, agentRev: number, now: number) {
  const open = await admin.from("phone_post_jobs").select("platform,account,status").eq("owner_id", phone.owner).in("status", ["QUEUED", "RUNNING"]).limit(60);
  if (open.error) throw new Error("phone_jobs_unavailable");
  const mine = ((open.data ?? []) as { platform: string; account: string; status: string }[]).filter(job => onPhone(accounts, job));
  // Something runs on one of its accounts (this app, or a computer over the cable): one pair of hands on a phone.
  const busy = mine.some(job => job.status === "RUNNING"), full = now - (fullAt.get(phone.owner) ?? 0) > FULL_MS;
  if (!full && (busy || !mine.length)) return [];
  if (fullAt.size > 2000) fullAt.clear();
  fullAt.set(phone.owner, now);
  const state = await workerPhoneState(admin, phone.owner, agentRev, phone.serial), out = [];
  for (const job of busy ? [] : state?.jobs ?? []) {
    const pass = onPhone(accounts, job) && await mayPostNow(admin, phone.owner, phone.serial, job);
    if (pass) out.push({ ...job, product: { ...job.product, checkPassed: true, checkBy: pass.by }, localPath: null });
  }
  return out;
}

/**
 * GET phone-state: this phone's waiting jobs. An empty answer is kept (phone-memory.ts), so an empty check costs no Supabase
 * call but one every 20 minutes that notes when the phone last called.
 */
export async function phoneAppState(admin: SupabaseClient, phone: Phone, agentRev: number, now = Date.now(), canCheck = false, canKeep = false, gate?: Gate | null): Promise<Answer> {
  const key = phoneKey(phone.owner, phone.serial);
  const note = async () => { seen.set(key, now); await admin.from("phone_devices").update({ connected: true, last_seen_at: new Date(now).toISOString() }).eq("owner_id", phone.owner).eq("serial", phone.serial); };
  if ((quiet.get(key) ?? 0) > now) {
    if (now - (seen.get(key) ?? 0) >= SEEN_QUIET_MS) await note();
    return { body: { phoneLive: phone.live, jobs: [] } };
  }
  const changes = changesOf(key);
  // A plan this phone does by itself moves on here (app-plan.ts); its own time to look again ends the quiet memory.
  let planAt = Infinity;
  const settle = async (jobs: unknown[]) => {
    if (gate !== undefined) { // several servers: kept in the database, never here
      if (gate && !jobs.length) await restGate(admin, gate, phone, Math.min(now + gateKeepMs(phone.live), planAt));
      return;
    }
    if (quiet.size > 2000) { quiet.clear(); seen.clear(); }
    if (jobs.length) quiet.delete(key); else if (changesOf(key) === changes) quiet.set(key, Math.min(now + quietKeepMs(phone.live), planAt));
  };
  const device = await accountsOf(admin, phone);
  if (!device) return { body: { phoneLive: phone.live, jobs: [], register: true } }; // phone-devices first
  if (!device.connected || now - Date.parse(device.last_seen_at) > SEEN_MS) await note(); else seen.set(key, Date.parse(device.last_seen_at));
  // The owner's one real post comes first and alone; phoneLive is true only while it is open.
  if (phone.once && phone.once.until > now) {
    const jobs = await onceJob(admin, phone, phone.once.postId, agentRev, now);
    if (jobs?.length && await computerHasPhone(admin, phone, now)) return { body: { phoneLive: true, accounts: device.accounts, jobs: [] } };
    if (jobs) return { body: { phoneLive: true, accounts: device.accounts, jobs } };
  }
  planAt = await planTick(admin, phone, now);
  // Practice only: its own practice job, and the real queue is not even read.
  if (!phone.live) {
    const jobs = await practiceState(admin, phone, now, canCheck, canKeep);
    // A computer works on this phone over the cable: the practice job waits, asked again next time (nothing remembered).
    if (jobs.length && await computerHasPhone(admin, phone, now)) return { body: { practiceOnly: true, phoneLive: false, accounts: device.accounts, jobs: [] } };
    await settle(jobs);
    return { body: { practiceOnly: true, phoneLive: false, accounts: device.accounts, jobs } };
  }
  const planned = await planPost(admin, phone, agentRev), real = planned.length ? planned : await realJobs(admin, phone, device.accounts, agentRev, now), jobs = real.length ? real : await practiceState(admin, phone, now, canCheck, canKeep);
  if (jobs.length && await computerHasPhone(admin, phone, now)) return { body: { phoneLive: true, accounts: device.accounts, jobs: [] } };
  await settle(jobs);
  return { body: { phoneLive: true, accounts: device.accounts, jobs } };
}

/** The few calls a phone may make, for itself and its own accounts' jobs only. */
export async function phoneAppCall(admin: SupabaseClient, phone: Phone, action: string, body: unknown): Promise<Answer> {
  if (action === "phone-devices") {
    // A practice-only phone's accounts are not listed by itself, so the queue and the plans never count on it.
    const mine = phoneDevicesSchema.parse(body).devices.filter(device => device.serial === phone.serial);
    if (mine.length !== 1) return { body: { error: "forbidden" }, status: 403 };
    const devices = await syncPhoneDevices(admin, phone.owner, phone.live ? mine : mine.map(({ accounts: _a, foundAccounts: _f, ...device }) => { void _a; void _f; return device; }), new Date(), phone.serial);
    quiet.delete(phoneKey(phone.owner, phone.serial));
    return { body: { devices: devices.filter(d => d.serial === phone.serial).map(d => ({ serial: d.serial, accounts: d.accounts })) } };
  }
  if (action === "phone-dump") { await savePhoneDump(admin, phone.owner, phoneDumpSchema.parse(body)); return { body: { ok: true } }; }
  if (action === "phone-check") { const kept = await phoneCheck(admin, phone, body); return kept ? { body: kept } : { body: { error: "forbidden" }, status: 403 }; }
  if (!["phone-job", "phone-clip", "phone-hold"].includes(action)) return { body: { error: "forbidden" }, status: 403 };
  const { jobId } = phoneJobRefSchema.parse({ jobId: (body as { jobId?: unknown } | null)?.jobId });
  // The phone program posts when this question gets an error, so for a phone it is always answered, and "held" unless sure.
  if (action === "phone-hold") return { body: await hold(admin, phone, jobId).catch(() => ({ hold: true, why: APP_BACK_NOTE })) };
  const practice = await practiceCall(admin, phone, action, jobId, body);
  // Handed back: it waits again.
  if (practice && action === "phone-job" && (body as { status?: unknown }).status === "QUEUED") await phoneChanged(phone.owner, phone.serial);
  if (practice && action === "phone-job") await planTick(admin, phone, Date.now());
  if (practice) return { body: practice };

  const job = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,live,product,status,taken_by").eq("owner_id", phone.owner).eq("id", jobId).maybeSingle()).data as RealJob | null;
  const holds = job?.taken_by === phone.serial, read = action === "phone-job" ? phoneJobUpdateSchema.safeParse(body) : null, input = read?.data ?? null;
  if (job && input?.status === "RUNNING") {
    // The start: only a switched-on phone, its own account, a checked clip, and nobody else's job. The answer is final.
    if (!isPost(job) || job.status !== "QUEUED" || (phone.once?.postId !== job.id && (!phone.live || (!job.product?.appPlan && !onPhone((await accountsOf(admin, phone))?.accounts, job)))) || !await mayPostNow(admin, phone.owner, phone.serial, job).catch(() => null)) return { body: { ok: false } };
    return { body: await updatePhoneJob(admin, phone.owner, input, phone.serial) };
  }
  // Everything after the start is for the phone that holds the job, also when it was switched off in between.
  if (!job || !holds || read?.success === false) return { body: { error: "forbidden" }, status: 403 };
  // A post of the clip the phone kept never falls back to another file.
  if (!input && job.product?.phoneClip) return { body: { error: "forbidden" }, status: 403 };
  if (!input) return { body: await phoneJobClipUrl(admin, phone.owner, jobId) };
  const back = input.status === "FAILED" && input.note?.startsWith(`ระงับก่อนกดโพสต์: ${APP_BACK_NOTE}`)
    // A plan the owner stopped: its post ends here, it does not go back in line.
    && (!job.product?.appPlan || appPlanRunning((await readAppPlans(admin, phone.owner)).plans[phone.serial]));
  const saved = await updatePhoneJob(admin, phone.owner, back ? { ...input, status: "QUEUED" } : input, phone.serial);
  if (job.product?.appPlan) await planTick(admin, phone, Date.now());
  return { body: saved };
}
/** The phone's report or call is answered whatever happens to the plan; it is looked at again in five minutes. */
const planTick = (admin: SupabaseClient, phone: Phone, now: number) => tickAppPlan(admin, phone, new Date(now)).catch(error => { console.error("[phone] app plan", error); return now + 5 * 60_000; });

type RealJob = { id: string; clip_id: string; platform: string; account: string; live: boolean; product: PhoneJobProduct | null; status: string; taken_by: string | null };
/** Asked just before the final post button. The switch and the check are read again here, never from memory. */
async function hold(admin: SupabaseClient, phone: Phone, jobId: string) {
  const practice = await practiceCall(admin, phone, "phone-hold", jobId, {});
  if (practice) return practice;
  const read = await admin.from("phone_post_jobs").select("id,clip_id,platform,account,live,product,status,taken_by").eq("owner_id", phone.owner).eq("id", jobId).maybeSingle();
  const job = read.data as RealJob | null;
  if (!job || job.taken_by !== phone.serial || job.status !== "RUNNING" || !await mayPostNow(admin, phone.owner, phone.serial, job)) return { hold: true, why: APP_BACK_NOTE };
  return phoneJobHeld(admin, phone.owner, jobId);
}
