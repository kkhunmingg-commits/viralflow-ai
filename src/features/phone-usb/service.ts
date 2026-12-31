import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clipSignedUrl, closeClip, readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { stripFiller } from "@/features/product-links/shopee-match";
import { foundByAccount, MISSING_DAYS, missingByAccount, productMissingNote, type TikTokPhoneJob } from "@/features/affiliate/showcase-fit";
import { addFoundAccounts, leftFromEarlierDay, MAX_QUEUED_PHONE_JOBS, ONE_AT_A_TIME_REV, TIKTOK_SAFE_REV, LOOK_WALK_REV, ACCOUNT_SAFE_REV, COMPUTER_POST_REV, WAITS_FOR_AGENT_NOTE, YT_DAILY_LIMIT, UNCONFIRMED_POST_NOTE, onUnpluggedPhone, TWIN_LISTING_REV, phoneAgentCan, PHONE_PLATFORMS, type PhoneAccounts, type PhoneJobProduct, type PhoneStatus, type PhoneJobStatus, type PhonePlatform } from "./contracts";

function check<T>(result: { data: T; error: { message: string } | null }, code: string): T {
  if (result.error) throw new Error(code);
  return result.data;
}

export interface PhoneDevice {
  id: string; serial: string; label: string | null; brand: string | null; model: string | null;
  apps: Record<string, boolean>; accounts: PhoneAccounts; connected: boolean; last_seen_at: string;
}
export interface PhoneJob {
  id: string; clip_id: string; platform: PhonePlatform; account: string; live: boolean; status: PhoneJobStatus;
  note: string | null; created_at: string; finished_at: string | null;
}
const DEVICE_COLUMNS = "id,serial,label,brand,model,apps,accounts,connected,last_seen_at";
const JOB_COLUMNS = "id,clip_id,platform,account,live,status,note,created_at,finished_at";

export async function listPhones(client: SupabaseClient, owner: string) {
  const [phones, worker] = await Promise.all([
    client.from("phone_devices").select(DEVICE_COLUMNS).eq("owner_id", owner).order("created_at"),
    client.from("flow_worker_status").select("last_seen_at").eq("owner_id", owner).maybeSingle()]);
  const list = (check(phones, "phones_unavailable") as PhoneDevice[])
    // 30 Dec: a phone with our app says itself that it is there, computer or not.
    .map(phone => phone.serial.startsWith("app-") && Date.now() - Date.parse(phone.last_seen_at) > 45 * 60_000 ? { ...phone, connected: false } : phone);
  // 27 Dec: "connected" is what the computer said last; with the computer off nobody can say, so no phone is shown as
  // plugged in. The idle computer checks in every 20 minutes (plus the check itself), so only 45 minutes of silence counts.
  const seen = (worker.data as { last_seen_at: string } | null)?.last_seen_at;
  return seen && Date.now() - Date.parse(seen) < 45 * 60_000 ? list : list.map(phone => phone.serial.startsWith("app-") ? phone : { ...phone, connected: false });
}

export async function listPhoneJobs(client: SupabaseClient, owner: string, limit = 30) {
  return check(await client.from("phone_post_jobs").select(JOB_COLUMNS).eq("owner_id", owner).order("created_at", { ascending: false }).limit(limit),
    "phone_jobs_unavailable") as PhoneJob[];
}

/** Every "platform:account" a clip can be sent to, from the owner's phones. */
export function phoneTargets(devices: PhoneDevice[]) {
  const seen = new Set<string>(), targets: { value: string; platform: PhonePlatform; account: string; phone: string }[] = [];
  for (const device of devices) for (const platform of PHONE_PLATFORMS) for (const account of device.accounts?.[platform] ?? []) {
    const value = `${platform}:${account}`;
    if (seen.has(value)) continue;
    seen.add(value);
    targets.push({ value, platform, account, phone: device.label || device.model || device.serial });
  }
  return targets;
}

/**
 * Rides on the worker's existing one-minute check: phones and their accounts (so web edits reach the PC) and the next
 * queued jobs. Owners without phones cost one tiny indexed read.
 */
const HOLD_LOOK = ["aebbe18b", "8aab8bef", "5a4c9bc5", "abc612aa", "0a55baaa", "a6d46583", "8b09fac3"];
/** 27 Dec: the unbranded kitchen table's Shopee post: its TikTok post was pinned with another shop's table. */
const HOLD_PIN = ["8b09fac3"];
/** 27 Dec: Tpartner Maxxie's jobs: its script calls the product "อันดับ 1". */
const SHOPEE_MAKEUP_FOR = ["abc612aa"];
const HOLD_NAME = ["5a4c9bc5", "abc612aa"];

/**
 * 27 Dec (KULTHIRA's queued posts kept the old caption): a run clip's TikTok or Shopee post queued before a caption fix
 * goes out with the caption the current rules write from its name, when that caption passes the kind guard.
 */
async function freshCaptions(admin: SupabaseClient, owner: string, jobs: Array<{ id: string; clip_id: string; platform: string; caption: string; product: PhoneJobProduct | null }>) {
  // Look-only checks and deletions keep theirs (their phrases were taken from the posted caption).
  const mine = jobs.filter(job => (job.platform === "tiktok" || job.platform === "shopee") && !job.product?.checkOf && !job.product?.checkPost && !job.product?.deleteVideo && !job.product?.deleteTikTok);
  if (!mine.length) return;
  const rows = check(await admin.from("product_link_clips").select("final_clip_id,title,facts:script->facts,family:script->>family").eq("owner_id", owner).in("final_clip_id", [...new Set(mine.map(j => j.clip_id))])
    .not("script->rotation", "is", null), "product_clips_unavailable") as Array<{ final_clip_id: string; title: string; facts: string[] | null; family: string | null }>;
  const { productCaption } = await import("@/features/product-links/script");
  const { captionKindClash } = await import("./caption-check");
  for (const job of mine) {
    const row = rows.find(r => r.final_clip_id === job.clip_id);
    if (!row) continue;
    let caption = productCaption({ title: row.title, facts: row.facts ?? [], family: (row.family ?? "GENERAL") as Parameters<typeof productCaption>[0]["family"], platform: "TIKTOK" }).caption;
    if (job.platform === "shopee") caption = caption.replace(/[ \t]*#tiktokshop\b/gi, "").replace(/[ \t]+$/gm, "").trim();
    if (caption === job.caption || captionKindClash(row.title, caption)) continue;
    await admin.from("phone_post_jobs").update({ caption }).eq("owner_id", owner).eq("id", job.id).eq("status", "QUEUED");
    job.caption = caption;
  }
}
/** 28 Dec 04:10 (1f0cd8bf, Jeep EW119): rev 158-160 refused TikTok's own caption box (a keyboard key was taken for the
 * focused element). Posts failed only by that bug are queued once more, once a fixed agent asks, and do not count. */
/** The note a failed post gets once its finished clip was posted again as a spare (rotation.ts useSpareClip). */
/** 28 Dec: the mark a settled TikTok "gone" / "missing" carries from the phone (rev 166 on, phone_agent.py WALK_SETTLED). */
/** 28 Dec: when rev 166 (the walk that counts a post only by its caption, date and basket strip) went out. */
const WALK_FROM = "2026-12-28T00:00:00Z";
/** The pinned title is the stored Shopee title (a strip may cut the end: 20 letters or more of its start). */
export function sameShopeeTitle(stored: string | undefined, pinned: string) {
  if (!stored || !pinned.trim()) return false;
  const norm = (t: string) => stripFiller(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const a = norm(stored), b = norm(pinned.replace(/\.{2,}|…/g, ""));
  return b.length >= 20 && (a === b || a.startsWith(b) || b.startsWith(a));
}
export const WALK_SETTLED = "เดินดูผ่านโพสต์ข้างเคียงแล้ว";
export const FOCUS_REQUEUED = "ระบบตรวจช่องพิมพ์ผิดเอง ไม่นับเป็นครั้งที่ลอง ส่งโพสต์นี้ใหม่แล้ว";

/**
 * 28 Dec (look 70a06778: queued at 04:10 with no newer posts, run at 05:30 after three more, it stopped one video short
 * and said "missing"): how far down the profile a look or deletion goes is worked out when the job is handed out, from
 * the posts of that account that went out after the one it looks for (TikTok "newer", Shopee "at").
 */
export async function freshCounts(admin: SupabaseClient, owner: string, jobs: Array<{ product: PhoneJobProduct | null }>) {
  for (const job of jobs) {
    let p = job.product;
    const of = p?.checkPost?.of ?? (p?.deleteTikTok || p?.deleteVideo?.at || p?.checkVideo?.at ? p?.checkOf : undefined);
    // 28 Dec: a listed deletion's hasNot is the list's newest, also for a job queued before it was added.
    const checkOf = p?.checkOf ?? "";
    const listed = p?.deleteVideo && checkOf ? LISTED_DELETIONS.find(e => checkOf.startsWith(e.job) && e.hasNot?.length) : undefined;
    const listedJob = !!(p?.deleteVideo && checkOf && LISTED_DELETIONS.some(e => checkOf.startsWith(e.job)));
    if (p?.deleteVideo && listed) job.product = p = { ...p, deleteVideo: { ...p.deleteVideo, hasNot: [...new Set([...(p.deleteVideo.hasNot ?? []), ...listed.hasNot!])] } };
    if (!p || !of) continue;
    const original = (await admin.from("phone_post_jobs").select("platform,account,finished_at").eq("owner_id", owner).eq("id", of).maybeSingle()).data as
      { platform: string; account: string; finished_at: string | null } | null;
    if (!original?.finished_at) continue;
    const later = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("platform", original.platform)
      .eq("account", original.account).eq("status", "POSTED").eq("live", true).gt("finished_at", original.finished_at).is("product->checkOf", null).is("product->checkPost", null).is("product->checkVideo", null).is("product->deleteVideo", null).is("product->deleteTikTok", null)
      .or("product->>deleted.is.null,product->>deleted.neq.true");
    if (later.error || later.count === null) continue;
    const n = later.count;
    // 28 Dec (coordinator): a TikTok "missing" / "gone" also needs a post our records put next to this one seen on the
    // walk: the first caption phrase of the account's posts just after and just before it.
    const near: string[] = [];
    if (p.checkPost || p.deleteTikTok) {
      const { checkPhrases } = await import("./pin-check");
      const side = (newer: boolean) => admin.from("phone_post_jobs").select("caption").eq("owner_id", owner).eq("platform", "tiktok").eq("account", original.account)
        .eq("status", "POSTED").eq("live", true)[newer ? "gt" : "lt"]("finished_at", original.finished_at!).is("product->checkOf", null).is("product->checkPost", null).is("product->checkVideo", null).is("product->deleteVideo", null).is("product->deleteTikTok", null)
        .or("product->>deleted.is.null,product->>deleted.neq.true").order("finished_at", { ascending: newer }).limit(1);
      for (const rows of await Promise.all([side(true), side(false)])) {
        const phrase = checkPhrases(((rows.data ?? [])[0] as { caption?: string } | undefined)?.caption ?? "")[0];
        if (phrase) near.push(phrase);
      }
    }
    // 30 Dec (ad59cfea): the post's time too, so the phone walks by the age each post shows (clips posted outside ViralFlow).
    if (p.checkPost) job.product = { ...p, checkPost: { ...p.checkPost, newer: n, near, postedAt: original.finished_at } };
    // 29 Dec 17:57 (Kera 435c6729: 3rd newest, the walk began at the 5th because of a floor of 6): a listed deletion
    // walks from its real count, raised only by its own entry's newer (the suitcase's 6), never by an older stored floor.
    else if (p.deleteTikTok) {
      const entry = LISTED_DELETIONS.find(e => checkOf.startsWith(e.job));
      // The entry's basket words too, for a job queued before they changed.
      job.product = { ...p, deleteTikTok: { ...p.deleteTikTok, newer: entry ? Math.max(n, entry.newer ?? 0) : Math.max(n, p.deleteTikTok.newer ?? 0), near, postedAt: original.finished_at,
        ...(entry?.onVideo?.length ? { basket: entry.onVideo } : {}) } };
    }
    else if (p.deleteVideo) {
      // 29 Dec: a listed entry may say the post is further down than our records count (minAt) and how far to open (reach).
      const entry = LISTED_DELETIONS.find(e => checkOf.startsWith(e.job));
      job.product = { ...p, deleteVideo: { ...p.deleteVideo, at: Math.max(n + 1, entry?.minAt ?? 0), postedAt: p.deleteVideo.postedAt ?? original.finished_at,
        ...(entry?.reach ? { reach: entry.reach } : listedJob && !p.deleteVideo.reach ? { reach: LISTED_SHOPEE_REACH } : {}) } };
    }
    // 30 Dec (MAPLE'S d4de6c02): the post's time too, so the phone goes on down until the videos are older than it.
    else if (p.checkVideo) job.product = { ...p, checkVideo: { ...p.checkVideo, at: n + 1, postedAt: original.finished_at } };
  }
}

/** 28 Dec: KULTHIRA Two tone (c1fe5697) was looked for one video short; a "missing" from that look is taken back.
 * dc376306 (lunarissie, "ไม่ขึ้นโปรไฟล์" after two looks counted at queue time) gets one fresh look with the fixed count. */
const SHORT_LOOKS: Record<string, number> = { c1fe5697: 0, dc376306: 1 };
let twoToneCleared = false;
async function clearShortLook(admin: SupabaseClient, owner: string) {
  const rows = (await admin.from("phone_post_jobs").select("id,product,note").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "POSTED")
    .gte("finished_at", "2026-12-27T15:00:00Z").lte("finished_at", "2026-12-27T23:00:00Z").limit(300)).data as { id: string; product: PhoneJobProduct | null; note: string | null }[] | null;
  for (const [prefix, looks] of Object.entries(SHORT_LOOKS)) {
  const row = rows?.find(r => r.id.startsWith(prefix));
  if (!row || (row.product as { shortLookCleared?: boolean } | null)?.shortLookCleared) continue;
  if (!/^⚠️ ไม่ขึ้นโปรไฟล์/.test(row.note ?? "") && !["missing", "pending"].includes(row.product?.postCheck ?? "")) continue;
  const note = (row.note ?? "").replace(/^⚠️ ไม่ขึ้นโปรไฟล์[^·]*·\s*/, "");
  const { postCheck, postLooks, ...rest } = row.product ?? {};
  void postLooks;
  await admin.from("phone_post_jobs").update({ product: { ...rest, ...(postCheck === "up" ? { postCheck } : {}), postLooks: looks, postFar: 0, postCheckedAt: undefined, shortLookCleared: true }, note }).eq("owner_id", owner).eq("id", row.id);
  }
}

/** 28 Dec 14:49 (QUEENBERRY's deletion waited: the job had ended before the entry went live, and these ran only when a
 * job finished): the listed deletions and looks, the posts listed to go once more and the looks at unsure pins also run
 * from the phone's own poll, at most every 5 minutes, whether a run is on or not. Each keeps its own once-only marks. */
const lastFollowUp = new Map<string, number>();
export async function phoneFollowUpPass(admin: SupabaseClient, owner: string, now = Date.now()) {
  if (now - (lastFollowUp.get(owner) ?? 0) < 5 * 60_000) return false;
  lastFollowUp.set(owner, now);
  await lookAtUnsurePins(admin, owner).catch(() => {});
  await postAgainOnce(admin, owner).catch(e => console.error("[phone] post again", e));
  // 28 Dec 15:20 (coordinator): 9c0cddb1 failed before the guard's follow-up existed; it goes once more like the later ones.
  for (const g of [...GUARD_AGAIN_NOW, ...PROD_AGAIN_NOW]) {
    const listed = (await admin.from("phone_post_jobs").select("id").eq("owner_id", owner).eq("status", "FAILED").gte("id", `${g}-0000-0000-0000-000000000000`).lte("id", `${g}-ffff-ffff-ffff-ffffffffffff`)
      .is("product->guardAgain", null).limit(2)).data as { id: string }[] | null;
    for (const row of listed ?? []) await postAgainAfterGuard(admin, owner, row.id, PROD_AGAIN_NOW.includes(g)).catch(e => console.error("[phone] guard again", e));
  }
  await queueListedDeletions(admin, owner).catch(e => console.error("[phone] listed deletions", e));
  await queueShopeeSurvey(admin, owner).catch(e => console.error("[phone] shopee survey", e));
  await queueShopeeOffers(admin, owner).catch(e => console.error("[phone] shopee offers", e));
  return true;
}

/** 28 Dec 16:20: the waiting posts in the order the phone should take them (rotation-plan.ts postOrder); looks and
 * deletions keep their place. Read only when two or more posts wait; on a read error the order stays oldest first. */
async function postsFirst<T extends { id: string; clip_id: string; platform: string; account: string; created_at: string; product: PhoneJobProduct | null }>(admin: SupabaseClient, owner: string, queued: T[], now: Date) {
  const isPost = (j: T) => ["tiktok", "shopee"].includes(j.platform) && !j.product?.checkOf && !j.product?.checkPost && !j.product?.checkVideo && !j.product?.deleteVideo && !j.product?.deleteTikTok;
  const posts = queued.filter(isPost);
  if (posts.length < 2) return queued;
  const ids = [...new Set(posts.map(j => j.clip_id))];
  const [done, made, posted] = await Promise.all([
    admin.from("phone_post_jobs").select("clip_id,platform,account,status").eq("owner_id", owner).in("clip_id", ids).in("status", ["FAILED", "POSTED"]).in("platform", ["tiktok"]).limit(300),
    admin.from("product_link_clips").select("final_clip_id,only:script->rotation->shopeeOnly").eq("owner_id", owner).in("final_clip_id", ids).limit(200),
    admin.from("phone_post_jobs").select("account").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "POSTED").gte("finished_at", new Date(now.getTime() - 12 * 3_600_000).toISOString()).limit(500)]);
  if (done.error || made.error || posted.error) return queued;
  const failedTikTok = new Map<string, number>(), tiktokOut = new Set<string>(), postedByAccount = new Map<string, number>();
  for (const r of (done.data ?? []) as { clip_id: string; platform: string; account: string; status: string }[]) {
    if (r.status === "FAILED") failedTikTok.set(`${r.clip_id}|${r.account}`, (failedTikTok.get(`${r.clip_id}|${r.account}`) ?? 0) + 1);
    else tiktokOut.add(r.clip_id);
  }
  for (const r of (posted.data ?? []) as { account: string }[]) postedByAccount.set(r.account, (postedByAccount.get(r.account) ?? 0) + 1);
  const makeups = new Set(((made.data ?? []) as { final_clip_id: string; only: unknown }[]).filter(r => r.only).map(r => r.final_clip_id));
  const { postOrder } = await import("@/features/affiliate/rotation-plan");
  const ordered = postOrder(posts, { failedTikTok, tiktokOut, makeups, postedByAccount }, now.getTime());
  // The posts take the places posts had, in the new order; everything else stays where it was.
  let k = 0;
  return queued.map(j => (isPost(j) ? ordered[k++] : j));
}

