/**
 * 20 Dec (Lucky: "โพสต์ออโต้วนหลายบัญชี TikTok"): one auto-post run over several TikTok accounts.
 * Every round makes one clip per chosen account, each of a different product, and posts them in the accounts' order
 * (account 1, then 2, then 3) with no review. The next round starts `gapHours` later with the next products, until
 * `rounds` rounds are done. Facebook / Instagram / YouTube / Shopee keep one account each.
 *
 * Pure rules only (tested in rotation-plan.test.ts); rotation.ts reads and writes Supabase.
 */
/** 20 Dec 20:33 (Lucky: "ให้ตั้งค่าได้เลยว่าต้องการเท่าไร ใช้บัญชีไหนบ้างไม่จำกัด เดี๋ยวตั้งเอง"): the owner sets the
 * numbers; these are only sanity bounds (a typo such as 10000 rounds, or a gap under 15 minutes). */
export const ROTATION_MAX_ACCOUNTS = 100;
export const ROTATION_MAX_ROUNDS = 999;
export const ROTATION_MIN_GAP_HOURS = 0.25;
export const ROTATION_MAX_GAP_HOURS = 168;

export interface RotationPlan {
  id: string;
  /** 27 Dec (two wrong clips were handed out within a minute of being ready): minutes a ready clip waits before it is
   * handed out, so it can be looked at first; 0 turns the wait off. Unset = HAND_OUT_WAIT_MIN. */
  handOutWaitMin?: number;
  /** TikTok accounts (tiktok_accounts.id) in posting order. */
  accounts: string[];
  rounds: number;
  gapHours: number;
  lengthSeconds: number;
  shotSeconds: number;
  device: "PC" | "PHONE";
  /** Computer: FACEBOOK / INSTAGRAM / YOUTUBE posted with the clip. Phone: "facebook:name"-style phone targets. */
  socials: string[];
  /** false (default): only the first account's clip of each round also goes to the socials (one post an hour there). */
  socialsEveryClip: boolean;
  /**
   * 21 Dec (Lucky: "youtube จำกัดที่ 10 คลิปต่อวัน ... ลงชั่วโมงละ 1 คลิปพอ ที่เหลือปล่อยผ่าน"): per platform (FACEBOOK,
   * INSTAGRAM, YOUTUBE, SHOPEE), at most this many clips a day (Bangkok day), from all accounts together, and never two
   * within an hour; the other clips go to TikTok only. 0 = never. Plans made before this use socialsEveryClip instead.
   */
  socialCaps?: Record<string, number>;
  startedAt: string;
  roundsStarted: number;
  nextRoundAt: string;
  stoppedAt?: string;
  finishedAt?: string;
  /** 20 Dec 20:48 (Lucky: "ค้นหาใหม่ก่อนเริ่มแต่ละรอบ"): the round whose showcase read was asked for, when, and when Chrome got it. */
  pullRound?: number; pullAskedAt?: string; pullSentAt?: string;
  /** Why the last round could not make every clip (shown on the page). */
  note?: string;
}

/** Default minutes a ready clip waits before hand-out (see RotationPlan.handOutWaitMin). */
export const HAND_OUT_WAIT_MIN = 15;
/** 30 Dec, this day only (until midnight Bangkok): 45 minutes, so every clip can be looked at before its first post. Here and
 * not written into the running plan's file, which the ticks save too: one of the two changes could be lost. */
const LOOK_DAY_ENDS = Date.parse("2026-12-30T17:00:00Z"), LOOK_DAY_WAIT_MIN = 45;
export const defaultHandOutWait = (now: Date) => now.getTime() < LOOK_DAY_ENDS ? LOOK_DAY_WAIT_MIN : HAND_OUT_WAIT_MIN;

/** Whether a ready clip is still inside its look-first wait (or held by hand). */
export function handOutWaiting(plan: Pick<RotationPlan, "handOutWaitMin">, mark: Pick<RotationMark, "readyAt" | "hold" | "holdWhy">, now: Date) {
  if (mark.hold && !mark.holdWhy) return true;
  // 28 Dec (three clips held before they were ready never got a replacement): a hold with its reason is dealt with at once.
  if (mark.hold && mark.holdWhy) return false;
  const wait = Math.max(0, plan.handOutWaitMin ?? defaultHandOutWait(now)) * 60_000;
  return wait > 0 && (!mark.readyAt || now.getTime() - Date.parse(mark.readyAt) < wait);
}

