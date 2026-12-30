import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { claimStateFile, readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { createProductClip, furnitureNeedsSize, uiRetry, postProductClipToTikTok, reviewProductClip } from "@/features/product-links/service";
import type { ClipLength, ShotSeconds } from "@/features/product-links/script";
import { factsFromTitle } from "@/features/tiktok-shop/items";
import { SOCIAL_PLATFORMS, type SocialPlatform } from "@/features/social-publish/config";
import { affiliateRanking, needsClip, type RankedProduct } from "./auto";
import { CLOUD_STOP_BYTES, storageUsedBytes } from "./library";
import { firstFit } from "./showcase-fit";
import { confirmedMatch, preferOnShopee, type Precheck } from "./shopee-precheck-plan";
import { intimateProduct, manyVariants, preferSafeShapes } from "./shape-risk";
import { lineIndex, sameLine } from "./product-line";

const USE_SHOWCASE_MEMORY = false;
import { clipsToPost, handle, handOutWaiting, nextRoundTime, planRunning, PULL_WAIT_MS, roundDue, roundStep, socialPlanFromMain, socialPlanRunning, MAX_TOPUPS, shortAccounts, TOPUP_JOB_COLUMNS, TOPUP_WINDOW_MS, type TopupClip, type TopupJob, type RotationClip, type RotationMark, type RotationPlan, type SocialPlan } from "./rotation-plan";

/** See rotation-plan.ts. The plan is one small private file per owner (no new table); its clips carry script.rotation. */
const planPath = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/affiliate-rotation.json`;
};

export async function readRotation(admin: SupabaseClient, owner: string) {
  return readStateFile<RotationPlan>(admin, planPath(owner));
}
async function savePlan(admin: SupabaseClient, owner: string, plan: RotationPlan) {
  await saveStateFile(admin, planPath(owner), plan, "rotation_not_saved");
}

/** 25 Dec: the separate Facebook / Instagram / YouTube plan (see SocialPlan in rotation-plan.ts). */
const socialPlanPath = (owner: string) => planPath(owner).replace("affiliate-rotation.json", "affiliate-socials.json");
export async function readSocialPlan(admin: SupabaseClient, owner: string) {
  return readStateFile<SocialPlan>(admin, socialPlanPath(owner));
}
export async function startSocialPlan(admin: SupabaseClient, owner: string, input: Pick<SocialPlan, "device" | "targets" | "gapHours" | "dailyCap">, now = new Date()) {
  const plan: SocialPlan = { ...input, id: crypto.randomUUID(), startedAt: now.toISOString() };
  await saveStateFile(admin, socialPlanPath(owner), plan, "social_plan_not_saved");
  return plan;
}
/** 25 Dec (Lucky: "ไม่ต้องฟิก ทำให้ตั้งค่าเองได้จำนวนชั่วโมง"): change the hours and the daily cap of a running plan. */
export async function updateSocialPlan(admin: SupabaseClient, owner: string, input: Pick<SocialPlan, "gapHours" | "dailyCap">) {
  const plan = await readSocialPlan(admin, owner);
  if (socialPlanRunning(plan)) await saveStateFile(admin, socialPlanPath(owner), { ...plan, ...input }, "social_plan_not_saved");
}
export async function stopSocialPlan(admin: SupabaseClient, owner: string, now = new Date()) {
  const plan = await readSocialPlan(admin, owner);
  if (socialPlanRunning(plan)) await saveStateFile(admin, socialPlanPath(owner), { ...plan, stoppedAt: now.toISOString() }, "social_plan_not_saved");
}

export async function startRotation(admin: SupabaseClient, owner: string,
  input: Pick<RotationPlan, "accounts" | "rounds" | "gapHours" | "lengthSeconds" | "shotSeconds" | "device" | "socials" | "socialsEveryClip" | "socialCaps">, now = new Date()) {
  const plan: RotationPlan = { ...input, id: crypto.randomUUID(), startedAt: now.toISOString(), roundsStarted: 0, nextRoundAt: now.toISOString() };
  await savePlan(admin, owner, plan);
  return plan;
}

export async function stopRotation(admin: SupabaseClient, owner: string, now = new Date()) {
  const plan = await readRotation(admin, owner);
  if (planRunning(plan)) await savePlan(admin, owner, { ...plan, stoppedAt: now.toISOString() });
}

/**
 * The clips of the plan that still need the rotation (made, being made, or waiting to be posted). Kept small on
 * purpose (Supabase Free egress): only the rotation mark, never the whole script.
 */
async function pendingClips(admin: SupabaseClient, owner: string, planId: string): Promise<RotationClip[]> {
  const rows = (await admin.from("product_link_clips").select("id,final_clip_id,status,tiktok_account_id,title,published_at,error,rotation:script->rotation")
    .eq("owner_id", owner).eq("script->rotation->>plan", planId).in("status", ["PRODUCING", "ASSEMBLING", "REVIEW", "APPROVED"])
    .is("script->rotation->>handedAt", null).is("script->rotation->>error", null).limit(300)).data ?? [];
  return rows as unknown as RotationClip[];
}

async function markClip(admin: SupabaseClient, owner: string, id: string, patch: Partial<RotationMark>, onlyIfOpen: boolean) {
  const row = (await admin.from("product_link_clips").select("script").eq("owner_id", owner).eq("id", id).maybeSingle()).data as { script: Record<string, unknown> & { rotation?: RotationMark } } | null;
  if (!row?.script.rotation) return false;
  let query = admin.from("product_link_clips").update({ script: { ...row.script, rotation: { ...row.script.rotation, ...patch } } }).eq("owner_id", owner).eq("id", id);
  if (onlyIfOpen) query = query.is("script->rotation->>handedAt", null);
  const saved = (await query.select("id")).data as unknown[] | null;
  return Boolean(saved?.length);
}

/** Runs with every regular tick of the product clips (worker / extension check, page load). Cheap when nothing is due. */
export async function tickRotation(admin: SupabaseClient, owner: string, now = new Date()) {
  let plan = await readRotation(admin, owner).catch(() => null);
  // 28 Dec 05:51 (run 86afc539 was closed while rosierachel._ was one short, its deleted table post still counted): this run
  // is opened again once, for what is left only (top-ups, Shopee make-ups; all its rounds are started, so no new round).
  // A newer run, or a run stopped by hand, is never touched.
  // 28 Dec 06:28 (it closed again in the same tick, its count still 15): once more, after the count fix.
  const reopened = plan as { reopenedAt?: string; reopenedAgainAt?: string } | null;
  if (plan?.id.startsWith("86afc539") && plan.finishedAt && !plan.stoppedAt && !reopened?.reopenedAgainAt && now.getTime() < Date.parse("2026-12-28T06:00:00Z")
    && plan.roundsStarted >= plan.rounds) {
    const { finishedAt, ...rest } = plan;
    void finishedAt;
    plan = { ...rest, ...(reopened?.reopenedAt ? { reopenedAgainAt: now.toISOString() } : { reopenedAt: now.toISOString() }) } as RotationPlan;
    await savePlan(admin, owner, plan);
  }
  if (!planRunning(plan)) return;
  // 28 Dec 14:49 (run d4041848 took over from 86afc539 while QUEENBERRY's Shopee post waited for its deletion): a Shopee
  // place whose wrong post was deleted is filled from the running run whatever round it is in (see fillDeletedPlaces).
  if (plan.device === "PHONE") await fillDeletedPlaces(admin, owner, plan, now, roundDue(plan, now)).catch(e => console.error("[rotation] deleted places", e));
  // 20 Dec 20:48 (Lucky): the showcase is read again before each round (no hourly read), so the round picks from fresh products.
  if (roundDue(plan, new Date(now.getTime() + 10 * 60_000))) {
    const step = roundStep(plan, now, await lastShowcaseRead(admin, owner));
    if (step === "ASK_PULL") await savePlan(admin, owner, { ...plan, pullRound: plan.roundsStarted, pullAskedAt: now.toISOString(), pullSentAt: undefined });
    // 22 Dec (Lucky: "คิวที่รอโพสต์ค้างเยอะ ข้ามวัน"): the phone posts one job at a time (~7 min each with its pause), and an
    // hourly round of 3 accounts plus socials is more than it can post in the hour, so the queue grew all day. A phone
    // round waits until the last round's posts have left the queue (the round after it is set from when it really starts).
    if (step === "START" && !(plan.device === "PHONE" && await phoneBusy(admin, owner))) await startRound(admin, owner, plan, now);
  }
  if (plan.device === "PHONE") await retryFailedMakeups(admin, owner, plan.id, now).catch(() => {});
  const deletionOpen = plan.device === "PHONE" && await replaceDeletedTikTok(admin, owner, plan, now).catch(e => { console.error("[rotation] deletion replacement", e); return true; });
  await stopMaking(admin, owner, plan.id, now).catch(() => {});
  await replaceLate(admin, owner, plan.id, now).catch(() => {});
  const pending = await pendingClips(admin, owner, plan.id);
  const ready = clipsToPost(plan, pending);
  // The separate Facebook / Instagram / YouTube plan rides on the same clips (read only when a clip is handed off).
  let slow = ready.length ? await readSocialPlan(admin, owner).catch(() => null) : null;
  // A run started before the split keeps its Facebook / Instagram / YouTube, now on their own plan (once).
  if (ready.length && !slow) { const moved = socialPlanFromMain(plan); if (moved) slow = await startSocialPlan(admin, owner, moved, now).catch(() => null); }
  // What the auto-post sent besides TikTok in the last day (all runs), for the per-platform daily caps.
  const sent = ready.length && ((plan.socialCaps && plan.socials.length) || socialPlanRunning(slow)) ? await recentSocials(admin, owner, now) : [];
  for (const clip of ready) await handOff(admin, owner, plan, clip, now, sent, slow);
  if (plan.roundsStarted >= plan.rounds && !roundDue(plan, now)) {
    // 25 Dec (Lucky: every account posts the same number): the run ends only when no account is short.
    // 30 Dec (Lucky: TikTok and Shopee separate): with the split on, the Shopee run makes its own clips now (best sellers).
    const shopeeOpen = plan.device === "PHONE" && await shopeeRun(admin, owner, plan, now).catch(e => { console.error("[rotation] shopee run", e); return false; });
    const open = (plan.device === "PHONE" && await topUpAccounts(admin, owner, plan, now)) || deletionOpen || shopeeOpen;
    const left = open ? [] : await pendingClips(admin, owner, plan.id);
    const fresh = await readRotation(admin, owner);
    if (!open && !left.length && fresh?.id === plan.id && planRunning(fresh) && fresh.roundsStarted >= fresh.rounds) await savePlan(admin, owner, { ...fresh, finishedAt: now.toISOString() });
  }
}

/** Makes a clip of a new product for each account that is short (see shortAccounts). True while the run is not done yet. */
/** When the run's TikTok top-ups stop (28 Dec: run 86afc539's stayed open until 13:00 Bangkok). */
export const topupsCloseAt = (plan: RotationPlan) => Math.max(Date.parse(plan.nextRoundAt) + TOPUP_WINDOW_MS, plan.id.startsWith("86afc539") ? Date.parse("2026-12-28T06:00:00Z") : 0);
/** 28 Dec 12:19 (Lucky approved the TikTok swipe check and its deletions): a TikTok post the phone deleted after the
 * top-ups stopped still gets one new clip on the same account, until 22:00 Bangkok of that day; one deleted later is
 * replaced in the next run. Only deletions the phone confirmed (its walk settled), one per deleted post. */
export const DELETION_REPLACE_UNTIL_UTC_HOUR = 15;
/** Deletions before this were made up by the top-ups of their run (or by hand) and are never carried over. */
const CARRY_FROM = "2026-12-28T05:30:00Z";
/** 22:00 Bangkok of the Bangkok day of `at`. */
export const replaceUntil = (at: string | Date) => { const d = new Date(new Date(at).getTime() + 7 * 3_600_000); d.setUTCHours(DELETION_REPLACE_UNTIL_UTC_HOUR + 7, 0, 0, 0); return d.getTime() - 7 * 3_600_000; };
type DeletionJob = { id: string; updated_at: string; note: string | null; product: { checkOf?: string; deleteTikTok?: { look?: boolean; menuOnly?: boolean } | null; replacedBy?: string } | null };

/** Returns true while the run must stay open for a deletion (one waits on the phone, or a replacement is still due). */
export async function replaceDeletedTikTok(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date): Promise<boolean> {
  const { WALK_SETTLED, listedTikTokTriesLeft } = await import("@/features/phone-usb/service");
  const closeAt = topupsCloseAt(plan);
  const read = await admin.from("phone_post_jobs").select("id,updated_at,note,product").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "DRY_RUN_OK")
    .not("product->deleteTikTok", "is", null).like("note", "ลบโพสต์ TikTok ที่ผิดแล้ว%").gte("updated_at", "2026-12-28T00:00:00Z").limit(50);
  if (read.error) return now.getTime() > closeAt && now.getTime() < replaceUntil(now);
  const done = ((read.data ?? []) as DeletionJob[]).filter(j => !!WALK_SETTLED && !!j.note?.includes(WALK_SETTLED) && !j.product?.deleteTikTok?.look && !j.product?.deleteTikTok?.menuOnly && j.product?.checkOf && !j.product.replacedBy);
  let open = false;
  for (const job of done) {
    const stamp = (by: string) => admin.from("phone_post_jobs").update({ product: { ...job.product, replacedBy: by } }).eq("owner_id", owner).eq("id", job.id);
    const original = (await admin.from("phone_post_jobs").select("id,clip_id,product").eq("owner_id", owner).eq("id", job.product!.checkOf!).maybeSingle()).data as { id: string; clip_id: string; product: { deleted?: boolean } | null } | null;
    if (!original?.product?.deleted) continue; // a "missing" or an unsure look is never a deletion
    const clip = (await admin.from("product_link_clips").select("tiktok_account_id,rotation:script->rotation").eq("owner_id", owner).eq("final_clip_id", original.clip_id).limit(1).maybeSingle()).data as { tiktok_account_id: string; rotation: RotationMark | null } | null;
    if (!clip) continue;
    const same = clip.rotation?.plan === plan.id;
    // Deleted while the top-ups were still on: the top-ups made it up (shortAccounts counts a deleted post as empty).
    if (same && Date.parse(job.updated_at) <= closeAt) { await stamp("topup"); continue; }
    if (!same && job.updated_at < CARRY_FROM) { await stamp("before"); continue; }
    if (!plan.accounts.includes(clip.tiktok_account_id)) continue; // carried to a run with this account
    const made = (await admin.from("product_link_clips").select("status,held:script->rotation->>error").eq("owner_id", owner).eq("script->rotation->>forDeleted", original.id).limit(5)).data as { status: string; held: string | null }[] | null;
    if (!made) { open = true; continue; }
    if (made.some(m => !["FAILED", "REJECTED"].includes(m.status) && !m.held) || made.length >= 2) { await stamp(made.length >= 2 && made.every(m => ["FAILED", "REJECTED"].includes(m.status) || m.held) ? "gaveUp" : "made"); continue; }
    // Same run: until 22:00 of the deletion's day; later, the next run makes it.
    if (same && (now.getTime() >= replaceUntil(job.updated_at) || Date.parse(job.updated_at) >= replaceUntil(job.updated_at))) continue;
    open = true;
    if (!(await claimStateFile(admin, `owner/${owner}/rotation-locks/${plan.id}-deleted-${original.id}-${Math.floor(now.getTime() / 900_000)}.json`, { at: now.toISOString() }))) continue;
    if (!(await postingPhoneConnected(admin, owner))) continue;
    if (!(await mainWorkIdle(admin, owner, plan.id))) continue; // between the run's own clips only
    const used = await storageUsedBytes(admin).catch(() => null);
    if (used !== null && used > CLOUD_STOP_BYTES) continue;
    const [held, taken] = await Promise.all([heldProducts(admin, owner, plan.id), takenProducts(admin, owner, plan.id, now)]);
    const products = preferSafeShapes((await affiliateRanking(admin, owner, now).catch(() => [] as RankedProduct[])).filter(p => needsClip(p) && !held.has(p.product.product_id)
      && !taken.has(p.product.product_id) && !furnitureNeedsSize(p.product.title, p.product.category)));
    const slot = plan.accounts.indexOf(clip.tiktok_account_id);
    for (const pick of products.slice(0, 3)) {
      try {
        await makeRotationClip(admin, owner, plan, clip.tiktok_account_id, pick.product, { plan: plan.id, round: same ? clip.rotation!.round : Math.max(0, plan.roundsStarted - 1), slot, replaces: 1, forDeleted: original.id,
          // 29 Dec 15:16 (coordinator: Kera c49f2e1b): its replacement waits for a full-length look before it is handed out.
          ...(HOLD_REPLACEMENT_OF.some(p => original.id.startsWith(p)) ? { hold: true } : {}) }, now);
        break;
      } catch { /* next product */ }
    }
    break; // one new clip per tick
  }
  // A deletion still on the phone may yet need its replacement: the run waits for it until 22:00.
  if (!open && now.getTime() < replaceUntil(now) && now.getTime() > closeAt) {
    // 28 Dec 12:25: also while a listed TikTok deletion has a try left and its look (or the deletion) waits or runs.
    const waiting = await admin.from("phone_post_jobs").select("product").eq("owner_id", owner).eq("platform", "tiktok").in("status", ["QUEUED", "RUNNING"])
      .or("product->deleteTikTok.not.is.null,product->checkPost.not.is.null").limit(50);
    const rows = (waiting.data ?? []) as { product: { checkOf?: string; checkPost?: { of?: string } | null; deleteTikTok?: { look?: boolean; menuOnly?: boolean } | null } | null }[];
    const deleting = rows.some(r => r.product?.deleteTikTok && !r.product.deleteTikTok.look && !r.product.deleteTikTok.menuOnly);
    const left = deleting || !rows.length ? new Set<string>() : await listedTikTokTriesLeft(admin, owner).catch(() => new Set<string>());
    open = !!waiting.error || deleting || rows.some(r => left.has(r.product?.checkPost?.of ?? r.product?.checkOf ?? ""));
  }
  return open;
}

async function topUpAccounts(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date) {
  // nextRoundAt = when a next round would have been due; past the window the run ends as it is.
  // 28 Dec (rosierachel._ is one short after its table post was found deleted, and the suitcase may follow): this run's
  // top-ups stay open until 13:00 Bangkok on 28 Dec.
  // 28 Dec 09:21 (coordinator): after that only the Shopee places go on being filled, until 19:00; no TikTok top-up.
  if (now.getTime() > topupsCloseAt(plan))
    return await fillShopeePlaces(admin, owner, plan, now).catch(() => false);
  const made = await admin.from("product_link_clips").select("id,status,tiktok_account_id,final_clip_id,rotation:script->rotation").eq("owner_id", owner).eq("script->rotation->>plan", plan.id).limit(1000);
  if (made.error) return true; // unknown: try again at the next tick, never make clips blindly
  const clips = made.data as unknown as TopupClip[], ids = clips.map(c => c.final_clip_id).filter((id): id is string => !!id), jobs: TopupJob[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    // Looks and deletions are read too and left out by shortAccounts (isLookJob).
    const part = await admin.from("phone_post_jobs").select(TOPUP_JOB_COLUMNS).eq("owner_id", owner).eq("platform", "tiktok").in("clip_id", ids.slice(i, i + 100)).limit(1000);
    if (part.error) return true;
    jobs.push(...(part.data as TopupJob[]));
  }
  const { waiting, short } = shortAccounts(plan, clips, jobs, now);
  // 28 Dec: a run is not closed while a look or deletion that can change an account's count still waits on the phone;
  // it holds back nothing else (top-ups, Shopee places).
  const pending = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"])
    .or("product->deleteVideo.not.is.null,product->deleteTikTok.not.is.null,product->checkVideo.not.is.null,product->checkPost.not.is.null");
  const lookWaits = !!pending.error || (pending.count ?? 0) > 0;
  // 28 Dec (coordinator): once every TikTok account is level, the run's empty Shopee places with tries left are made up,
  // one at a time, only with products confirmed on Shopee ahead.
  // 28 Dec 08:43: the Shopee places are filled also while a TikTok top-up is being made (one Shopee-only clip at Meta at a time).
  const shopeeOpen = await fillShopeePlaces(admin, owner, plan, now).catch(() => false);
  if (!short.length && !waiting) return shopeeOpen || lookWaits;
  // 28 Dec: a short account's finished spare goes first, also once its top-ups are used up (it costs no new clip).
  let spared = false;
  for (const account of short) if (await useSpareClip(admin, owner, account.accountId).catch(() => false)) spared = true;
  if (spared) return true;
  const todo = short.filter(s => s.topups < MAX_TOPUPS);
  // 28 Dec 06:52 (coordinator): a waiting look only keeps the run from closing; a short account gets its top-up now.
  // An account still short keeps the run open (its top-ups may be used up: the window above is the final limit).
  if (!todo.length) return waiting || short.length > 0 || lookWaits;
  // Without a phone plugged in every new clip would fail too.
  if (!(await postingPhoneConnected(admin, owner))) return true;
  const used = await storageUsedBytes(admin).catch(() => null);
  if (used !== null && used > CLOUD_STOP_BYTES) return true;
  let products: RankedProduct[] | null = null;
  for (const account of todo) {
    // One tick only, and one try per 15 minutes for the same clip.
    if (!(await claimStateFile(admin, `owner/${owner}/rotation-locks/${plan.id}-topup-${account.slot}-${account.topups}-${Math.floor(now.getTime() / 900_000)}.json`, { at: now.toISOString() }))) continue;
    const held: Set<string> | null = products ? null : await heldProducts(admin, owner, plan.id);
    products ??= preferSafeShapes((await affiliateRanking(admin, owner, now).catch(() => [] as RankedProduct[])).filter(p => needsClip(p) && !held!.has(p.product.product_id) && !furnitureNeedsSize(p.product.title, p.product.category)));
    for (let tries = 0; tries < 3 && products.length; tries++) {
      // replaces: 1 = TikTok only, like any clip that makes up for a failed one.
      try { await makeRotationClip(admin, owner, plan, account.accountId, products.shift()!.product, { plan: plan.id, round: plan.rounds + account.topups, slot: account.slot, replaces: 1, topup: true,
        // 29 Dec 15:16 (Kera c49f2e1b): an account short by a listed post's deletion gets its top-up held for a look.
        ...(jobs.some(j => j.deleted === "true" && HOLD_REPLACEMENT_OF.some(p => j.id?.startsWith(p)) && clips.some(c => c.final_clip_id === j.clip_id && c.tiktok_account_id === account.accountId)) ? { hold: true } : {}) }, now); break; }
      catch { /* next product */ }
    }
  }
  return true;
}

async function startRound(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date) {
  // One tick only starts a round, even when the worker, Chrome and the page tick at the same moment.
  if (!(await claimStateFile(admin, `owner/${owner}/rotation-locks/${plan.id}-${plan.roundsStarted}-${Date.parse(plan.nextRoundAt)}.json`, { at: now.toISOString() }))) return;
  const round = plan.roundsStarted, notes: string[] = [];
  let made = 0;
  const used = await storageUsedBytes(admin).catch(() => null);
  if (used !== null && used > CLOUD_STOP_BYTES) notes.push("พื้นที่คลาวด์ฟรีใกล้เต็ม รอบนี้ข้ามไปก่อน");
  else {
    // The best products without a clip, from rank 1 down; each account gets the next one, so no two are the same.
    const ranking = await affiliateRanking(admin, owner, now).catch(() => [] as RankedProduct[]);
    const precheck = await readPrecheckFor(admin, owner, plan);
    const held = await heldProducts(admin, owner, plan.id);
    const todo = preferOnShopee(preferSafeShapes(ranking.filter(p => needsClip(p) && !held.has(p.product.product_id) && !furnitureNeedsSize(p.product.title, p.product.category))), precheck, now.getTime());
    // 22 Dec (Lucky: "เลือกสินค้าตามโชว์เคสแต่ละบัญชี"): an account only gets products not known to be missing from its
    // own showcase (see showcase-fit.ts); the others stay for the next accounts. Each product still goes to one account.
    const empty = { missing: new Map<string, Set<string>>(), found: new Map<string, Set<string>>() };
    // 23 Dec (Lucky: "ไม่ต้องดึงของเก่า … ไม่มีก็ให้ระบบทำเพิ่มมาเลย"): the phone now adds the product to the posting
    // account's showcase itself, so a round no longer steers products by what each showcase had before.
    const { missing, found } = USE_SHOWCASE_MEMORY && plan.device === "PHONE" ? await accountShowcases(admin, owner, plan.accounts, now).catch(() => empty) : empty;
    // 23 Dec: the account that misses the most products picks first, so the main showcase's account does not take the
    // products the others have; the posting order stays the plan's (slot).
    const picking = [...plan.accounts.entries()].sort((a, b) => (missing.get(b[1])?.size ?? 0) - (missing.get(a[1])?.size ?? 0));
    for (const [slot, accountId] of picking) {
      let done = false;
      for (let tries = 0; tries < 3 && !done; tries++) {
        const at = firstFit(todo, missing.get(accountId), found.get(accountId));
        if (at < 0) break;
        const pick = todo.splice(at, 1)[0], p = pick.product;
        try {
          await makeRotationClip(admin, owner, plan, accountId, p, { plan: plan.id, round, slot }, now, precheck);
          done = true; made++;
        } catch { /* this product's photo or script failed: the account takes the next product */ }
      }
      if (!done) notes.push(firstFit(todo, missing.get(accountId)) >= 0 ? `บัญชีที่ ${slot + 1} ทำคลิปไม่สำเร็จ` : `สินค้าในโชว์เคสของบัญชีที่ ${slot + 1} หมด`);
    }
  }
  // Read again: the owner may have pressed stop while the clips were queued.
  const fresh = await readRotation(admin, owner);
  const base = fresh?.id === plan.id ? fresh : plan;
  await savePlan(admin, owner, { ...base, roundsStarted: round + 1, nextRoundAt: nextRoundTime(base, now),
    note: notes.length ? `รอบ ${round + 1}: ${notes.join(" · ")}`.slice(0, 300) : made ? undefined : base.note });
}

/** The products confirmed on Shopee ahead (only a phone run that posts to Shopee looks them up). */
async function readPrecheckFor(admin: SupabaseClient, owner: string, plan: RotationPlan): Promise<Precheck | null> {
  if (plan.device !== "PHONE" || !plan.socials.some(s => s.startsWith("shopee"))) return null;
  return (await import("./shopee-precheck")).readPrecheck(admin, owner).catch(() => null);
}

/** 28 Dec (three replacements made in one second were all the CAMEL blender): products picked by this server copy in the
 * last minutes. The showcase read is cached for a while, so a product just given a clip still looks free in it. */
const justPicked = new Map<string, number>();
export const notePicked = (productId: string, now: Date) => { justPicked.set(productId, now.getTime()); };
/** 28 Dec 10:54 (coordinator: no make-up from 10:19 on, the notes said 0 free): a product whose clip could not be made
 * was counted as picked for 15 minutes. Its pick is undone and the error kept; one that failed twice in 3 hours is left
 * out, so one product cannot block the places. */
const failedMakes = new Map<string, { why: string; title: string; count: number; at: number }>();
export function noteMakeFailed(productId: string, title: string, why: string, now: Date) {
  justPicked.delete(productId);
  const was = failedMakes.get(productId);
  failedMakes.set(productId, { why, title, count: (was && now.getTime() - was.at < 3 * 3_600_000 ? was.count : 0) + 1, at: now.getTime() });
  console.error("[rotation] clip not made", productId, title.slice(0, 60), why);
}
/** The last clip that could not be made in the past hour, for the notes. */
export function lastMakeFailure(now: Date) {
  const last = [...failedMakes.values()].filter(f => now.getTime() - f.at < 60 * 60_000).sort((a, b) => b.at - a.at)[0];
  return last ? `ทำคลิปไม่สำเร็จ: ${last.title.slice(0, 40)} (${last.why.slice(0, 60)})` : "";
}
/** The products that already have a live clip in this run (made, being made or waiting), plus those picked moments ago. */
export async function takenProducts(admin: SupabaseClient, owner: string, planId: string, now: Date) {
  const held = await heldProducts(admin, owner, planId);
  const rows = (await admin.from("product_link_clips").select("external_id").eq("owner_id", owner).eq("script->rotation->>plan", planId)
    .in("status", ["PRODUCING", "ASSEMBLING", "REVIEW", "APPROVED"]).is("script->rotation->>error", null).limit(300)).data as { external_id: string | null }[] | null;
  for (const [id, at] of justPicked) if (now.getTime() - at > 15 * 60_000) justPicked.delete(id);
  const twice = [...failedMakes].filter(([, f]) => f.count >= 2 && now.getTime() - f.at < 3 * 3_600_000).map(([id]) => id);
  const refused = await tiktokRefused(admin, owner, now).catch(() => [] as string[]);
  return new Set([...(rows ?? []).map(r => r.external_id).filter((v): v is string => !!v), ...justPicked.keys(), ...held, ...twice, ...refused]);
}

/** 29 Dec 20:41 (Lunio: TikTok's box "สินค้าไม่พร้อมจำหน่าย · มีข้อจำกัดโปรโมชั่นแบบชั่วคราว"): a product TikTok refused to an
 * account in the last REFUSED_REST_DAYS days is not picked again for TikTok (the limit is said to be temporary). */
export const REFUSED_REST_DAYS = 3;
export async function tiktokRefused(admin: SupabaseClient, owner: string, now: Date) {
  const { TIKTOK_REFUSED_JOBS, TIKTOK_REFUSED_NOTES, FALSE_REFUSAL } = await import("@/features/phone-usb/service");
  const since = new Date(now.getTime() - REFUSED_REST_DAYS * 86_400_000).toISOString();
  const base = () => admin.from("phone_post_jobs").select("tiktokId:product->>tiktokId,note").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "FAILED").gte("updated_at", since);
  const reads = await Promise.all([...TIKTOK_REFUSED_NOTES.map(t => base().like("note", `%${t}%`).limit(50)),
    ...TIKTOK_REFUSED_JOBS.map(p => base().gte("id", `${p}-0000-0000-0000-000000000000`).lte("id", `${p}-ffff-ffff-ffff-ffffffffffff`).limit(1))]);
  const rested = REFUSED_PRODUCTS.filter(p => now.getTime() < Date.parse(p.until)).map(p => p.tiktokId);
  return [...rested, ...reads.flatMap(r => (r.data ?? []) as { tiktokId: string | null; note: string | null }[]).filter(r => !r.note?.includes(FALSE_REFUSAL)).map(r => r.tiktokId).filter((v): v is string => !!v)];
}
/** 30 Dec (coordinator): refused on practice runs whose jobs may not carry the id: the Anchi bicycle and the Lunio pillow. */
export const REFUSED_PRODUCTS = [
  { tiktokId: "1733915263174870110", name: "Anchi จักรยานแม่บ้าน", until: "2027-01-02T00:00:00Z" },
  { tiktokId: "1731348093608036315", name: "Lunio หมอนสุขภาพทรงผีเสื้อ", until: "2027-01-02T00:00:00Z" },
];

/** 28 Dec (coordinator: DELTON, MAIGA, the CAMEL blender, LUKA held for shape): a product whose clip in this run was held
 * (any reason but our own duplicate pick) is not picked again in the same run. */
export async function heldProducts(admin: SupabaseClient, owner: string, planId: string) {
  const rows = (await admin.from("product_link_clips").select("external_id,error:script->rotation->>error").eq("owner_id", owner).eq("script->rotation->>plan", planId)
    .like("script->rotation->>error", "ระงับไว้%").limit(300)).data as { external_id: string | null; error: string | null }[] | null;
  return new Set((rows ?? []).filter(r => r.external_id && !r.error?.startsWith(DUPLICATE_HOLD)).map(r => r.external_id!));
}

async function makeRotationClip(admin: SupabaseClient, owner: string, plan: RotationPlan, accountId: string, p: RankedProduct["product"], rotation: RotationMark, now: Date, precheck: Precheck | null = null) {
  notePicked(p.product_id, now); // before the await, so a pass running beside this one cannot take it too
  const clip = await createProductClip(admin, owner, { tiktokAccountId: accountId, platform: "TIKTOK", source: "TIKTOK_SHOP", link: p.product_url, productUrl: p.product_url,
    externalId: p.product_id, title: p.title, facts: factsFromTitle(p.title, 6), lengthSeconds: plan.lengthSeconds as ClipLength, category: p.category,
    shotSeconds: plan.shotSeconds as ShotSeconds, imageUrls: await import("./photo-pick").then(m => m.pickedPhotos(admin, owner, p.product_id, p.image_url, now)).catch(() => p.image_url ? [p.image_url] : []),
    uploads: [], offer: { price: p.price, originalPrice: p.original_price } }, now)
    .catch((e: unknown) => { noteMakeFailed(p.product_id, p.title, e instanceof Error ? e.message : String(e), now); throw e; });
  await admin.from("tiktok_shop_products").update({ clip_id: clip.id, updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", p.id);
  // 27 Dec: a product confirmed on Shopee ahead is made with its Shopee product set (the same check as a later lookup).
  const found = confirmedMatch(precheck, p.product_id, now.getTime());
  const { modelNameClash, itemRefused } = await import("@/features/product-links/shopee-match");
  const shopee = found && !modelNameClash(p.title, found.title) && !itemRefused(found.itemId) ? { shopee: { ...found, at: now.toISOString() } } : {};
  await admin.from("product_link_clips").update({ script: { ...clip.script, ...shopee, rotation } }).eq("owner_id", owner).eq("id", clip.id);
}

/**
 * 28 Dec (coordinator: Jeep EW119's clip was finished, its TikTok post failed only because rev 158-160 refused TikTok's
 * caption box): such a clip is a spare for its own account. When that account needs a clip (a top-up, or a held or
 * failed clip's replacement), the spare is posted first instead of making a new product. Once.
 */
export async function useSpareClip(admin: SupabaseClient, owner: string, accountId: string) {
  if (Date.now() > Date.parse("2026-12-30T00:00:00Z")) return false;
  const { FOCUS_REQUEUED, queuePhoneJob } = await import("@/features/phone-usb/service");
  const failed = (await admin.from("phone_post_jobs").select("id,clip_id,account,caption,note").eq("owner_id", owner).eq("status", "FAILED").eq("platform", "tiktok")
    .like("note", "%ช่องที่จะพิมพ์ไม่ได้อยู่ในโฟกัส (android%").gte("created_at", "2026-12-27T18:00:00Z").limit(20)).data as
    { id: string; clip_id: string; account: string; caption: string; note: string }[] | null;
  for (const job of (failed ?? []).filter(j => !j.note.includes(FOCUS_REQUEUED) && !j.note.includes("ส่งใหม่ไม่ได้"))) {
    const clip = (await admin.from("product_link_clips").select("id").eq("owner_id", owner).eq("final_clip_id", job.clip_id).eq("tiktok_account_id", accountId).limit(1)).data;
    if (!clip?.length) continue;
    const again = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("clip_id", job.clip_id)
      .eq("platform", "tiktok").eq("account", job.account).in("status", ["QUEUED", "RUNNING", "POSTED"]).is("product->checkOf", null).is("product->checkPost", null).is("product->checkVideo", null).is("product->deleteVideo", null).is("product->deleteTikTok", null);
    if (again.error) return false;
    if ((again.count ?? 0) === 0) {
      const error = await queuePhoneJob(admin, owner, { clipId: job.clip_id, target: `tiktok:${job.account}`, caption: job.caption }).then(() => "", (e: unknown) => e instanceof Error ? e.message : String(e));
      await admin.from("phone_post_jobs").update({ note: `${error ? `ส่งใหม่ไม่ได้ (${error.slice(0, 60)})` : FOCUS_REQUEUED} · ${job.note}`.slice(0, 300) }).eq("owner_id", owner).eq("id", job.id);
      if (error) continue;
    }
    return true;
  }
  return false;
}

/** At most this many new products for one account's place in a round, so a showcase that refuses everything cannot loop all day. */
export const MAX_REPLACEMENTS = 2;
/** The note of a clip held because our own pick doubled a product already in the run. */
export const DUPLICATE_HOLD = "ระงับไว้: สินค้าซ้ำกับคลิปอื่นในรอบนี้"; // 27 Dec (coordinator): a second failed replacement for the same place stops there

/**
 * 24 Dec (Lucky: "ถ้าอันนั้นไม่ขึ้นให้หาชิ้นใหม่ทำซ่อมเลยจนกว่าจะได้"): a TikTok clip that could not be posted on its
 * account (its product would not go into that account's showcase) is replaced by a clip of the next best product, for
 * the same account and the same place in the round, so every account still posts its share. Returns the note to show.
 */
export async function replaceFailedClip(admin: SupabaseClient, owner: string, finalClipId: string, now = new Date(), byId = false) {
  // 29 Dec 22:37: one replacement at a time per clip in this server (two calls that meet never both make one).
  const key = `tiktok|${finalClipId}`;
  if (!takeTurn(key, Date.now())) return "กำลังทำคลิปแทนของคลิปนี้อยู่";
  try {
    return await replaceFailedClipOnce(admin, owner, finalClipId, now, byId);
  } finally { making.delete(key); }
}

async function replaceFailedClipOnce(admin: SupabaseClient, owner: string, finalClipId: string, now: Date, byId: boolean) {
  const row = (await admin.from("product_link_clips").select("tiktok_account_id,external_id,rotation:script->rotation")
    .eq("owner_id", owner).eq(byId ? "id" : "final_clip_id", finalClipId).maybeSingle()).data as { tiktok_account_id: string; external_id: string | null; rotation: RotationMark | null } | null;
  const mark = row?.rotation;
  if (!row || !mark) return null;
  const plan = await readRotation(admin, owner).catch(() => null);
  if (!plan || plan.id !== mark.plan || !planRunning(plan)) return null;
  const replaces = (mark.replaces ?? 0) + 1;
  if (replaces > MAX_REPLACEMENTS) return `เปลี่ยนสินค้าให้บัญชีนี้ครบ ${MAX_REPLACEMENTS} ครั้งแล้วยังโพสต์ไม่ได้ ข้ามที่นี้ในรอบนี้`;
  // 27 Dec: when this clip's Shopee post did not go out (held with it, or never made), the replacement posts to Shopee too.
  const shopeePosted = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("clip_id", finalClipId).eq("platform", "shopee").in("status", ["QUEUED", "RUNNING", "POSTED"]).is("product->checkOf", null).is("product->checkPost", null).is("product->checkVideo", null).is("product->deleteVideo", null).is("product->deleteTikTok", null);
  const shopeeToo = (mark.replaces ? !!mark.shopeeToo : true) && !shopeePosted.error && (shopeePosted.count ?? 0) === 0;
  // 29 Dec 22:37: this clip's replacement (the same place, the same count) made already: not a second one.
  const twin = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("script->rotation->>plan", plan.id)
    .eq("script->rotation->>round", String(mark.round)).eq("script->rotation->>slot", String(mark.slot)).eq("script->rotation->>replaces", String(replaces)).not("status", "in", "(FAILED,REJECTED)");
  if (twin.error) return null;
  if ((twin.count ?? 0) > 0) return "มีคลิปแทนของที่นี้อยู่แล้ว";
  // Its row gets its rotation mark only once Meta has been asked: a lock file (made once) covers that gap across copies.
  if (!(await claimStateFile(admin, `owner/${owner}/rotation-locks/${plan.id}-replace-${finalClipId}-${replaces}-${Math.floor(now.getTime() / 900_000)}.json`, { at: now.toISOString() }).catch(() => false))) return "กำลังทำคลิปแทนของคลิปนี้อยู่";
  if (await useSpareClip(admin, owner, row.tiktok_account_id).catch(() => false)) return "โพสต์คลิปที่ทำเสร็จแล้วของบัญชีนี้แทน (คลิปที่โพสต์ไม่ผ่านเพราะระบบตรวจช่องพิมพ์ผิดเอง)";
  const ranking = await affiliateRanking(admin, owner, now).catch(() => [] as RankedProduct[]);
  const taken = await takenProducts(admin, owner, plan.id, now);
  const todo = preferSafeShapes(ranking.filter(p => needsClip(p) && !taken.has(p.product.product_id) && p.product.product_id !== row.external_id && !furnitureNeedsSize(p.product.title, p.product.category)));
  for (const pick of todo.slice(0, 3)) {
    try {
      await makeRotationClip(admin, owner, plan, row.tiktok_account_id, pick.product, { plan: plan.id, round: mark.round, slot: mark.slot, replaces, ...(shopeeToo ? { shopeeToo } : {}) }, now);
      return `ทำคลิปสินค้าใหม่ให้บัญชีเดิมแทนแล้ว (${pick.product.title.slice(0, 40)})`;
    } catch { /* next product */ }
  }
  return "หาสินค้าใหม่มาทำแทนไม่ได้";
}

/**
 * 27 Dec (Lucky: "ถ้าไม่ตรงหาชิ้นใหม่ลงเลย"): a Shopee post was skipped (Shopee does not sell that product, or the phone
 * could not tell which item it is) and no ready clip could take its place. One new clip of the next product is made
 * for Shopee only: it never posts on TikTok, and if it is skipped too, nothing more is made for that place.
 */
/** 28 Dec: the run's Shopee places still empty with tries left (phone jobs or their clips, by id prefix). */
const EMPTY_SHOPEE = ["7169ac6f", "65aa7dff", "8aab8bef", "be7e0014"];
/** 28 Dec 09:01 (Vercel's CPU over the free 4 h): the places are gone through at most every 5 minutes per server copy. */
const FILL_EVERY_MS = 5 * 60_000;
const lastFill = new Map<string, { at: number; open: boolean }>();
const FULL_PASS_UNTIL = Date.parse("2026-12-28T12:00:00Z");
const fullPassDue = (plan: RotationPlan, now: Date) => plan.roundsStarted >= plan.rounds && !roundDue(plan, now) && now.getTime() <= FULL_PASS_UNTIL;
async function fillShopeePlaces(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date) {
  if (now.getTime() > FULL_PASS_UNTIL) return false;
  const last = lastFill.get(plan.id);
  if (last && now.getTime() - last.at < FILL_EVERY_MS) return last.open;
  const open = await fillShopeePlacesNow(admin, owner, plan, now);
  lastFill.set(plan.id, { at: now.getTime(), open });
  return open;
}

/**
 * The running run's own Shopee places (see tickRotation), every 5 minutes at most: deleted posts, places skipped as a
 * twin, places whose make-up ended unposted, and places where a make-up found no confirmed product (product.placeWaits).
 * 28 Dec 16:55 (coordinator: TIME PHORIA's and the bike's places had no product, and the search ahead had stopped while
 * posts kept the phone busy): while main work goes on nothing is made, but the search ahead is kept going for them; a
 * clip is made only between the run's own clips. At a round's start (gap = true) the pass is not held back by the 5
 * minutes, so the one gap between rounds is not missed.
 */
async function fillDeletedPlaces(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date, gap = false) {
  // Once the rounds are all started, the full pass (fillShopeePlaces, from topUpAccounts) goes over these places too.
  if (fullPassDue(plan, now)) return false;
  const key = `${plan.id}:deleted`, last = lastFill.get(key);
  if (last && now.getTime() - last.at < FILL_EVERY_MS && !(gap && last.open)) return last.open;
  const idle = await mainWorkIdle(admin, owner, plan.id);
  const open = await fillShopeePlacesNow(admin, owner, plan, now, true, idle);
  lastFill.set(key, { at: now.getTime(), open });
  return open;
}

async function fillShopeePlacesNow(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date, deletedOnly = false, make = true) {
  // 28 Dec 13:59 (TIME PHORIA's second post waited: no phone job reported while only held looks were queued): the listed
  // posts to go once more (POST_AGAIN) are queued from this pass too, every 5 minutes at most, once each.
  if (!deletedOnly) await (await import("@/features/phone-usb/service")).postAgainOnce(admin, owner).catch(e => console.error("[rotation] post again", e));
  // One at a time: a Shopee-only clip of this run still being made holds the next one back.
  // 28 Dec: one being made at Meta at a time; a finished one only waiting for its Shopee match holds nothing back.
  const making = (await admin.from("product_link_clips").select("id,created_at").eq("owner_id", owner).eq("script->rotation->>plan", plan.id)
    .not("script->rotation->shopeeOnly", "is", null).is("script->rotation->>error", null).in("status", ["PRODUCING", "ASSEMBLING"]).is("script->rotation->>handedAt", null).limit(20));
  if (making.error) return true;
  // 28 Dec 08:48 (PLAYBOY 8553a4f3 got a second take by itself): one made for over 60 minutes is left alone, but no
  // longer holds the next place back.
  const busy = ((making.data ?? []) as { id: string; created_at: string }[]).find(row => now.getTime() - Date.parse(row.created_at) < 60 * 60_000);
  if (!deletedOnly) await lookAgain(admin, owner, plan, now).catch(e => console.error("[rotation] lookAgain", e));
  // 28 Dec 08:43 (coordinator: Llamito's and CAMEL's places had one try each and no retry): every Shopee place of this
  // run that is still empty: the four EMPTY_SHOPEE, each place a make-up was made for, and each deleted post whose
  // replacement found nothing. makeShopeeMakeup keeps the per-place limits and takes only confirmed products.
  const [skips, madeFor, unfilled, waits] = await Promise.all([
    admin.from("phone_post_jobs").select("id,clip_id,account,note,product").eq("owner_id", owner).eq("platform", "shopee").in("status", ["CANCELLED", "FAILED"]).gte("created_at", "2026-12-27T05:00:00Z").limit(500),
    admin.from("product_link_clips").select(MAKEUP_COLUMNS).eq("owner_id", owner).eq("script->rotation->>plan", plan.id).not("script->rotation->shopeeOnly", "is", null).limit(100),
    admin.from("phone_post_jobs").select("checkOf:product->>checkOf,note").eq("owner_id", owner).eq("platform", "shopee").in("status", ["DRY_RUN_OK", "FAILED"]).not("product->deleteVideo", "is", null)
      .like("note", "%ไม่มีคลิปอื่นให้ลงแทน%").gte("created_at", "2026-12-27T15:00:00Z").limit(50),
    // 28 Dec 16:55: this run's places skipped as a twin, or left waiting for a confirmed product.
    admin.from("phone_post_jobs").select("id,clip_id,account,note,product").eq("owner_id", owner).eq("platform", "shopee").in("status", ["CANCELLED", "FAILED"])
      .gte("created_at", plan.startedAt).or("product->twinOf.not.is.null,product->placeWaits.not.is.null").limit(100)]);
  type Place = { id: string; clip_id: string; account: string; note: string | null; product: { deleted?: boolean; twinOf?: string; placeWaits?: string } | null };
  const makeups = (madeFor.data ?? []) as unknown as Makeup[];
  // A place whose make-up is live (being made, waiting for its match or posted) is filled already.
  const gone = await makeupsGone(admin, owner, makeups, now);
  const filled = new Set(makeups.filter(m => makeupLive(m, gone)).map(m => m.forJob));
  const ids = new Set<string>([...makeups.map(r => r.forJob), ...((unfilled.data ?? []) as { checkOf: string | null }[]).map(r => r.checkOf)].filter((x): x is string => !!x && !filled.has(x)));
  const all: Place[] = ((skips.data ?? []) as Place[]).filter(j => EMPTY_SHOPEE.some(p => j.id.startsWith(p) || j.clip_id.startsWith(p)) && !filled.has(j.id));
  if (ids.size) all.push(...((await admin.from("phone_post_jobs").select("id,clip_id,account,note,product").eq("owner_id", owner).in("id", [...ids]).limit(100)).data ?? []) as Place[]);
  all.push(...((waits.data ?? []) as Place[]).filter(j => !filled.has(j.id)));
  // The running run's own places: a deleted post's, a twin's, one left waiting, or one this run made a make-up for.
  const runs = new Set(makeups.map(m => m.forJob));
  const places = all.filter((j, i) => all.findIndex(x => x.id === j.id) === i
    && (!deletedOnly || !!j.product?.deleted || !!j.product?.twinOf || !!j.product?.placeWaits || runs.has(j.id)));
  if (!places.length) return false;
  // 28 Dec 09:21 (the reasons were cut off at the end of full notes): the reason goes first, in place of the old one,
  // and is written only when it changed.
  // 28 Dec 10:54: with the time of the pass, rewritten when the reason changes or once an hour.
  const note = async (job: Place, reason: string) => {
    const said = `เติมที่ว่างไม่ได้: ${reason.slice(0, 140)}`, before = job.note ?? "";
    const at = /^เติมที่ว่างไม่ได้: [^¦]*? \[(\d\d:\d\d)\] ¦ /.exec(before)?.[1];
    const fresh = at && (() => { const d = new Date(now.getTime() + 7 * 3_600_000); const [h, m] = at.split(":").map(Number);
      const mins = (d.getUTCHours() * 60 + d.getUTCMinutes() - h * 60 - m + 1440) % 1440; return mins < 60; })();
    if (before.startsWith(`${said} [`) && fresh) return;
    const rest = before.replace(/^เติมที่ว่างไม่ได้: [^¦]*¦ /, "").replace(/ · เติมที่ว่างไม่ได้: .*$/, "");
    const head = `${said} [${new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(11, 16)}] ¦ `;
    const saved = await admin.from("phone_post_jobs").update({ note: `${head}${rest}`.slice(0, 299) }).eq("owner_id", owner).eq("id", job.id);
    if (saved.error) console.error("[rotation] place note", job.id, saved.error.message);
  };
  // 28 Dec 09:01 (coordinator: no make-up and no reason at 09:02): how many products are confirmed on Shopee and free,
  // read once, written on every empty place with what it waits for.
  const free = await freeConfirmed(admin, owner, plan, now);
  const count = `สินค้าที่ยืนยันใน Shopee และยังว่าง ${free} ชิ้น`;
  // 28 Dec 12:52 (coordinator: the search ahead was idle until 13:30 while nine places waited and one product was free):
  // the deeper search, which also ends an idle period, whenever fewer products are free than places are open.
  if (free < places.length) await (await import("./shopee-precheck")).askDeeperPrecheck(admin, owner, now).catch(() => {});
  if (!make) { for (const job of places) await note(job, `รอช่วงว่างระหว่างคลิปของรอบ (ค้นสินค้าใน Shopee ล่วงหน้าไว้) · ${count}`); return true; }
  if (busy) { for (const job of places) await note(job, `รอคลิปชดเชย ${busy.id.slice(0, 8)} ที่ Meta กำลังทำให้เสร็จก่อน · ${count}`); return true; }
  if (!free) {
    const failed = lastMakeFailure(now);
    for (const job of places) await note(job, `${failed ? `${failed} · ` : ""}${count} (ค้นสินค้าถัดไปอีก 10 ชิ้นอยู่)`);
    return true; // the run waits for the search ahead (until 19:00), it is not done

  }
  for (const job of places) {
    const made = await makeShopeeMakeup(admin, owner, { jobId: job.id, clipId: job.clip_id, account: job.account }, now, !!job.product?.deleted, true)
      .catch((e: unknown) => { makeupWhy = `error: ${e instanceof Error ? e.message : String(e)}`; return null; });
    if (made) return true;
    await note(job, `${makeupWhy || "ไม่ทราบสาเหตุ"} · ${count}`);
  }
  return false;
}

/** Products a make-up could take now: confirmed on Shopee ahead, free in this run, and not a kind a make-up passes over. */
async function freeConfirmed(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date) {
  return (await confirmedCandidates(admin, owner, plan, now)).todo.length;
}

/** 28 Dec 11:14 (coordinator: VILILY and Hanky House were confirmed, then fell out of the top 30, so no make-up started):
 * a make-up starts from every product confirmed on Shopee ahead that is in the showcase, sellable and not resting, top 30
 * or not; free in this run (and not another listing of a product line in it); shapes first, then the usual ranking. The
 * free count in the notes is the length of the same list. */
export async function confirmedCandidates(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date, except?: string | null) {
  const precheck = await readPrecheckFor(admin, owner, plan);
  const ok = (id: string) => !!confirmedMatch(precheck, id, now.getTime());
  // 28 Dec 16:12 (AENXRD bike confirmed as ANCHI): a confirmation saved before a rule that now refuses it is not used.
  const { brandClashWhy } = await import("@/features/product-links/shopee-match");
  const still = (p: RankedProduct) => { const m = confirmedMatch(precheck, p.product.product_id, now.getTime()); return !m || !brandClashWhy(p.product.title, m.title); };
  const [ranking, taken, lines] = await Promise.all([affiliateRanking(admin, owner, now, ok).catch(() => [] as RankedProduct[]), takenProducts(admin, owner, plan.id, now), takenLines(admin, owner, plan.id)]);
  const todo = preferOnShopee(preferSafeShapes(ranking.filter(p => ok(p.product.product_id) && still(p) && needsClip(p) && !taken.has(p.product.product_id) && p.product.product_id !== except
    && !furnitureNeedsSize(p.product.title, p.product.category) && !manyVariants(p.product.title) && !lines(p.product.title).length)), precheck, now.getTime());
  return { todo, precheck };
}

/** The product lines of the clips live in this run (made, being made or waiting). */
export async function takenLines(admin: SupabaseClient, owner: string, planId: string) {
  const rows = (await admin.from("product_link_clips").select("title,external_id").eq("owner_id", owner).eq("script->rotation->>plan", planId)
    .in("status", ["PRODUCING", "ASSEMBLING", "REVIEW", "APPROVED", "PUBLISHING", "PUBLISHED"]).is("script->rotation->>error", null).limit(300)).data as { title: string | null; external_id: string | null }[] | null;
  return lineIndex((rows ?? []).map(r => ({ title: r.title, value: r.external_id })));
}

/** 28 Dec 08:43 (coordinator): Llamito b9082675 was most likely refused by the Thai-units bug (ffd35d7); 09:21: PLAYBOY
 * 8553a4f3 was closed after one miss (the gaveUp bug). Each finished, checked clip is looked up on Shopee once more (with
 * the new search words) and, if found, posts in its own place. Once each. */
const LOOK_AGAIN = ["b9082675-3cc5-4f05-a455-1beaf92b4e7c", "8553a4f3"];
async function lookAgain(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date) {
  // ids are uuids: no LIKE on them (09:21: "operator does not exist: uuid ~~ unknown"); prefixes are matched here.
  const read = await admin.from("product_link_clips").select("id,rotation:script->rotation").eq("owner_id", owner).eq("script->rotation->>plan", plan.id)
    .not("script->rotation->shopeeOnly", "is", null).not("script->rotation->>error", "is", null).limit(100);
  if (read.error) { console.error("[rotation] lookAgain", read.error.message); return; }
  for (const row of (read.data ?? []) as { id: string; rotation: (RotationMark & { lookedAgain?: string }) | null }[]) {
    const r = row.rotation;
    if (!LOOK_AGAIN.some(p => row.id.startsWith(p)) || !r?.shopeeOnly || r.lookedAgain || !r.error?.startsWith("Shopee Affiliate ไม่มีสินค้านี้")) continue;
    // 29 Dec (Supabase free egress): the whole script only for a clip that is looked up again.
    const whole = (await admin.from("product_link_clips").select("script").eq("owner_id", owner).eq("id", row.id).maybeSingle()).data as { script: Record<string, unknown> } | null;
    if (!whole) continue;
    const { shopeeTry: _try, ...rest } = whole.script;
    void _try;
    const { error: _e, handedAt: _h, ...mark } = r;
    void _e; void _h;
    const saved = await admin.from("product_link_clips").update({ script: { ...rest, rotation: { ...mark, readyAt: now.toISOString(), lookedAgain: now.toISOString() } } }).eq("owner_id", owner).eq("id", row.id);
    if (saved.error) console.error("[rotation] lookAgain save", row.id, saved.error.message);
  }
}

/** 28 Dec 12:21 (coordinator): a Shopee place's make-ups, and which of them still fill it. */
const MAKEUP_COLUMNS = "id,created_at,final_clip_id,external_id,status,forJob:script->rotation->shopeeOnly->>forJob,held:script->rotation->>error,handedAt:script->rotation->>handedAt";
type Makeup = { id: string; created_at: string; final_clip_id: string | null; external_id?: string | null; status: string; forJob: string | null; held: string | null; handedAt: string | null };
const KEEP_AS_IS = ["a77cb456", "a6d46583"];
/** 28 Dec 16:12: a make-up whose saved Shopee match a later rule refuses (another brand) is ended unposted; our own
 * pick's fault, so not a used try of its place. The AENXRD bike 62b7b86c was held by hand for it. */
export const WRONG_MATCH_HOLD = "ระงับไว้: สินค้าใน Shopee ที่จับคู่ไว้เป็นคนละยี่ห้อ";
const WRONG_MATCH_MAKEUPS = ["62b7b86c"];
/** Make-ups made before a make-up needed a confirmed match, that ended with Shopee not having the item: not a used try. */
const CONFIRMED_ONLY_FROM = "2026-12-28T01:45:00Z";
const oldMiss = (m: Makeup) => !!m.held?.startsWith("Shopee Affiliate ไม่มีสินค้านี้") && m.created_at < CONFIRMED_ONLY_FROM;
const makeupLive = (m: Makeup, gone: Set<string>) => !["FAILED", "REJECTED"].includes(m.status) && !m.held && !gone.has(m.id);
/** Make-ups handed out whose own Shopee post was deleted, or never went out (every post cancelled or failed, or none
 * at all 2 hours on): their place is empty again (2517badf for ed431b63, be7e0014 for bf99a35e). */
async function makeupsGone(admin: SupabaseClient, owner: string, rows: Makeup[], now: Date) {
  const handed = rows.filter(m => m.handedAt && m.final_clip_id && !m.held && !["FAILED", "REJECTED"].includes(m.status));
  const gone = new Set<string>();
  if (!handed.length) return gone;
  const read = await admin.from("phone_post_jobs").select("id,clip_id,status,note,deleted:product->>deleted,postedAgain:product->>postedAgain").eq("owner_id", owner).eq("platform", "shopee")
    .in("clip_id", handed.map(m => m.final_clip_id!)).is("product->checkOf", null).limit(200);
  if (read.error) return gone; // unknown: the make-up still fills its place
  const jobs = (read.data ?? []) as { id: string; clip_id: string; status: string; note: string | null; deleted: string | null; postedAgain: string | null }[];
  const { POST_AGAIN, UNSURE_PIN_NOTE, unconfirmedPost } = await import("@/features/phone-usb/contracts");
  for (const m of handed) {
    const mine = jobs.filter(j => j.clip_id === m.final_clip_id);
    // 28 Dec 13:42: a post listed to go once more (POST_AGAIN) still fills its place.
    const again = mine.some(j => ["FAILED", "CANCELLED"].includes(j.status) && !j.postedAgain && POST_AGAIN.some(p => j.id.startsWith(p)) && !!j.note?.includes(UNSURE_PIN_NOTE));
    // 29 Dec: a post tapped but not confirmed (it may have gone out) still holds its place: nothing replaces it by itself.
    const up = again || mine.some(j => ["QUEUED", "RUNNING"].includes(j.status) || (j.status === "POSTED" && j.deleted !== "true") || (j.status === "FAILED" && unconfirmedPost(j.note)));
    if (!up && (mine.length || now.getTime() - Date.parse(m.handedAt!) > 2 * 3_600_000)) gone.add(m.id);
  }
  return gone;
}

/** 28 Dec (coordinator): why the last makeShopeeMakeup made nothing, for the notes. */
let makeupWhy = "";
export const lastMakeupWhy = () => makeupWhy;
const no = (why: string) => { makeupWhy = why; return null; };

/** 29 Dec 22:37 (coordinator: two DongC clips, 216c093d and bc145a5e, were made for one Shopee place 9c5d7903 after
 * the MINX hold): one make-up (or TikTok replacement) at a time per place in this server, and a place is claimed on
 * its job before a clip is made, so two calls that meet never both make one. */
const making = new Map<string, number>();
const MAKING_MS = 15 * 60_000;
function takeTurn(key: string, now: number) {
  const at = making.get(key);
  if (at && now - at < MAKING_MS) return false;
  making.set(key, now);
  return true;
}
export function resetMaking() { making.clear(); }

export async function makeShopeeMakeup(admin: SupabaseClient, owner: string, skipped: { jobId: string; clipId: string; account: string }, now = new Date(), deleted = false, confirmedOnly = true) {
  makeupWhy = "";
  const key = `shopee|${skipped.jobId}`;
  if (!takeTurn(key, Date.now())) return no("กำลังทำคลิปเติมของที่นี้อยู่");
  try {
    return await makeShopeeMakeupOnce(admin, owner, skipped, now, deleted, confirmedOnly);
  } finally { making.delete(key); }
}

async function makeShopeeMakeupOnce(admin: SupabaseClient, owner: string, skipped: { jobId: string; clipId: string; account: string }, now: Date, deleted: boolean, confirmedOnly: boolean) {
  const row = (await admin.from("product_link_clips").select("tiktok_account_id,external_id,rotation:script->rotation")
    .eq("owner_id", owner).eq("final_clip_id", skipped.clipId).limit(1).maybeSingle()).data as { tiktok_account_id: string; external_id: string | null; rotation: RotationMark | null } | null;
  const plan = await readRotation(admin, owner).catch(() => null);
  if (!plan || !planRunning(plan) || plan.device !== "PHONE") return no("ไม่มีรอบที่กำลังเดินบนมือถือ");
  // 27 Dec 22:30 (Lucky): a deleted wrong post of an earlier run is made up in the running one.
  const mark: RotationMark | null | undefined = row?.rotation?.plan === plan.id || !deleted ? row?.rotation
    : row ? { plan: plan.id, round: plan.roundsStarted, slot: Math.max(0, plan.accounts.indexOf(row.tiktok_account_id)) } : null;
  if (!row || !mark) return no("คลิปนี้ไม่ใช่คลิปของรอบ"); // not a run's clip
  if (mark.shopeeOnly) return no("คลิปนี้เป็นคลิปเติมอยู่แล้ว"); // no make-up of a make-up
  if (plan.id !== mark.plan) return no("คลิปนี้เป็นของรอบอื่น");
  // 28 Dec 12:21 (RIFOAM, which Lucky does not want posted again; MAONO): these places stay as they are.
  if (KEEP_AS_IS.some(k => skipped.jobId.startsWith(k))) return no("ที่นี้คงไว้ตามเดิม");
  const made = (await admin.from("product_link_clips").select(MAKEUP_COLUMNS).eq("owner_id", owner).eq("script->rotation->shopeeOnly->>forJob", skipped.jobId).limit(5)).data as unknown as Makeup[] | null;
  // One make-up per skipped post; 27 Dec (ANKER Space 2's make-up timed out at Meta, Merach's was held): one that failed
  // or was held is made once more, and a second failure stops there.
  // A make-up that ended unposted (held, or Shopee had no such product) counts as failed too (27 Dec: Merach).
  // 28 Dec: a make-up skipped only because our own pick doubled a product ("สินค้าซ้ำ") is not a used try; 4 in all at most.
  const ours = (m: { id?: string; held: string | null }) => !!m.held?.startsWith(DUPLICATE_HOLD) || !!m.held?.startsWith(WRONG_MATCH_HOLD) || WRONG_MATCH_MAKEUPS.some(k => !!m.id?.startsWith(k));
  if (!made) return no("อ่านคลิปเติมเดิมไม่ได้");
  if (made.some(m => KEEP_AS_IS.some(k => m.id.startsWith(k)))) return no("ที่นี้คงไว้ตามเดิม");
  const gone = await makeupsGone(admin, owner, made, now);
  if (made.some(m => makeupLive(m, gone))) return no("มีคลิปเติมของที่นี้อยู่แล้ว");
  if (made.filter(m => !ours(m) && !oldMiss(m)).length >= 2 || made.length >= 4) return no(`ลองเติมครบแล้ว (${made.length} ครั้ง)`);
  // 28 Dec 08:48: a make-up passes over listings whose name says several colours or styles (their one photo shows them all).
  // 28 Dec 11:14: confirmed products come from the whole showcase (confirmedCandidates), not only the top 30.
  const { todo, precheck } = confirmedOnly ? await confirmedCandidates(admin, owner, plan, now, row.external_id) : await (async () => {
    const [ranking, pre, taken] = await Promise.all([affiliateRanking(admin, owner, now).catch(() => [] as RankedProduct[]), readPrecheckFor(admin, owner, plan), takenProducts(admin, owner, plan.id, now)]);
    return { precheck: pre, todo: preferOnShopee(preferSafeShapes(ranking.filter(p => needsClip(p) && !taken.has(p.product.product_id) && p.product.product_id !== row.external_id
      && !furnitureNeedsSize(p.product.title, p.product.category) && !manyVariants(p.product.title))), pre, now.getTime()) };
  })();
  // 28 Dec 08:43 (Lucky's rule, 27 Dec: find the same product on Shopee first, then give it to Meta): with none confirmed
  // yet, the regular lookup goes further down the ranking for a while.
  // 29 Dec 22:37: a product already made for this place (held, failed or live) is never made for it again.
  const usedHere = new Set(made.map(m => m.external_id).filter((x): x is string => !!x));
  if (usedHere.size) todo.splice(0, todo.length, ...todo.filter(p => !usedHere.has(p.product.product_id)));
  // 29 Dec 19:50 (Lucky: Shopee clips from Shopee's own best sellers, after the TikTok set): with no TikTok product
  // confirmed on Shopee, a confirmed best seller fills the place (at most BEST_PER_DAY a day, see shopee-best-plan.ts).
  if (!todo.length && confirmedOnly && (await import("./rotation-plan")).PLATFORM_SPLIT) {
    const best = await makeBestSellerClip(admin, owner, plan, row.tiktok_account_id, { plan: plan.id, round: mark.round, slot: mark.slot, shopeeOnly: { forJob: skipped.jobId, account: skipped.account },
      ...(HOLD_REPLACEMENT_OF.some(p => skipped.jobId.startsWith(p)) ? { hold: true } : {}) }, now).catch(e => { console.error("[rotation] best seller", e); return null; });
    if (best) return best;
  }
  if (!todo.length && confirmedOnly) await (await import("./shopee-precheck")).askDeeperPrecheck(admin, owner, now).catch(() => {});
  if (!todo.length) await placeWaits(admin, owner, skipped.jobId, now);
  if (!todo.length) return no(confirmedOnly ? "ไม่มีสินค้าที่ยืนยันว่ามีใน Shopee แล้วที่ยังว่าง" : "ไม่มีสินค้าที่ยังไม่มีคลิป");
  // The place is claimed on its job (one conditional write), so another server copy that read the same empty place
  // stops here; the claim is let go when nothing was made.
  const claim = await claimPlace(admin, owner, skipped.jobId, now);
  if (!claim) return no("กำลังทำคลิปเติมของที่นี้อยู่");
  let last = "";
  for (const pick of todo.slice(0, 3)) {
    try {
      await makeRotationClip(admin, owner, plan, row.tiktok_account_id, pick.product, { plan: plan.id, round: mark.round, slot: mark.slot, shopeeOnly: { forJob: skipped.jobId, account: skipped.account },
        // 29 Dec 16:15 (Lefant 19af9b93): a listed deleted post's Shopee replacement is made held for a look first.
        ...(HOLD_REPLACEMENT_OF.some(p => skipped.jobId.startsWith(p)) ? { hold: true } : {}) }, now, precheck);
      return pick.product.title.slice(0, 60);
    } catch (e) { last = e instanceof Error ? e.message : String(e); /* next product */ }
  }
  await claim.release();
  await placeWaits(admin, owner, skipped.jobId, now);
  return no(`ทำคลิปไม่สำเร็จ ${Math.min(3, todo.length)} ชิ้น (${last.slice(0, 60)})`);
}

/** 29 Dec 22:37: product.makingAt on the place's job, written only when it is unset or older than MAKING_MS. */
async function claimPlace(admin: SupabaseClient, owner: string, jobId: string, now: Date) {
  const row = (await admin.from("phone_post_jobs").select("product").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as { product: Record<string, unknown> | null } | null;
  if (!row) return { release: async () => {} }; // a place with no job row (a clip id): the server's own turn above holds
  const at = typeof row.product?.makingAt === "string" ? row.product.makingAt : null;
  if (at && now.getTime() - Date.parse(at) < MAKING_MS) return null;
  const mine = now.toISOString();
  let q = admin.from("phone_post_jobs").update({ product: { ...(row.product ?? {}), makingAt: mine } }).eq("owner_id", owner).eq("id", jobId);
  q = at ? q.eq("product->>makingAt", at) : q.is("product->>makingAt", null);
  const took = await q.select("id");
  if (took.error || (took.data ?? []).length !== 1) return null;
  return {
    release: async () => {
      const now2 = (await admin.from("phone_post_jobs").select("product").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as { product: Record<string, unknown> | null } | null;
      if (now2?.product?.makingAt !== mine) return;
      const { makingAt: _m, ...rest } = now2.product;
      void _m;
      await admin.from("phone_post_jobs").update({ product: rest }).eq("owner_id", owner).eq("id", jobId).eq("product->>makingAt", mine);
    },
  };
}

/**
 * 30 Dec (Lucky: "tiktok แยก shopee และ shopee ส่งต่อไปแพลตฟอร์มอื่นๆ"; coordinator: Shopee's own best sellers, at most
 * BEST_PER_DAY a day at first, after TikTok's set): with the split on, once the run's TikTok clips are made, one Shopee
 * clip a tick is made for the plan's Shopee accounts in turn. It goes to that Shopee account and then Facebook /
 * Instagram / YouTube (handOutTargets). True while it made one (the run stays open for its post).
 */
async function shopeeRun(admin: SupabaseClient, owner: string, plan: RotationPlan, now: Date) {
  const { PLATFORM_SPLIT } = await import("./rotation-plan");
  if (!PLATFORM_SPLIT) return false;
  const accounts = plan.socials.filter(s => s.startsWith("shopee:")).map(s => s.slice("shopee:".length));
  if (!accounts.length || !plan.accounts.length) return false;
  const day = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  if (!(await claimStateFile(admin, `owner/${owner}/rotation-locks/${plan.id}-shopee-run-${Math.floor(now.getTime() / 900_000)}.json`, { at: now.toISOString() }))) return false;
  const made = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("script->rotation->>plan", plan.id).eq("script->rotation->>shopeeRun", day);
  if (made.error) return false;
  const n = made.count ?? 0, account = accounts[n % accounts.length];
  const done = await makeBestSellerClip(admin, owner, plan, plan.accounts[0], { plan: plan.id, round: plan.roundsStarted, slot: 100 + n,
    shopeeOnly: { forJob: `shopee-run-${day}-${n}`, account }, shopeeRun: day }, now);
  return !!done;
}

/** 29 Dec 19:50: a Shopee-only clip of one of Shopee's own best sellers, made the way a TikTok product's clip is (the
 * same script and style, from the item's own photo), with its confirmed Shopee item set, so its post pins that item. */
async function makeBestSellerClip(admin: SupabaseClient, owner: string, plan: RotationPlan, accountId: string, rotation: RotationMark, now: Date) {
  const best = await import("./shopee-best");
  const found = await best.bestSellerFor(admin, owner, plan, now);
  if (!found) return null;
  const { item, match, state } = found;
  const externalId = `shopee-${match.itemId}`;
  // The same item never twice in a run.
  const twin = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("external_id", externalId).eq("script->rotation->>plan", plan.id);
  if (twin.error || (twin.count ?? 0) > 0) { await best.markOfferUsed(admin, owner, state, item.key, "twin"); return null; }
  const clip = await createProductClip(admin, owner, { tiktokAccountId: accountId, platform: "TIKTOK", source: "AFFILIATE_API", link: match.link, productUrl: null,
    externalId, title: match.title, facts: factsFromTitle(match.title, 6), lengthSeconds: plan.lengthSeconds as ClipLength, shotSeconds: plan.shotSeconds as ShotSeconds,
    imageUrls: match.image ? [match.image] : [], uploads: [], offer: { price: match.price ?? item.price, originalPrice: null } }, now);
  await best.markOfferUsed(admin, owner, state, item.key, clip.id);
  await admin.from("product_link_clips").update({ script: { ...clip.script, shopee: { ...match, at: now.toISOString() }, rotation: { ...rotation, bestSeller: true, hold: true } } }).eq("owner_id", owner).eq("id", clip.id); // held for a look by eye first (stage 1)
  return `ขายดี Shopee: ${match.title.slice(0, 50)}`;
}

/** 28 Dec 16:55: a place a make-up could not fill now is marked once, so the run's later passes come back to it. */
async function placeWaits(admin: SupabaseClient, owner: string, jobId: string, now: Date) {
  const row = (await admin.from("phone_post_jobs").select("status,product").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as { status: string; product: Record<string, unknown> | null } | null;
  if (!row || row.product?.placeWaits || !["CANCELLED", "FAILED"].includes(row.status)) return;
  await admin.from("phone_post_jobs").update({ product: { ...(row.product ?? {}), placeWaits: now.toISOString() } }).eq("owner_id", owner).eq("id", jobId);
}

/** 27 Dec: a Shopee-only make-up that failed (META_TIMEOUT) in the last 6 hours is made once more (see makeShopeeMakeup). */
async function retryFailedMakeups(admin: SupabaseClient, owner: string, planId: string, now: Date) {
  // One cheap read per tick: every make-up of the last 6 hours, so a failed one already made again costs nothing more.
  const rows = (await admin.from("product_link_clips").select("status,ended:script->rotation->>error,forJob:script->rotation->shopeeOnly->>forJob").eq("owner_id", owner).eq("script->rotation->>plan", planId)
    .not("script->rotation->shopeeOnly", "is", null).gte("created_at", new Date(now.getTime() - 6 * 3_600_000).toISOString()).limit(60)).data as { status: string; ended: string | null; forJob: string | null }[] | null;
  const dead = (r: { status: string; ended: string | null }) => r.status === "FAILED" || r.status === "REJECTED" || !!r.ended;
  const due = [...new Set((rows ?? []).map(r => r.forJob).filter((j): j is string => !!j))]
    .filter(job => { const mine = rows!.filter(r => r.forJob === job); return mine.length < 2 && mine.every(dead); });
  for (const forJob of due.slice(0, 2)) {
    const job = (await admin.from("phone_post_jobs").select("clip_id,account,finished_at,deleted:product->>deleted").eq("owner_id", owner).eq("id", forJob).maybeSingle()).data as { clip_id: string; account: string; finished_at: string | null; deleted: string | null } | null;
    // 27 Dec: only a recent skip (2 h) gets the retry, so an old round's skip never spends another Meta generation.
    // 28 Dec 07:24 (coordinator: usmile's replacement 3de97ff4 and Llamito b9082675 may end with Shopee not having the
    // item): a place this reopened run fills (a deleted post's, or one of EMPTY_SHOPEE) gets its retry too, until 13:00.
    const late = planId.startsWith("86afc539") && now.getTime() < Date.parse("2026-12-28T12:00:00Z")
      && (job?.deleted === "true" || EMPTY_SHOPEE.some(p => forJob.startsWith(p) || job?.clip_id.startsWith(p)));
    if (job && job.finished_at && (late || now.getTime() - Date.parse(job.finished_at) < 2 * 3_600_000))
      await makeShopeeMakeup(admin, owner, { jobId: forJob, clipId: job.clip_id, account: job.account }, now, job.deleted === "true", true);
  }
}

/** 28 Dec: 5f7db70b (rosierachel._, round 13) was held while still being made, before such a clip was replaced: it is
 * replaced once now, unless a clip for the same account and place was made after it was held. */
const REPLACE_LATE = ["5f7db70b"];
/** Deleted posts whose replacement clip is made held (rotation.hold, no reason): it is handed out once a person clears the hold. */
const HOLD_REPLACEMENT_OF = ["c49f2e1b", "19af9b93"];
const lateDone = new Set<string>();
async function replaceLate(admin: SupabaseClient, owner: string, planId: string, now: Date) {
  if (now.getTime() > Date.parse("2026-12-28T06:00:00Z")) return;
  for (const prefix of REPLACE_LATE.filter(p => !lateDone.has(p))) {
    const rows = (await admin.from("product_link_clips").select("id,tiktok_account_id,rotation:script->rotation").eq("owner_id", owner).eq("script->rotation->>plan", planId)
      .gte("created_at", "2026-12-27T17:00:00Z").limit(300)).data as { id: string; tiktok_account_id: string; rotation: RotationMark | null }[] | null;
    const held = (rows ?? []).find(r => r.id.startsWith(prefix));
    if (!held?.rotation?.handedAt || !held.rotation.error) continue;
    const after = (rows ?? []).some(r => r.id !== held.id && r.tiktok_account_id === held.tiktok_account_id && r.rotation?.round === held.rotation!.round
      && r.rotation?.slot === held.rotation!.slot && !r.rotation?.shopeeOnly && (r.rotation?.replaces ?? 0) > (held.rotation!.replaces ?? 0));
    if (!after) await replaceFailedClip(admin, owner, held.id, now, true);
    lateDone.add(prefix);
  }
}

/** 27 Dec: clips stopped while still being made (YOOLE: the same product posted on this account the day before under
 * another listing number); their unmade takes are dropped and the account gets another product. */
const STOP_MAKING = ["deb6e4d4", "157f7b37"];
/** 27 Dec: suitcase 157f7b37, a second make-up for round 5's old skip, its script saying "ในไทย" as the product: stopped, not replaced. */
const SHOPEE_ONLY_STOP = ["157f7b37"];
async function stopMaking(admin: SupabaseClient, owner: string, planId: string, now: Date) {
  if (now.getTime() > Date.parse("2026-12-28T05:00:00Z")) return;
  const rows = (await admin.from("product_link_clips").select("id,shot_clip_ids").eq("owner_id", owner).eq("script->rotation->>plan", planId)
    .in("status", ["PRODUCING", "ASSEMBLING", "REVIEW"]).is("script->rotation->>error", null).limit(300)).data as { id: string; shot_clip_ids: string[] | null }[] | null;
  for (const row of (rows ?? []).filter(r => STOP_MAKING.some(p => r.id.startsWith(p)))) {
    if (!(await markClip(admin, owner, row.id, { handedAt: now.toISOString(), socials: [], error: SHOPEE_ONLY_STOP.some(p => row.id.startsWith(p)) ? "ระงับไว้: คลิปชดเชยของรอบเก่า สคริปต์เรียกสินค้าด้วยคำส่งของ (ในไทย) ไม่ทำต่อ" : "ระงับไว้: สินค้านี้เพิ่งลงในบัญชีนี้ภายใน 3 วัน (ชื่อเดียวกัน คนละรหัสสินค้า) ทำคลิปสินค้าอื่นแทน" }, true))) continue;
    if (row.shot_clip_ids?.length) await admin.from("flow_clips").update({ status: "DISCARDED", lease_until: null, updated_at: now.toISOString() })
      .eq("owner_id", owner).in("id", row.shot_clip_ids).in("status", ["QUEUED", "GENERATING"]);
    if (!SHOPEE_ONLY_STOP.some(p => row.id.startsWith(p))) await replaceFailedClip(admin, owner, row.id, now, true).catch(() => null);
  }
}

/** More than two posts still waiting on the phone. */
/** 28 Dec 14:54 (Lucky: "อย่าไปยุ่งกับงานหลักที่ทำอยู่"): a replacement for a deleted post is made only between the
 * run's own clips: none of the run's clips is being made (a make-up or replacement aside) and no post waits on the phone. */
async function mainWorkIdle(admin: SupabaseClient, owner: string, planId: string) {
  const [making, waiting] = await Promise.all([
    admin.from("product_link_clips").select("id,extra:script->rotation->shopeeOnly,forDeleted:script->rotation->>forDeleted").eq("owner_id", owner).eq("script->rotation->>plan", planId)
      .in("status", ["PRODUCING", "ASSEMBLING"]).is("script->rotation->>error", null).limit(50),
    admin.from("phone_post_jobs").select("product").eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"]).limit(50)]);
  if (making.error || waiting.error) return false;
  const look = (p: Record<string, unknown> | null) => Boolean(p && (p.checkPost || p.checkVideo || p.deleteVideo || p.deleteTikTok));
  return !((making.data ?? []) as { extra: unknown; forDeleted: string | null }[]).some(c => !c.extra && !c.forDeleted)
    && !((waiting.data ?? []) as { product: Record<string, unknown> | null }[]).some(j => !look(j.product));
}

/**
 * 30 Dec (posting thread: the new phone app, app-d35fd241, counted as a phone with no account on it): a phone that can
 * post is plugged in (connected) and has at least one account to post with.
 */
export async function postingPhoneConnected(admin: SupabaseClient, owner: string) {
  const rows = ((await admin.from("phone_devices").select("accounts").eq("owner_id", owner).eq("connected", true).limit(20)).data ?? []) as { accounts: Record<string, unknown> | null }[];
  return rows.some(r => Object.values(r.accounts ?? {}).some(list => Array.isArray(list) && list.some(a => typeof a === "string" && a.trim())));
}

export async function phoneBusy(admin: SupabaseClient, owner: string) {
  // 25 Dec: posts for a phone that is not plugged in, while another one is, do not hold back new rounds.
  const [waiting, phones, { onUnpluggedPhone }] = await Promise.all([
    admin.from("phone_post_jobs").select("platform,account,product").eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"]).limit(50),
    admin.from("phone_devices").select("accounts,connected").eq("owner_id", owner), import("@/features/phone-usb/contracts")]);
  const devices = (phones.data ?? []) as Parameters<typeof onUnpluggedPhone>[1];
  // 26 Dec: look-only checks of earlier posts (profile, basket) are not posts waiting and never hold a round back.
  // 28 Dec: nor do TikTok deletions (a queued one would hold the next round back while it waits its turn).
  const look = (p: Record<string, unknown> | null) => Boolean(p && (p.checkPost || p.checkVideo || p.deleteVideo || p.deleteTikTok || p.phoneClip /* the app's own */));
  const open = ((waiting.data ?? []) as { platform: string; account: string; product: Record<string, unknown> | null }[])
    .filter(job => !look(job.product) && !onUnpluggedPhone(job, devices));
  // 28 Dec 17:48 (coordinator: round 4, due 17:38, waited on 3 Shopee posts, two of them make-ups; rounds 2 and 3 were
  // 12 and 7 minutes late; Lucky set the rounds an hour apart): the limit kept the queue from growing all day (22 Dec).
  // Now only TikTok posts hold a round back (more than 2), since the phone takes them first; Shopee posts wait at most
  // 30 minutes behind them (postOrder), and more than a round's worth in all (PHONE_OPEN_MAX) still holds the round.
  return open.filter(job => job.platform === "tiktok").length > 2 || open.length > PHONE_OPEN_MAX;
}
/** One round of 3 accounts is 3 TikTok and 3 Shopee posts: more open than that holds the next round back. */
const PHONE_OPEN_MAX = 6;

/** tiktok_accounts.id → product ids its showcase is known to miss / known to have (from the phone's posts and stops). */
async function accountShowcases(admin: SupabaseClient, owner: string, accounts: string[], now: Date) {
  const phone = await import("@/features/phone-usb/service");
  const [missingBy, foundBy] = await Promise.all([phone.tiktokMissing(admin, owner, now), phone.tiktokFound(admin, owner, now)]);
  const rows = (await admin.from("tiktok_accounts").select("id,username,display_name").eq("owner_id", owner).in("id", accounts)).data as Array<{ id: string; username: string | null; display_name: string | null }> | null;
  const missing = new Map<string, Set<string>>(), found = new Map<string, Set<string>>();
  const merge = (by: Map<string, Set<string>>, row: { username: string | null; display_name: string | null }) =>
    new Set([...(by.get(handle(row.username)) ?? []), ...(by.get(handle(row.display_name)) ?? [])]);
  for (const row of rows ?? []) {
    const m = merge(missingBy, row), f = merge(foundBy, row);
    if (m.size) missing.set((row as { id: string }).id, m);
    if (f.size) found.set((row as { id: string }).id, f);
  }
  return { missing, found };
}

/** Passes the clip without review and posts it on its own account (Chrome: TikTok Studio; phone: that TikTok account). */
/** 27 Dec: clips held by hand before they post (Tpartner Maxxie: its script names it "อันดับ 1"). 28 Dec: a19de512 and
 * 2aa5737a are the CAMEL blender again, after its clip da88d112 was held for shape. */
const HOLD_CLIPS = ["a19de512", "2aa5737a", "15a1e3ef", "31151ba0", "a91a929f", "9240458a", "d7e59e48", "87a20709", "49d9994f", "ec475c94", "477b04f0", "399e8e90", "a0a1a847"];
/** 27 Dec: MAONO DM40's clip shows another microphone than its photo. */
export const HOLD_LOOK_CLIPS = ["a19de512", "2aa5737a", "31151ba0", "a91a929f", "9240458a", "d7e59e48", "87a20709", "49d9994f", "ec475c94", "477b04f0", "399e8e90", "a0a1a847"];

async function handOff(admin: SupabaseClient, owner: string, plan: RotationPlan, clip: RotationClip, now: Date, sent: Array<{ at: string; socials: string[] }>, slow: SocialPlan | null) {
  // 29 Dec 23:40 (Lucky: "ลงเฉพาะที่ตรวจแล้ว"): only a clip checked and found right is handed out. With no check it
  // waits (never on time alone); a failed check is a hold with its reason, so its place gets another clip as now.
  const { CHECK_BEFORE_POST, clipCheck } = await import("./rotation-plan");
  const found = clip.rotation.hold ? "passed" : clipCheck(clip.rotation, clip.final_clip_id);
  const checked = found === "none" && !CHECK_BEFORE_POST ? "unchecked" : found;
  if (checked === "failed") {
    const why = clip.rotation.checked?.why;
    clip = { ...clip, rotation: { ...clip.rotation, hold: true, holdWhy: `ตรวจแล้วสินค้าในคลิปไม่ตรงของจริง${why ? ` (${why.slice(0, 80)})` : ""}` } };
  } else if (checked === "none") {
    if (!clip.rotation.readyAt) await markClip(admin, owner, clip.id, { readyAt: now.toISOString() }, true).catch(() => {});
    return;
  }
  // 27 Dec (coordinator, after two wrong clips went out within a minute of being ready): a ready clip waits
  // HAND_OUT_WAIT_MIN minutes, so it can be looked at and held (script->rotation->hold) before it is handed out.
  // A clip checked and passed has been looked at: no wait.
  if (!(CHECK_BEFORE_POST && checked === "passed" && !clip.rotation.hold) && handOutWaiting(plan, clip.rotation, now)) {
    if (!clip.rotation.readyAt) await markClip(admin, owner, clip.id, { readyAt: now.toISOString() }, true).catch(() => {});
    return;
  }
  // 28 Dec (one product picked three times in one tick): a clip whose product already has an earlier live clip in this
  // run is held as a duplicate and replaced (a make-up's duplicate does not use up its tries).
  if (!clip.rotation.hold) {
    const mine = (await admin.from("product_link_clips").select("external_id,created_at").eq("owner_id", owner).eq("id", clip.id).maybeSingle()).data as { external_id: string | null; created_at: string } | null;
    if (mine?.external_id) {
      const twins = (await admin.from("product_link_clips").select("id,created_at,error:script->rotation->>error,handed:script->rotation->>handedAt,only:script->rotation->shopeeOnly").eq("owner_id", owner).eq("script->rotation->>plan", plan.id)
        .eq("external_id", mine.external_id).neq("id", clip.id).not("status", "in", "(FAILED,REJECTED)").limit(10)).data as { id: string; created_at: string; error: string | null; handed: string | null; only: unknown }[] | null;
      // The one that stays: already handed out, else the older, else (made in the same second) the one that also posts on TikTok.
      const { twinKeepRank } = await import("./rotation-plan");
      const me = twinKeepRank({ ...mine, handed: null, only: clip.rotation.shopeeOnly ?? null, id: clip.id });
      const earlier = (twins ?? []).filter(t => !t.error && twinKeepRank(t) < me);
      if (earlier.length) {
        clip = { ...clip, rotation: { ...clip.rotation, hold: true, holdWhy: `${DUPLICATE_HOLD.slice("ระงับไว้: ".length)} (${earlier[0].id.slice(0, 8)})` } };
      }
      // 28 Dec (coordinator: the CAMEL blender could come back): the same product's clip was held earlier in this run.
      const heldTwin = (twins ?? []).find(t => t.error?.startsWith("ระงับไว้") && !t.error.startsWith(DUPLICATE_HOLD));
      if (!earlier.length && heldTwin) {
        clip = { ...clip, rotation: { ...clip.rotation, hold: true, holdWhy: `สินค้านี้มีคลิปที่ถูกระงับไปแล้วในรอบนี้ (${heldTwin.id.slice(0, 8)}) ทำสินค้าอื่นแทน` } };
      }
    }
  }
  // 28 Dec (Lucky's answer on intimate products, QUEENBERRY 6690edb9): a clip of one already made is held at hand-out and
  // its place gets another product.
  if (!clip.rotation.hold && intimateProduct(clip.title)) clip = { ...clip, rotation: { ...clip.rotation, hold: true, holdWhy: "สินค้าเกี่ยวกับจุดซ่อนเร้น ไม่ลงอัตโนมัติ" } };
  // 27 Dec (a suitcase's script said "อันดับ 1" as the product's name): such a clip is never posted; the account gets a
  // new clip in its place.
  {
    const made = (await admin.from("product_link_clips").select("final_clip_id,name:script->>shortName").eq("owner_id", owner).eq("id", clip.id).maybeSingle()).data as
      { final_clip_id: string | null; name: string | null } | null;
    const { salesClaimName } = await import("@/features/product-links/script");
    const byData = !!clip.rotation.hold && !!clip.rotation.holdWhy;
    if (byData || HOLD_CLIPS.some(p => clip.id.startsWith(p) || made?.final_clip_id?.startsWith(p)) || salesClaimName(made?.name ?? "")) {
      const looks = HOLD_LOOK_CLIPS.some(p => clip.id.startsWith(p) || made?.final_clip_id?.startsWith(p));
      const error = byData ? `ระงับไว้: ${clip.rotation.holdWhy}`.slice(0, 200) : looks ? "ระงับไว้: สินค้าในคลิปรูปทรงไม่ตรงรูปสินค้า ทำคลิปใหม่แทน" : "ระงับไว้: สคริปต์เรียกสินค้าด้วยคำขาย (เช่น อันดับ 1) ไม่ใช่ชื่อสินค้า ทำคลิปใหม่แทน";
      if (!(await markClip(admin, owner, clip.id, { handedAt: now.toISOString(), socials: [], error }, true))) return;
      // 28 Dec (Caseharden 594b43d8 held with holdReplace false): no new product, but a finished spare of the account goes.
      if (byData && clip.rotation.holdReplace === false) {
        if (!clip.rotation.shopeeOnly) await useSpareClip(admin, owner, clip.tiktok_account_id).catch(() => false);
        return;
      }
      // 28 Dec (5f7db70b, held while still being made, got no replacement): a clip with no finished video is replaced by its id.
      if (!clip.rotation.shopeeOnly) await (made?.final_clip_id ? replaceFailedClip(admin, owner, made.final_clip_id, now) : replaceFailedClip(admin, owner, clip.id, now, true)).catch(() => null);
      // 27 Dec (Merach's Shopee-only clip showed another shape): a held make-up gets one more make-up, never a third.
      if (clip.rotation.shopeeOnly) {
        const job = (await admin.from("phone_post_jobs").select("clip_id").eq("owner_id", owner).eq("id", clip.rotation.shopeeOnly.forJob).maybeSingle()).data as { clip_id: string } | null;
        if (job) await makeShopeeMakeup(admin, owner, { jobId: clip.rotation.shopeeOnly.forJob, clipId: job.clip_id, account: clip.rotation.shopeeOnly.account }, now).catch(() => null);
      }
      return;
    }
  }
  // 28 Dec: after the hold check, so a held make-up is replaced even when Shopee has not found its item yet.
  // 27 Dec: a Shopee-only make-up is posted only once Shopee Affiliate has found its product (the regular lookup takes
  // made clips first); Shopee not having it ends the make-up, unposted, so it is never one more skipped post.
  if (clip.rotation.shopeeOnly) {
    const row = (await admin.from("product_link_clips").select("shopee:script->shopee,tried:script->shopeeTry").eq("owner_id", owner).eq("id", clip.id).maybeSingle()).data as
      { shopee: { link?: string; title?: string; itemId?: string } | null; tried: { at?: string; error?: string; uiTries?: number; lookups?: number } | null } | null;
    if (row?.shopee?.link && row.shopee.title && clip.title && (await import("@/features/product-links/shopee-match")).brandClashWhy(clip.title, row.shopee.title)) {
      await markClip(admin, owner, clip.id, { handedAt: now.toISOString(), socials: [], error: WRONG_MATCH_HOLD }, true).catch(() => false);
      const job = (await admin.from("phone_post_jobs").select("clip_id").eq("owner_id", owner).eq("id", clip.rotation.shopeeOnly.forJob).maybeSingle()).data as { clip_id: string } | null;
      if (job) await makeShopeeMakeup(admin, owner, { jobId: clip.rotation.shopeeOnly.forJob, clipId: job.clip_id, account: clip.rotation.shopeeOnly.account }, now).catch(() => null);
      return;
    }
    if (!row?.shopee?.link) {
      // 28 Dec 08:09 (coordinator: HAN RIVER 3de97ff4 waited an hour for a match): two lookups without one, or 60 minutes
      // since the clip was ready, end it unposted too; its place is retried with a product confirmed on Shopee.
      const readySince = clip.rotation.readyAt ?? row?.tried?.at;
      // 28 Dec 09:21 (PLAYBOY 8553a4f3 was closed after one miss): a page error ends it only once its retries are used.
      // 28 Dec 09:39: a name with a brand and a model number gets its short search ("PLAYBOY 3535") before it is closed.
      const shortLeft = !(row?.tried as { short?: boolean } | null)?.short && !!(await import("@/features/product-links/shopee-match")).shortShopeeQuery(clip.title ?? "");
      const gaveUp = (!!row?.tried?.error?.startsWith("UI:") && !uiRetry(row.tried)) || ((row?.tried?.lookups ?? 0) >= 2 && !shortLeft)
        || (!!readySince && now.getTime() - Date.parse(readySince) > 60 * 60_000);
      if (gaveUp) await markClip(admin, owner, clip.id, { handedAt: now.toISOString(), socials: [], error: "Shopee Affiliate ไม่มีสินค้านี้ คลิปชดเชยไม่ได้โพสต์" }, true).catch(() => {});
      return;
    }
  }
  const { handOutTargets } = await import("./rotation-plan");
  const socials = handOutTargets(plan, slow, clip.rotation, sent, now);
  if (!(await markClip(admin, owner, clip.id, { handedAt: now.toISOString(), socials }, true))) return; // another tick has it
  if (socials.length) sent.push({ at: now.toISOString(), socials });
  try {
    if (clip.status === "REVIEW") await reviewProductClip(admin, owner, clip.id, { approved: true, targets: [] }, now);
    if (plan.device === "PHONE") {
      const phone = await import("@/features/phone-usb/service");
      const [account, devices] = await Promise.all([
        admin.from("tiktok_accounts").select("username,display_name").eq("owner_id", owner).eq("id", clip.tiktok_account_id).maybeSingle(),
        phone.listPhones(admin, owner)]);
      const names = [handle((account.data as { username: string | null } | null)?.username), handle((account.data as { display_name: string | null } | null)?.display_name)].filter(Boolean);
      const target = clip.rotation.shopeeOnly ? null : phone.phoneTargets(devices).find(t => t.platform === "tiktok" && names.includes(handle(t.account)));
      if (!target && !clip.rotation.shopeeOnly) throw new Error(`ในมือถือยังไม่มีบัญชี TikTok @${names[0] ?? "?"}`);
      const final = (await admin.from("product_link_clips").select("final_clip_id,title,script").eq("owner_id", owner).eq("id", clip.id).maybeSingle()).data as
        { final_clip_id: string | null; title: string; script: Record<string, unknown> & { caption?: string; facts?: string[]; family?: string } } | null;
      if (!final?.final_clip_id) throw new Error("ไม่พบไฟล์คลิป");
      // 27 Dec (a bedding set captioned as a pet product, a bike as a blender): a caption that sells another kind of
      // product than the clip's name is written again from the name before it is posted (the guard still holds a clash).
      // 27 Dec (round 5's clips were written before the caption fix): a run's clip is always posted with the caption the
      // current rules write from its name (the run's clips are never edited by hand).
      let caption = final.script.caption ?? "";
      const { captionKindClash } = await import("@/features/phone-usb/caption-check");
      {
        const { productCaption } = await import("@/features/product-links/script");
        const again = productCaption({ title: final.title, facts: final.script.facts ?? [], family: (final.script.family ?? "GENERAL") as Parameters<typeof productCaption>[0]["family"], platform: "TIKTOK" });
        if (again.caption !== caption && !captionKindClash(final.title, again.caption)) {
          caption = again.caption;
          await admin.from("product_link_clips").update({ script: { ...final.script, caption, hashtags: again.hashtags } }).eq("owner_id", owner).eq("id", clip.id);
        }
      }
      // 25 Dec: a clip was handed off twice five minutes apart (its "handed" mark had been overwritten) and queued again for
      // the same account. A place that already has a post of this clip is never queued a second time here.
      const before = await admin.from("phone_post_jobs").select("platform,account").eq("owner_id", owner).eq("clip_id", final.final_clip_id).neq("status", "CANCELLED").limit(50);
      if (before.error) throw new Error("phone_jobs_unavailable");
      const has = new Set(((before.data ?? []) as { platform: string; account: string }[]).map(j => `${j.platform}:${j.account}`));
      // 28 Dec 15:52 (TIME PHORIA Lunara Frost, posted on Shopee at 14:16 from another listing): a Shopee post of a product
      // that account already has up (the same item or the same line, in REST_DAYS, not deleted) is skipped; its place
      // gets another product by the Shopee-only make-up. The TikTok post goes on.
      const twins = new Map<string, string>();
      for (const value of socials.filter(v => v.startsWith("shopee:") && !has.has(v))) {
        const twin = await shopeeTwin(admin, owner, value.slice("shopee:".length), final.title, (final.script.shopee as { itemId?: string } | undefined)?.itemId ?? null, now).catch(() => null);
        if (twin) twins.set(value, twin);
      }
      for (const value of [...(target ? [target.value] : []), ...socials].filter(v => !has.has(v) && !twins.has(v))) await phone.queuePhoneJob(admin, owner, { clipId: final.final_clip_id, target: value, caption });
      for (const [value, twin] of twins) await skipShopeeTwin(admin, owner, clip, final.final_clip_id, value.slice("shopee:".length), caption, twin, now).catch(e => console.error("[rotation] shopee twin", e));
    } else {
      await postProductClipToTikTok(admin, owner, clip.id, socials.filter((s): s is SocialPlatform => (SOCIAL_PLATFORMS as string[]).includes(s)), now);
    }
  } catch (error) {
    await markClip(admin, owner, clip.id, { error: (error instanceof Error ? error.message : "ERROR").slice(0, 200) }, false).catch(() => {});
  }
}

/** The id of a Shopee post on that account in the last REST_DAYS of the same item or product line, not deleted; else null. */
export async function shopeeTwin(admin: SupabaseClient, owner: string, account: string, title: string, itemId: string | null, now: Date) {
  const { REST_DAYS, restKey } = await import("./auto");
  const rows = (await admin.from("phone_post_jobs").select("id,status,product").eq("owner_id", owner).eq("platform", "shopee").eq("account", account)
    .in("status", ["POSTED", "QUEUED", "RUNNING"]).gte("created_at", new Date(now.getTime() - REST_DAYS * 86_400_000).toISOString()).limit(300)).data as
    { id: string; status: string; product: { title?: string; shopeeTitle?: string; shopeeItemId?: string; deleted?: boolean; checkOf?: string } | null }[] | null;
  if (!rows) throw new Error("phone_jobs_unavailable");
  const key = restKey(title);
  const twin = rows.find(r => !r.product?.deleted && !r.product?.checkOf && (
    (!!itemId && r.product?.shopeeItemId === itemId) || (!!key && restKey(r.product?.title) === key)
    || sameLine(title, r.product?.title) || sameLine(title, r.product?.shopeeTitle)));
  return twin?.id ?? null;
}

/** The skipped Shopee post is kept as a place (CANCELLED, with why) and filled by a make-up; a make-up that is itself
 * a twin is ended (not a used try) and its own place made up again. */
async function skipShopeeTwin(admin: SupabaseClient, owner: string, clip: RotationClip, clipId: string, account: string, caption: string, twin: string, now: Date) {
  const why = `ข้าม Shopee: สินค้าเดียวกันลง Shopee บัญชีนี้แล้วใน 3 วัน (งาน ${twin.slice(0, 8)})`;
  if (clip.rotation.shopeeOnly) {
    await markClip(admin, owner, clip.id, { error: `${DUPLICATE_HOLD} · ${why}` }, false).catch(() => {});
    const job = (await admin.from("phone_post_jobs").select("clip_id").eq("owner_id", owner).eq("id", clip.rotation.shopeeOnly.forJob).maybeSingle()).data as { clip_id: string } | null;
    if (job) await makeShopeeMakeup(admin, owner, { jobId: clip.rotation.shopeeOnly.forJob, clipId: job.clip_id, account: clip.rotation.shopeeOnly.account }, now).catch(() => null);
    return;
  }
  const at = now.toISOString();
  const place = (await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: clipId, platform: "shopee", account, caption, live: true, status: "CANCELLED",
    note: why, finished_at: at, updated_at: at, product: { title: clip.title ?? undefined, twinOf: twin } }).select("id").maybeSingle()).data as { id: string } | null;
  if (!place) return;
  const made = await makeShopeeMakeup(admin, owner, { jobId: place.id, clipId, account }, now).catch(() => null);
  await admin.from("phone_post_jobs").update({ note: `${why} · ${made ? `ทำคลิปใหม่ลง Shopee แทน: ${made}` : `รอเติมที่ว่าง (${lastMakeupWhy() || "ไม่ทราบสาเหตุ"})`}`.slice(0, 299) }).eq("owner_id", owner).eq("id", place.id);
}

async function recentSocials(admin: SupabaseClient, owner: string, now: Date) {
  const rows = (await admin.from("product_link_clips").select("rotation:script->rotation").eq("owner_id", owner)
    .gte("script->rotation->>handedAt", new Date(now.getTime() - 26 * 3_600_000).toISOString()).not("script->rotation->socials", "is", null).limit(500)).data ?? [];
  return (rows as unknown as Array<{ rotation: RotationMark | null }>).flatMap(r => r.rotation?.handedAt && r.rotation.socials?.length ? [{ at: r.rotation.handedAt, socials: r.rotation.socials }] : []);
}

async function lastShowcaseRead(admin: SupabaseClient, owner: string) {
  const row = (await admin.from("tiktok_shop_products").select("showcase_seen_at").eq("owner_id", owner).eq("in_showcase", true)
    .order("showcase_seen_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle()).data as { showcase_seen_at: string | null } | null;
  return row?.showcase_seen_at ?? null;
}

/** Asked by the extension's regular check: should this Chrome read the TikTok showcase now (before the next round)? Once per ask. */
export async function rotationWantsShowcase(admin: SupabaseClient, owner: string, now = new Date()) {
  const plan = await readRotation(admin, owner).catch(() => null);
  if (!planRunning(plan) || plan.pullRound !== plan.roundsStarted || !plan.pullAskedAt || plan.pullSentAt) return false;
  if (now.getTime() - Date.parse(plan.pullAskedAt) > PULL_WAIT_MS) return false;
  await savePlan(admin, owner, { ...plan, pullSentAt: now.toISOString() });
  return true;
}

/** For the page: the plan and every clip it made (newest round first). */
export async function socialPlanView(admin: SupabaseClient, owner: string, now = new Date()) {
  const plan = await readSocialPlan(admin, owner).catch(() => null);
  if (!plan) return null;
  return { plan, sent: socialPlanRunning(plan) ? await recentSocials(admin, owner, now).catch(() => []) : [] };
}

export async function rotationView(admin: SupabaseClient, owner: string) {
  const plan = await readRotation(admin, owner).catch(() => null);
  if (!plan) return null;
  const rows = (await admin.from("product_link_clips").select("id,status,tiktok_account_id,title,published_at,error,posts,rotation:script->rotation")
    .eq("owner_id", owner).eq("script->rotation->>plan", plan.id).order("created_at", { ascending: false }).limit(100)).data ?? [];
  return { plan, clips: rows as unknown as RotationClip[] };
}