/** app: the serial of a phone whose own app asks (phone-live.ts); without it a computer asks. */
/** Waiting posts whose reason is already written down. */
const guardSaid = new Set<string>();
export async function workerPhoneState(admin: SupabaseClient, owner: string, agentRev = 0, app: string | null = null) {
  const devices = check(await admin.from("phone_devices").select("serial,model,accounts,connected,updated_at,last_seen_at").eq("owner_id", owner), "phones_unavailable") as
    { serial: string; model: string | null; accounts: PhoneAccounts; connected: boolean; updated_at: string; last_seen_at: string }[];
  if (!devices.length) return null;
  await sweepFollowUps(admin, owner).catch(() => {});
  await phoneFollowUpPass(admin, owner).catch(e => console.error("[phone] follow-up pass", e));
  if (!twoToneCleared) { twoToneCleared = true; await clearShortLook(admin, owner).catch(() => { twoToneCleared = false; }); }
  // 28 Dec 04:30 (coordinator): no automatic retry; a level-up clip already fills such a place. The finished clip is a
  // spare instead (rotation.ts useSpareClip), used before a new product is made for that account.
  // 22 Dec: a post the computer stopped half way (restart) stayed "RUNNING" for hours. A post takes ~10 minutes: after
  // 40 it is closed as failed, with a note to check TikTok (it may have gone out, so it is not posted again by itself).
  await admin.from("phone_post_jobs").update({ status: "FAILED", note: "ค้างเพราะคอมรีสตาร์ตระหว่างโพสต์ เช็กในแอปว่าโพสต์ไปแล้วหรือยัง ถ้ายังให้สั่งใหม่", finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("owner_id", owner).eq("status", "RUNNING").lt("updated_at", new Date(Date.now() - 40 * 60_000).toISOString());
  // 25 Dec (Lucky: "ถ้าโพสออโต้จะไป tiktok กับ shopee ก่อน"): TikTok and Shopee posts first, Facebook / Instagram / YouTube after.
  const waiting = check(await admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,live,product,created_at").eq("owner_id", owner).eq("status", "QUEUED")
    .order("created_at").limit(MAX_QUEUED_PHONE_JOBS), "phone_jobs_unavailable") as { id: string; clip_id: string; platform: string; account: string; caption: string; live: boolean; product: PhoneJobProduct | null; created_at: string }[];
  // 29 Dec 22:16 (coordinator: a CANCELLED deletion ends a listed post's tries): a listed deletion or look waiting from an
  // earlier day is left queued while its entry still runs; the day-end clean-up takes only the rest.
  const listedWaits = (job: { product: PhoneJobProduct | null }) => !!job.product?.checkOf && !!(job.product.deleteTikTok || job.product.deleteVideo || job.product.checkVideo)
    && LISTED_DELETIONS.some(e => job.product!.checkOf!.startsWith(e.job) && now.getTime() <= (e.until ?? LISTED_UNTIL));
  const now = new Date(), old = waiting.filter(job => leftFromEarlierDay(job.created_at, now) && !listedWaits(job));
  if (old.length) await admin.from("phone_post_jobs").update({ status: "CANCELLED", note: "งานค้างจากวันก่อน ระบบเคลียร์ทิ้งให้", finished_at: now.toISOString(), updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("status", "QUEUED").in("id", old.map(job => job.id));
  // 27 Dec: a caption that sells another kind of product than the clip's name is held (cancelled with a note), never posted.
  const { captionKindClash } = await import("./caption-check");
  const wrong = waiting.filter(job => !old.includes(job) && captionKindClash(job.product?.title ?? "", job.caption ?? ""));
  if (wrong.length) await admin.from("phone_post_jobs").update({ status: "CANCELLED", note: "ระงับไว้: แคปชันพูดถึงสินค้าคนละประเภทกับคลิป (ไม่ได้โพสต์)", finished_at: now.toISOString(), updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("status", "QUEUED").in("id", wrong.map(job => job.id));
  // 27 Dec (KULTHIRA ผ้าแพร 3D 600 เส้นด้าย matched to "… Forest … 500 เส้นด้าย"): a Shopee post whose saved Shopee product
  // names another model than the clip is held, never posted.
  const { pinVerdict } = await import("./pin-check");
  // 27 Dec (Lucky: "หาสินค้ามาไม่ตรง"): the same rule that now refuses a sibling model when the match is made.
  const { modelNameClash, itemRefused } = await import("@/features/product-links/shopee-match");
  const otherPin = waiting.filter(job => !old.includes(job) && !wrong.includes(job) && job.platform === "shopee" && job.product?.shopeeTitle
    && (pinVerdict(job.product.title ?? "", job.product.shopeeTitle) === "wrong" || modelNameClash(job.product.title ?? "", job.product.shopeeTitle) || itemRefused(job.product.shopeeItemId)));
  if (otherPin.length) await admin.from("phone_post_jobs").update({ status: "CANCELLED", note: "ค้น Shopee แล้วสินค้าที่จับคู่ไว้เป็นคนละรุ่นกับคลิป จึงไม่โพสต์ (ระงับก่อนส่งให้มือถือ)", finished_at: now.toISOString(), updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("status", "QUEUED").in("id", otherPin.map(job => job.id));
  // 27 Dec (Lucky: wrong products): the account still gets its Shopee post, from a clip whose Shopee item is confirmed.
  if (otherPin.length) {
    const { makeShopeeMakeup } = await import("@/features/affiliate/rotation");
    for (const job of otherPin) await makeShopeeMakeup(admin, owner, { jobId: job.id, clipId: job.clip_id, account: (job as { account?: string }).account ?? "" }).catch(() => null);
  }
  // 28 Dec 14:28 (Lucky: "ไม่เอา ข้ามให้หมด", QUEENBERRY 6690edb9): a waiting post of an intimate product is stopped, its
  // clip held, and its place gets another product (TikTok: a new clip; Shopee: a Shopee-only clip; a make-up's own place
  // is filled again by the place pass).
  const { intimateProduct } = await import("@/features/affiliate/shape-risk");
  const intimate = waiting.filter(job => !old.includes(job) && !wrong.includes(job) && !otherPin.includes(job) && !job.product?.checkOf && intimateProduct(job.product?.title));
  if (intimate.length) {
    const why = "ระงับไว้: สินค้าเกี่ยวกับจุดซ่อนเร้น ไม่ลงอัตโนมัติ (ไม่ได้โพสต์)";
    await admin.from("phone_post_jobs").update({ status: "CANCELLED", note: why, finished_at: now.toISOString(), updated_at: now.toISOString() })
      .eq("owner_id", owner).eq("status", "QUEUED").in("id", intimate.map(job => job.id));
    const { replaceFailedClip, makeShopeeMakeup } = await import("@/features/affiliate/rotation");
    for (const clipId of new Set(intimate.map(job => job.clip_id))) {
      const row = (await admin.from("product_link_clips").select("id,script").eq("owner_id", owner).eq("final_clip_id", clipId).limit(1).maybeSingle()).data as { id: string; script: { rotation?: Record<string, unknown> } | null } | null;
      if (row?.script?.rotation && !row.script.rotation.error) await admin.from("product_link_clips").update({ script: { ...row.script, rotation: { ...row.script.rotation, error: why } } }).eq("owner_id", owner).eq("id", row.id);
      const mine = intimate.filter(job => job.clip_id === clipId);
      if (mine.some(job => job.platform === "tiktok")) await replaceFailedClip(admin, owner, clipId).catch(() => null);
      else if (!row?.script?.rotation?.shopeeOnly) for (const job of mine.filter(j => j.platform === "shopee"))
        await makeShopeeMakeup(admin, owner, { jobId: job.id, clipId, account: (job as { account?: string }).account ?? "" }).catch(() => null);
    }
  }
  // 27 Dec 18:37 (JMAX JM-10PRO: the clip's speaker has another colour and logo than the product photo, changing during
  // the clip): its two posts are held and a new clip of another product takes the account's place.
  const looksWrong = waiting.filter(job => HOLD_LOOK.some(p => job.id.startsWith(p)) && !old.includes(job) && !wrong.includes(job) && !otherPin.includes(job));
  if (looksWrong.length) {
    const pin = (job: { id: string }) => HOLD_PIN.some(p => job.id.startsWith(p));
    for (const [ids, note] of [[looksWrong.filter(job => !HOLD_NAME.some(p => job.id.startsWith(p)) && !pin(job)), "ระงับไว้: สินค้าในคลิปสีและโลโก้ไม่ตรงรูปสินค้า (ไม่ได้โพสต์) ทำคลิปสินค้าใหม่แทน"],
      [looksWrong.filter(pin), "ระงับไว้: สินค้าไม่มียี่ห้อ ยืนยันไม่ได้ว่าเป็นโต๊ะตัวเดียวกัน (ไม่ได้โพสต์) ทำคลิปลง Shopee แทน"],
      [looksWrong.filter(job => HOLD_NAME.some(p => job.id.startsWith(p))), "ระงับไว้: สคริปต์เรียกสินค้าด้วยคำขาย (อันดับ 1) ไม่ใช่ชื่อสินค้า (ไม่ได้โพสต์) ทำคลิปสินค้าใหม่แทน"]] as const)
      if (ids.length) await admin.from("phone_post_jobs").update({ status: "CANCELLED", note, finished_at: now.toISOString(), updated_at: now.toISOString() })
        .eq("owner_id", owner).eq("status", "QUEUED").in("id", ids.map(job => job.id));
    const { replaceFailedClip, makeShopeeMakeup } = await import("@/features/affiliate/rotation");
    const replaced = new Set(looksWrong.filter(job => job.platform === "tiktok").map(job => job.clip_id));
    for (const clip of replaced) await replaceFailedClip(admin, owner, clip).catch(() => null);
    // 27 Dec (the suitcase posted to TikTok before its hold): a held Shopee post whose TikTok post went out gets a Shopee-only clip.
    for (const job of looksWrong.filter(job => job.platform === "shopee" && !replaced.has(job.clip_id)))
      await makeShopeeMakeup(admin, owner, { jobId: job.id, clipId: job.clip_id, account: (job as { account?: string }).account ?? "" }).catch(() => null);
  }
  // The suitcase's Shopee post was held at 20:33 after its TikTok post went out: one Shopee-only clip takes its place.
  if (now.getTime() < Date.parse("2026-12-28T03:00:00Z")) {
    const held = (await admin.from("phone_post_jobs").select("id,clip_id,account").eq("owner_id", owner).eq("status", "CANCELLED").eq("platform", "shopee")
      .gte("finished_at", "2026-12-27T13:20:00Z").limit(30)).data as Array<{ id: string; clip_id: string; account: string }> | null;
    const { makeShopeeMakeup } = await import("@/features/affiliate/rotation");
    for (const job of (held ?? []).filter(job => SHOPEE_MAKEUP_FOR.some(p => job.id.startsWith(p))))
      await makeShopeeMakeup(admin, owner, { jobId: job.id, clipId: job.clip_id, account: job.account }).catch(() => null);
  }
  // 29 Dec 18:10 (Lefant 5a5ecadc: the list jumped from video 31 to 48): a paused listed deletion waits, never cancelled.
  const paused = (j: { product: PhoneJobProduct | null }) => !!j.product?.checkOf && (!!j.product.deleteVideo || !!j.product.deleteTikTok)
    && LISTED_DELETIONS.some(e => e.paused && j.product!.checkOf!.startsWith(e.job));
  const mine = await (await import("./phone-live")).jobsFor(admin, owner, devices, waiting.filter(job => !old.includes(job) && !wrong.includes(job) && !otherPin.includes(job) && !looksWrong.includes(job) && !paused(job)), app, now);
  // 30 Dec: nothing starts over the cable on a phone where our app is in the middle of a practice job.
  const queuedAll = app ? mine : await (await import("./phone-shared")).besidePractice(admin, owner, devices, mine, now.getTime());
  // 29 Dec 18:25: the look-only Shopee survey waits while any other job waits or runs.
  let surveyOk = false;
  const { quietLook } = await import("./contracts");
  if (queuedAll.some(j => quietLook(j.product))) {
    const running = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "RUNNING");
    surveyOk = !running.error && surveyMayGo(queuedAll, running.count ?? 1);
  }
  // 29 Dec 18:35 (coordinator): after two not-confirmed Shopee posts in a row today, no Shopee post is handed out until
  // midnight Thai time; TikTok, looks and deletions go on. The waiting ones stay queued (cancelled the next day as usual).
  const shopeePost = (j: { platform: string; product: PhoneJobProduct | null }) => j.platform === "shopee" && !j.product?.checkOf && !j.product?.checkVideo && !j.product?.deleteVideo && !j.product?.surveyVideos;
  let shopeeWall = false;
  if (queuedAll.some(shopeePost)) {
    const { shopeeWallToday, thaiMidnight } = await import("./contracts");
    const today = await admin.from("phone_post_jobs").select("status,note").eq("owner_id", owner).eq("platform", "shopee").eq("live", true).in("status", ["POSTED", "FAILED"])
      .is("product->checkOf", null).gte("finished_at", thaiMidnight(now).toISOString()).order("finished_at", { ascending: false }).limit(20);
    shopeeWall = !today.error && shopeeWallToday((today.data ?? []) as { status: string; note: string | null }[]);
    if (shopeeWall) console.warn("[phone] Shopee paused until midnight: two posts in a row not confirmed");
  }
  const queuedNow = queuedAll.filter(job => (!quietLook(job.product) || surveyOk) && !(shopeeWall && shopeePost(job)));
  // 29 Dec 20:05 (coordinator: CAMEL and hoco E91 were skipped while their Shopee lookup had no answer yet): a Shopee
  // post with no confirmed item waits, up to SHOPEE_ITEM_WAIT_MS from when it was queued, while its clip's lookup is due
  // again soon. After that it goes as before (and is skipped when there is still no item). The match is unchanged.
  const noItem = queuedNow.filter(j => shopeePost(j) && !j.product?.shopeeLink && now.getTime() - Date.parse(j.created_at) < SHOPEE_ITEM_WAIT_MS);
  let itemWaits = new Set<string>();
  if (noItem.length) {
    const read = await admin.from("product_link_clips").select("final_clip_id,title,link:script->shopee->>link,tried:script->shopeeTry,only:script->rotation->shopeeOnly").eq("owner_id", owner)
      .in("final_clip_id", [...new Set(noItem.map(j => j.clip_id))]).limit(50);
    if (!read.error) {
      const { lookupDueSoon } = await import("@/features/product-links/service");
      const due = new Set(((read.data ?? []) as { final_clip_id: string; title: string; link: string | null; tried: Parameters<typeof lookupDueSoon>[1]; only: unknown }[])
        .filter(r => !r.link && lookupDueSoon(r.title, r.tried, !!r.only)).map(r => r.final_clip_id));
      itemWaits = new Set(noItem.filter(j => due.has(j.clip_id)).map(j => j.id));
    }
  }
  const queued = queuedNow.filter(job => !itemWaits.has(job.id));
  await listedUpToDate(admin, owner, queued).catch(e => console.error("[phone] listed up to date", e));
  // 28 Dec (coordinator): posts go before looks (a look-only TikTok or Shopee check); a real deletion still goes first.
  // 29 Dec 22:30: a listed deletion's menu-only run goes with the deletions (it is the step before one).
  const lookOnly = (j: { product: PhoneJobProduct | null }) => !!(quietLook(j.product) || j.product?.checkPost || j.product?.checkVideo || j.product?.deleteTikTok?.look);
  const deleting = (j: { product: PhoneJobProduct | null }) => !lookOnly(j) && !!(j.product?.deleteVideo || j.product?.deleteTikTok);
  const deletingFirst = <T extends { product: PhoneJobProduct | null }>(list: T[]) => [...list.filter(deleting), ...list.filter(j => !deleting(j) && !lookOnly(j)), ...list.filter(lookOnly)];
  // 28 Dec (coordinator: the rev 164 walk counted a post it never moved to): on rev 166 one TikTok look or deletion goes
  // out, and the next ones wait until a person has checked a finished one by eye (product.eyeChecked = true on it).
  const tiktokWalk = (j: { product: PhoneJobProduct | null }) => !!(j.product?.deleteTikTok || j.product?.checkPost);
  let walkSlots = Infinity;
  if (queued.some(tiktokWalk)) {
    const since = (await admin.from("phone_post_jobs").select("id,product->>eyeChecked,status").eq("owner_id", owner).eq("platform", "tiktok").in("status", ["RUNNING", "DRY_RUN_OK", "FAILED"])
      .gte("updated_at", WALK_FROM).or("product->deleteTikTok.not.is.null,product->checkPost.not.is.null").limit(50)).data as { id: string; eyeChecked: string | null; status: string }[] | null;
    walkSlots = !since ? 0 : since.some(r => r.eyeChecked === "true") ? Infinity : since.length ? 0 : 1;
  }
  // 29 Dec 21:09 (coordinator: HAN RIVER's queued look must not take the one slot ahead of Kera's deletion): a real
  // deletion gets the slot before a look.
  const walkFirst = new Set(deletingFirst(queued.filter(tiktokWalk)).filter(() => walkSlots-- > 0));
  const walkOk = (j: { product: PhoneJobProduct | null }) => !tiktokWalk(j) || walkFirst.has(j as (typeof queued)[number]);
  // 28 Dec 16:55 (coordinator: TIME PHORIA waited behind two usmile jobs handed out 25 minutes earlier): a PC that asks
  // again right after a phone run gets one job at a time, so each next job follows the current order (postsFirst).
  // 30 Dec (18 Dec: YouTube refused two clips for its daily upload limit): an account YouTube refused today waits for
  // tomorrow (Bangkok day), its other YouTube jobs stay queued.
  const ytLimited = new Set<string>();
  if (queued.some(job => job.platform === "youtube")) {
    const dayStart = new Date(Math.floor((Date.now() + 7 * 3600_000) / 86_400_000) * 86_400_000 - 7 * 3600_000).toISOString();
    const refused = (await admin.from("phone_post_jobs").select("account").eq("owner_id", owner).eq("platform", "youtube").eq("status", "FAILED")
      .like("note", `%${YT_DAILY_LIMIT}%`).gte("updated_at", dayStart).limit(20)).data as { account: string }[] | null;
    for (const row of refused ?? []) ytLimited.add(row.account);
  }
  await addTwins(admin, owner, queued, now).catch(() => {});
  // 31 Dec: a computer whose phone program lacks the buy-button guard gets no TikTok or Shopee post; the list says why.
  const { isPost } = await import("./phone-live"), needsGuard = (job: { platform: string; product: PhoneJobProduct | null }) => !app && agentRev < COMPUTER_POST_REV && ["tiktok", "shopee"].includes(job.platform) && isPost({ live: true, product: job.product }); // practice too
  const unsaid = queued.filter(job => needsGuard(job) && !guardSaid.has(job.id)).map(job => job.id);
  if (unsaid.length) {
    if (guardSaid.size > 2000) guardSaid.clear();
    const said = await admin.from("phone_post_jobs").update({ note: WAITS_FOR_AGENT_NOTE }).eq("owner_id", owner).eq("status", "QUEUED").in("id", unsaid);
    if (!said.error) for (const id of unsaid) guardSaid.add(id);
  }
  const jobs = deletingFirst((await import("@/features/affiliate/rotation-plan")).phoneJobOrder((await postsFirst(admin, owner, queued, now)).filter(job => !needsGuard(job) && !onUnpluggedPhone(job, devices) && !(job.platform === "youtube" && ytLimited.has(job.account)) && phoneAgentCan(job.platform, agentRev) && (agentRev >= (job.platform === "shopee" ? 159 : 161) || !["tiktok", "shopee"].includes(job.platform)) && (!job.live || agentRev >= (job.platform === "tiktok" ? TIKTOK_SAFE_REV : ACCOUNT_SAFE_REV)) && (!(job.product?.deleteTikTok || job.product?.checkPost) || agentRev >= LOOK_WALK_REV) && (!job.product?.deleteVideo?.reach || agentRev >= 148) && (!(job.product?.deleteVideo?.at || job.product?.checkVideo?.at) || agentRev >= (job.product?.checkVideo ? LOOK_WALK_REV : 156)) && (!job.product?.minRev || agentRev >= job.product.minRev) && walkOk(job)))).slice(0, agentRev >= ONE_AT_A_TIME_REV ? 1 : 3);
  await addLateShopee(admin, owner, jobs);
  await freshCaptions(admin, owner, jobs).catch(() => {});
  await freshCounts(admin, owner, jobs).catch(() => {});
  // Product clips are already kept on the PC (D:\ViralFlowAI\clip-library): the worker uses that copy instead of downloading.
  const clipIds = [...new Set(jobs.map(job => job.clip_id))];
  const local = clipIds.length ? check(await admin.from("flow_clips").select("id,local_path").eq("owner_id", owner).in("id", clipIds), "flow_clips_unavailable") as
    { id: string; local_path: string | null }[] : [];
  const paths = new Map(local.map(row => [row.id, row.local_path]));
  return { devices, jobs: jobs.map(job => ({ ...job, localPath: paths.get(job.clip_id) ?? null })) };
}

/**
 * 23 Dec (Lucky: the Facebook product link stopped): auto-post rounds queue the posts as soon as a clip is made, while
 * the Shopee match is still being looked up (it landed a minute later), so the jobs went out with no Shopee link. Before
 * the phone takes a job, a match found since then is added to it (and to the Facebook / Instagram / YouTube caption).
 */
async function addLateShopee(admin: SupabaseClient, owner: string, jobs: { id: string; clip_id: string; platform: string; caption: string; product: PhoneJobProduct | null }[]) {
  // 26 Dec: the phone picks the Shopee result that is the same product, and a price far from the clip's product rules one out.
  const unpriced = jobs.filter(job => job.platform === "shopee" && job.product?.tiktokId && job.product.price === undefined);
  if (unpriced.length) {
    const rows = (await admin.from("tiktok_shop_products").select("product_id,price,image_url").eq("owner_id", owner).in("product_id", unpriced.map(job => job.product!.tiktokId!))).data as { product_id: string; price: number | null; image_url: string | null }[] | null;
    for (const job of unpriced) {
      const row = rows?.find(one => one.product_id === job.product!.tiktokId), price = Number(row?.price);
      if (price > 0) job.product = { ...job.product, price };
      // The product's photo: names often leave the model out (LUKA "Denver" was tagged as "Victor").
      if (row?.image_url?.startsWith("https://")) job.product = { ...job.product, image: row.image_url };
    }
  }
  const missing = jobs.filter(job => job.platform !== "tiktok" && job.product && !job.product.shopeeLink);
  if (!missing.length) return;
  const made = (await admin.from("product_link_clips").select("final_clip_id,script").eq("owner_id", owner).in("final_clip_id", [...new Set(missing.map(job => job.clip_id))])).data as
    { final_clip_id: string; script: { caption?: string; shopee?: { itemId: string; title: string; link: string; price?: number; rate?: number } } }[] | null;
  const byClip = new Map((made ?? []).filter(row => row.script?.shopee?.link).map(row => [row.final_clip_id, row.script]));
  if (!byClip.size) return;
  const { shopeeSocialText, matchRefused } = await import("@/features/product-links/shopee-match");
  for (const job of missing) {
    const script = byClip.get(job.clip_id);
    if (!script?.shopee) continue;
    // 26 Dec: a saved Shopee match of another model ("Cotton Two tone" for "ผ้าแพรsilk cotton") is not used.
    if (matchRefused(job.product?.title ?? "", script.shopee)) continue;
    const shopee = script.shopee;
    job.product = { ...job.product, shopeeItemId: shopee.itemId, shopeeTitle: (shopee.title ?? "").slice(0, 200), shopeeLink: shopee.link, ...(Number(shopee.price) > 0 ? { shopeePrice: Number(shopee.price) } : {}), ...(Number(shopee.rate) > 0 ? { shopeeRate: Number(shopee.rate) } : {}) };
    if (["facebook", "instagram", "youtube"].includes(job.platform) && !job.caption.includes(shopee.link))
      job.caption = shopeeSocialText(script.caption ?? job.caption, shopee).caption.slice(0, 2200);
    await admin.from("phone_post_jobs").update({ product: job.product, caption: job.caption }).eq("owner_id", owner).eq("id", job.id).eq("status", "QUEUED");
  }
}

/** The worker's report of the phones it sees. Accounts typed on the PC fill an empty web list; after that the web list wins. */
export async function syncPhoneDevices(admin: SupabaseClient, owner: string, devices: {
  serial: string; brand?: string | null; model?: string | null; apps?: Record<string, boolean>; accounts?: PhoneAccounts; foundAccounts?: PhoneAccounts; connected: boolean;
}[], now = new Date(), only?: string) {
  const stored = check(await admin.from("phone_devices").select("serial,accounts,last_seen_at").eq("owner_id", owner), "phones_unavailable") as { serial: string; accounts: PhoneAccounts; last_seen_at: string }[];
  const known = new Map(stored.map(row => [row.serial, row.accounts]));
  const stamp = now.toISOString();
  for (const device of devices) {
    const prior = known.get(device.serial);
    const empty = !prior || Object.values(prior).every(list => !list?.length);
    const row = {
      owner_id: owner, serial: device.serial, brand: device.brand ?? null, model: device.model ?? null, apps: device.apps ?? {},
      connected: device.connected, last_seen_at: stamp, updated_at: stamp,
      ...(empty && device.accounts ? { accounts: device.accounts } : device.foundAccounts ? { accounts: addFoundAccounts(prior ?? {}, device.foundAccounts) } : {}),
    };
    check(await admin.from("phone_devices").upsert(row, { onConflict: "owner_id,serial" }), "phone_not_saved");
  }
  const reported = new Set(devices.map(device => device.serial));
  // 30 Dec: a phone running the app reports itself alone (only), and a computer never sees that phone on its cable: each says
  // nothing about the other. An app phone that has been silent for half an hour counts as away.
  const gone = only ? [] : stored.filter(row => !reported.has(row.serial) && (!row.serial.startsWith("app-") || now.getTime() - Date.parse(row.last_seen_at) > 30 * 60_000)).map(row => row.serial);
  if (gone.length) check(await admin.from("phone_devices").update({ connected: false }).eq("owner_id", owner).in("serial", gone), "phone_not_saved");
  return listPhones(admin, owner);
}

export async function setPhoneDevice(admin: SupabaseClient, owner: string, id: string, patch: { label?: string | null; accounts?: PhoneAccounts }) {
  check(await admin.from("phone_devices").update({ ...patch, updated_at: new Date().toISOString() }).eq("owner_id", owner).eq("id", id), "phone_not_saved");
}

export async function removePhoneDevice(admin: SupabaseClient, owner: string, id: string) {
  check(await admin.from("phone_devices").delete().eq("owner_id", owner).eq("id", id), "phone_not_saved");
}

/** Queues a practice run (live = false): the phone goes all the way to the Post button and backs out. */
/** The starts (first 60 letters) of other showcase names that begin with the same 20 letters as this one, at most 8. */
export async function otherStarts(admin: SupabaseClient, owner: string, title: string, productId: string | null) {
  const head = title.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 20);
  if (head.length < 20) return [];
  let q = admin.from("tiktok_shop_products").select("title").eq("owner_id", owner).eq("in_showcase", true).like("title", `${head.replace(/[\\%_]/g, c => `\\${c}`)}%`);
  if (productId) q = q.neq("product_id", productId);
  const rows = await q.limit(8);
  if (rows.error) return null; // unknown: the phone stays unsure, as before
  return ((rows.data ?? []) as { title: string | null }[]).map(r => (r.title ?? "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean);
}

/** 28 Dec 17:40: the name a shop's listings share once slogan and filler words, brackets and marks are left out. */
export function twinKey(title: string, searchName: (t: string) => string, stripFiller: (t: string) => string, length = 16) {
  return stripFiller(searchName(title.normalize("NFC"))).replace(/[\[【(（][^\]】)）]{0,40}[\]】)）]/g, " ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, length);
}

/**
 * 28 Dec 17:40 (Q RUSS 4ef9ac73 on lunarissie: the clip is "LIVE Q RUSS […]", the pin went to the shop's other listing
 * "Q RUSS [แบรนด์คิวรัสส์] …", which the search found too once "LIVE" was left out): the other showcase listings whose
 * names begin alike once slogan words are left out (31 such groups among 1,995 names: CAMEL washing machines in three
 * sizes, mussels in 1 or 2 bags, Nivea in two sizes). One read; null when it failed.
 */
export async function showcaseTwins(admin: SupabaseClient, owner: string, title: string, productId: string | null) {
  const { searchName, stripFiller, brandOfTitle } = await import("@/features/product-links/shopee-match");
  const key = twinKey(title, searchName, stripFiller).slice(0, 12);
  const raw = (t: string) => t.normalize("NFC").replace(/\s+/g, " ").trim();
  const mine = raw(title), head = mine.slice(0, 20);
  // 28 Dec 18:00 (the phone thread's check: UGREEN 130W / 67W, OBgE, Pixie Kiss behind a shop slogan were not found):
  // also every name that starts with the same 20 letters, and the brand's names; full names (a later size counts).
  const word = brandOfTitle(stripFiller(searchName(title))) ?? stripFiller(searchName(title)).replace(/[\[【(（][^\]】)）]{0,40}[\]】)）]/g, " ").split(/\s+/).find(w => w.replace(/[^\p{L}\p{N}]+/gu, "").length >= 3);
  const esc = (v: string) => v.replace(/[\\%_]/g, c => `\\${c}`);
  const read = (like: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => like(base()).limit(60);
  const base = () => { const q = admin.from("tiktok_shop_products").select("title").eq("owner_id", owner).eq("in_showcase", true); return productId ? q.neq("product_id", productId) : q; };
  const parts = await Promise.all([head.length >= 20 ? read(q => q.like("title", `${esc(head)}%`)) : null, word ? read(q => q.ilike("title", `%${esc(word)}%`)) : null]);
  if (parts.every(p => !p)) return [];
  if (parts.some(p => p?.error)) return null;
  const rows = { data: parts.flatMap(p => (p?.data ?? []) as { title: string | null }[]) };
  // 18:20 (Llamito matcha / beetroot: other names of the brand were left out by the name key): every one of the brand's
  // names goes, those sharing the longest start with the clip's name first (the phone keeps only those the box fits).
  const flat = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const run = (x: string, y: string) => { let i = 0; while (i < x.length && x[i] === y[i]) i++; return i; };
  const me = flat(mine), meCore = twinKey(mine, searchName, stripFiller, 200);
  const shared = (t: string) => Math.max(run(flat(t), me), run(twinKey(t, searchName, stripFiller, 200), meCore));
  void key;
  return [...new Set(((rows.data ?? []) as { title: string | null }[]).map(r => raw(r.title ?? "")).filter(t => t && t !== mine))]
    .sort((x, y) => shared(y) - shared(x)).slice(0, 30).map(t => t.slice(0, 200));
}

/** The search keeps the clip's own leading word ("LIVE") when no twin's name has it, so its own listing comes first. */
export function twinQuery(title: string, query: string, twins: string[]) {
  const first = title.normalize("NFC").trim().split(/\s+/)[0]?.replace(/[^\p{L}\p{N}+-]+/gu, "") ?? "";
  if (!twins.length || first.length < 2 || query.toLowerCase().includes(first.toLowerCase()) || twins.some(t => t.toLowerCase().includes(first.toLowerCase()))) return query;
  return `${first} ${query}`.slice(0, 60);
}

/** The twins on a TikTok job: the search word kept, and only an agent that tells them apart takes it. */
function withTwins(product: PhoneJobProduct, twins: string[] | null, now: Date): Partial<PhoneJobProduct> {
  if (twins === null) return {};
  return { twinsAt: now.toISOString(), twinsV: 3, ...(twins.length ? { twins, query: twinQuery(product.title ?? "", product.query ?? "", twins), minRev: Math.max(product.minRev ?? 0, TWIN_LISTING_REV) } : {}) };
}

/** What a TikTok job, real or practice, knows about showcase names that look like its product's. */
export async function withLookalikes(admin: SupabaseClient, owner: string, product: PhoneJobProduct, made: { title: string; external_id: string | null }, now = new Date()): Promise<PhoneJobProduct> {
  const [others, twins] = await Promise.all([otherStarts(admin, owner, made.title, made.external_id).catch(() => null), showcaseTwins(admin, owner, made.title, made.external_id).catch(() => null)]);
  return { ...product, ...(others === null ? { sharedStart: true } : others.length ? { otherStarts: others } : {}), ...withTwins(product, twins, now) };
}

/** 28 Dec 17:40: TikTok posts queued before the twins were read get them when they are first handed out (once each). */
async function addTwins(admin: SupabaseClient, owner: string, jobs: { id: string; platform: string; product: PhoneJobProduct | null }[], now: Date) {
  const todo = jobs.filter(j => j.platform === "tiktok" && j.product?.title && j.product.twinsV !== 3 && !j.product.deleteTikTok && !j.product.checkPost).slice(0, 3);
  for (const job of todo) {
    const twins = await showcaseTwins(admin, owner, job.product!.title!, job.product!.tiktokId ?? null).catch(() => null);
    if (twins === null) continue;
    const product = { ...job.product!, ...withTwins(job.product!, twins, now) };
    const saved = await admin.from("phone_post_jobs").update({ product }).eq("owner_id", owner).eq("id", job.id).eq("status", "QUEUED");
    if (!saved.error) job.product = product;
  }
}

/** 30 Dec: a failed live post whose clip may be out anyway: the final button was pressed and the result was never
 * seen (the unconfirmed note), or the PC restarted while it ran. YouTube's daily-limit refusal is not one. */
export const mayBeOut = (note: string | null | undefined) => !!note && !note.includes(YT_DAILY_LIMIT)
  && [UNCONFIRMED_POST_NOTE, "ค้างเพราะคอมรีสตาร์ตระหว่างโพสต์", "เกิดข้อผิดพลาดหลังกดโพสต์", "มือถือค้างหลังกดโพสต์", "กดอัปโหลด Shorts แล้ว"].some(n => note.includes(n));

export async function queuePhoneJob(admin: SupabaseClient, owner: string, input: { clipId: string; target: string; caption: string }) {
  // 16 Dec: real posting once the owner switched it on (Affiliate phone panel); practice runs until then.
  const live = await import("@/features/flow-farm/meta-ai").then(m => m.clipEngine(admin, owner)).then(e => e.phoneLive, () => false);
  const [platform, ...rest] = input.target.split(":");
  const account = rest.join(":");
  const devices = await listPhones(admin, owner);
  if (!phoneTargets(devices).some(target => target.platform === platform && target.account === account)) throw new Error("PHONE_ACCOUNT_UNKNOWN");
  const clip = check(await admin.from("flow_clips").select("id,caption,hashtags").eq("owner_id", owner).eq("id", input.clipId).in("status", ["READY", "SCHEDULED"]).maybeSingle(),
    "flow_clips_unavailable") as { id: string; caption: string | null; hashtags: string[] | null } | null;
  if (!clip) throw new Error("CLIP_NOT_IN_LIBRARY");
  // 30 Dec (coordinator: on 17-18 Dec one YouTube clip went out four times and three others twice): one clip goes to one
  // account of a platform once. A live post already waiting, running or posted there is not queued again (looks and
  // deletions do not count; a failed post may be tried again).
  if (live) {
    const same = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("clip_id", input.clipId)
      .eq("platform", platform).eq("account", account).eq("live", true).in("status", ["QUEUED", "RUNNING", "POSTED"])
      .is("product->checkOf", null).is("product->checkPost", null).is("product->checkVideo", null).is("product->deleteVideo", null).is("product->deleteTikTok", null).is("product->storyOnly", null);
    if (same.error) throw new Error("phone_jobs_unavailable");
    if ((same.count ?? 0) > 0) return;
    // A failed post that may have gone out (the final button was pressed and the result was never seen, or the PC
    // restarted during the run) blocks it too; only a stop before the final button, or the app's own refusal, is retried.
    const failed = await admin.from("phone_post_jobs").select("note").eq("owner_id", owner).eq("clip_id", input.clipId)
      .eq("platform", platform).eq("account", account).eq("live", true).eq("status", "FAILED").limit(20);
    if (failed.error) throw new Error("phone_jobs_unavailable");
    if ((failed.data as { note: string | null }[]).some(row => mayBeOut(row.note))) return;
  }
  // Product clip captions already end with their tags: add only the tags that are missing.
  const base = clip.caption ?? "", tags = (clip.hashtags ?? []).filter(tag => !base.includes(tag)).join(" ");
  let caption = input.caption.trim() || [base, tags].filter(Boolean).join("\n").slice(0, 2200);
  // 16 Dec (Lucky): the clip's product goes with the post: TikTok basket, Shopee product tag, Shopee link elsewhere.
  const made = (await admin.from("product_link_clips").select("platform,external_id,product_url,title,script").eq("owner_id", owner).eq("final_clip_id", input.clipId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle()).data as { platform: string; external_id: string | null; product_url: string | null; title: string; script: { caption?: string; shortName?: string; shopee?: { itemId: string; title: string; link: string; price?: number; rate?: number } } } | null;
  let product: PhoneJobProduct | null = null;
  if (made) {
    const { clipJobProduct, socialCaption } = await import("./phone-product"), carried = await clipJobProduct(made), shopee = carried.shopee;
    product = carried.product;
    if (shopee && ["facebook", "instagram", "youtube"].includes(platform)) caption = await socialCaption(made.script.caption ?? caption, shopee.link);
    // 28 Dec 16:05 (ff93a834): the phone takes TikTok's name box (its first 30 letters) as proof when the clip's title
    // starts with it exactly, unless another showcase product's name starts with what the box shows.
    if (platform === "tiktok" && product) {
      product = await withLookalikes(admin, owner, product, made);
    }
  }
  // 27 Dec: a Shopee post never carries TikTok's own tag.
  if (platform === "shopee") caption = (await import("./phone-product")).shopeeCaption(caption);
  // 28 Dec: a TikTok look or deletion waiting for a person's eye check takes no place in the queue.
  const [waiting, held] = await Promise.all([
    admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"]),
    admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "QUEUED").or("product->deleteTikTok.not.is.null,product->checkPost.not.is.null")]);
  if (waiting.error) throw new Error("phone_jobs_unavailable");
  if ((waiting.count ?? 0) - (held.error ? 0 : held.count ?? 0) >= MAX_QUEUED_PHONE_JOBS) throw new Error("PHONE_QUEUE_FULL");
  check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: input.clipId, platform, account, caption, live, product }),
    "phone_job_not_saved");
}

export async function cancelPhoneJob(admin: SupabaseClient, owner: string, id: string) {
  check(await admin.from("phone_post_jobs").update({ status: "CANCELLED", updated_at: new Date().toISOString(), finished_at: new Date().toISOString() })
    .eq("owner_id", owner).eq("id", id).eq("status", "QUEUED"), "phone_job_not_saved");
}

/**
 * 27 Dec (coordinator: posts went out while a hold was on its way): the phone asks once, just before its final post
 * button, whether this job is held: cancelled on the web, named in a hold list, or its clip held (script->rotation->hold,
 * or a "ระงับไว้" mark).
 */
export async function phoneJobHeld(admin: SupabaseClient, owner: string, jobId: string) {
  const job = (await admin.from("phone_post_jobs").select("id,clip_id,status").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as { id: string; clip_id: string; status: string } | null;
  if (!job) return { hold: false };
  if (job.status === "CANCELLED") return { hold: true, why: "งานนี้ถูกยกเลิกบนเว็บ" };
  if (HOLD_LOOK.some(p => job.id.startsWith(p))) return { hold: true, why: "งานนี้อยู่ในรายการระงับ" };
  const clip = (await admin.from("product_link_clips").select("id,rotation:script->rotation").eq("owner_id", owner).eq("final_clip_id", job.clip_id).limit(1).maybeSingle()).data as
    { id: string; rotation: { hold?: boolean; error?: string } | null } | null;
  if (clip?.rotation?.hold) return { hold: true, why: "คลิปนี้ถูกตั้งระงับไว้" };
  if (clip?.rotation?.error?.startsWith("ระงับไว้")) return { hold: true, why: clip.rotation.error.slice(0, 100) };
  return { hold: false };
}

/** The worker's progress on one job: QUEUED → RUNNING → a final state, or back to QUEUED when the phone dropped off USB before the post began. */
export async function updatePhoneJob(admin: SupabaseClient, owner: string, input: { jobId: string; status: "RUNNING" | "QUEUED" | "DRY_RUN_OK" | "POSTED" | "FAILED"; note?: string }, by: string | null = null) {
  // 30 Dec: whoever starts a job holds it (taken_by: an app phone; empty: a computer); only the holder may report on it.
  // 26 Dec (Lucky: "หาสินค้าไม่เจอ ... อย่าให้เป็นอีก"): a product Shopee does not sell is not a failed post. The clip skips Shopee and is done.
  if (input.status === "FAILED" && input.note?.startsWith("ค้น Shopee ")) {
    const at = new Date().toISOString();
    const skipped = check(await admin.from("phone_post_jobs").update({ status: "CANCELLED", note: `ข้าม Shopee: ไม่มีสินค้าตัวนี้ใน Shopee · ${input.note}`.slice(0, 299), updated_at: at, finished_at: at })
      .eq("owner_id", owner).eq("id", input.jobId).eq("platform", "shopee").in("status", ["QUEUED", "RUNNING"])[by ? "eq" : "is"]("taken_by", by as never).select("clip_id,account,live,product"), "phone_job_not_saved") as { clip_id: string; account: string; live: boolean; product: PhoneJobProduct | null }[];
    if (skipped[0]) {
      await closePostedClip(admin, owner, skipped[0].clip_id).catch(() => {});
      // 26 Dec (Lucky: "ถ้าไม่ตรงหาชิ้นใหม่ลงเลย"): Shopee gets another clip whose product it does sell, instead of one post fewer.
      if (skipped[0].live) {
        await admin.from("phone_post_jobs").update({ product: { ...(skipped[0].product ?? {}), followUp: at } }).eq("owner_id", owner).eq("id", input.jobId);
        const instead = await substituteShopee(admin, owner, skipped[0]).catch(() => null);
        // 27 Dec: no ready clip to take its place: one new clip is made for Shopee only (never for a make-up itself).
        const makeup = instead ? null : await import("@/features/affiliate/rotation")
          .then(m => m.makeShopeeMakeup(admin, owner, { jobId: input.jobId, clipId: skipped[0].clip_id, account: skipped[0].account })).catch(() => null);
        await admin.from("phone_post_jobs").update({ note: `${instead ? `ลง Shopee ด้วยคลิปอื่นแทน: ${instead}` : makeup ? `ทำคลิปใหม่ลง Shopee แทน: ${makeup}` : "ไม่มีคลิปอื่นที่ Shopee มีสินค้าให้ลงแทน"} · ข้าม Shopee: ไม่มีสินค้าตัวนี้ใน Shopee · ${input.note}`.slice(0, 299) })
          .eq("owner_id", owner).eq("id", input.jobId);
      }
      return { ok: true };
    }
  }
  const from = input.status === "RUNNING" ? ["QUEUED"] : input.status === "QUEUED" ? ["RUNNING"] : ["QUEUED", "RUNNING"];
  const finished = input.status === "RUNNING" || input.status === "QUEUED" ? null : new Date().toISOString();
  const change = admin.from("phone_post_jobs").update({ status: input.status, note: input.note ?? null, updated_at: new Date().toISOString(), finished_at: finished,
    ...(input.status === "RUNNING" ? { taken_by: by } : input.status === "QUEUED" ? { taken_by: null } : {}) }).eq("owner_id", owner).eq("id", input.jobId).in("status", from);
  const updated = check(await (input.status === "RUNNING" ? change : by ? change.eq("taken_by", by) : change.is("taken_by", null)).select("id,clip_id,platform,account,caption,product,live"), "phone_job_not_saved") as
    { id: string; clip_id: string; platform: string; account: string; caption: string; product: PhoneJobProduct | null; live: boolean }[];
  // 30 Dec: a phone's own clip (phone-live.ts postOnce) is one post by itself: no retry, no replacement, no other job after it.
  if (updated[0]?.product?.phoneClip) return { ok: true };
  // 27 Dec: a job put back because another app was in front: after 3 times it stops and is flagged, never looping.
  if (input.status === "QUEUED" && updated[0] && /มีคนใช้มือถืออยู่/.test(input.note ?? "")) {
    const times = (updated[0].product?.inUse ?? 0) + 1;
    const app = /แอป ([\w.]+)/.exec(input.note ?? "")?.[1] ?? "?";
    if (times >= 3) {
      const at = new Date().toISOString();
      await admin.from("phone_post_jobs").update({ status: "FAILED", finished_at: at, updated_at: at, product: { ...updated[0].product, inUse: times },
        note: `⚠️ หยุดไว้: เจอแอปอื่นอยู่หน้าจอ 3 ครั้ง (${app}) ไม่ได้โพสต์ เช็กว่ามีคนใช้มือถือหรือระบบเข้าใจผิด`.slice(0, 299) }).eq("owner_id", owner).eq("id", updated[0].id);
    } else {
      await admin.from("phone_post_jobs").update({ product: { ...updated[0].product, inUse: times } }).eq("owner_id", owner).eq("id", updated[0].id);
    }
  }
  if (input.status === "POSTED" && updated[0]) await closePostedClip(admin, owner, updated[0].clip_id).catch(() => {});
  // 28 Dec: the Shopee pin check and a deletion's replacement first, before the other follow-ups (a restart cut it off once).
  if (updated[0]?.platform === "shopee" && ["POSTED", "DRY_RUN_OK", "FAILED"].includes(input.status)) await checkShopeePin(admin, owner, updated[0], input.status, input.note ?? "").catch(() => {});
  if (updated[0] && ["POSTED", "DRY_RUN_OK", "FAILED"].includes(input.status)) await checkTikTokPosts(admin, owner, updated[0], input.status, input.note ?? "").catch(() => {});
  if (updated[0] && ["POSTED", "DRY_RUN_OK", "FAILED"].includes(input.status)) await lookAtUnsurePins(admin, owner).catch(() => {});
  if (updated[0] && ["POSTED", "DRY_RUN_OK", "FAILED"].includes(input.status)) await postAgainOnce(admin, owner).catch(e => console.error("[phone] post again", e));
  if (updated[0] && ["POSTED", "DRY_RUN_OK", "FAILED"].includes(input.status)) await queueListedDeletions(admin, owner, input.status === "POSTED" && !updated[0].product?.checkOf).catch(() => {});
  if (updated[0]?.platform === "tiktok" && input.status === "DRY_RUN_OK" && updated[0].product?.deleteTikTok && !updated[0].product.deleteTikTok.look && updated[0].product.checkOf
    && input.note?.startsWith("ลบโพสต์ TikTok ที่ผิดแล้ว") && input.note.includes(WALK_SETTLED)) await markDeleted(admin, owner, updated[0].product.checkOf).catch(() => {});
  // 27 Dec: a job the phone found held just before posting: its place is filled like a hold's (TikTok: a new clip;
  // Shopee: a Shopee-only clip).
  if (input.status === "FAILED" && updated[0] && input.note?.includes("ระงับก่อนกดโพสต์") && !input.note.includes("กดโพสต์แล้วแต่ยังค้างหน้าแคปชัน")) {
    const rotation = await import("@/features/affiliate/rotation");
    if (updated[0].platform === "tiktok") await rotation.replaceFailedClip(admin, owner, updated[0].clip_id).catch(() => null);
    if (updated[0].platform === "shopee") await rotation.makeShopeeMakeup(admin, owner, { jobId: input.jobId, clipId: updated[0].clip_id, account: updated[0].account }).catch(() => null);
  } else
  // 27 Dec (ECOgarden table: TikTok would not let the account sell it): no retry; another product takes the place.
  if (input.status === "FAILED" && updated[0]?.platform === "tiktok" && (tiktokRefusedNote(input.note) || TIKTOK_REFUSED_JOBS.some(p => input.jobId.startsWith(p)))) {
    const { replaceFailedClip } = await import("@/features/affiliate/rotation");
    const replaced = await replaceFailedClip(admin, owner, updated[0].clip_id).catch(() => null);
    if (replaced) await admin.from("phone_post_jobs").update({ note: `${replaced} · ${input.note}`.slice(0, 300) }).eq("owner_id", owner).eq("id", input.jobId);
  } else if (input.status === "FAILED" && updated[0]?.platform === "tiktok" && productMissingNote(input.note)) await retrySameAccount(admin, owner, updated[0], input.note ?? "").catch(() => {});
  else if (input.status === "FAILED" && updated[0]?.platform === "tiktok" && guardStop(input.note)) await postAgainAfterGuard(admin, owner, updated[0].id).catch(e => console.error("[phone] guard again", e));
  else if (input.status === "FAILED" && updated[0]?.platform === "shopee" && shopeeEarlyStop(input.note)) await postAgainAfterGuard(admin, owner, updated[0].id).catch(e => console.error("[phone] shopee again", e));
  return { ok: updated.length > 0 };
}

/** 28 Dec 15:17 (9c0cddb1, ปิ๊งปิ๊ง on lunarissie: a banner, then another search in the box with no focus): the phone's
 * typing guard stops a job before anything is typed or posted. */
const GUARD_STOPS = ["ช่องที่จะพิมพ์ไม่ได้อยู่ในโฟกัส", "แถบข้อความเด้งทับหน้าจอไม่หายไป", "มีหน้าแชทเปิดขึ้นมาโดยไม่ได้ตั้งใจ"];
export const guardStop = (note: string | null | undefined) => !!note && GUARD_STOPS.some(g => note.includes(g));
/** 28 Dec 22:35 (ce660bd9 perfume 83b443f1, 5da44b34 FUNFOOX: "หาปุ่มคลังภาพไม่เจอ", nothing posted): a Shopee post
 * that stopped before its clip was picked (or before its product page opened) goes once more with the same clip (the phone taps create again from rev 179). */
// 28 Dec 23:00 (Deerma T30W XT a9d4bcc4): the product page never opened; nothing was posted either.
const SHOPEE_EARLY_STOPS = ["หาแท็บ Live & Video ไม่เจอ", "หาปุ่มคลังภาพไม่เจอ", "เลือกวิดีโอไม่ได้", "กดเพิ่มสินค้าแล้วหน้าเลือกสินค้าไม่เปิด"];
export const shopeeEarlyStop = (note: string | null | undefined) => !!note && !note.includes("กดโพสต์แล้วแต่ยังค้างหน้าแคปชัน") && SHOPEE_EARLY_STOPS.some(g => note.includes(g));
const SHOPEE_CREATE_REV = 179;
/** Stopped before posting: the same clip goes once more on the same account, as it was (not counted as a try). */
// 29 Dec 00:55 (Lucky: "ลงตัวแก้อย่างเดียว"): the fixes go live with no extra posts; tonight's stopped Shopee posts
// (ce660bd9 perfume, 5da44b34 FUNFOOX, a9d4bcc4 Deerma) are not listed here and are never queued again by this.
const GUARD_AGAIN_NOW = ["9c0cddb1"];
/** 28 Dec 16:05 (ff93a834, ปิ๊งปิ๊ง on lunarissie: the right product refused, its name box read too short): its third try
 * fed0be5f goes once more if it fails the same way before rev 173 is live, for an agent on 173 or later. */
const PROD_AGAIN_NOW = ["fed0be5f"];
const PROD_REFUSED = "สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป";
/** 29 Dec 20:41 (Lunio pillow: TikTok's "สินค้าไม่พร้อมจำหน่าย · มีข้อจำกัดโปรโมชั่นแบบชั่วคราว" box, read before rev 186): these
 * tries end as a refusal whatever their note says: no further try, another product takes the place. */
export const TIKTOK_REFUSED_JOBS = ["bef71963", "eff7d5ac"];
/** 30 Dec (Anchi bicycle, practice 0.24): TikTok refusing a product, in the phone's words. Older agents stopped on the
 * shop page or on the refusal box itself without the "ไม่ให้ปัก" line; those are refusals too. */
export const TIKTOK_REFUSED_NOTES = ["TikTok ไม่ให้ปักสินค้านี้", "สินค้าไม่พร้อมจำหน่าย", "กดเพิ่มสินค้าแล้วเปิดหน้าร้านค้าแทนหน้าโพสต์", "ไม่มีสิทธิ์ในการรับค่าคอมมิชชั่น"];
/** 30 Dec 12:01 (HAN RIVER 12L on rosierachel._): rev 189 took TikTok's own wordless "เพิ่มสินค้าหรือไม่" box for a refusal.
 * Those stops carry this phrase; they are no refusal, so the product is neither rested nor counted against. */
export const FALSE_REFUSAL = "(น่าจะเป็นสินค้าไม่พร้อมจำหน่าย)";
export const tiktokRefusedNote = (note: string | null | undefined) => !!note && !note.includes(FALSE_REFUSAL) && TIKTOK_REFUSED_NOTES.some(t => note.includes(t));
export async function postAgainAfterGuard(admin: SupabaseClient, owner: string, jobId: string, listed = false) {
  const job = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,live,status,note,product").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as
    { id: string; clip_id: string; platform: string; account: string; caption: string; live: boolean; status: string; note: string | null; product: PhoneJobProduct | null } | null;
  const p = job?.product;
  const early = job?.platform === "shopee" && shopeeEarlyStop(job.note);
  if (!job || !(job.platform === "tiktok" || early) || job.status !== "FAILED" || !(guardStop(job.note) || early || (listed && !!job.note?.includes(PROD_REFUSED))) || p?.guardAgain || p?.guardAgainOf || p?.checkOf || p?.checkPost || p?.deleteTikTok || p?.deleteVideo || p?.checkVideo) return false;
  // Never a second post: no other job of this clip on this account waits, runs or went out.
  const others = (await admin.from("phone_post_jobs").select("id,status").eq("owner_id", owner).eq("clip_id", job.clip_id).eq("platform", job.platform).eq("account", job.account)
    .in("status", ["QUEUED", "RUNNING", "POSTED", "DRY_RUN_OK"]).limit(5));
  if (others.error || (others.data ?? []).length) return false;
  // A Shopee place already being filled by a make-up is not posted a second time.
  if (early) {
    const makeup = await admin.from("product_link_clips").select("id,status,held:script->rotation->>error").eq("owner_id", owner).eq("script->rotation->shopeeOnly->>forJob", job.id).limit(5);
    if (makeup.error || ((makeup.data ?? []) as { status: string; held: string | null }[]).some(m => !["FAILED", "REJECTED"].includes(m.status) && !m.held)) return false;
  }
  const at = new Date().toISOString();
  const claimed = (await admin.from("phone_post_jobs").update({ product: { ...(p ?? {}), guardAgain: at } }).eq("owner_id", owner).eq("id", job.id).is("product->guardAgain", null).select("id")).data;
  if (!claimed?.length) return false;
  const { guardAgain: _g, ...product } = p ?? {};
  void _g;
  check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: job.clip_id, platform: job.platform, account: job.account, caption: job.caption, live: job.live,
    product: { ...product, guardAgainOf: job.id, ...(early ? { minRev: Math.max(product.minRev ?? 0, SHOPEE_CREATE_REV) } : listed ? { minRev: (await import("./contracts")).RAW_CUT_REV } : {}) } }), "phone_job_not_saved");
  await admin.from("phone_post_jobs").update({ note: `ลงใหม่อีกครั้งที่บัญชีเดิม (หยุดก่อนโพสต์ ไม่นับเป็นครั้งที่ลอง) · ${job.note ?? ""}`.slice(0, 299) }).eq("owner_id", owner).eq("id", job.id);
  return true;
}

/**
 * 26 Dec (the 13:29 LUKA post was marked posted but is not on @rosierachel._'s profile): a live TikTok post counts as
 * up only once the phone saw it on the profile. Each finished job queues a look-only check of that account's posts
 * that are 10 minutes to 1 day old and not yet seen; a post still missing after a later second look (TikTok may be
 * processing or reviewing it) is flagged "⚠️ ไม่ขึ้นโปรไฟล์". Checks run between posts, so they add no phone rush.
 */
/**
 * 27 Dec (straightener job ed431b63: its pin was "unknown" and no look was queued, its caption's first line had one
 * word): any live Shopee post since CHECK_FROM whose pin is not known to be right gets one look-only check, oldest first,
 * with at most one open at a time.
 */
const LOOK_AGAIN = ["ed431b63"];
async function lookAtUnsurePins(admin: SupabaseClient, owner: string) {
  // 28 Dec: only when nothing waits (posts first); a TikTok look held for a person's eye check does not count.
  const open = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"])
    .is("product->deleteTikTok", null).is("product->checkPost", null);
  if (open.error || (open.count ?? 0) > 0) return;
  const rows = check(await admin.from("phone_post_jobs").select("id,clip_id,account,caption,product").eq("owner_id", owner).eq("platform", "shopee").eq("live", true)
    .eq("status", "POSTED").gte("finished_at", CHECK_FROM).in("product->>pinCheck", ["unknown", "wrong"]).order("finished_at", { ascending: true }).limit(20), "phone_jobs_unavailable") as
    Array<{ id: string; clip_id: string; account: string; caption: string; product: PhoneJobProduct | null }>;
  if (!rows.length) return;
  const looked = check(await admin.from("phone_post_jobs").select("product->>checkOf").eq("owner_id", owner).eq("platform", "shopee")
    .in("product->>checkOf", rows.map(r => r.id)).limit(100), "phone_jobs_unavailable") as Array<{ checkOf: string | null }>;
  const looks = (id: string) => looked.filter(r => r.checkOf === id).length;
  // 27 Dec: the straightener's first look could not open its options sheet: it is looked at once more.
  const next = rows.find(r => looks(r.id) === 0 && !r.product?.pinCheckedAt) ?? rows.find(r => LOOK_AGAIN.some(p => r.id.startsWith(p)) && looks(r.id) < 2);
  if (!next) return;
  const { brandOf, checkPhrases } = await import("./pin-check");
  const title = next.product?.title ?? next.product?.query ?? "", has = checkPhrases(next.caption);
  if (has.length < 2) return;
  check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: next.clip_id, platform: "shopee", account: next.account, caption: next.caption, live: false,
    product: { title, checkOf: next.id, checkVideo: { has, hasNot: [], basket: brandOf(title) } } }), "phone_job_not_saved");
}