/** The rotation mark kept in the clip's script. */
export interface RotationMark { plan: string; round: number; slot: number; handedAt?: string; error?: string;
  /** 24 Dec: how many clips before this one failed for the same account and place (see replaceFailedClip). */
  replaces?: number;
  /** 27 Dec (BAGSMART got no Shopee post): the clip it replaces never posted to Shopee, so the replacement goes there too. */
  shopeeToo?: boolean;
  /** 29 Dec 19:50: a Shopee-only clip of one of Shopee's own best sellers (shopee-best.ts). */
  bestSeller?: boolean;
  /** 30 Dec: made by the Shopee run of this Bangkok day (YYYY-MM-DD), with the split on. */
  shopeeRun?: string;
  /** When the clip was first seen ready (the hand-out wait counts from here). */
  readyAt?: string;
  /** 27 Dec: set by hand (script->rotation->hold = true) to keep a ready clip from being handed out, without a deploy. */
  hold?: boolean;
  /** 27 Dec: with holdWhy, a hold set in the data (no deploy) skips the clip at hand-out with this reason ("ระงับไว้: …")
   * and, unless holdReplace is false, makes the account a new clip, as the hold lists in the code do. */
  holdWhy?: string; holdReplace?: boolean;
  /** 25 Dec: made after the last round to bring this account up to the same number of posts (see shortAccounts). */
  topup?: boolean;
  /** The places besides TikTok this clip was sent to (for the daily caps). */
  socials?: string[];
  /** 27 Dec (Lucky: "ถ้าไม่ตรงหาชิ้นใหม่ลงเลย"): made only for Shopee, in place of a Shopee post that was skipped (the phone job's
   * id and the Shopee account); it never goes to TikTok and never gets a make-up of its own. */
  shopeeOnly?: { forJob: string; account: string };
  /** 28 Dec 12:19: made for this TikTok post (its phone job id), which the phone deleted after the top-ups stopped. */
  forDeleted?: string;
  /** 29 Dec 23:40 (Lucky: "ลงเฉพาะที่ตรวจแล้ว"): the check of the finished clip against the real product. Counts only
   * for the clip file it names (clipId = final_clip_id), so a remade clip never inherits an old pass. */
  checked?: ClipCheck }

/** 29 Dec 23:40: a person's (or the checking session's) verdict on one finished clip file. */
export interface ClipCheck { clipId: string; ok: boolean; at: string; by: string; why?: string }

/** 29 Dec 23:40 (Lucky chose "ลงเฉพาะที่ตรวจแล้ว"): when on, a rotation clip (TikTok, Shopee, replacements and make-ups)
 * is handed out only once it was checked and found right; with no check it waits, never going out on time alone.
 * 29 Dec 23:46 (Lucky: the system has to check by itself; coordinator: not on before a checker passes clips well
 * enough, or nothing would post): off for now. A failed check (ok: false) holds the clip either way. */
export const CHECK_BEFORE_POST = false;
/** The check that counts for this clip file: passed, failed, or none yet. */
export function clipCheck(mark: Pick<RotationMark, "checked"> | null | undefined, finalClipId: string | null | undefined): "passed" | "failed" | "none" {
  const c = mark?.checked;
  if (!c || !finalClipId || c.clipId !== finalClipId) return "none";
  return c.ok === true ? "passed" : "failed";
}
/** Whether a finished clip may be posted under the check rule. */
export const clipMayPost = (mark: Pick<RotationMark, "checked"> | null | undefined, finalClipId: string | null | undefined) =>
  !CHECK_BEFORE_POST || clipCheck(mark, finalClipId) === "passed";

export interface RotationClip { id: string; final_clip_id?: string | null; status: string; tiktok_account_id: string; title: string; rotation: RotationMark; published_at: string | null; error: string | null;
  posts?: Array<{ platform: string; status: string; error?: string | null }> }

export function validPlanInput(input: { accounts: string[]; rounds: number; gapHours: number }) {
  const accounts = [...new Set(input.accounts)];
  if (!accounts.length || accounts.length > ROTATION_MAX_ACCOUNTS) return "ACCOUNTS";
  if (!Number.isInteger(input.rounds) || input.rounds < 1 || input.rounds > ROTATION_MAX_ROUNDS) return "ROUNDS";
  if (!(input.gapHours >= ROTATION_MIN_GAP_HOURS && input.gapHours <= ROTATION_MAX_GAP_HOURS)) return "GAP";
  return null;
}

/** Still running: not stopped and not finished (its last clips may still be posting after the last round started). */
export const planRunning = (plan: RotationPlan | null): plan is RotationPlan => !!plan && !plan.stoppedAt && !plan.finishedAt;