async function checkTikTokPosts(admin: SupabaseClient, owner: string, job: ShopeeJob, status: string, note: string) {
  const product = job.product ?? {};
  if (job.platform === "tiktok" && product.checkPost?.of) {
    // 28 Dec (coordinator): a "missing" without the settled-walk mark (rev 164/165 could count a post it never moved to)
    // is no answer, like "not reached".
    const seen = status === "DRY_RUN_OK" && /ขึ้นโปรไฟล์แล้ว/.test(note), missing = status === "DRY_RUN_OK" && /ยังไม่เห็นโพสต์/.test(note) && note.includes(WALK_SETTLED);
    const original = check(await admin.from("phone_post_jobs").select("id,product,note").eq("owner_id", owner).eq("id", product.checkPost.of).maybeSingle(), "phone_jobs_unavailable") as
      { id: string; product: PhoneJobProduct | null; note: string | null } | null;
    if (!original || status !== "DRY_RUN_OK") return;
    if (!seen && !missing) { // "not reached" is no answer: another look in 30 minutes, given up after the second
      const far = (original.product?.postFar ?? 0) + 1;
      await admin.from("phone_post_jobs").update({ product: { ...original.product, postFar: far, postCheckedAt: new Date().toISOString(), ...(far >= 2 ? { postCheck: "unknown" } : {}) } })
        .eq("owner_id", owner).eq("id", original.id);
      return;
    }
    const looks = (original.product?.postLooks ?? 0) + 1;
    const postCheck = seen ? "up" : looks >= 2 ? "missing" : "pending";
    await admin.from("phone_post_jobs").update({ product: { ...original.product, postCheck, postLooks: looks, postCheckedAt: new Date().toISOString() },
      ...(postCheck === "missing" ? { note: `⚠️ ไม่ขึ้นโปรไฟล์: มือถือเช็ก 2 รอบแล้วไม่เห็นโพสต์นี้ในโปรไฟล์ · ${original.note ?? ""}`.slice(0, 299) } : {}) })
      .eq("owner_id", owner).eq("id", original.id);
    return;
  }
  // 27 Dec: any finished job is the clock (a Shopee post, the other account's post), so a post is looked at about 10
  // minutes after it went out, not only when its own account posts again an hour later.
  const now = Date.now();
  const posts = check(await admin.from("phone_post_jobs").select("id,clip_id,account,caption,product,finished_at").eq("owner_id", owner).eq("platform", "tiktok")
    .eq("status", "POSTED").eq("live", true).gte("finished_at", new Date(Math.max(now - 86_400_000, Date.parse(CHECK_FROM))).toISOString())
    .order("finished_at", { ascending: true }).limit(60), "phone_jobs_unavailable") as { id: string; clip_id: string; account: string; caption: string; product: PhoneJobProduct | null; finished_at: string }[];
  const { checkPhrases } = await import("./pin-check");
  const ripe = Date.now() - 10 * 60_000;
  // A second look waits at least 30 minutes after the first; one check job at a time per account.
  const due = new Map<string, (typeof posts)[number]>();
  for (const p of posts) if (!due.has(p.account) && Date.parse(p.finished_at) <= ripe && !["up", "missing", "unknown"].includes(p.product?.postCheck ?? "")
    && (!p.product?.postCheckedAt || now - Date.parse(p.product.postCheckedAt) > 30 * 60_000) && checkPhrases(p.caption).length >= 2) due.set(p.account, p);
  if (!due.size) return;
  // 28 Dec (coordinator): a look only when no post waits (posts first).
  const waitingPosts = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"])
    .is("product->checkOf", null).is("product->checkPost", null).is("product->checkVideo", null).is("product->deleteVideo", null).is("product->deleteTikTok", null);
  if (waitingPosts.error || (waitingPosts.count ?? 0) > 0) return;
  const open = check(await admin.from("phone_post_jobs").select("account").eq("owner_id", owner).eq("platform", "tiktok").in("status", ["QUEUED", "RUNNING"])
    .not("product->checkPost", "is", null).limit(20), "phone_jobs_unavailable") as { account: string }[];
  for (const [account, post] of due) {
    if (open.some(o => o.account === account)) continue;
    // How many of this account's posts came after it: the phone looks that far down the profile (else "not reached").
    const newer = posts.filter(p => p.account === account && p.finished_at > post.finished_at).length;
    check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: post.clip_id, platform: "tiktok", account, caption: post.caption, live: false,
      product: { title: post.product?.title, checkPost: { of: post.id, has: checkPhrases(post.caption), newer } } }), "phone_job_not_saved");
  }
}