/** All rounds started and every clip of the plan is done with (posted, handed to the poster, or failed). */
export function planFinished(plan: RotationPlan, clips: RotationClip[]) {
  return plan.roundsStarted >= plan.rounds && clips.filter(c => c.rotation.plan === plan.id).every(c => settled(c));
}

const DEAD = new Set(["FAILED", "REJECTED"]);
/** A clip that needs nothing more from the rotation. */
export const settled = (c: RotationClip) => !!c.rotation.handedAt || !!c.rotation.error || DEAD.has(c.status) || ["PUBLISHED", "PUBLISHING"].includes(c.status);

export function roundDue(plan: RotationPlan, now: Date) {
  return !plan.stoppedAt && plan.roundsStarted < plan.rounds && Date.parse(plan.nextRoundAt) <= now.getTime();
}

/**
 * When the round after this one starts: `gapHours` after this round's planned time, or after now when the computer was
 * off long enough that the planned time is already gone (never two rounds back to back).
 */
export function nextRoundTime(plan: RotationPlan, now: Date) {
  const gap = plan.gapHours * 3_600_000, planned = Date.parse(plan.nextRoundAt) + gap;
  return new Date(Math.max(planned, now.getTime() + gap * 0.5)).toISOString();
}

/**
 * The clips to post now, in order. A clip goes only once every clip before it (earlier round, or earlier account in the
 * same round) has gone or is dead, so account 1 always posts before account 2 and 3. A clip still being made holds
 * the ones after it.
 */
export function clipsToPost(plan: RotationPlan, clips: RotationClip[]) {
  const ordered = clips.filter(c => c.rotation.plan === plan.id).sort((a, b) => a.rotation.round - b.rotation.round || a.rotation.slot - b.rotation.slot);
  const out: RotationClip[] = [];
  for (const clip of ordered) {
    if (settled(clip)) continue;
    if (clip.status === "REVIEW" || clip.status === "APPROVED") { out.push(clip); continue; }
    // 28 Dec: a clip held with a reason while still being made is dealt with now (skipped, replaced; its making stops).
    if (clip.rotation.hold && clip.rotation.holdWhy) { out.push(clip); continue; }
    // 25 Dec: a clip that makes up for a failed one does not hold the later rounds; it goes when it is ready.
    if (clip.rotation.replaces || clip.rotation.shopeeOnly) continue;
    break; // still making (PRODUCING / ASSEMBLING): wait for it
  }
  return out;
}

/** At most this many make-up clips per account, and only this long after the last round, so a phone that refuses everything cannot loop. */
export const MAX_TOPUPS = 3;
export const TOPUP_WINDOW_MS = 6 * 3_600_000;
const JUST_NOW_MS = 10 * 60_000;
export interface TopupClip { id: string; status: string; tiktok_account_id: string; final_clip_id: string | null; rotation: RotationMark }
export interface TopupJob {
  clip_id: string; status: string; updated_at: string; deleted?: string | null; id?: string;
  /** product.checkOf / checkPost / checkVideo / deleteVideo / deleteTikTok, when the row is a look or a deletion. */
  checkOf?: string | null; checkPost?: string | null; checkVideo?: string | null; deleteVideo?: string | null; deleteTikTok?: string | null;
}
/** 28 Dec (f7a2500a: two DRY_RUN_OK looks of a deleted post counted as a post): a look or a deletion is never a post. */
export const isLookJob = (job: Partial<TopupJob>) => !!(job.checkOf || job.checkPost || job.checkVideo || job.deleteVideo || job.deleteTikTok);
/** The columns a TopupJob is read with. */
export const TOPUP_JOB_COLUMNS = "id,clip_id,status,updated_at,deleted:product->>deleted,checkOf:product->>checkOf,checkPost:product->>checkPost,checkVideo:product->>checkVideo,deleteVideo:product->>deleteVideo,deleteTikTok:product->>deleteTikTok";

/**
 * 25 Dec (Lucky: "จำไว้ว่าบัญชีต้องลงสินค้าเท่ากัน"): phone runs only. Once every round has started, each account must reach
 * `rounds` TikTok posts. An account whose clip failed (while making or posting) is short and gets new products.
 * `waiting` = something is still being made or posted. A clip or a failure of the last minutes counts as waiting: its
 * phone job, or the retry of it, may be about to be saved.
 */
export function shortAccounts(plan: RotationPlan, clips: TopupClip[], jobs: TopupJob[], now: Date) {
  const recent = (at?: string) => !!at && now.getTime() - Date.parse(at) < JUST_NOW_MS;
  let waiting = false;
  const short: { accountId: string; slot: number; missing: number; topups: number }[] = [];
  for (const [slot, accountId] of plan.accounts.entries()) {
    const mine = clips.filter(c => c.rotation.plan === plan.id && c.tiktok_account_id === accountId && !c.rotation.shopeeOnly); // Shopee-only clips post no TikTok
    let count = 0;
    for (const clip of mine) {
      const own = jobs.filter(job => job.clip_id === clip.final_clip_id && !isLookJob(job));
      // A post deleted by a deletion row whose original is not in `own` still shows as deleted on its looks.
      const gone = jobs.some(job => job.clip_id === clip.final_clip_id && job.deleted === "true");
      // 27 Dec: a post the phone deleted (wrong) no longer counts; the account gets another clip.
      if (own.some(job => (job.status === "POSTED" || job.status === "DRY_RUN_OK") && job.deleted !== "true")) { count++; continue; }
      const open = own.some(job => job.status === "QUEUED" || job.status === "RUNNING" || (job.status === "FAILED" && recent(job.updated_at)))
        || (!own.length && recent(clip.rotation.handedAt) && !clip.rotation.error)
        || (!clip.rotation.handedAt && !clip.rotation.error && !DEAD.has(clip.status) && !["PUBLISHED", "CANCELLED"].includes(clip.status));
      // Marked posted by the owner by hand.
      // 28 Dec (rosierachel._'s table f7a2500a): a clip marked published whose TikTok post was deleted does not count either.
      if (open) { count++; waiting = true; } else if (clip.status === "PUBLISHED" && !gone) count++;
    }
    if (count < plan.rounds) short.push({ accountId, slot, missing: plan.rounds - count, topups: mine.filter(c => c.rotation.topup).length });
  }
  return { waiting, short };
}

/** "facebook:my page" (phone target) or "FACEBOOK" (computer) → "FACEBOOK". */
export const socialPlatform = (social: string) => social.split(":")[0].toUpperCase();
export const SOCIAL_GAP_MS = 55 * 60_000;
export const bangkokDay = (at: Date | string) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

/**
 * Where this clip goes besides TikTok. With daily caps: a platform gets it only when it is under its cap for today and
 * had nothing from the auto-post in the last hour (all accounts together). `sent` = what earlier clips were sent to.
 */
export function socialsFor(plan: RotationPlan, mark: RotationMark, sent: Array<{ at: string; socials: string[] }> = [], now = new Date()) {
  // A replacement only makes up the TikTok post; the other platforms already had this place, unless Shopee did not.
  if (mark.replaces) return mark.shopeeToo ? plan.socials.filter(social => socialPlatform(social) === "SHOPEE") : [];
  // 25 Dec (Lucky): Facebook / Instagram / YouTube left the main auto-post; they follow their own plan (slowSocialsFor).
  const mine = plan.socials.filter(social => !isSlowSocial(social));
  if (!plan.socialCaps) return plan.socialsEveryClip || mark.slot === 0 ? mine : [];
  const today = bangkokDay(now);
  return mine.filter(social => {
    const platform = socialPlatform(social), cap = plan.socialCaps![platform] ?? 0;
    const before = sent.filter(s => s.socials.some(x => socialPlatform(x) === platform));
    if (before.filter(s => bangkokDay(s.at) === today).length >= cap) return false;
    // 25 Dec (Lucky: "shopee ได้วันละ 70 คลิป"): Shopee goes with every clip up to its cap, with no hourly gap.
    return platform === "SHOPEE" || !before.some(s => now.getTime() - Date.parse(s.at) < SOCIAL_GAP_MS);
  });
}

/**
 * 25 Dec (Lucky: "fb ig reel tube ให้แยกการทำงานออกมาให้กดลงแยก ... วันละ 5-10 พอ ... ตั้งเวลา 3 ชั่วโมง 1 คลิป"): the main
 * auto-post is TikTok + Shopee only. Facebook / Instagram / YouTube have their own start button: every `gapHours` one
 * clip of the auto-post also goes to each ticked place, at most `dailyCap` a day per place (per account), and the phone
 * posts them only after the TikTok and Shopee posts waiting (see phoneJobOrder). One small file per owner, like the plan.
 */