/**
 * 27 Dec 22:30 (Lucky, answering the card that listed these posts: "ให้ระบบลบออโต้เลยแล้วหาคลิปใหม่มาลง"): wrong posts to
 * delete, one deletion at a time. The phone deletes only when exactly one video shows the caption's phrases, the extra
 * words and the basket words (or no basket at all), and the post's age. TikTok runs look-only first (look: true).
 */
/** 28 Dec 12:25 (coordinator: the suitcase's deletion follows only after its look): the TikTok posts a listed deletion
 * still has a try left for (the run stays open for them until 22:00, see replaceDeletedTikTok). */
export async function listedTikTokTriesLeft(admin: SupabaseClient, owner: string) {
  const entries = LISTED_DELETIONS.filter(e => !e.look && !e.menuOnly && !e.gone);
  const rows = (await admin.from("phone_post_jobs").select("id,product").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "POSTED").gte("finished_at", "2026-12-24T00:00:00Z").limit(2000)).data as { id: string; product: PhoneJobProduct | null }[] | null;
  const tried = (await admin.from("phone_post_jobs").select("status,checkOf:product->>checkOf,look:product->deleteTikTok->>look,menu:product->deleteTikTok->>menuOnly,note,created_at").eq("owner_id", owner)
    .eq("platform", "tiktok").not("product->deleteTikTok", "is", null).gte("created_at", "2026-12-27T15:00:00Z").limit(200)).data as { status: string; checkOf: string | null; look: string | null; menu: string | null; note: string | null; created_at: string }[] | null;
  const left = new Set<string>();
  if (!rows || !tried) return left;
  for (const entry of entries) {
    const original = rows.find(r => r.id.startsWith(entry.job));
    if (!original || original.product?.deleted) continue;
    // 29 Dec 22:16: one cancelled by the day-end clean-up was never a go.
    const goes = tried.filter(t => t.checkOf === original.id && t.look !== "true" && t.menu !== "true" && !(t.status === "CANCELLED" && t.note?.startsWith("งานค้างจากวันก่อน")));
    if (goes.length >= (entry.maxGoes ?? 2) || goes.some(t => t.status === "DRY_RUN_OK")) continue;
    if (goes.some(t => t.created_at >= "2026-12-27T23:00:00Z" && t.note?.startsWith("กดลบแล้ว"))) continue;
    left.add(original.id);
  }
  return left;
}