export interface SocialPlan {
  id: string;
  device: "PC" | "PHONE";
  /** Computer: FACEBOOK / INSTAGRAM / YOUTUBE. Phone: "facebook:page"-style targets. */
  targets: string[];
  gapHours: number;
  dailyCap: number;
  startedAt: string;
  stoppedAt?: string;
}
export const SOCIAL_PLAN_MIN_GAP_HOURS = 1;
export const SOCIAL_PLAN_MAX_GAP_HOURS = 24;
export const SOCIAL_PLAN_MAX_CAP = 24;
/** The checks run every 5 minutes while posting: a slot due a few minutes early still counts as due. */
const SLOT_SLACK_MS = 10 * 60_000;
export const SLOW_PLATFORMS = ["FACEBOOK", "INSTAGRAM", "YOUTUBE"];
export function isSlowSocial(social: string) { return SLOW_PLATFORMS.includes(socialPlatform(social)); }

export const socialPlanRunning = (plan: SocialPlan | null): plan is SocialPlan => !!plan && !plan.stoppedAt;

/** Which of the separate plan's places this clip also goes to now: each place once every `gapHours`, under its daily cap. */
export function slowSocialsFor(plan: SocialPlan | null, device: "PC" | "PHONE", mark: RotationMark, sent: Array<{ at: string; socials: string[] }> = [], now = new Date()) {
  if (!socialPlanRunning(plan) || plan.device !== device || mark.replaces) return [];
  const today = bangkokDay(now), gap = plan.gapHours * 3_600_000 - SLOT_SLACK_MS;
  return plan.targets.filter(target => {
    const mine = sent.filter(s => s.socials.includes(target));
    if (mine.filter(s => bangkokDay(s.at) === today).length >= plan.dailyCap) return false;
    return !mine.some(s => now.getTime() - Date.parse(s.at) < gap);
  });
}

/**
 * 30 Dec (Lucky: "tiktok แยก shopee และ shopee ส่งต่อไปแพลตฟอร์มอื่นๆ"): TikTok and Shopee get separate clips. With the split
 * on, a TikTok clip goes to TikTok only; a Shopee clip goes to its Shopee account and then to Facebook / Instagram /
 * YouTube (their own plan's places and caps), with the Shopee link in the caption (phone-usb fills it). Off until the
 * Shopee run that makes those clips is in.
 */
export const PLATFORM_SPLIT = false;
/** Where a clip goes when it is handed out (besides its TikTok account, which a Shopee-only clip does not have). */
export function handOutTargets(plan: RotationPlan, slow: SocialPlan | null, mark: RotationMark, sent: Array<{ at: string; socials: string[] }>, now: Date, split = PLATFORM_SPLIT) {
  const slowOnes = slowSocialsFor(slow, plan.device, mark, sent, now);
  if (mark.shopeeOnly) return [`shopee:${mark.shopeeOnly.account}`, ...(split ? slowOnes : [])];
  if (split) return [];
  const main = socialsFor(plan, mark, sent, now);
  return [...main, ...slowOnes.filter(s => !main.includes(s))];
}

/** When each place of the separate plan gets its next clip (the first auto-post clip handed after this time). */
export function slowSocialNext(plan: SocialPlan, sent: Array<{ at: string; socials: string[] }>, now = new Date()) {
  const today = bangkokDay(now);
  return plan.targets.map(target => {
    const mine = sent.filter(s => s.socials.includes(target)).map(s => Date.parse(s.at)).sort((a, b) => b - a);
    const todayCount = mine.filter(at => bangkokDay(new Date(at)) === today).length;
    const full = todayCount >= plan.dailyCap;
    const next = mine.length ? Math.max(now.getTime(), mine[0] + plan.gapHours * 3_600_000 - SLOT_SLACK_MS) : now.getTime();
    return { target, today: todayCount, full, next: new Date(next).toISOString() };
  });
}

/**
 * 25 Dec: the phone posts one job at a time. TikTok and Shopee go first; Facebook / Instagram / YouTube wait until no
 * TikTok or Shopee post is waiting. Keeps the queue's order within each group.
 */
/** A main plan started before 25 Dec that still sends Facebook / Instagram / YouTube: the separate plan it becomes. */
export function socialPlanFromMain(plan: RotationPlan): Pick<SocialPlan, "device" | "targets" | "gapHours" | "dailyCap"> | null {
  const targets = plan.socials.filter(isSlowSocial).filter(t => !plan.socialCaps || (plan.socialCaps[socialPlatform(t)] ?? 0) > 0);
  if (!targets.length) return null;
  const caps = targets.map(t => plan.socialCaps?.[socialPlatform(t)] ?? 8);
  return { device: plan.device, targets, gapHours: 3, dailyCap: Math.max(1, Math.min(8, ...caps)) };
}