/** 29 Dec 22:30: the agent whose TikTok delete keeps the menu row's height and knows more of its labels. */
export const KERA_ROW_REV = 187;
export const LISTED_DELETIONS: Array<{ job: string; onVideo?: string[]; has?: string[]; only?: string[]; hasNot?: string[]; noBasket?: boolean; look?: boolean; menuOnly?: boolean; menuRun?: number; afterMenu?: boolean; menuEye?: boolean; maxGoes?: number; rowTap?: boolean; walkProved?: boolean; reach?: number; newer?: number; gone?: boolean; provedBy?: string; why?: string; exact?: boolean; until?: number; minRev?: number; minAt?: number; paused?: boolean; when?: (p: PhoneJobProduct | null) => boolean }> = [
  // 28 Dec 03:46 (job ef3d1c62): the usmile P10 clip went out with the Y1S basket ("_models_of" ignored "P10"); deleted
  // and replaced by Lucky's standing rule. First in the list: it sits near the top of the profile.
  { job: "ef3d1c62", onVideo: ["usmile Y1S"], has: ["usmile P10"] },
  // 22:44: the table is no longer on the profile (deleted by hand, or held back by TikTok): its place counts as empty.
  { job: "ac443851", gone: true },
  // Found by the look-only run (first video, basket "Tpartner กระเป๋าเดินทาง"): deleted with exactly these words.
  // 23:49: the deletion found the post but no menu button; this run opens the menu ("แชร์วิดีโอ…" at the right edge) and stops before ลบ.
  // 28 Dec 00:36: the menu opened on the right post but ลบ is further along the sheet's bottom row: a second menu-only run
  // swipes that row; the real deletion goes only after it reports that it saw ลบ.
  { job: "5a4c9bc5", paused: true, until: Date.parse("2026-12-30T17:00:00Z"), menuOnly: true, menuRun: 2, onVideo: ["Tpartner กระเป๋าเดินทาง"], only: ["กระเป๋าเดินทาง Tpartner 20/24/29 นิ้ว", "สายเที่ยวต้องมีติดบ้าน"], newer: 6 },
  // 28 Dec 01:27: the real run stopped safely at TikTok's own "ลบ" sheet (two rows); rev 151 presses only its red ลบ row.
  // 28 Dec 02:17 (19d97f6e tapped the red ลบ word, the post stayed): one more go only, opened afresh, looking first, then
  // tapping the clickable row and saving the screen 1, 3 and 6 s after; if it stays, no more goes until those are read.
  // 28 Dec 03:15 (17d265f9 stopped at a two-button "ลบ"/"ยกเลิก" sheet, nothing tapped): a fifth go, which accepts that
  // form too (rev 157). 28 Dec 06:20 (d04e9ba7: the post was 7th, below the first screen): a sixth go on rev 164, which
  // walks the account's posts in the player; the last one for this post.
  { job: "5a4c9bc5", paused: true, until: Date.parse("2026-12-30T17:00:00Z"), afterMenu: true, maxGoes: 7, rowTap: true, walkProved: true, onVideo: ["Tpartner กระเป๋าเดินทาง"], only: ["กระเป๋าเดินทาง Tpartner 20/24/29 นิ้ว", "สายเที่ยวต้องมีติดบ้าน"], newer: 6 },
  // 27 Dec (the phone thread): look-only reads of the baskets of two posts whose Shopee or TikTok item may be another model.
  // 28 Dec 01:56 (3d906aaf stopped at the 18th video, still on "1 วันที่แล้ว"; the post went up 25 Dec 20:31): a Shopee
  // look-only run (checkVideo: nothing is deleted) that goes 60 videos down and needs the caption's own first line, as
  // "KULTHIRA" and "สินค้า" fit other KULTHIRA posts too. It reports the basket strip; posted before 27 Dec, so a wrong
  // strip is only flagged, never deleted by itself.
  // 28 Dec 05:08 (2d734cd9 reached it, but the panel was closed and no strip showed): a third look (rev 162 plays the video
  // and opens the panel again). Wrong under Lucky's rule when the strip is Cotton Two tone (the wrong match saved on it)
  // or there is no basket: then the deletions below go, with the usual checks.
  { job: "6eede449", look: true, exact: true, reach: 60, maxGoes: 3 },
  { job: "6eede449", exact: true, onVideo: ["Cotton Two tone"], when: p => p?.pinCheck === "wrong" && /two\s*tone/i.test(p?.pinnedTitle ?? "") },
  { job: "6eede449", exact: true, noBasket: true, when: p => (p?.basketMisses ?? 0) >= 1 && p?.pinCheck === "unknown" },
  // Deleted on 26 Dec by the phone (jobs 3fb0e0bf at 04:49 and b0165041 at 23:03); their rows still said POSTED.
  { job: "c1038dc6", gone: true, why: "ลบโพสต์นี้แล้วเมื่อ 26 ธ.ค. 04:49 (งาน 3fb0e0bf)" },
  { job: "e286ec8a", gone: true, why: "ลบโพสต์นี้แล้วเมื่อ 26 ธ.ค. 23:03 (งาน b0165041)" },
  { job: "c703134d", onVideo: ["Acer OSK221"], look: true, newer: 6 },
  { job: "aa8f41f0", onVideo: ["Acer OSK221"] },
  { job: "ed431b63", onVideo: ["เครื่องหนีบผมช่าง", "9928"], has: ["เครื่องหนีบร้อยล้าน"] },
  { job: "991fc6f6", onVideo: ["KULTHIRA ชุดเครื่องนอน", "รุ่น cotton เกรดพรีเมี่ยม"], hasNot: ["ปักลายซูพีเรีย"] },
  { job: "82d96fc1", onVideo: ["Mellow Line Collection"] },
  // 28 Dec 08:09 (coordinator): Clover leaf 6eede449 went out 2.5 h before it with "สินค้า KULTHIRA" and the same Two tone
  // item saved: a page that says "Clover leaf" is that post, never this one.
  { job: "67ffbd35", onVideo: ["Cotton Two tone"], reach: 45, hasNot: ["Clover leaf"] },
  { job: "35ff0b7c", onVideo: ["Gehoo รุ่นที่ 11"] },
  { job: "fe36365d", onVideo: ["RIFOAM จักรยานออกกำลังกาย"], reach: 45 },
  // 28 Dec: no strip to tell it by, so its caption's own first line is required too.
  { job: "80dab13b", noBasket: true, exact: true, has: ["Century", "แบรนด์เยอรมัน"] },
  // 28 Dec 14:28 (Lucky: no intimate products, "ไม่เอา ข้ามให้หมด"; the clip shows a big bottle, the product is a 10 ml pen
  // spray): QUEENBERRY's Shopee post, handed out at 14:18 before the answer, is deleted if it went out; its place gets
  // another product through the place pass. Nothing happens if the job did not post.
  { job: "fa3c62cb", exact: true, onVideo: ["QUEENBERRY"] },
  // 28 Dec 15:10 (coordinator, from the phone's screens: QUEENBERRY was gone at 15:05 and the posts below it each moved up
  // one place; job 24b7e69a ended FAILED only because its check after the tap stayed on NAWANNA): counted as deleted, and
  // its place gets one replacement through the place pass, between the run's own clips. Never a second deletion.
  // 29 Dec 15:15 (coordinator: BioActive+ Liquid Kera clip 3d92a003 shows one box of another design and glass vials,
  // the listing sells five boxes of plastic tubes): the TikTok post c49f2e1b on lunarissie, already running when it
  // was held, is deleted if it went out; nothing happens if it did not post.
  // 29 Dec 18:00 (435c6729: the strip reads "[Promotion Kera 5 กล่อง ] BioA…"): the basket word is what the strip shows.
  // 29 Dec 16:19 (3ff73307 never reached the profile: the account list stayed open, then the sign-in page): one more
  // go, only for the agent that closes the list first (ACCOUNT_LIST_REV), until the same end as Lefant's.
  // 29 Dec 22:35: the suitcase (above) is paused again until Kera's menu-only screens have been read.
  // 29 Dec 22:30 (coordinator: 9c23dcc8 found the post twice, but the menu row walk stopped before ลบ): on rev 187 (the
  // row's height kept, more of its labels), one menu-only run first, which swipes to ลบ, saves the screen and presses
  // nothing (not a go); the last real go only once that run saw ลบ, tapping its row (rowTap) like the suitcase.
  // 29 Dec 23:40 (coordinator: the post was deleted at about 23:39 from PC Luck and the profile checked afterwards):
  // closed. It is marked deleted once (gone) and any job still queued for it waits apart, never handed out (paused).
  { job: "c49f2e1b", gone: true, why: "ลบโพสต์ Kera ที่ผิดแล้วจาก PC Luck ราว 23:39 และเช็กโปรไฟล์แล้ว", until: Date.parse("2026-12-30T17:00:00Z") },
  { job: "c49f2e1b", paused: true },
  // 29 Dec 16:15 (coordinator: Lefant robot vacuum, Shopee post of 28 Dec 23:56: the clip shows another robot's shape, the
  // pinned item is right; Lucky was told it would be deleted and replaced): matched by its caption's first line and the
  // pinned name, never by place; its place gets one Shopee replacement, made held for a look.
  { job: "19af9b93", exact: true, onVideo: ["Lefant"], until: Date.parse("2026-12-30T17:00:00Z"),
    // 29 Dec 17:03 (f617ffb8 opened 8 from the counted place 11; clips not in our records sit on top): goes on down to
    // 30 videos, or until one is older than the post, on rev 182; two goes left after the misses.
    // 29 Dec 18:12 (coordinator): paused until the search goes by the videos' own numbers.
    paused: true, maxGoes: 6, minRev: 182,
    // 29 Dec 17:31 (7300b024 opened 30, the last our Arboleaf of 14:54; about 27 of them not ours; Lefant about 36th):
    // passes the newest 30 without opening them, then opens up to 25; two more goes (the misses never reached it).
    minAt: 34, reach: 25 },
  { job: "fa3c62cb", gone: true, provedBy: "24b7e69a", why: "ลบโพสต์นี้แล้ว 28 ธ.ค. 15:05 (งาน 24b7e69a กดลบแล้ว ภาพหน้าจอยืนยันว่าหายไป) หาสินค้าอื่นลงแทน" },
];
const LISTED_UNTIL = Date.parse("2026-12-29T17:00:00Z");