/** 28 Dec 16:20 (Lucky: "ทำไมลงแค่บัญชีเดียว"; the vinegar's TikTok retries waited behind Shopee posts): the posts the
 * phone takes first. TikTok retries of a clip (a TikTok try of that clip on that account failed before, at most 2 times),
 * then other TikTok posts (the account with fewer TikTok posts first), then the Shopee post of a clip whose TikTok post
 * is out, then other Shopee posts, Shopee-only make-ups last. A Shopee post waiting longer than SHOPEE_MAX_WAIT_MS goes
 * right after the retries, so Shopee never starves. Same group: oldest first. Looks, deletions and other platforms keep
 * their place (the caller sorts those). */
export const SHOPEE_MAX_WAIT_MS = 30 * 60_000;
export interface PostOrderInfo { failedTikTok: Map<string, number>; tiktokOut: Set<string>; makeups: Set<string>; postedByAccount: Map<string, number> }
export function postOrder<T extends { clip_id: string; platform: string; account: string; created_at: string }>(jobs: T[], info: PostOrderInfo, now: number) {
  const group = (j: T) => {
    if (j.platform === "tiktok") { const f = info.failedTikTok.get(`${j.clip_id}|${j.account}`) ?? 0; return f > 0 && f <= 2 ? 0 : 2; }
    if (j.platform !== "shopee") return 9;
    if (now - Date.parse(j.created_at) > SHOPEE_MAX_WAIT_MS) return 1;
    return info.makeups.has(j.clip_id) ? 5 : info.tiktokOut.has(j.clip_id) ? 3 : 4;
  };
  const rank = (j: T) => [group(j), j.platform === "tiktok" && group(j) === 2 ? info.postedByAccount.get(j.account) ?? 0 : 0, Date.parse(j.created_at)] as const;
  return jobs.map((j, i) => ({ j, i, r: rank(j) })).sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.r[2] - b.r[2] || a.i - b.i).map(x => x.j);
}

export function phoneJobOrder<T extends { platform: string }>(jobs: T[]) {
  const first = jobs.filter(j => !SLOW_PLATFORMS.includes(j.platform.toUpperCase()));
  return [...first, ...jobs.filter(j => SLOW_PLATFORMS.includes(j.platform.toUpperCase()))];
}

/** "@Name.Shop " → "name.shop" (TikTok handles are case-insensitive). */
export const handle = (value: string | null | undefined) => (value ?? "").trim().replace(/^@+/, "").toLowerCase();

/** The showcase is read again this long before each round (Chrome opens it on its next check, the read takes ~3 min). */
export const PULL_LEAD_MS = 10 * 60_000;
/** A round waits at most this long for the read (Chrome closed, TikTok signed out): then it uses what is saved. */
export const PULL_WAIT_MS = 15 * 60_000;
/** A read this fresh needs no new one (the owner just pressed refresh, or the run was started right after one). */
export const PULL_FRESH_MS = 30 * 60_000;

export type RoundStep = "WAIT" | "ASK_PULL" | "START";
/** What the tick does about the next round: nothing yet, ask Chrome to read the showcase, or start it. */
export function roundStep(plan: RotationPlan, now: Date, lastRead: string | null): RoundStep {
  if (plan.stoppedAt || plan.roundsStarted >= plan.rounds) return "WAIT";
  const t = now.getTime(), at = Date.parse(plan.nextRoundAt), read = lastRead ? Date.parse(lastRead) : 0;
  if (at - t > PULL_LEAD_MS) return "WAIT";
  const asked = plan.pullRound === plan.roundsStarted && plan.pullAskedAt ? Date.parse(plan.pullAskedAt) : null;
  if (at <= t && (t - read < PULL_FRESH_MS || (asked !== null && (read >= asked || t - asked > PULL_WAIT_MS)))) return "START";
  if (asked === null && t - read >= PULL_FRESH_MS) return "ASK_PULL";
  return "WAIT";
}

/** 28 Dec: of two live clips of one product in a run, the one that stays sorts first: already handed out, else the older,
 * else (made in the same second) the one that also posts on TikTok rather than a Shopee-only make-up. */
export const twinKeepRank = (t: { created_at: string; handed: string | null; only: unknown; id: string }) => [t.handed ? 0 : 1, t.created_at, t.only ? 1 : 0, t.id].join("|");