/** 29 Dec 18:25 (coordinator: Lefant's try ended at video 54; ten of our posts that should follow Ninja, video 41, were not
 * there): one look-only pass over that account's Shopee list, videos 40 to 90, reading each one's number, caption and
 * age. It has no way to the delete menu (phone_agent.py cmd_shopee_survey), is queued once, and goes out only when
 * nothing else waits or runs. */
/** 29 Dec 20:05: how long a Shopee post with no confirmed item may wait for its clip's lookup. */
export const SHOPEE_ITEM_WAIT_MS = 60 * 60_000;
export const SHOPEE_SURVEY = { of: "19af9b93", after: "c49f2e1b", afterFrom: "2026-12-29T11:30:00Z", from: 40, to: 90, minRev: 184, until: Date.parse("2026-12-31T17:00:00Z") };
let surveyQueued = false;

export async function queueShopeeSurvey(admin: SupabaseClient, owner: string, now = Date.now()) {
  if (surveyQueued || now > SHOPEE_SURVEY.until) return;
  const of = SHOPEE_SURVEY.of;
  const [mine, original] = await Promise.all([
    admin.from("phone_post_jobs").select("id").eq("owner_id", owner).not("product->surveyVideos", "is", null).limit(1),
    admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,product").eq("owner_id", owner).eq("platform", "shopee").eq("status", "POSTED")
      .gte("id", `${of}-0000-0000-0000-000000000000`).lte("id", `${of}-ffff-ffff-ffff-ffffffffffff`).limit(1)]);
  if (mine.error || original.error) return;
  if (mine.data?.length) { surveyQueued = true; return; }
  // 29 Dec 18:35 (coordinator): after Kera's deletion has had its turn, when one is waiting.
  const kera = await admin.from("phone_post_jobs").select("status").eq("owner_id", owner).like("product->>checkOf", `${SHOPEE_SURVEY.after}%`)
    .not("product->deleteTikTok", "is", null).gte("created_at", SHOPEE_SURVEY.afterFrom).limit(20);
  if (kera.error || ((kera.data ?? []) as { status: string }[]).some(r => ["QUEUED", "RUNNING"].includes(r.status))) return;
  const row = original.data?.[0] as { id: string; clip_id: string; platform: string; account: string; caption: string; product: PhoneJobProduct | null } | undefined;
  if (!row) return;
  check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: row.clip_id, platform: "shopee", account: row.account, caption: "", live: false,
    product: { title: row.product?.title, checkOf: row.id, surveyVideos: { from: SHOPEE_SURVEY.from, to: SHOPEE_SURVEY.to }, minRev: SHOPEE_SURVEY.minRev } }), "phone_job_not_saved");
  surveyQueued = true;
}

/** 29 Dec 19:45 (coordinator; Lucky: "shopee ก็ดึงสินค้าขายดี shopee", read from the app): one look-only read of Shopee's
 * best sellers (phone_agent.py runs shopee_offers.py, which never adds or posts). Queued only after the survey has
 * ended and no Kera deletion waits, late in the evening (22:00-23:40 Thai) or early in the morning (05:00-09:00 Thai),
 * and handed out only as the sole job with nothing running (surveyMayGo). One that ends well is never made again;
 * at most three in all. */
export const SHOPEE_OFFERS = { screens: 6, minRev: 185, from: Date.parse("2026-12-29T15:00:00Z"), until: Date.parse("2026-12-31T17:00:00Z") };
let offersDone = false;

export function offersWindow(now: number) {
  const thai = new Date(now + 7 * 3_600_000), m = thai.getUTCHours() * 60 + thai.getUTCMinutes();
  return (m >= 22 * 60 && m < 23 * 60 + 40) || (m >= 5 * 60 && m < 9 * 60);
}

export async function queueShopeeOffers(admin: SupabaseClient, owner: string, now = Date.now()) {
  if (offersDone || now < SHOPEE_OFFERS.from || now > SHOPEE_OFFERS.until || !offersWindow(now)) return;
  const [mine, survey, kera] = await Promise.all([
    admin.from("phone_post_jobs").select("status").eq("owner_id", owner).not("product->shopeeOffers", "is", null).limit(10),
    admin.from("phone_post_jobs").select("clip_id,account,status,checkOf:product->>checkOf").eq("owner_id", owner).not("product->surveyVideos", "is", null).limit(1),
    admin.from("phone_post_jobs").select("status").eq("owner_id", owner).like("product->>checkOf", `${SHOPEE_SURVEY.after}%`).in("status", ["QUEUED", "RUNNING"]).limit(1)]);
  if (mine.error || survey.error || kera.error) return;
  const runs = (mine.data ?? []) as { status: string }[];
  if (runs.some(r => r.status === "DRY_RUN_OK") || runs.length >= 3) { offersDone = true; return; }
  if (runs.some(r => ["QUEUED", "RUNNING"].includes(r.status)) || kera.data?.length) return;
  const sv = (survey.data ?? [])[0] as { clip_id: string; account: string; status: string; checkOf: string | null } | undefined;
  if (!sv || !["DRY_RUN_OK", "FAILED", "CANCELLED"].includes(sv.status) || !sv.checkOf) return;
  check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: sv.clip_id, platform: "shopee", account: sv.account, caption: "", live: false, status: "QUEUED",
    product: { title: "อ่านสินค้าขายดี Shopee (แค่ดู)", checkOf: sv.checkOf, shopeeOffers: { screens: SHOPEE_OFFERS.screens }, minRev: SHOPEE_OFFERS.minRev } }), "phone_job_not_saved");
}

/** The survey goes out only as the sole job, with no job running for the owner (it gives way to every post). */
export function surveyMayGo(queued: { product: PhoneJobProduct | null }[], running: number) {
  return running === 0 && queued.length > 0 && queued.every(j => !!(j.product?.surveyVideos || j.product?.shopeeOffers));
}
/** 29 Dec (Lefant f617ffb8): how far down a listed Shopee deletion goes from its counted place (rev 182 stops sooner
 * once a video is older than the post). */
const LISTED_SHOPEE_REACH = 30;

export async function queueListedDeletions(admin: SupabaseClient, owner: string, afterPost = false) {
  // 29 Dec: an entry may run later than the list (its own until).
  if (Date.now() > Math.max(LISTED_UNTIL, ...LISTED_DELETIONS.map(e => e.until ?? 0))) return;
  // 27 Dec: one deletion at a time, queued after a finished post (it then goes first, see workerPhoneState) or when the
  // phone has nothing to do; a long one (an old Shopee post far down the list) only when nothing waits.
  const open = (await admin.from("phone_post_jobs").select("id,status,product").eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"]).limit(100)).data as { id: string; status: string; product: PhoneJobProduct | null }[] | null;
  // 28 Dec (coordinator): looks for old posts only when no post is due (posts first until 13:00).
  void afterPost;
  // 28 Dec 07:24 (coordinator: TikTok look 5efeda4f waits for a person's eye check): a TikTok look or deletion held back
  // at the hand-out does not count as waiting here, so Shopee deletions and looks still go; no second TikTok one is queued.
  const heldWalk = (open ?? []).filter(j => j.status === "QUEUED" && (j.product?.deleteTikTok || j.product?.checkPost));
  // A queued job of a paused entry waits apart and holds nothing back.
  // So does the look-only Shopee survey (29 Dec 18:25), which waits until nothing else does.
  const pausedOpen = (open ?? []).filter(j => j.status === "QUEUED" && !!j.product?.checkOf && (!!j.product.surveyVideos || !!j.product.shopeeOffers || LISTED_DELETIONS.some(e => e.paused && j.product!.checkOf!.startsWith(e.job))));
  if (!open) return;
  // 29 Dec 21:00 (coordinator: Kera's deletion was never made while the plan kept posts and finished clips waiting; the
  // wrong post public since 15:19): once an hour a listed deletion takes the next turn, ahead of waiting posts. Never
  // while another deletion or look is open; the hand-out's gate, the full match and the tries stay as they are.
  const apart = (j: (typeof open)[number]) => heldWalk.includes(j) || pausedOpen.includes(j);
  if (open.some(j => !apart(j) && !!(j.product?.deleteVideo || j.product?.deleteTikTok || j.product?.checkVideo))) return;
  let turn = false;
  if (open.length > heldWalk.length + pausedOpen.length) {
    turn = await deletionTurnDue(admin, owner);
    if (!turn) return;
  }
  // 29 Dec 17:31 (7300b024 kept the phone 13 minutes while the pillow posts waited): not while a run's finished clip
  // waits to be handed out (one small count), unless it is the hour's turn.
  if (!turn) {
    const due = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).in("status", ["REVIEW", "APPROVED"])
      .gte("created_at", new Date(Date.now() - 6 * 3_600_000).toISOString()).not("script->rotation", "is", null).is("script->rotation->>handedAt", null).is("script->rotation->>error", null).or("script->rotation->>hold.is.null,script->rotation->>hold.neq.true");
    if (due.error) return;
    if ((due.count ?? 0) > 0) { turn = await deletionTurnDue(admin, owner); if (!turn) return; }
  }
  const busy = !turn && open.length > heldWalk.length + pausedOpen.length; // (false here: kept for the rule below)
  const tried = (await admin.from("phone_post_jobs").select("status,checkOf:product->>checkOf,look:product->deleteTikTok->>look,menu:product->deleteTikTok->>menuOnly,menuRun:product->deleteTikTok->>menuRun,seen:product->>checkVideo,eye:product->>eyeChecked,note,created_at").eq("owner_id", owner)
    .or("product->deleteVideo.not.is.null,product->deleteTikTok.not.is.null,product->checkVideo.not.is.null").gte("created_at", "2026-12-27T15:00:00Z").limit(100)).data as { status: string; checkOf: string | null; look: string | null; menu: string | null; menuRun: string | null; seen: string | null; eye?: string | null; note: string | null; created_at: string }[] | null;
  if (!tried) return;
  // 29 Dec 22:16: a job the day-end clean-up cancelled before it was handed out was never a go.
  const dayEnd = (t: { status: string; note: string | null }) => t.status === "CANCELLED" && !!t.note?.startsWith("งานค้างจากวันก่อน");
  tried.splice(0, tried.length, ...tried.filter(t => !dayEnd(t)));
  // 28 Dec (coordinator: a look held the phone 16 minutes while nine posts waited): while posts wait, one short look or
  // deletion only after every third post finished since the last one.
  if (busy) {
    const last = tried.map(t => t.created_at).sort().at(-1) ?? "2026-12-27T15:00:00Z";
    const posted = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "POSTED").gt("finished_at", last);
    if (posted.error || (posted.count ?? 0) < 3) return;
  }
  const originals = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,product,finished_at,status").eq("owner_id", owner).eq("status", "POSTED")
    .gte("finished_at", "2026-12-24T00:00:00Z").in("platform", ["shopee", "tiktok"]).limit(2000)).data as Array<{ id: string; clip_id: string; platform: string; account: string; caption: string; product: PhoneJobProduct | null; finished_at: string; status: string }> | null;
  const { brandOf, captionLine, checkPhrases } = await import("./pin-check");
  // The hour's turn goes to Kera's wrong post (c49f2e1b) first, while it still has tries.
  const order = turn ? [...LISTED_DELETIONS.filter(e => e.job.startsWith("c49f2e1b")), ...LISTED_DELETIONS.filter(e => !e.job.startsWith("c49f2e1b"))] : LISTED_DELETIONS;
  for (const entry of order) {
    if (Date.now() > (entry.until ?? LISTED_UNTIL) || entry.paused) continue;
    const original = (originals ?? []).find(o => o.id.startsWith(entry.job));
    if (!original || original.product?.deleted) continue;
    if (entry.when && !entry.when(original.product)) continue;
    // 29 Dec 16:15 (Kera c49f2e1b, a wrong post live): a held look does not keep it back; the hand-out's eye-check gate still holds.
    if (original.platform === "tiktok" && heldWalk.length && !entry.job.startsWith("c49f2e1b")) continue;
    if (entry.provedBy) { await provedDeleted(admin, owner, original.id, entry.provedBy, entry.why ?? ""); continue; }
    if (entry.gone) { await markDeleted(admin, owner, original.id, entry.why ?? "โพสต์นี้ไม่อยู่ในโปรไฟล์แล้ว (เห็นตอน 22:44) นับเป็นที่ว่าง ทำคลิปใหม่ลงแทน"); continue; }
    const mine = tried.filter(t => t.checkOf === original.id);
    // Two goes each (a look-only TikTok run counts separately from its deletion); then a failure is left for a person to read.
    const kind = (t: { look: string | null; menu: string | null; menuRun: string | null; seen: string | null }) => t.look === "true" || t.seen ? "look" : t.menu === "true" ? `menu${t.menuRun ?? ""}` : "delete";
    const goes = mine.filter(t => kind(t) === (entry.look ? "look" : entry.menuOnly ? `menu${entry.menuRun ?? ""}` : "delete"));
    // A deletion that waits for a menu-only run: only once that run saw ลบ on this post's menu.
    // 29 Dec 22:35 (coordinator: the phone thread reads the menu-only screens first): with menuEye, only once a person
    // marked that run eyeChecked.
    if (entry.afterMenu && !mine.some(t => t.menu === "true" && t.status === "DRY_RUN_OK" && t.note?.includes("เห็นปุ่มลบ") && !t.note.includes("ไม่เห็นปุ่มลบ") && (!entry.menuEye || t.eye === "true"))) continue;
    if (goes.length >= (entry.maxGoes ?? 2) || goes.some(t => t.status !== "FAILED")) continue;
    // 28 Dec (coordinator): ลบ tapped and the post still there (or not seen again for sure) ends the tries for that post.
    if (goes.some(t => t.created_at >= "2026-12-27T23:00:00Z" && t.note?.startsWith("กดลบแล้ว"))) continue;
    // 28 Dec 06:42 (7e21a58b: the first swipe walk stopped at the first post, nothing tapped; a seventh go, so that run
    // uses none): only after a TikTok look on rev 165 walked to its place and found its post.
    if (entry.walkProved) {
      const looks = (await admin.from("phone_post_jobs").select("id,note").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "DRY_RUN_OK")
        .gte("finished_at", "2026-12-28T00:20:00Z").limit(50)).data as { id: string; note: string | null }[] | null;
      if (!looks?.some(j => !j.id.startsWith("6f090ac0") && /โพสต์ขึ้นโปรไฟล์แล้ว|เจอที่ตรงทุกข้อ [1-9]/.test(j.note ?? ""))) continue;
    }
    // 28 Dec: where the post should be on its Shopee list (1 = newest): its own account's later posts that are still up.
    const counted = original.platform === "shopee" ? 1 + (originals ?? []).filter(o => o.platform === "shopee" && o.account === original.account && o.finished_at > original.finished_at && !o.product?.deleted).length : 0;
    const at = counted && entry.minAt ? Math.max(counted, entry.minAt) : counted;
    // 28 Dec (coordinator): other TikTok deletions wait until the suitcase's row tap has deleted a post.
    // 29 Dec: Kera's (c49f2e1b) does not wait for the suitcase.
    if (original.platform === "tiktok" && !entry.look && !entry.menuOnly && !entry.job.startsWith("5a4c9bc5") && !entry.job.startsWith("c49f2e1b")
      && !tried.some(t => t.status === "DRY_RUN_OK" && t.checkOf?.startsWith("5a4c9bc5") && kind(t) === "delete")) continue;
    const line = entry.exact ? captionLine(original.caption) : "";
    if (entry.exact && !line) continue;
    const has = entry.only ?? [...(line ? [line] : []), ...checkPhrases(original.caption), ...(entry.has ?? [])];
    if (has.length < 2) continue;
    const product: PhoneJobProduct = original.platform === "shopee" && entry.look
      ? { title: original.product?.title, checkOf: original.id, checkVideo: { has, hasNot: entry.hasNot ?? [], basket: brandOf(original.product?.title ?? ""), at } }
      : original.platform === "tiktok"
      ? { title: original.product?.title, checkOf: original.id, deleteTikTok: { has, basket: entry.onVideo ?? [], look: entry.look, ...(entry.menuOnly ? { menuOnly: true, ...(entry.menuRun ? { menuRun: entry.menuRun } : {}) } : {}), ...(entry.rowTap ? { rowTap: true, checkFirst: true } : {}), newer: entry.newer ?? 0 } }
      : { title: original.product?.title, checkOf: original.id, deleteVideo: { has, hasNot: entry.hasNot ?? [], onVideo: entry.onVideo ?? [], postedAt: original.finished_at, allowDays: true, ...(entry.noBasket ? { noBasket: true } : {}), at, reach: entry.reach ?? LISTED_SHOPEE_REACH } };
    check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: original.clip_id, platform: original.platform, account: original.account, caption: original.caption, live: false,
      product: entry.minRev ? { ...product, minRev: entry.minRev } : product }), "phone_job_not_saved");
    if (turn) turnTakenAt = Date.now();
    return; // one at a time
  }
  if (turn) turnMissedAt = Date.now(); // nothing to queue now: the next hour's check comes 10 minutes on
}

/** 29 Dec 22:30 (coordinator: the new Kera data must reach a job queued before it): a queued listed TikTok deletion
 * takes its entry's minRev and rowTap at the hand-out, and one whose entry waits for a menu-only run that saw ลบ becomes
 * that menu-only run while none has (nothing is pressed in it, and it is not a go). Saved on the job. */
export async function listedUpToDate(admin: SupabaseClient, owner: string, queued: Array<{ id: string; product: PhoneJobProduct | null }>) {
  for (const job of queued) {
    const p = job.product, dt = p?.deleteTikTok, of = p?.checkOf;
    if (!dt || !of || dt.look || dt.menuOnly) continue;
    const entries = LISTED_DELETIONS.filter(e => of.startsWith(e.job) && !e.look);
    const real = entries.find(e => !e.menuOnly), menu = entries.find(e => e.menuOnly);
    if (!real) continue;
    let next: PhoneJobProduct = p!;
    if (real.afterMenu && menu) {
      const runs = (await admin.from("phone_post_jobs").select("status,note,menu:product->deleteTikTok->>menuOnly,eye:product->>eyeChecked").eq("owner_id", owner).eq("product->>checkOf", of).eq("status", "DRY_RUN_OK").limit(20)).data as { status: string; note: string | null; menu: string | null; eye: string | null }[] | null;
      if (!runs) continue;
      const seen = runs.some(r => r.menu === "true" && !!r.note?.includes("เห็นปุ่มลบ") && !r.note.includes("ไม่เห็นปุ่มลบ") && (!real.menuEye || r.eye === "true"));
      if (!seen) {
        const { rowTap: _r, checkFirst: _c, ...rest } = dt;
        void _r; void _c;
        next = { ...p!, deleteTikTok: { ...rest, menuOnly: true, ...(menu.menuRun ? { menuRun: menu.menuRun } : {}) }, ...(menu.minRev ? { minRev: Math.max(menu.minRev, p!.minRev ?? 0) } : {}) };
      }
    }
    if (next === p) {
      next = { ...p!, deleteTikTok: { ...dt, ...(real.rowTap ? { rowTap: true, checkFirst: true } : {}) }, ...(real.minRev ? { minRev: Math.max(real.minRev, p!.minRev ?? 0) } : {}) };
      if (JSON.stringify(next) === JSON.stringify(p)) continue;
    }
    const saved = await admin.from("phone_post_jobs").update({ product: next }).eq("owner_id", owner).eq("id", job.id).eq("status", "QUEUED").select("id");
    if (!saved.error && (saved.data ?? []).length === 1) job.product = next;
  }
}

/** 29 Dec 21:00: a deletion's turn ahead of waiting posts comes at most once per DELETION_TURN_MS. */
export const DELETION_TURN_MS = 60 * 60_000;
let turnTakenAt = 0, turnMissedAt = 0;
async function deletionTurnDue(admin: SupabaseClient, owner: string, now = Date.now()) {
  if (now - turnTakenAt < DELETION_TURN_MS || now - turnMissedAt < 10 * 60_000) return false;
  // The newest deletion or look made (one small row): an hour since it.
  const last = await admin.from("phone_post_jobs").select("created_at").eq("owner_id", owner).or("product->deleteVideo.not.is.null,product->deleteTikTok.not.is.null,product->checkVideo.not.is.null")
    .order("created_at", { ascending: false }).limit(1);
  if (last.error) return false;
  const at = ((last.data ?? [])[0] as { created_at?: string } | undefined)?.created_at;
  if (at && now - Date.parse(at) < DELETION_TURN_MS) { turnTakenAt = Date.parse(at); return false; }
  return true;
}
/** For tests: forget the turn's memory. */
export function resetDeletionTurn() { turnTakenAt = 0; turnMissedAt = 0; }

/** 28 Dec 13:42 (POST_AGAIN): each listed Shopee post the phone failed as "can't confirm" is queued once more, as it was,
 * for the agent that compares the clip's name without its sales text (PIN_NAME_REV). */
export async function postAgainOnce(admin: SupabaseClient, owner: string) {
  const { POST_AGAIN, PIN_NAME_REV, UNSURE_PIN_NOTE } = await import("./contracts");
  const rows = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,live,product,note").eq("owner_id", owner).eq("platform", "shopee").in("status", ["FAILED", "CANCELLED"])
    .like("note", `%${UNSURE_PIN_NOTE}%`).gte("created_at", "2026-12-28T00:00:00Z").limit(50)).data as { id: string; clip_id: string; platform: string; account: string; caption: string; live: boolean; product: PhoneJobProduct | null }[] | null;
  for (const row of (rows ?? []).filter(r => POST_AGAIN.some(p => r.id.startsWith(p)) && !r.product?.postedAgain && !r.product?.againOf)) {
    // Its place filled meanwhile by another make-up: not posted again (one post per place).
    const mine = (await admin.from("product_link_clips").select("id,forJob:script->rotation->shopeeOnly->>forJob").eq("owner_id", owner).eq("final_clip_id", row.clip_id).limit(1).maybeSingle()).data as { id: string; forJob: string | null } | null;
    if (mine?.forJob) {
      const other = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("script->rotation->shopeeOnly->>forJob", mine.forJob)
        .neq("id", mine.id).not("status", "in", "(FAILED,REJECTED)").is("script->rotation->>error", null);
      if (other.error) continue;
      if ((other.count ?? 0) > 0) { await admin.from("phone_post_jobs").update({ product: { ...(row.product ?? {}), postedAgain: "filled" } }).eq("owner_id", owner).eq("id", row.id); continue; }
    }
    const { pinnedTitle: _p, pinCheck: _c, ...product } = row.product ?? {};
    void _p; void _c;
    check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: row.clip_id, platform: row.platform, account: row.account, caption: row.caption, live: row.live,
      product: { ...product, minRev: PIN_NAME_REV, againOf: row.id } }), "phone_job_not_saved");
    await admin.from("phone_post_jobs").update({ product: { ...(row.product ?? {}), postedAgain: new Date().toISOString() } }).eq("owner_id", owner).eq("id", row.id);
  }
}

/** A TikTok post the phone deleted: its place is counted as empty again, so the run gives the account another clip. */
/** A deletion the phone tapped but could not finish checking, proved from its screens: the post counts as deleted and the
 * deletion job is written as one whose place still waits (the place pass fills it, see rotation.ts fillShopeePlacesNow). */
async function provedDeleted(admin: SupabaseClient, owner: string, originalId: string, by: string, why: string) {
  const jobs = (await admin.from("phone_post_jobs").select("id,status,note,product").eq("owner_id", owner).eq("product->>checkOf", originalId).limit(20)).data as
    { id: string; status: string; note: string | null; product: PhoneJobProduct | null }[] | null;
  const job = jobs?.find(j => j.id.startsWith(by) && j.status === "FAILED" && !!j.note?.startsWith("กดลบแล้ว") && !!j.product?.deleteVideo);
  if (!job) return;
  await markDeleted(admin, owner, originalId, why);
  await admin.from("phone_post_jobs").update({ note: `ลบคลิปที่ปักผิดแล้ว (ยืนยันจากภาพหน้าจอ) · ไม่มีคลิปอื่นให้ลงแทน (รอช่วงที่รอบว่าง) · ${job.note}`.slice(0, 299),
    product: { ...(job.product ?? {}), followUp: new Date().toISOString() } }).eq("owner_id", owner).eq("id", job.id);
}

async function markDeleted(admin: SupabaseClient, owner: string, jobId: string, why = "ลบโพสต์นี้แล้ว (ปักผิด/สคริปต์ผิด) ทำคลิปใหม่ลงแทน") {
  const row = (await admin.from("phone_post_jobs").select("product").eq("owner_id", owner).eq("id", jobId).maybeSingle()).data as { product: PhoneJobProduct | null } | null;
  if (!row) return;
  await admin.from("phone_post_jobs").update({ product: { ...(row.product ?? {}), deleted: true, pinCheck: "deleted" }, note: why }).eq("owner_id", owner).eq("id", jobId);
}

/** 26 Dec: a deletion cannot be undone, so a wrong pin found after posting is only flagged until Lucky allows deleting it by itself. */
/** 27 Dec 12:16 (Lucky: "จะเริ่มรอบใหม่ของวันนี้แล้วของเก่าไม่ต้องทำอะไรแล้ว"): posts before today's new run are never checked or touched. */
const CHECK_FROM = "2026-12-27T05:15:00Z";
/** Lucky's answer was for posts from now on: posts made before this went live are never deleted by themselves. */
const AUTO_DELETE_FROM = CHECK_FROM;
// 27 Dec 22:30 (Lucky: "ให้ระบบลบออโต้เลยแล้วหาคลิปใหม่มาลง ... ไม่ใช่ต้องให้มานั่งลบเอง"): on, for a wrong model the phone
// proved on the video (the page's own name states another model, the strip is known), at most AUTO_DELETE_PER_DAY a day.
const AUTO_DELETE_WRONG_PIN = true;
const AUTO_DELETE_PER_DAY = 5;

type ShopeeJob = { id: string; clip_id: string; platform: string; account: string; caption: string; product: PhoneJobProduct | null; live: boolean };

/**
 * 26 Dec (Lucky: "ต้องทำระบบตรวจสอบใหม่ให้ดีกว่านี้ไม่ใช่มานั่งตรวจเองทุกวัน"): every live Shopee post is checked by what the
 * phone read, never by the web's match. The phone (rev 124) posts only after it read the added product's name and it is
 * the clip's model, and reports it ("ปักจริง:"). A post without that name gets one look-only check of its basket; a
 * basket of another model is flagged on the post's job; deleting it and posting another clip goes only with AUTO_DELETE_WRONG_PIN.
 */
async function checkShopeePin(admin: SupabaseClient, owner: string, job: ShopeeJob, status: string, note: string) {
  const { basketFrom, brandOf, checkPhrases, pinnedFrom, pinVerdict } = await import("./pin-check");
  const product = job.product ?? {};
  const title = product.title ?? product.query ?? "";
  const save = (id: string, fields: Partial<PhoneJobProduct>, base: PhoneJobProduct) =>
    admin.from("phone_post_jobs").update({ product: { ...base, ...fields } }).eq("owner_id", owner).eq("id", id);
  if (status === "POSTED" && job.live && !product.checkOf && Date.now() >= Date.parse(CHECK_FROM)) {
    // 28 Dec 10:33 (Withat Parfum c3718b54: "unknown" with the stored match pinned): a name with no model to compare is
    // right when the pinned title is the Shopee item this clip was matched to (seller filler left out).
    const pinned = pinnedFrom(note), byModel = pinVerdict(title, pinned);
    const verdict = byModel === "unknown" && sameShopeeTitle(product.shopeeTitle, pinned) ? "right" : byModel;
    await save(job.id, { pinnedTitle: pinned || undefined, pinCheck: verdict }, product);
    const has = checkPhrases(job.caption);
    if (verdict === "right" || has.length < 2) return;
    check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: job.clip_id, platform: "shopee", account: job.account, caption: job.caption, live: false,
      product: { title, checkOf: job.id, checkVideo: { has, hasNot: [], basket: brandOf(title) } } }), "phone_job_not_saved");
    return;
  }
  if (!product.checkOf) return;
  const original = check(await admin.from("phone_post_jobs").select("id,product,finished_at").eq("owner_id", owner).eq("id", product.checkOf).maybeSingle(), "phone_jobs_unavailable") as
    { id: string; product: PhoneJobProduct | null; finished_at: string | null } | null;
  if (!original) return;
  if (product.checkVideo) {
    // A clip with no basket strip: looked at once more, then flagged (never deleted for it: Lucky allowed that for a wrong model only).
    if (status === "FAILED" && /ไม่มีแถบตะกร้า|หาแถบตะกร้าไม่เจอ/.test(note)) {
      const misses = (original.product?.basketMisses ?? 0) + 1;
      await save(original.id, { basketMisses: misses, pinCheck: "unknown", pinCheckedAt: new Date().toISOString() }, original.product ?? {});
      if (misses >= 2) {
        await admin.from("phone_post_jobs").update({ note: "⚠️ ไม่มีตะกร้า: มือถือเปิดคลิปนี้ 2 รอบแล้วไม่เจอแถบสินค้า" }).eq("owner_id", owner).eq("id", original.id);
      } else {
        check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: job.clip_id, platform: "shopee", account: job.account, caption: job.caption, live: false,
          product: { title, checkOf: original.id, checkVideo: product.checkVideo } }), "phone_job_not_saved");
      }
      return;
    }
    const seen = basketFrom(note), names = status === "DRY_RUN_OK" ? [seen.item, seen.basket].filter(Boolean) : [];
    // 27 Dec (PLAYBOY: the product page's name was cut before "3026", the strip had it): both names are judged. Right when
    // one states the model and none another; wrong when one names another and none this one; a conflict is unknown.
    const says = names.map(n => pinVerdict(title, n));
    const byModel = says.includes("right") ? (says.includes("wrong") ? "unknown" : "right") : says.includes("wrong") ? "wrong" : "unknown";
    const verdict = byModel === "unknown" && names.some(n => sameShopeeTitle(original.product?.shopeeTitle ?? product.shopeeTitle, n)) ? "right" : byModel;
    const shown = [...names].sort((a, b) => b.length - a.length)[0] ?? "";
    await save(original.id, { pinnedTitle: shown || original.product?.pinnedTitle, pinCheck: verdict, pinCheckedAt: new Date().toISOString() }, original.product ?? {});
    if (verdict !== "wrong" || !product.checkVideo.has || product.checkVideo.has.length < 2) return;
    // Deleted only when the product page's own name (never the strip, cut at about 60 letters) states another model, and
    // the strip is known: the phone deletes a video only while that wrong strip is on it, so an older post of the same
    // product with the same caption and the right tag is never the one deleted.
    // 28 Dec 13:49 (Zinney ZNPAC-12A: "air" read as a tier): a post whose page shows the very item the web confirmed
    // for the clip is never deleted by itself.
    const sure = Boolean(seen.item && seen.basket) && pinVerdict(title, seen.item) === "wrong" && !sameShopeeTitle(original.product?.shopeeTitle ?? product.shopeeTitle, seen.item);
    const today = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).not("product->deleteVideo", "is", null)
      .gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
    if (!sure || !AUTO_DELETE_WRONG_PIN || !original.finished_at || original.finished_at < AUTO_DELETE_FROM || today.error || (today.count ?? 0) >= AUTO_DELETE_PER_DAY + LISTED_DELETIONS.length) {
      await admin.from("phone_post_jobs").update({ note: `⚠️ ปักผิด: ตะกร้าเป็น '${shown.slice(0, 60)}' ไม่ใช่สินค้าของคลิป (รอ Lucky ว่าจะให้ลบแล้วลงใหม่ไหม)`.slice(0, 299) })
        .eq("owner_id", owner).eq("id", original.id);
      return;
    }
    check(await admin.from("phone_post_jobs").insert({ owner_id: owner, clip_id: job.clip_id, platform: "shopee", account: job.account, caption: job.caption, live: false,
      product: { title, checkOf: original.id, deleteVideo: { has: product.checkVideo.has, hasNot: [], onVideo: [(seen.basket || shown).slice(0, 40)], postedAt: original.finished_at } } }), "phone_job_not_saved");
    return;
  }
  if (product.deleteVideo && status === "DRY_RUN_OK") await followUpShopeeDeletion(admin, owner, job, original);
}

/**
 * 28 Dec 05:42 (usmile ef3d1c62 was deleted, but its row stayed POSTED and no clip took its place: the follow-up was cut
 * off): the original is marked deleted first, then the place is filled; claimed on the deletion job (product.followUp),
 * so the report and the regular sweep (sweepFollowUps) never both do it. Another product only.
 */
async function followUpShopeeDeletion(admin: SupabaseClient, owner: string, job: { id: string; clip_id: string; account: string; product: PhoneJobProduct | null },
  original: { id: string; product: PhoneJobProduct | null }) {
  const claimed = (await admin.from("phone_post_jobs").update({ product: { ...(job.product ?? {}), followUp: new Date().toISOString() } }).eq("owner_id", owner).eq("id", job.id)
    .is("product->followUp", null).select("id")).data;
  if (!claimed?.length) return;
  await admin.from("phone_post_jobs").update({ product: { ...(original.product ?? {}), pinCheck: "deleted", deleted: true } }).eq("owner_id", owner).eq("id", original.id);
  const made = (await admin.from("product_link_clips").select("external_id").eq("owner_id", owner).eq("final_clip_id", job.clip_id).limit(1).maybeSingle()).data as { external_id: string | null } | null;
  const instead = await substituteShopee(admin, owner, { clip_id: job.clip_id, account: job.account }, made?.external_id ?? null).catch(() => null)
    ?? await import("@/features/affiliate/rotation").then(m => m.makeShopeeMakeup(admin, owner, { jobId: original.id, clipId: job.clip_id, account: job.account }, new Date(), true)).catch(() => null);
  await admin.from("phone_post_jobs").update({ note: `ลบคลิปที่ปักผิดแล้ว · ${instead ? `ลง Shopee ด้วยคลิปอื่นแทน: ${instead}` : `ไม่มีคลิปอื่นให้ลงแทน (${(await import("@/features/affiliate/rotation")).lastMakeupWhy() || "ไม่มีสินค้าในร้าน Shopee นี้"})`}`.slice(0, 299) })
    .eq("owner_id", owner).eq("id", job.id);
}

/**
 * 28 Dec: follow-ups a restart can cut off between the phone's report and their end are picked up here, each once:
 * a finished Shopee deletion with no replacement (not claimed, its note never written), a finished TikTok deletion whose
 * post is not marked deleted, and a skipped Shopee post (no product) whose place was never filled.
 */
let sweptAt = 0;
async function sweepFollowUps(admin: SupabaseClient, owner: string) {
  if (Date.now() - sweptAt < 5 * 60_000) return;
  sweptAt = Date.now();
  const settled = new Date(Date.now() - 3 * 60_000).toISOString();
  const done = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,product,note,status,updated_at").eq("owner_id", owner).in("status", ["DRY_RUN_OK", "CANCELLED"])
    .gte("created_at", "2026-12-27T15:00:00Z").lt("updated_at", settled).is("product->followUp", null).limit(200)).data as
    { id: string; clip_id: string; platform: string; account: string; product: PhoneJobProduct | null; note: string | null; status: string; updated_at: string }[] | null;
  // 28 Dec 06:07 (usmile ef3d1c62: deleted, but its run was already closed, so "ไม่มีคลิปอื่นให้ลงแทน"): its place is
  // filled once more, only while the run is open again.
  const usmile = (await admin.from("phone_post_jobs").select("id,clip_id,platform,account,product,note").eq("owner_id", owner).eq("platform", "shopee").eq("status", "DRY_RUN_OK")
    .not("product->deleteVideo", "is", null).gte("created_at", "2026-12-27T22:00:00Z").limit(50)).data as
    { id: string; clip_id: string; account: string; product: PhoneJobProduct | null; note: string | null }[] | null;
  // 28 Dec 06:34 (coordinator: still "ไม่มีคลิปอื่นให้ลงแทน"): two tries in all (followUpAgain, then followUpAgain2).
  const used = (j: { product: PhoneJobProduct | null }) => { const p = j.product as { followUpAgain?: boolean; followUpAgain2?: boolean } | null; return (p?.followUpAgain ? 1 : 0) + (p?.followUpAgain2 ? 1 : 0); };
  const again = usmile?.find(j => j.id.startsWith("7a4edf72") && j.note?.includes("ไม่มีคลิปอื่นให้ลงแทน") && used(j) < 2);
  if (again?.product?.checkOf) {
    const { readRotation } = await import("@/features/affiliate/rotation");
    const { planRunning } = await import("@/features/affiliate/rotation-plan");
    if (planRunning(await readRotation(admin, owner).catch(() => null))) {
      const { followUp, ...rest } = again.product as PhoneJobProduct & { followUp?: string };
      void followUp;
      const product = { ...rest, ...(used(again) ? { followUpAgain2: true } : { followUpAgain: true }) } as PhoneJobProduct;
      await admin.from("phone_post_jobs").update({ product }).eq("owner_id", owner).eq("id", again.id);
      const original = (await admin.from("phone_post_jobs").select("id,product").eq("owner_id", owner).eq("id", again.product.checkOf).maybeSingle()).data as { id: string; product: PhoneJobProduct | null } | null;
      if (original) await followUpShopeeDeletion(admin, owner, { ...again, product }, original).catch(() => {});
    }
  }
  for (const job of done ?? []) {
    if (job.status === "DRY_RUN_OK" && job.platform === "shopee" && job.product?.deleteVideo && job.product.checkOf && !job.note?.startsWith("ลบคลิปที่ปักผิดแล้ว")) {
      const original = (await admin.from("phone_post_jobs").select("id,product").eq("owner_id", owner).eq("id", job.product.checkOf).maybeSingle()).data as { id: string; product: PhoneJobProduct | null } | null;
      if (original) await followUpShopeeDeletion(admin, owner, job, original).catch(() => {});
    } else if (job.status === "DRY_RUN_OK" && job.platform === "tiktok" && job.product?.deleteTikTok && !job.product.deleteTikTok.look && job.product.checkOf
      && job.note?.startsWith("ลบโพสต์ TikTok ที่ผิดแล้ว") && (job.note.includes(WALK_SETTLED) || job.updated_at < "2026-12-27T23:00:00Z")) {
      const original = (await admin.from("phone_post_jobs").select("product").eq("owner_id", owner).eq("id", job.product.checkOf).maybeSingle()).data as { product: PhoneJobProduct | null } | null;
      if (original && !original.product?.deleted) await markDeleted(admin, owner, job.product.checkOf).catch(() => {});
    } else if (job.status === "CANCELLED" && job.platform === "shopee" && job.note?.startsWith("ข้าม Shopee: ไม่มีสินค้าตัวนี้") && job.updated_at >= "2026-12-27T18:00:00Z") {
      // 28 Dec: the swaps from 01:57 on may have cut these too; only a place still really empty: no ready clip queued for
      // it within minutes of the skip, and no make-up clip made for it (makeShopeeMakeup keeps its own limit too).
      const soon = new Date(Date.parse(job.updated_at) + 3 * 60_000).toISOString();
      const filled = await admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("platform", "shopee").eq("account", job.account)
        .neq("id", job.id).gte("created_at", job.updated_at).lte("created_at", soon);
      const madeUp = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("script->rotation->shopeeOnly->>forJob", job.id);
      if (filled.error || madeUp.error) continue;
      if ((filled.count ?? 0) + (madeUp.count ?? 0) > 0) {
        await admin.from("phone_post_jobs").update({ product: { ...(job.product ?? {}), followUp: "filled" } }).eq("owner_id", owner).eq("id", job.id);
        continue;
      }
      const claimed = (await admin.from("phone_post_jobs").update({ product: { ...(job.product ?? {}), followUp: new Date().toISOString() } }).eq("owner_id", owner).eq("id", job.id)
        .is("product->followUp", null).select("id")).data;
      if (!claimed?.length) continue;
      const instead = await substituteShopee(admin, owner, job).catch(() => null);
      const makeup = instead ? null : await import("@/features/affiliate/rotation").then(m => m.makeShopeeMakeup(admin, owner, { jobId: job.id, clipId: job.clip_id, account: job.account })).catch(() => null);
      await admin.from("phone_post_jobs").update({ note: `${instead ? `ลง Shopee ด้วยคลิปอื่นแทน: ${instead}` : makeup ? `ทำคลิปใหม่ลง Shopee แทน: ${makeup}` : "ไม่มีคลิปอื่นให้ลงแทน"} · ${job.note}`.slice(0, 299) })
        .eq("owner_id", owner).eq("id", job.id);
    }
  }
}

/**
 * 26 Dec (Lucky: "ถ้าไม่ตรงหาชิ้นใหม่ลงเลย"): Shopee skipped a clip because it does not sell that product. The same Shopee
 * account gets, in its place, the newest clip still waiting in the library (not handed to the phone yet, file still in
 * the cloud) whose product Shopee Affiliate already confirmed as the same model, and that has never gone to Shopee.
 * When that clip's own turn comes, its TikTok post goes out as usual and Shopee is not posted twice. Returns its name.
 */
export async function substituteShopee(admin: SupabaseClient, owner: string, skipped: { clip_id: string; account: string }, notProduct: string | null = null) {
  const rows = check(await admin.from("product_link_clips").select("id,title,final_clip_id,script,external_id").eq("owner_id", owner).eq("platform", "TIKTOK").eq("status", "APPROVED")
    .not("final_clip_id", "is", null).not("script->shopee", "is", null).is("script->rotation->>handedAt", null).neq("final_clip_id", skipped.clip_id)
    .order("created_at", { ascending: false }).limit(20), "product_clips_unavailable") as
    Array<{ id: string; title: string; final_clip_id: string; external_id: string | null; script: { caption?: string; shopee?: { title?: string } } }>;
  const { matchRefused } = await import("@/features/product-links/shopee-match");
  // 28 Dec: never the product whose post was just deleted as wrong.
  const fits = rows.filter(row => row.script.shopee?.title && !matchRefused(row.title, row.script.shopee) && (!notProduct || row.external_id !== notProduct));
  if (!fits.length) return null;
  const used = check(await admin.from("phone_post_jobs").select("clip_id").eq("owner_id", owner).eq("platform", "shopee").neq("status", "CANCELLED")
    .in("clip_id", fits.map(row => row.final_clip_id)), "phone_jobs_unavailable") as { clip_id: string }[];
  const taken = new Set(used.map(job => job.clip_id));
  for (const row of fits.filter(r => !taken.has(r.final_clip_id))) {
    try {
      await queuePhoneJob(admin, owner, { clipId: row.final_clip_id, target: `shopee:${skipped.account}`, caption: row.script.caption ?? "" });
      return row.title.slice(0, 60);
    } catch { /* file or account gone: the next clip */ }
  }
  return null;
}

/** TikTok handle → product ids its phone posted with the basket checked (from 22 Dec 12:20 Bangkok, when the check began). */
export async function tiktokFound(admin: SupabaseClient, owner: string, now = new Date()) {
  const since = new Date(Math.max(Date.parse("2026-12-22T05:20:00Z"), now.getTime() - 30 * 86_400_000)).toISOString();
  const rows = (await admin.from("phone_post_jobs").select("account,status,note,product").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "POSTED")
    .gte("created_at", since).not("product->>tiktokId", "is", null).limit(1000)).data as TikTokPhoneJob[] | null;
  return foundByAccount(rows ?? []);
}

/** TikTok handle → product ids its showcase is known to miss (the phone stopped: the basket product was not the clip's). */
export async function tiktokMissing(admin: SupabaseClient, owner: string, now = new Date()) {
  const rows = (await admin.from("phone_post_jobs").select("account,status,note,product").eq("owner_id", owner).eq("platform", "tiktok").eq("status", "FAILED")
    .gte("created_at", new Date(now.getTime() - MISSING_DAYS * 86_400_000).toISOString()).not("product->>tiktokId", "is", null).limit(1000)).data as TikTokPhoneJob[] | null;
  return missingByAccount(rows ?? []);
}

/**
 * 22 Dec (Lucky: "เลือกสินค้าตามโชว์เคสแต่ละบัญชี" · "แต่ไม่ลงสินค้าซ้ำกันนะ"): the phone stopped a TikTok post because the
 * product is not in that account's showcase. The same clip goes to the next TikTok account of the phone that has not
 * tried it and is not known to miss the product, so it is still posted once with the right basket.
 */
/**
 * 24 Dec (Lucky: "ห้ามเอาอีกบัญชีไปลงอีกบัญชี"): each account keeps its own clips so every account posts the same
 * number a day. A clip whose product was not in the account's showcase is tried once more on the same account
 * (the phone adds the product to that showcase before it posts); it never moves to another account.
 */
async function retrySameAccount(admin: SupabaseClient, owner: string, job: { id: string; clip_id: string; account: string; caption: string; product: PhoneJobProduct | null }, note: string) {
  // 28 Dec 16:05: a listed job whose right product was refused goes once more as it was, for rev 173 (no new product).
  if (PROD_AGAIN_NOW.some(g => job.id.startsWith(g)) && await postAgainAfterGuard(admin, owner, job.id, true)) return;
  const tried = check(await admin.from("phone_post_jobs").select("account,status,note").eq("owner_id", owner).eq("clip_id", job.clip_id).eq("platform", "tiktok").is("product->checkOf", null).is("product->checkPost", null).is("product->checkVideo", null).is("product->deleteVideo", null).is("product->deleteTikTok", null),
    "phone_jobs_unavailable") as { account: string; status: string; note: string | null }[];
  if (tried.some(t => ["QUEUED", "RUNNING", "POSTED", "DRY_RUN_OK"].includes(t.status))) return;
  // 28 Dec 15:20: a stop by the typing guard (nothing typed or posted) is not a try.
  if (tried.filter(t => t.account === job.account && !guardStop(t.note)).length >= 2) {
    const { replaceFailedClip } = await import("@/features/affiliate/rotation");
    const replaced = await replaceFailedClip(admin, owner, job.clip_id).catch(() => null);
    await admin.from("phone_post_jobs").update({ note: `${replaced ?? "ลองที่บัญชีนี้ 2 ครั้งแล้ว สินค้ายังไม่เข้าโชว์เคส คลิปนี้ไม่ถูกโพสต์"} · ${note}`.slice(0, 300) }).eq("owner_id", owner).eq("id", job.id);
    return;
  }
  await queuePhoneJob(admin, owner, { clipId: job.clip_id, target: `tiktok:${job.account}`, caption: job.caption });
  // 28 Dec (a7db7028: the product was in the showcase all along): the note says what failed, not a showcase add.
  await admin.from("phone_post_jobs").update({ note: `ลองใหม่ที่บัญชีเดิม (ครั้งนี้ไม่สำเร็จเพราะ: ${note.slice(0, 200)})`.slice(0, 300) }).eq("owner_id", owner).eq("id", job.id);
}

/**
 * 18 Dec (Lucky: "โพสแล้วให้ลบคลิปที่โพสเองด้วย"): once the phone has posted a clip and no other platform is still
 * waiting for it, the clip is done: its card becomes "โพสต์แล้ว" and the MP4 leaves the cloud library, as if the
 * owner had pressed "โพสต์แล้ว · ลบไฟล์".
 */
export async function closePostedClip(admin: SupabaseClient, owner: string, clipId: string, now = new Date()) {
  const all = check(await admin.from("phone_post_jobs").select("platform,account,status,note,updated_at").eq("owner_id", owner).eq("clip_id", clipId)
    .order("updated_at", { ascending: false }).limit(60), "phone_jobs_unavailable") as { platform: string; account: string; status: string; note: string | null }[];
  // 22 Dec: a TikTok account that stopped because the product is not in its showcase does not hold the clip once another account posted it.
  const tiktokPosted = all.some(job => job.platform === "tiktok" && job.status === "POSTED");
  const jobs = all.filter(job => !(tiktokPosted && job.platform === "tiktok" && job.status === "FAILED" && productMissingNote(job.note)));
  if (jobs.some(job => job.status === "QUEUED" || job.status === "RUNNING")) return false;
  // 21 Dec: a platform whose latest try failed keeps the clip (and its file), so it can still be posted there again.
  const latest = new Map<string, string>();
  for (const job of jobs) if (!latest.has(`${job.platform}:${job.account}`)) latest.set(`${job.platform}:${job.account}`, job.status);
  if ([...latest.values()].some(status => status === "FAILED")) return false;
  // 26 Dec: a clip that went to Shopee in another clip's place keeps its file until its own turn posts it on TikTok.
  const made = (await admin.from("product_link_clips").select("rotation:script->rotation").eq("owner_id", owner).eq("final_clip_id", clipId).limit(1).maybeSingle()).data as
    { rotation: { handedAt?: string } | null } | null;
  if (made?.rotation && !made.rotation.handedAt && !jobs.some(job => job.platform === "tiktok")) return false;
  await admin.from("product_link_clips").update({ status: "PUBLISHED", published_at: now.toISOString(), updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("final_clip_id", clipId).eq("status", "APPROVED");
  await closeClip(admin, owner, clipId, { posted: true, url: null }, now).catch(() => {});
  return true;
}

/** A short download link for the clip of a job, for the worker when the PC no longer has its own copy. */
export async function phoneJobClipUrl(admin: SupabaseClient, owner: string, jobId: string) {
  const job = check(await admin.from("phone_post_jobs").select("clip_id").eq("owner_id", owner).eq("id", jobId).maybeSingle(), "phone_jobs_unavailable") as { clip_id: string } | null;
  if (!job) throw new Error("PHONE_JOB_NOT_FOUND");
  return { url: await clipSignedUrl(admin, owner, job.clip_id, true) };
}

/** 16 Dec: one screen the phone saw (labels + a trimmed layout); only the newest 60 are kept. */
const dumpsSaved = new Map<string, number>();
export async function savePhoneDump(admin: SupabaseClient, owner: string, dump: { name: string; words: string; xml: string }) {
  check(await admin.from("phone_dumps").insert({ owner_id: owner, ...dump }), "phone_dump_not_saved");
  // 29 Dec 19:45: the best-seller read made on the laptop is kept where PC Luck's server reads it (not pushed out with old screens).
  if (/^shopee-offers \d{4}-\d{2}-\d{2}$/.test(dump.name) && /^[0-9a-f-]{36}$/i.test(owner)) {
    const parsed = (() => { try { return JSON.parse(dump.xml) as unknown; } catch { return null; } })();
    if (parsed) await (await import("@/features/flow-farm/service")).saveStateFile(admin, `owner/${owner}/shopee-offers/${dump.name.slice(14)}.json`, parsed, "offers_not_saved").catch(e => console.error("[phone] offers", e));
  }
  // 28 Dec 17:02 (coordinator: a drop could not be traced): usb-log rows are kept apart from the screens, the newest 20
  // (each holds that computer's last 40 lines), so a run of screens never pushes them out.
  // 30 Dec: the phone app's own log ("app-log MM-DD HH:MM", up to 110 KB a round) the same way, the newest 20.
  const usb = dump.name === "usb-log", app = dump.name.startsWith("app-log ");
  // 30 Dec (Supabase free log allowance): the old ones are looked for on every 10th save, not on each.
  const pile = `${owner}|${usb ? "usb" : app ? "app" : ""}`, saved = (dumpsSaved.get(pile) ?? 0) + 1;
  dumpsSaved.set(pile, saved % 10);
  if (saved % 10 !== 1) return;
  const kept = admin.from("phone_dumps").select("id").eq("owner_id", owner);
  const mine = usb ? kept.eq("name", "usb-log") : app ? kept.like("name", "app-log %") : kept.neq("name", "usb-log").not("name", "like", "app-log %");
  const old = (await mine.order("created_at", { ascending: false }).range(usb || app ? 20 : 60, 200)).data as { id: number }[] | null;
  if (old?.length) await admin.from("phone_dumps").delete().in("id", old.map(row => row.id));
}

const statusPath = (owner: string) => `owner/${owner}/phone-status.json`;
export async function savePhoneStatus(admin: SupabaseClient, owner: string, status: Omit<PhoneStatus, "at">, now = new Date()) {
  await saveStateFile(admin, statusPath(owner), { ...status, at: now.toISOString() }, "phone_status_not_saved");
}
export async function readPhoneStatus(admin: SupabaseClient, owner: string) {
  return readStateFile<PhoneStatus>(admin, statusPath(owner)).catch(() => null);
}

/** One plain-Thai line for the owner: what is wrong with phone mode on their computer and what to do. */
export function phoneHelp(status: PhoneStatus | null, now = new Date()): string {
  const usb = "เปิดการแก้จุดบกพร่อง USB ในมือถือ: ตั้งค่า → เกี่ยวกับโทรศัพท์ → แตะ “หมายเลขบิลด์” 7 ครั้ง → กลับไปที่ ตัวเลือกสำหรับนักพัฒนา → เปิด “การแก้จุดบกพร่อง USB”";
  if (!status || now.getTime() - Date.parse(status.at) > 7 * 86_400_000)
    return "โปรแกรม ViralFlow ในคอมยังไม่ได้รายงาน: เปิดคอมที่ลงโปรแกรมไว้ (ถ้ายังไม่เคยลง กด “ตัวติดตั้ง Windows” ด้านบน) ครั้งแรกโปรแกรมจะอัปเดตและติดตั้งโหมดมือถือเองภายใน 10–20 นาที";
  if (status.setup === "installing") return "คอมกำลังติดตั้งโหมดมือถือครั้งแรก (3–10 นาที) เสียบมือถือรอไว้ได้เลย";
  if (status.setup === "failed") return `ติดตั้งโหมดมือถือในคอมไม่สำเร็จ ระบบจะลองใหม่เองใน 10 นาที (เช็กว่าคอมต่อเน็ตอยู่) · ${status.note}`;
  if (status.setup === "ready" && status.note) return status.note.slice(0, 200); // 30 Dec: the phone program failed twice in a row
  if (status.setup !== "ready") return "คอมกำลังเตรียมโหมดมือถือ รอสักครู่แล้วรีเฟรชหน้านี้";
  const states = status.phones.map(phone => phone.state);
  if (states.includes("unauthorized")) return "คอมเห็นมือถือแล้ว แต่ยังไม่ได้อนุญาต: ดูที่จอมือถือ ติ๊ก “อนุญาตจากคอมพิวเตอร์นี้เสมอ” แล้วกด “อนุญาต” (ถ้าไม่ขึ้น ถอดสายแล้วเสียบใหม่)";
  if (states.includes("ask")) return "คอมเจอมือถือเครื่องใหม่ และยังไม่ได้แตะอะไรในเครื่องนั้น: เปิดหน้ามือถือ แล้วกด “ใช้เครื่องนี้” ก่อน";
  if (states.includes("offline")) return "มือถือหลุดการเชื่อมต่อ: ถอดสายแล้วเสียบใหม่ ปลดล็อกหน้าจอมือถือไว้";
  if (states.includes("device")) return "คอมเห็นมือถือแล้ว กำลังส่งข้อมูลขึ้นเว็บ รีเฟรชหน้านี้ในอีกครึ่งนาที";
  if (states.includes("skip")) return "มือถือที่เสียบอยู่ตั้งไว้ว่า “ไม่ต้องยุ่ง”: ถ้าจะใช้เครื่องนั้น เปลี่ยนได้ที่หน้ามือถือ";
  return `คอมพร้อมแล้วแต่ยังไม่เจอมือถือ: ${usb} · เสียบสายแล้วเลือกโหมด USB เป็น “ถ่ายโอนไฟล์” · ถ้ายังไม่เจอ ลองสายอื่น (บางสายชาร์จได้อย่างเดียว)`;
}
