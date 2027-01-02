import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { oneAtATime } from "@/lib/pc-lock";
import { sharedState } from "@/lib/shared-state";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { YT_DAILY_LIMIT, type PhoneAccounts, type PhoneJobProduct, type PhonePlatform } from "./contracts";
import { endPlanJobs, passInComputer, phoneQuota, planPractice, practiceJobs, putPlanJob, sameTwice, CHECK_AGAIN, type PracticeCheckJob, type PracticeClipJob, type PracticeJob } from "./phone-practice";
import { phoneChanged } from "./phone-memory";
import type { ComputerTools } from "./computer-clips";

/**
 * 31 Dec 2026 (Lucky: "ทำทั้งวันในมือถือต้องมากดโพสเองหรอ"): a whole auto-post plan done by a phone with the ViralFlow app,
 * beside the computer's plan (affiliate/rotation.ts), which it never touches. The phone makes each clip, asks Meta AI whether
 * it shows the shop's product, keeps the file and posts it from there at the round's time; only text passes through here.
 *
 * - Only SAME counts, twice in a row about the same file (phone-practice.ts sameTwice). Any other answer: a new clip, at most MAX_REMAKES times, then another product, at most MAX_PRODUCTS in all.
 * - live is fixed when the plan starts, from the phone's own switch. A practice plan can never post: its posts are practice jobs
 *   (phone-practice.ts), held at the button. A live plan's posts also ask the switch again at every step (phone-live.ts mayPostNow).
 * - One post job per clip, app, account and try, its id worked out from them, so a second one cannot be saved. A post that may
 *   be out is never tried again.
 * - makes "computer" (31 Dec, "คอมทำคลิป มือถือโพสต์"): the clips come from the owner's computer (computer-clips.ts), finished ones
 *   never posted first. The file reaches the phone through the PC's disk (phone-files.ts) and is then the
 *   phone's own clip: check, posts and rules are the same. No answer from the phone's Meta AI: the computer's Chrome is asked.
 * - Meta AI's clip limit in the phone (30 Dec, 15 clips in about 24 hours, back on 2 Jan) pauses only that phone's own clip making.
 * One small file per owner. It changes only under a lock: on the phone's reports and calls, and when the owner starts or stops it.
 */
export const MAX_REMAKES = 2, MAX_PRODUCTS = 3;
const MIN = 60_000, HOUR = 60 * MIN;
/** The clips of a later round are made this long before its time, so they are ready when it comes: a clip with its two
 * checks takes a phone about 15 minutes. */
export const leadMs = (plan: Pick<AppPlan, "accounts" | "makes">) => (plan.makes === "computer" ? 60 + 15 * plan.accounts.length : Math.max(45, 15 + 15 * plan.accounts.length)) * MIN;
/** The computer's Chrome is asked the check this long, for each of the two answers. */
export const PC_CHECK_MS = 60 * MIN;
/** A started job with no report for this long is over (the longest takes about 15 minutes). */
export const LOST_MS = 40 * MIN;
/** Said on the page from here; a post still not started after GIVE_UP_MS is taken off and not posted. */
export const SLOW_MS = 30 * MIN, GIVE_UP_MS = 9 * HOUR;
const MAKE_AGAIN_MS = 10 * MIN, MAX_MAKE_FAILS = 4, MAX_CHECKS = 5, /** The app ends a clip job DONE, with no word, when Meta AI gave no answer; the check itself takes a few minutes. */ NO_ANSWER_MS = 7 * MIN, USED_MS = 3 * 24 * HOUR, KEEP_ITEMS = 120;

export interface AppPlanProduct { id: string; title: string; url: string | null; photo: string; category?: string | null; caption: string; hashtags: string[];
  shopee?: { itemId: string; title: string; link: string; price?: number; rate?: number } }
export type AppPostStatus = "WAITING" | "OPEN" | "OK" | "FAILED" | "SKIPPED" | "UNSURE";
export interface AppPlanPost { platform: PhonePlatform; account: string; status: AppPostStatus; tries: number; id?: string; at?: string; /** When its result came. */ doneAt?: string; note?: string }
export interface AppPlanItem { id: string; round: number; slot: number; accountId: string; account: string; due: string; state: "MAKE" | "MAKING" | "READY" | "POSTING" | "DONE" | "STOPPED";
  product?: AppPlanProduct; /** The clip job on the phone, waiting, running or kept. */ job?: string; jobAt?: string; again?: string;
  /** Clips of this product, and products of this place, so far. */ clips: number; products: number; makeFails: number; /** Checks of this clip asked again because no answer came. */ checks?: number; /** The one waiting or running now. */ check?: string; posts: AppPlanPost[];
  /** Made by the computer: its row (product_link_clips), where it stands since when, the words its Chrome answered (CHECK), and the file. */ pc?: { row: string; /** Another account's clip: only in a practice with one named clip (testClip). */ owner?: string; stage: "MAKE" | "SEND" | "CHECK"; since: string; words: string[]; clip?: { clipId: string; sha256: string; bytes: number } };
  note?: string; /** One line per clip that did not count. */ log?: string[] }
export interface AppPlan { id: string; serial: string; live: boolean; accounts: { id: string; name: string }[]; /** Who makes the clips; not set: the phone. */ makes?: "computer"; /** Besides TikTok: "shopee:name". */ socials: string[];
  rounds: number; gapHours: number; socialGapHours: number; dailyCap: number; startedAt: string; nextRoundAt: string; roundsStarted: number; stoppedAt?: string; finishedAt?: string;
  /** The products the owner wants first, by product id. */ first?: string[]; /** Practice with this one finished clip and nothing else: no clip is ordered, no product counts as used. */ testClip?: string; /** Meta AI's clip limit in this phone, while it lasts. */ quota?: { until: string; said: boolean }; items: AppPlanItem[]; note?: string }
export interface AppPlanFile { plans: Record<string, AppPlan>; /** Products taken lately, so neither this plan nor the computer's picks them again. */ used: { id: string; title: string; at: string }[] }

const planPath = (owner: string) => { if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER"); return `owner/${owner}/phone-plans.json`; };
export const readAppPlans = async (admin: SupabaseClient, owner: string): Promise<AppPlanFile> => await readStateFile<AppPlanFile>(admin, planPath(owner)) ?? { plans: {}, used: [] };
export const appPlanRunning = (plan: AppPlan | null | undefined): plan is AppPlan => !!plan && !plan.stoppedAt && !plan.finishedAt;
/** Products a phone's plan took in the last days (affiliate/auto.ts lets them rest too). */
export const appPlanProducts = async (admin: SupabaseClient, owner: string, now = Date.now()) => (await readAppPlans(admin, owner)).used.filter(u => now - Date.parse(u.at) < USED_MS);

/** Always the same id for the same clip, app, account and try: the table's key refuses a second one. */
export function planPostId(clipJob: string, platform: string, account: string, attempt: number) {
  const h = createHash("sha256").update(`app-plan|${clipJob}|${platform}|${account}|${attempt}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const ORDER: PhonePlatform[] = ["tiktok", "shopee", "facebook", "instagram", "youtube"];
const parseTarget = (value: string) => { const [platform, ...rest] = value.split(":"); return { platform: platform as PhonePlatform, account: rest.join(":") }; };
const bangkokDay = (at: string | number) => new Date(new Date(at).getTime() + 7 * HOUR).toISOString().slice(0, 10);
/** Shopee goes with every clip up to the day's number; the others also keep their hours apart. */
export function postsFor(plan: AppPlan, item: AppPlanItem, now: number): AppPlanPost[] {
  const posts: AppPlanPost[] = [{ platform: "tiktok", account: item.account, status: "WAITING", tries: 0 }];
  for (const target of plan.socials.map(parseTarget)) {
    const sent = plan.items.flatMap(i => i.posts).filter(p => p.platform === target.platform && p.account === target.account && p.at && !["FAILED", "SKIPPED"].includes(p.status));
    if (sent.filter(p => bangkokDay(p.at!) === bangkokDay(now)).length >= plan.dailyCap) continue;
    // The day's limit of the app itself: YouTube's own refusal, or two Shopee posts in a row that never confirmed.
    const today = plan.items.flatMap(i => i.posts).filter(p => p.platform === target.platform && p.account === target.account && p.at && bangkokDay(p.at) === bangkokDay(now) && !["WAITING", "OPEN", "SKIPPED"].includes(p.status));
    if (today.some(p => p.note?.includes(YT_DAILY_LIMIT)) || (target.platform === "shopee" && today.length > 1 && today.slice(-2).every(p => p.status === "UNSURE"))) { posts.push({ ...target, status: "SKIPPED", tries: 0, note: "พักแอปนี้ถึงพรุ่งนี้" }); continue; }
    if (target.platform !== "shopee" && sent.some(p => now - Date.parse(p.at!) < plan.socialGapHours * HOUR - 10 * MIN)) continue;
    if (target.platform === "shopee" && !item.product?.shopee) { posts.push({ ...target, status: "SKIPPED", tries: 0, note: "ยังไม่ยืนยันว่า Shopee มีสินค้านี้" }); continue; }
    posts.push({ ...target, status: "WAITING", tries: 0 });
  }
  return posts.sort((a, b) => ORDER.indexOf(a.platform) - ORDER.indexOf(b.platform));
}

/** Every account's TikTok post of a round goes before the other apps, but those wait for the rest no longer than this. */
export const TIKTOK_FIRST_MS = 90 * MIN;
function waitsForTiktok(plan: AppPlan, item: AppPlanItem, now: number) {
  const own = item.posts.find(p => p.platform === "tiktok");
  if (now - Date.parse(own?.doneAt ?? own?.at ?? item.due) > TIKTOK_FIRST_MS) return false;
  // One that waits for a day (the phone's clip limit) holds nobody up.
  return plan.items.some(i => i !== item && i.round === item.round && ((i.state === "MAKE" && Date.parse(i.again ?? "1970-01-01") <= now + 15 * MIN) || ["MAKING", "READY"].includes(i.state)
    || (i.state === "POSTING" && i.posts.some(p => p.platform === "tiktok" && ["WAITING", "OPEN"].includes(p.status)))));
}
/** The next post of a clip whose time has come, if any may go now. The day's number and the hours apart are asked again here:
 * the clips of the other accounts were sent since the list was made. */
function nextPost(plan: AppPlan, item: AppPlanItem, now: number) {
  for (;;) {
    const post = item.posts.find(p => p.status === "WAITING");
    if (!post || post.platform === "tiktok") return post;
    if (waitsForTiktok(plan, item, now)) return "later";
    if (post.tries) return post;
    const still = postsFor(plan, item, now).find(p => p.platform === post.platform && p.account === post.account);
    if (still?.status === "WAITING") return post;
    if (still) Object.assign(post, still); else item.posts = item.posts.filter(p => p !== post);
  }
}

type Phone = { owner: string; serial: string };
export type PickProduct = (admin: SupabaseClient, owner: string, plan: AppPlan, item: AppPlanItem, used: string[], now: Date) => Promise<AppPlanProduct | null>;
export type WriteClip = (admin: SupabaseClient, owner: string, item: AppPlanItem, product: AppPlanProduct, now: Date) => Promise<{ prompt: string; question: string }>;
export interface PlanTools { pick: PickProduct; write: WriteClip; computer?: ComputerTools; hasFile?: (clipId: string, bytes: number) => boolean }
const SHOP_PHOTO = /^https:\/\/[a-z0-9.-]+\.(?:ibyteimg|byteimg|tiktokcdn|tiktokcdn-us|tiktokcdn-eu|susercontent)\.com\//i;

async function script(admin: SupabaseClient, owner: string, accountId: string, p: { title: string; url: string | null; category?: string | null }, variant: number) {
  const { writeProductClip } = await import("@/features/product-links/script"), { factsFromTitle } = await import("@/features/tiktok-shop/items");
  const presenter = await import("@/features/product-links/presenter-choice"), presenters = await import("@/features/product-links/presenters");
  const presenterIndex = await presenter.accountPresenter(admin, owner, accountId).catch(() => presenters.defaultPresenterFor(accountId));
  const presenterText = (await presenter.accountCustomPresenter(admin, owner, accountId).catch(() => null))?.description ?? null;
  const made = writeProductClip({ presenterText, presenterIndex, platform: "TIKTOK", link: p.url ?? "", title: p.title, facts: factsFromTitle(p.title, 6), imageCount: 1, lengthSeconds: 10, shotSeconds: 10,
    variant, category: p.category, sceneSeed: crypto.getRandomValues(new Uint32Array(1))[0] });
  if (made.compliance.status === "REJECT" || (made.furniture && !made.furniture.size)) throw new Error("SCRIPT_REJECTED");
  return made;
}

/** Paused for posting by decision, with no mark in the database: never picked, not even when asked for. */
export const PAUSED_PRODUCTS = ["1730657980663367947"]; // 30 Dec: PUMA Caven Mix (clip b5746c11)
const HELD_DAYS = 14;
/** Products with a clip that was held for a reason lately (another shape, colour or listing): not picked by itself. A hold
 * because our own pick doubled a product says nothing about the product. */
export async function heldLately(admin: SupabaseClient, owner: string, now: Date) {
  const { DUPLICATE_HOLD } = await import("@/features/affiliate/rotation"), since = new Date(now.getTime() - HELD_DAYS * 24 * HOUR).toISOString();
  const base = () => admin.from("product_link_clips").select("external_id,why:script->rotation->>holdWhy,error:script->rotation->>error").eq("owner_id", owner).gte("created_at", since);
  const reads = await Promise.all([base().like("script->rotation->>error", "ระงับไว้%").limit(500), base().not("script->rotation->>holdWhy", "is", null).limit(500)]);
  // Not known: nothing is picked now, it is asked again.
  if (reads.some(read => read.error)) throw new Error("product_clips_unavailable");
  const same = DUPLICATE_HOLD.slice("ระงับไว้: ".length);
  return new Set(reads.flatMap(read => (read.data ?? []) as { external_id: string | null; why: string | null; error: string | null }[])
    .filter(row => row.external_id && !(row.why ?? row.error ?? "").includes("สินค้าซ้ำกับคลิปอื่น") && !(row.error ?? "").includes(same)).map(row => row.external_id!));
}

/**
 * 2 Jan 2027 (Supabase free egress): on the phone server every pick would read the whole showcase again (about 1 MB), so its best
 * 30 are kept for half a day. What was posted or taken since is left out below, also another listing of the same line.
 */
const SHORT_KEEP_MS = 12 * HOUR, SHORT_AGAIN_MS = 3 * HOUR, SHORT_ENOUGH = 5;
type Ranked = Pick<import("@/features/affiliate/auto").RankedProduct, "clipStatus"> & { product: Pick<import("@/features/affiliate/auto").RankedProduct["product"], "product_id" | "title" | "category" | "image_url" | "product_url"> };
export async function rankedForPhone(admin: SupabaseClient, owner: string, now: Date): Promise<Ranked[]> {
  const { affiliateRanking } = await import("@/features/affiliate/auto");
  if (!sharedState()) return affiliateRanking(admin, owner, now);
  const path = planPath(owner).replace("phone-plans", "phone-shortlist"), kept = await readStateFile<{ at: string; list: Ranked[] }>(admin, path), age = now.getTime() - Date.parse(kept?.at ?? "1970-01-01");
  if (kept && age < SHORT_KEEP_MS) {
    const [{ lineIndex }, { restKey }, posted] = await Promise.all([import("@/features/affiliate/product-line"), import("@/features/affiliate/auto"),
      admin.from("product_link_clips").select("external_id,title").eq("owner_id", owner).gte("updated_at", kept.at).limit(200)]);
    if (posted.error) throw new Error("product_clips_unavailable");
    const since = [...(await appPlanProducts(admin, owner, now.getTime())).filter(u => u.at >= kept.at), ...((posted.data ?? []) as { external_id: string | null; title: string | null }[]).map(r => ({ id: r.external_id, title: r.title }))];
    const ids = new Set(since.map(u => u.id)), names = new Set(since.map(u => restKey(u.title)).filter(Boolean)), lines = lineIndex(since.map(u => ({ title: u.title, value: "x" })));
    const left = kept.list.filter(p => !ids.has(p.product.product_id) && !names.has(restKey(p.product.title)) && !lines(p.product.title).length);
    if (left.length >= SHORT_ENOUGH || age < SHORT_AGAIN_MS) return left;
  }
  const list = (await affiliateRanking(admin, owner, now)).map(({ clipStatus, product: p }): Ranked => ({ clipStatus, product: { product_id: p.product_id, title: p.title, category: p.category, image_url: p.image_url, product_url: p.product_url } }));
  await saveStateFile(admin, path, { at: now.toISOString(), list }, "phone_shortlist_not_saved").catch(() => {});
  return list;
}

/** The next best product, by the same rules as the computer's plan; tries down the list until one can be made. */
const pickProduct: PickProduct = async (admin, owner, plan, item, used, now) => {
  const [{ needsClip }, { preferSafeShapes }, { furnitureNeedsSize }, { salesClaimName }, { captionKindClash }, rotation, shopeePlan, { modelNameClash, itemRefused }] = await Promise.all([
    import("@/features/affiliate/auto"), import("@/features/affiliate/shape-risk"), import("@/features/product-links/service"), import("@/features/product-links/script"), import("./caption-check"),
    import("@/features/affiliate/rotation"), import("@/features/affiliate/shopee-precheck-plan"), import("@/features/product-links/shopee-match")]);
  const refused = new Set([...used, ...PAUSED_PRODUCTS, ...await rotation.tiktokRefused(admin, owner, now)]), held = await heldLately(admin, owner, now);
  const wantsShopee = plan.socials.some(s => s.startsWith("shopee:"));
  const checked = wantsShopee ? await (await import("@/features/affiliate/shopee-precheck")).readPrecheck(admin, owner).catch(() => null) : null;
  // 2 Jan: a practice never posts, so it may use a Shopee match older than its 3 days (only the computer's Chrome renews them).
  const precheck = checked && !plan.live ? { ...checked, items: Object.fromEntries(Object.entries(checked.items).map(([id, item]) => [id, item.ok && !shopeePlan.precheckFresh(item, now.getTime()) ? { ...item, at: now.toISOString() } : item])) } : checked;
  const free = (await rankedForPhone(admin, owner, now)).filter(p => needsClip(p) && !refused.has(p.product.product_id) && SHOP_PHOTO.test(p.product.image_url ?? "") && !furnitureNeedsSize(p.product.title, p.product.category));
  const asked = (plan.first ?? []).flatMap(id => free.filter(p => p.product.product_id === id));
  for (const { product: p } of [...asked, ...shopeePlan.preferOnShopee(preferSafeShapes(free.filter(p => !held.has(p.product.product_id))), precheck, now.getTime()).filter(p => !asked.includes(p))].slice(0, 12)) {
    try {
      const made = await script(admin, owner, item.accountId, { title: p.title, url: p.product_url, category: p.category }, 0);
      if (salesClaimName(made.shortName) || captionKindClash(p.title, made.caption)) continue;
      const found = shopeePlan.confirmedMatch(precheck, p.product_id, now.getTime());
      const shopee = found && !modelNameClash(p.title, found.title) && !itemRefused(found.itemId) ? { shopee: found as AppPlanProduct["shopee"] } : {};
      return { id: p.product_id, title: p.title.slice(0, 300), url: p.product_url, photo: p.image_url!, category: p.category, caption: made.caption, hashtags: made.hashtags, ...shopee };
    } catch { /* the next product */ }
  }
  return null;
};
const writeClip: WriteClip = async (admin, owner, item, product) => {
  const { checkQuestion } = await import("@/features/affiliate/meta-check");
  return { prompt: (await script(admin, owner, item.accountId, product, item.clips)).shots[0].prompt, question: checkQuestion(product.title, "joined") };
};
const TOOLS: PlanTools = { pick: pickProduct, write: writeClip };
const computerOf = async (tools: PlanTools) => tools.computer ?? (await import("./computer-clips")).COMPUTER;
const hasFile = async (tools: PlanTools, clip: { clipId: string; bytes: number }) => (tools.hasFile ?? (await import("./phone-files")).hasClipFile)(clip.clipId, clip.bytes);

/** A clip the computer makes, up to the moment its file is on the PC and the phone can fetch it. Returns the job to put in line. */
async function computerClip(admin: SupabaseClient, owner: string, plan: AppPlan, item: AppPlanItem, tools: PlanTools, now: Date): Promise<PracticeClipJob | null> {
  const pc = item.pc!, computer = await computerOf(tools), t = now.getTime(), at = now.toISOString();
  const seen = await computer.look(admin, pc.owner ?? owner, pc.row);
  if (seen.state === "FAILED") {
    if (++item.makeFails >= MAX_MAKE_FAILS) { log(item, seen.why); item.state = "STOPPED"; item.note = `ทำคลิปไม่สำเร็จ ${MAX_MAKE_FAILS} ครั้ง: ${seen.why}`.slice(0, 200); }
    else notThisClip(item, seen.why, t);
    return null;
  }
  if (t - Date.parse(pc.since) > GIVE_UP_MS) { item.state = "STOPPED"; item.note = pc.stage === "MAKE" ? "คอมไม่ได้ทำคลิปนี้ภายใน 9 ชั่วโมง" : "คอมไม่ได้ส่งคลิปให้มือถือภายใน 9 ชั่วโมง"; return null; }
  if (seen.state === "MAKING") return null;
  if (pc.stage === "MAKE") Object.assign(pc, { stage: "SEND", since: at, clip: seen.clip });
  if (seen.clip.sha256 !== pc.clip?.sha256) { notThisClip(item, "ไฟล์คลิปในคอมเปลี่ยนไป", t); return null; }
  if (!await hasFile(tools, pc.clip)) return null;
  const { checkQuestion } = await import("@/features/affiliate/meta-check"), product = item.product!;
  item.job = crypto.randomUUID(); item.jobAt = at;
  return { id: item.job, kind: "metaClip", live: false, plan: plan.id, title: product.title.slice(0, 160), prompt: "", question: checkQuestion(product.title, "joined"), photoUrl: product.photo, file: pc.clip, created_at: at, status: "QUEUED", updated_at: at };
}
/** The phone has the clip but its Meta AI gave no answer: the computer's Chrome is asked, twice as well. True: it passed. */
async function computerCheck(admin: SupabaseClient, owner: string, plan: AppPlan, item: AppPlanItem, tools: PlanTools, now: Date) {
  const pc = item.pc!, computer = await computerOf(tools), seen = await computer.look(admin, pc.owner ?? owner, pc.row), t = now.getTime();
  if (seen.state === "FAILED") notThisClip(item, seen.why, t);
  else if (seen.state === "READY" && seen.word && seen.clip.sha256 === pc.clip?.sha256) {
    pc.words.push(seen.word);
    if (seen.word !== "SAME") notThisClip(item, `ตรวจแล้ว ${seen.why ?? seen.word}`, t);
    else if (pc.words.at(-2) === "SAME") return true;
    else { await computer.ask(admin, owner, pc.row, plan.id); pc.since = now.toISOString(); }
  } else if (t - Date.parse(pc.since) > PC_CHECK_MS) notThisClip(item, "ตรวจทั้งในมือถือและในคอมแล้วไม่ได้คำตอบ", t);
  return false;
}

async function postText(admin: SupabaseClient, owner: string, product: AppPlanProduct, platform: PhonePlatform, now: Date) {
  const { partsOf } = await import("./phone-practice");
  return partsOf(admin, owner, { caption: product.caption, hashtags: product.hashtags, words: product.caption }, { platform: "TIKTOK", external_id: product.id, product_url: product.url, title: product.title, shopee: product.shopee ?? null }, platform, now);
}

type PostRow = { id: string; status: string; note: string | null; updated_at: string };
/** What the phone (or the queue) says about the plan's open posts. */
async function openPosts(admin: SupabaseClient, phone: Phone, plan: AppPlan, jobs: PracticeJob[]): Promise<Map<string, PostRow>> {
  const ids = plan.items.flatMap(i => i.posts).filter(p => p.status === "OPEN" && p.id).map(p => p.id!);
  if (!ids.length) return new Map();
  if (!plan.live) return new Map(jobs.filter(j => ids.includes(j.id)).map(j => [j.id, { id: j.id, status: j.status, note: j.note ?? null, updated_at: j.updated_at }]));
  const read = await admin.from("phone_post_jobs").select("id,status,note,updated_at").eq("owner_id", phone.owner).in("id", ids).limit(50);
  if (read.error) throw new Error("phone_jobs_unavailable");
  return new Map(((read.data ?? []) as PostRow[]).map(r => [r.id, r]));
}

/** Takes a post that has not started off the phone's line. False when it has started after all. */
async function takeBack(admin: SupabaseClient, phone: Phone, plan: AppPlan, id: string, note: string, now: Date) {
  if (!plan.live) return (await endPlanJobs(admin, phone, plan.id, [id], now)) > 0;
  const gone = await admin.from("phone_post_jobs").update({ status: "CANCELLED", note, finished_at: now.toISOString(), updated_at: now.toISOString() }).eq("owner_id", phone.owner).eq("id", id).eq("status", "QUEUED").select("id");
  if (gone.error) throw new Error("phone_job_not_saved");
  return ((gone.data ?? []) as unknown[]).length > 0;
}

const clipNote = (job: PracticeClipJob) => `${job.check?.word ?? ""} ${job.check?.why ?? ""}`.trim().slice(0, 120);
const log = (item: AppPlanItem, line: string) => { item.log = [...(item.log ?? []), line.slice(0, 160)].slice(-9); };
/** This clip does not count: the same product again, or after its last remake another one, or the place is given up. */
function notThisClip(item: AppPlanItem, why: string, now: number, otherProduct = false) {
  log(item, `${item.product?.title.slice(0, 40) ?? "?"}: ${why}`);
  item.job = undefined; item.jobAt = undefined; item.posts = []; item.checks = undefined; item.check = undefined; item.pc = undefined;
  if (!otherProduct && item.clips <= MAX_REMAKES) { item.state = "MAKE"; item.again = new Date(now).toISOString(); return; }
  if (item.products >= MAX_PRODUCTS) { item.state = "STOPPED"; item.note = `ลองครบ ${MAX_PRODUCTS} สินค้าแล้วยังไม่ได้คลิปที่ใช้ได้ (${why})`.slice(0, 200); return; }
  item.product = undefined; item.clips = 0; item.state = "MAKE"; item.again = new Date(now).toISOString();
}

/** Moves one phone's plan on as far as it can go now. Returns when it wants to be asked again without a report. */
export async function tickAppPlan(admin: SupabaseClient, phone: Phone, now = new Date(), tools: PlanTools = TOOLS): Promise<number> {
  const quick = (await readAppPlans(admin, phone.owner)).plans[phone.serial];
  if (!appPlanRunning(quick)) return Infinity;
  return oneAtATime(planPath(phone.owner), async () => {
    const file = await readAppPlans(admin, phone.owner), plan = file.plans[phone.serial], t = now.getTime();
    if (!appPlanRunning(plan)) return Infinity;
    const before = JSON.stringify(file), save = async () => { await saveStateFile(admin, planPath(phone.owner), file, "phone_plan_not_saved"); };
    const all = await practiceJobs(admin, phone), clips = new Map(all.filter((j): j is PracticeClipJob => "kind" in j && j.kind === "metaClip").map(j => [j.id, j]));
    const { checkQuestion } = await import("@/features/affiliate/meta-check"), mayBeOut = (await import("./service")).mayBeOut, { tiktokRefusedNote } = await import("./service");

    // 1. What the open posts came to.
    const missing: AppPlanItem[] = [], { productMissingNote } = await import("@/features/affiliate/showcase-fit");
    const rows = await openPosts(admin, phone, plan, all.filter((j): j is PracticeJob => !("kind" in j)));
    for (const item of plan.items) for (const post of item.posts.filter(p => p.status === "OPEN")) {
      const row = rows.get(post.id!), age = t - Date.parse(row?.updated_at ?? post.at ?? now.toISOString());
      if (!row) { if (age > LOST_MS) { post.status = "UNSURE"; post.note = "ไม่พบงานนี้แล้ว ไม่ส่งซ้ำ"; } continue; }
      post.note = row.note?.slice(0, 200) ?? undefined; post.doneAt = row.updated_at;
      if (row.status === "QUEUED") {
        if (t - Date.parse(post.at!) > GIVE_UP_MS && await takeBack(admin, phone, plan, post.id!, "มือถือไม่ได้เริ่มโพสต์ งานนี้หยุดแล้ว ไม่ได้โพสต์", now)) { post.status = "FAILED"; post.tries = 9; post.note = "มือถือไม่ได้เริ่มโพสต์ งานนี้หยุดแล้ว ไม่ได้โพสต์"; }
      } else if (row.status === "RUNNING") {
        if (age <= LOST_MS) continue;
        // Never reported: it may be out, so it is not posted again.
        post.status = plan.live ? "UNSURE" : "FAILED"; post.tries = 9; post.note = "มือถือหยุดกลางทาง เช็กในแอปว่าโพสต์ไปแล้วหรือยัง (ไม่ส่งซ้ำ)";
        if (plan.live) await admin.from("phone_post_jobs").update({ status: "FAILED", note: "เกิดข้อผิดพลาดหลังกดโพสต์หรือมือถือหยุดกลางทาง เช็กในแอปว่าโพสต์ไปแล้วหรือยัง", finished_at: now.toISOString(), updated_at: now.toISOString() }).eq("owner_id", phone.owner).eq("id", post.id!).eq("status", "RUNNING");
      } else if (row.status === "POSTED" || (!plan.live && row.status === "DRY_RUN_OK")) post.status = "OK";
      else if (mayBeOut(row.note)) post.status = "UNSURE";
      else if (post.platform === "shopee" && row.note?.includes("ค้น Shopee ")) post.status = "SKIPPED";
      else if (row.status === "FAILED" && post.tries < 2 && !row.note?.includes(YT_DAILY_LIMIT) && !(post.platform === "tiktok" && tiktokRefusedNote(row.note))) post.status = "WAITING"; // stopped before the button: once more
      else {
        post.status = "FAILED";
        if (post.platform === "tiktok" && row.status === "FAILED" && productMissingNote(row.note) && !plan.testClip) missing.push(item);
      }
    }
    // Twice not found in this account's showcase (nothing is out): the account gets a place with another product. The clip itself is good and
    // still goes to the other apps.
    for (const item of missing) {
      if (item.products >= MAX_PRODUCTS) { log(item, `ลองครบ ${MAX_PRODUCTS} สินค้าแล้ว TikTok บัญชีนี้ยังไม่ได้โพสต์`); continue; }
      log(item, "ไม่พบสินค้านี้ในโชว์เคสของบัญชี: ทำคลิปสินค้าอื่นให้บัญชีนี้แทน");
      plan.items.push({ id: crypto.randomUUID(), round: item.round, slot: item.slot, accountId: item.accountId, account: item.account, due: item.due, state: "MAKE", clips: 0, products: item.products, makeFails: 0, posts: [] });
    }
    for (const item of plan.items.filter(i => i.state === "POSTING")) {
      const tiktok = item.posts.find(p => p.platform === "tiktok");
      // TikTok will not sell it from this account: nothing of this clip is out, so the place gets another product.
      if (tiktok?.status === "FAILED" && tiktokRefusedNote(tiktok.note) && item.posts.every(p => !["OK", "UNSURE", "OPEN"].includes(p.status))) notThisClip(item, "TikTok ไม่ให้ปักสินค้านี้", t, true);
      else if (item.posts.every(p => !["WAITING", "OPEN"].includes(p.status))) item.state = "DONE";
    }

    // 2. The clip being made.
    let sent = false;
    for (const item of plan.items.filter(i => i.state === "MAKING")) {
      if (item.pc && !item.job) {
        const was = JSON.stringify(file), ready = await computerClip(admin, phone.owner, plan, item, tools, now);
        if (JSON.stringify(file) !== was) await save();
        if (ready) { await putPlanJob(admin, phone, ready, now); sent = true; }
        continue;
      }
      if (item.pc?.stage === "CHECK") {
        const was = JSON.stringify(file), good = await computerCheck(admin, phone.owner, plan, item, tools, now);
        const passed = good ? await passInComputer(admin, phone, item.job!, now) : null;
        if (passed) { clips.set(passed.id, passed); item.state = "READY"; item.note = undefined; item.check = undefined; }
        else if (good) notThisClip(item, "คลิปในมือถือหายไป", t);
        if (JSON.stringify(file) !== was) await save();
        continue;
      }
      const job = clips.get(item.job ?? ""), age = t - Date.parse(job?.updated_at ?? item.jobAt ?? now.toISOString());
      const once = job?.status === "CHECKED" && job.check?.word === "SAME" && !sameTwice(job.check); // asked a second time below
      if (job?.status === "CHECKED" && !(once && job.clip?.sha256)) {
        if (sameTwice(job.check) && job.clip?.sha256 && job.clip.bytes) { item.state = "READY"; item.note = undefined; item.check = undefined; }
        else notThisClip(item, `ตรวจแล้ว ${clipNote(job) || "ไม่ผ่าน"}`, t);
      } else if (job && (once || job.status === "DONE") && job.clip?.sha256 && job.clip.bytes && (once || item.check || job.file || job.note === CHECK_AGAIN || age > NO_ANSWER_MS)) {
        // The clip is made, and its check has no answer yet, or a first SAME: the same file is asked about again.
        const asked = all.find((j): j is PracticeCheckJob => j.id === item.check && "kind" in j && j.kind === "metaCheck");
        if (asked && (asked.status === "QUEUED" || (asked.status === "RUNNING" && t - Date.parse(asked.updated_at) < LOST_MS))) continue;
        if ((item.checks ?? 0) >= MAX_CHECKS && item.pc && !once && !plan.testClip) {
          await (await computerOf(tools)).ask(admin, phone.owner, item.pc.row, plan.id);
          Object.assign(item.pc, { stage: "CHECK", since: now.toISOString(), words: [] });
          await save(); continue;
        }
        if ((item.checks ?? 0) >= MAX_CHECKS) { notThisClip(item, `ตรวจ ${MAX_CHECKS + 1} ครั้งแล้วไม่ได้คำตอบ`, t); continue; }
        const at = now.toISOString();
        item.checks = (item.checks ?? 0) + 1; item.check = crypto.randomUUID();
        await save();
        await putPlanJob(admin, phone, { id: item.check, kind: "metaCheck", live: false, plan: plan.id, clipJob: job.id, sha256: job.clip.sha256, bytes: job.clip.bytes, photoUrl: job.photoUrl, question: job.question || checkQuestion(job.title, "joined"), title: job.title, created_at: at, status: "QUEUED", updated_at: at }, now);
        sent = true;
      } else if (job?.quota) {
        // Meta AI's limit in the phone: the same product waits for its clip; nothing is counted against it.
        item.state = "MAKE"; item.clips = Math.max(0, item.clips - 1); item.job = undefined; item.jobAt = undefined;
      } else if (job?.status === "FAILED" || (!job && age > 2 * MIN) || (job && job.status !== "QUEUED" && age > LOST_MS)) {
        item.makeFails++;
        const why = job?.note?.slice(0, 120) || "มือถือทำคลิปไม่สำเร็จ";
        // The computer's clip is good; only its way to the phone failed: once more.
        if (item.pc && item.makeFails < MAX_MAKE_FAILS) { log(item, `ส่งคลิปเข้ามือถือไม่สำเร็จ: ${why}`); item.job = undefined; item.jobAt = undefined; Object.assign(item.pc, { stage: "SEND", since: now.toISOString() }); continue; }
        if (item.makeFails >= MAX_MAKE_FAILS) { log(item, why); item.state = "STOPPED"; item.job = undefined; item.note = `ทำคลิปไม่สำเร็จ ${MAX_MAKE_FAILS} ครั้ง: ${why}`; }
        else { notThisClip(item, why, t); if (item.state === "MAKE") item.again = new Date(t + MAKE_AGAIN_MS).toISOString(); }
      }
    }

    // 3. The next round, a little before its time, once the clips before it are made.
    if (plan.roundsStarted < plan.rounds && t >= Date.parse(plan.nextRoundAt) - (plan.roundsStarted ? leadMs(plan) : 0) && !plan.items.some(i => ["MAKE", "MAKING"].includes(i.state))) {
      const due = new Date(Math.max(Date.parse(plan.nextRoundAt), t)).toISOString(), round = plan.roundsStarted;
      plan.items.push(...plan.accounts.map((a, slot): AppPlanItem => ({ id: crypto.randomUUID(), round, slot, accountId: a.id, account: a.name, due, state: "MAKE", clips: 0, products: 0, makeFails: 0, posts: [] })));
      plan.roundsStarted++;
      plan.nextRoundAt = new Date(Date.parse(due) + plan.gapHours * HOUR).toISOString();
      const over = plan.items.length - KEEP_ITEMS;
      if (over > 0) plan.items = plan.items.filter((i, at) => at >= over || !["DONE", "STOPPED"].includes(i.state));
    }

    // 4. Posts whose time has come: one app at a time per clip, TikTok first.
    for (const item of plan.items.filter(i => ["READY", "POSTING"].includes(i.state) && Date.parse(i.due) <= t)) {
      const job = clips.get(item.job ?? "");
      if (item.state === "READY") { item.posts = postsFor(plan, item, t); item.state = "POSTING"; }
      if (item.posts.some(p => p.status === "OPEN")) continue;
      const post = nextPost(plan, item, t);
      if (post === "later") continue;
      if (!post) { item.state = "DONE"; continue; }
      if (!job?.clip?.sha256 || !job.clip.bytes || !sameTwice(job.check)) { for (const p of item.posts) if (p.status === "WAITING") { p.status = "FAILED"; p.note = "คลิปนี้ใช้ไม่ได้แล้ว"; } item.state = "DONE"; continue; }
      // Held by a person since: another clip.
      if (item.pc && item.posts.every(p => p.status === "WAITING")) {
        const seen = await (await computerOf(tools)).look(admin, item.pc.owner ?? phone.owner, item.pc.row);
        if (seen.state === "FAILED") { notThisClip(item, seen.why, t); continue; }
      }
      const id = planPostId(job.id, post.platform, post.account, post.tries + 1), at = now.toISOString();
      const { caption, product } = await postText(admin, phone.owner, item.product!, post.platform, now);
      const carried: PhoneJobProduct = { ...product, phoneClip: { jobId: job.id, sha256: job.clip.sha256, bytes: job.clip.bytes }, appPlan: plan.id, ...(job.file ? { fromClip: job.file.clipId } : {}) };
      // Written down first: if anything fails after this, the same id is found again and never doubled.
      Object.assign(post, { status: "OPEN", id, at, tries: post.tries + 1, note: undefined, doneAt: undefined });
      await save();
      if (plan.live) {
        const saved = await admin.from("phone_post_jobs").insert({ id, owner_id: phone.owner, clip_id: job.id, platform: post.platform, account: post.account, caption, live: true, status: "QUEUED", product: carried });
        const error = (saved as { error?: { code?: string } | null } | undefined)?.error;
        if (error && error.code !== "23505") { post.status = "WAITING"; post.tries--; throw new Error("phone_job_not_saved"); }
      } else await putPlanJob(admin, phone, planPractice({ id, clip_id: job.id, platform: post.platform, account: post.account, caption, product: carried, plan: plan.id }, now), now);
      sent = true;
    }

    // The phone's own clip limit: its places wait for the day, and only the clips do.
    const quota = plan.makes ? null : await phoneQuota(admin, phone, t);
    if (quota) for (const item of plan.items) if (item.state === "MAKE" && Date.parse(item.again ?? "1970-01-01") < Date.parse(quota.until)) item.again = quota.until;
    plan.quota = quota ? { until: quota.until, said: quota.said } : undefined;

    // 5. One clip at a time on a phone: the next place that needs one.
    const next = !plan.makes && plan.items.some(i => i.state === "MAKING") ? undefined : plan.items.find(i => i.state === "MAKE" && Date.parse(i.again ?? "1970-01-01") <= t);
    if (next && plan.testClip) {
      const trial = next.products ? null : await (await import("./computer-clips")).trialClip(admin, plan.testClip);
      if (!trial) { next.state = "STOPPED"; next.note = next.log?.at(-1) ?? "ไม่พบคลิปที่จะซ้อม"; }
      else Object.assign(next, { product: trial.product, products: 1, clips: 1, state: "MAKING", again: undefined, pc: { row: trial.row, owner: trial.owner, stage: "MAKE", since: now.toISOString(), words: [] } });
    } else if (next) {
      let row: string | undefined;
      if (!next.product) {
        const used = [...file.used.filter(u => t - Date.parse(u.at) < USED_MS).map(u => u.id), ...plan.items.flatMap(i => i.product ? [i.product.id] : [])];
        const ready = plan.makes === "computer" ? await (await computerOf(tools)).made(admin, phone.owner, plan, used, now) : null;
        row = ready?.row;
        const product = ready?.product ?? await tools.pick(admin, phone.owner, plan, next, used, now);
        if (!product) { next.state = "STOPPED"; next.note = "ไม่มีสินค้าว่างในโชว์เคสให้ทำคลิป"; }
        else { next.product = product; next.products++; next.clips = 0; file.used = [...file.used.filter(u => t - Date.parse(u.at) < USED_MS && u.id !== product.id), { id: product.id, title: product.title.slice(0, 120), at: now.toISOString() }].slice(-300); }
      }
      if (next.product && plan.makes === "computer") {
        // Ordering takes a while: written down first, so a call beside this one does not order the same place too.
        next.again = new Date(t + MAKE_AGAIN_MS).toISOString();
        await save();
        const made = row ? { row } : await (await computerOf(tools)).make(admin, phone.owner, plan, next, next.product, now).catch(error => { console.error("[phone] computer clip", error); return null; });
        if (!made) notThisClip(next, "สั่งคอมทำคลิปไม่ได้", t, true);
        else {
          if ("caption" in made) Object.assign(next.product, { caption: made.caption, hashtags: made.hashtags });
          next.clips++; next.state = "MAKING"; next.again = undefined; next.job = undefined; next.jobAt = undefined;
          next.pc = { row: made.row, stage: "MAKE", since: now.toISOString(), words: [] };
        }
      } else if (next.product) {
        const text = await tools.write(admin, phone.owner, next, next.product, now).catch(() => null);
        if (!text) notThisClip(next, "เขียนสคริปต์ไม่ได้", t, true);
        else {
          next.clips++; next.state = "MAKING"; next.job = crypto.randomUUID(); next.jobAt = now.toISOString(); next.again = undefined;
          await save();
          const at = now.toISOString();
          await putPlanJob(admin, phone, { id: next.job, kind: "metaClip", live: false, plan: plan.id, title: next.product.title.slice(0, 160), prompt: text.prompt, question: text.question, photoUrl: next.product.photo, created_at: at, status: "QUEUED", updated_at: at }, now);
          sent = true;
        }
      }
    }

    if (plan.roundsStarted >= plan.rounds && plan.items.every(i => ["DONE", "STOPPED"].includes(i.state))) plan.finishedAt = now.toISOString();
    if (JSON.stringify(file) !== before) await save();
    if (sent) await phoneChanged(phone.owner, phone.serial);
    return nextLook(plan, t);
  });
}

/** When the plan needs a look although the phone reported nothing: a time that comes, or a job that takes too long. */
export function nextLook(plan: AppPlan, now: number) {
  if (!appPlanRunning(plan)) return Infinity;
  const times: number[] = [];
  if (plan.roundsStarted < plan.rounds && !plan.items.some(i => ["MAKE", "MAKING"].includes(i.state))) times.push(Date.parse(plan.nextRoundAt) - leadMs(plan));
  const making = plan.items.some(i => i.state === "MAKING");
  for (const item of plan.items) {
    if (item.state === "MAKE" && (!making || plan.makes)) times.push(Math.max(Date.parse(item.again ?? "1970-01-01"), making ? now + MIN : 0));
    if (item.state === "MAKING") times.push(now + 4 * MIN);
    if (item.state === "READY") times.push(Date.parse(item.due));
    if (item.state === "POSTING") times.push(now + 15 * MIN);
  }
  return times.length ? Math.max(now + MIN, Math.min(...times)) : now + 15 * MIN;
}

/** For phone-live.ts: may this post of a live plan go now? Read fresh; the phone's switch is asked there. */
export async function planLetsPost(admin: SupabaseClient, phone: Phone, job: { id: string; product: PhoneJobProduct | null }) {
  const own = job.product?.phoneClip, plan = (await readAppPlans(admin, phone.owner)).plans[phone.serial];
  if (!own || !appPlanRunning(plan) || !plan.live || plan.id !== job.product?.appPlan) return null;
  if (!plan.items.some(i => i.job === own.jobId && i.posts.some(p => p.id === job.id && p.status === "OPEN"))) return null;
  const clip = (await practiceJobs(admin, phone)).find((j): j is PracticeClipJob => j.id === own.jobId && "kind" in j && j.kind === "metaClip");
  return sameTwice(clip?.check) && clip?.clip?.sha256 === own.sha256 && clip.clip.bytes === own.bytes ? { by: "phone" as const, at: clip.updated_at } : null;
}

/** The live plan's next post for the phone, TikTok first; none while one of its posts runs. */
export async function planPost(admin: SupabaseClient, phone: Phone, agentRev: number) {
  const plan = (await readAppPlans(admin, phone.owner)).plans[phone.serial];
  const ids = appPlanRunning(plan) && plan.live ? plan.items.flatMap(i => i.posts).filter(p => p.status === "OPEN" && p.id).map(p => p.id!) : [];
  if (!ids.length) return [];
  const read = await admin.from("phone_post_jobs").select("id,clip_id,platform,account,caption,live,product,created_at,status").eq("owner_id", phone.owner).in("id", ids).in("status", ["QUEUED", "RUNNING"]).limit(20);
  if (read.error) throw new Error("phone_jobs_unavailable");
  const rows = (read.data ?? []) as { id: string; clip_id: string; platform: string; account: string; caption: string; live: boolean; product: PhoneJobProduct | null; created_at: string; status: string }[];
  if (rows.some(r => r.status === "RUNNING")) return [];
  const { TIKTOK_SAFE_REV, ACCOUNT_SAFE_REV } = await import("./contracts"), { mayPostNow } = await import("./phone-live");
  for (const row of rows.sort((a, b) => ORDER.indexOf(a.platform as PhonePlatform) - ORDER.indexOf(b.platform as PhonePlatform))) {
    if (agentRev < (row.platform === "tiktok" ? TIKTOK_SAFE_REV : ACCOUNT_SAFE_REV)) continue;
    const pass = await mayPostNow(admin, phone.owner, phone.serial, row);
    if (!pass) continue;
    const { status: _s, ...job } = row; void _s;
    return [{ ...job, product: { ...job.product, checkPassed: true, checkBy: pass.by }, localPath: null }];
  }
  return [];
}

export interface AppPhone { serial: string; model: string | null; live: boolean; seenAt: string | null; accounts: PhoneAccounts; /** No clip is made on it before this. */ quotaUntil?: string }
/** The owner's phones with the app, each with the accounts it is known to have: its own, the ones kept while its switch is
 * off, and those the same phone showed on a computer's cable. */
export async function appPhones(admin: SupabaseClient, owner: string): Promise<AppPhone[]> {
  const paired = await (await import("./phone-auth")).pairedPhones(admin, owner);
  if (!Object.keys(paired).length) return [];
  const { samePhone } = await import("./phone-shared");
  const devices = ((await admin.from("phone_devices").select("serial,model,accounts,last_seen_at").eq("owner_id", owner)).data ?? []) as { serial: string; model: string | null; accounts: PhoneAccounts | null; last_seen_at: string }[];
  return Promise.all(Object.entries(paired).map(async ([serial, p]) => {
    const own = devices.find(d => d.serial === serial), model = own?.model ?? p.model, accounts: Record<string, string[]> = {};
    const twins = model ? devices.filter(d => !d.serial.startsWith("app-") && d.model && samePhone({ serial, model, accounts: {} }, { ...d, accounts: d.accounts ?? {} })) : [];
    for (const list of [own?.accounts, p.accounts, ...twins.map(d => d.accounts)]) for (const [platform, names] of Object.entries(list ?? {})) accounts[platform] = [...new Set([...(accounts[platform] ?? []), ...(names ?? [])])];
    return { serial, model, live: p.live === true, seenAt: own?.last_seen_at ?? null, accounts: accounts as PhoneAccounts, quotaUntil: (await phoneQuota(admin, { owner, serial }).catch(() => null))?.until };
  }));
}

const none = globalThis as typeof globalThis & { __vfNoPhonePlan?: Map<string, number> };
const noPlan = none.__vfNoPhonePlan ??= new Map();
/** The owner's running plans whose clips a computer makes. Owners without one: read at most every ten minutes. */
async function computerPlans(admin: SupabaseClient, owner: string, now = Date.now()) {
  if ((noPlan.get(owner) ?? 0) > now) return [];
  const plans = Object.values((await readAppPlans(admin, owner)).plans).filter(p => p.makes === "computer" && appPlanRunning(p));
  if (noPlan.size > 2000) noPlan.clear();
  if (plans.length) noPlan.delete(owner); else noPlan.set(owner, now + 10 * MIN);
  return plans;
}
export const computerWorks = async (admin: SupabaseClient, owner: string) => (await computerPlans(admin, owner)).length > 0;
const waitsForFile = (item: AppPlanItem) => item.state === "MAKING" && !item.job && item.pc?.stage === "SEND" ? item.pc.clip : undefined;
/** Finished clips the plans wait for and this PC does not have yet. */
export async function clipsToSend(admin: SupabaseClient, owner: string) {
  const { hasClipFile } = await import("./phone-files");
  return (await computerPlans(admin, owner)).flatMap(p => p.items).flatMap(i => waitsForFile(i) ?? []).filter(c => !hasClipFile(c.clipId, c.bytes)).map(c => c.clipId).slice(0, 10);
}
/** A computer sends one of them. False: nobody waits for it (the bytes are not even read). */
export async function clipArrived(admin: SupabaseClient, owner: string, clipId: string, read: () => Promise<Uint8Array>) {
  const plan = Object.values((await readAppPlans(admin, owner)).plans).find(p => appPlanRunning(p) && p.items.some(i => waitsForFile(i)?.clipId === clipId));
  const clip = plan?.items.map(waitsForFile).find(c => c?.clipId === clipId);
  if (!plan || !clip) return false;
  await (await import("./phone-files")).saveClipFile(clip, await read());
  await phoneChanged(owner, plan.serial);
  return true;
}

export type AppPlanInput = Pick<AppPlan, "makes" | "serial" | "accounts" | "socials" | "rounds" | "gapHours" | "socialGapHours" | "dailyCap" | "first" | "testClip">;
/** Practice or live is decided here, once, by the phone's switch at this moment. */
export async function startAppPlan(admin: SupabaseClient, owner: string, input: AppPlanInput, now = new Date()) {
  const paired = (await (await import("./phone-auth")).pairedPhones(admin, owner))[input.serial];
  if (!paired) throw new Error("PHONE_NOT_PAIRED");
  if (input.testClip && paired.live === true) throw new Error("PHONE_LIVE");
  const plan: AppPlan = { ...input, id: crypto.randomUUID(), live: !input.testClip && paired.live === true, startedAt: now.toISOString(), nextRoundAt: now.toISOString(), roundsStarted: 0, items: [] };
  await oneAtATime(planPath(owner), async () => {
    const file = await readAppPlans(admin, owner);
    if (appPlanRunning(file.plans[input.serial])) throw new Error("PLAN_RUNNING");
    await saveStateFile(admin, planPath(owner), { ...file, plans: { ...file.plans, [input.serial]: plan } }, "phone_plan_not_saved");
  });
  noPlan.delete(owner);
  await phoneChanged(owner, input.serial);
  return plan;
}

/** The owner's choices (account ids, "platform:name") as this phone can do them, started. Used by the website and by the phone itself (own-plan.ts). */
export async function startChosenPlan(admin: SupabaseClient, owner: string, input: Omit<AppPlanInput, "accounts" | "testClip"> & { accounts: string[] }, now = new Date()) {
  const { handle } = await import("@/features/affiliate/rotation-plan"), phone = (await appPhones(admin, owner)).find(p => p.serial === input.serial);
  if (!phone) throw new Error("PHONE_NOT_PAIRED");
  const accounts = (await planAccounts(admin, owner, phone, handle)).filter(a => input.accounts.includes(a.id));
  if (!accounts.length) throw new Error("PHONE_ACCOUNT_UNKNOWN");
  const socials = input.socials.filter(s => { const { platform, account } = parseTarget(s); return (phone.accounts as Record<string, string[] | undefined>)[platform]?.includes(account); });
  return startAppPlan(admin, owner, { ...input, accounts, socials }, now);
}
/** The owner's TikTok accounts that are on this phone, by the name the phone itself knows. */
export async function planAccounts(admin: SupabaseClient, owner: string, phone: AppPhone, handle: (name: string) => string) {
  const read = await admin.from("tiktok_accounts").select("id,username,display_name").eq("owner_id", owner).is("hidden_at", null).limit(50);
  return ((read.data ?? []) as { id: string; username: string | null; display_name: string | null }[]).flatMap(row => {
    const name = (phone.accounts.tiktok ?? []).find(n => [row.username, row.display_name].some(x => x && handle(x) === handle(n))); return name ? [{ id: row.id, name }] : [];
  });
}

/** 31 Dec: the whole way of "คอมทำคลิป มือถือโพสต์" tried with one finished clip while the computer that made it is off:
 * one round, practice only. Its file is on this PC, or is fetched there once. */
export async function startTrialPlan(admin: SupabaseClient, owner: string, input: { serial: string; clipId: string; accounts: string[]; socials: string[] }, now = new Date()) {
  const phone = (await appPhones(admin, owner)).find(p => p.serial === input.serial), has = (platform: string, name: string) => ((phone?.accounts ?? {}) as Record<string, string[] | undefined>)[platform]?.includes(name);
  if (!phone) throw new Error("PHONE_NOT_PAIRED");
  if (!input.accounts.length || !input.accounts.every(name => has("tiktok", name)) || !input.socials.map(parseTarget).every(s => has(s.platform, s.account))) throw new Error("PHONE_ACCOUNT_UNKNOWN");
  if (appPlanRunning((await readAppPlans(admin, owner)).plans[input.serial])) throw new Error("PLAN_RUNNING");
  await (await import("./computer-clips")).fetchTrialFile(admin, input.clipId);
  if (!await (await import("./computer-clips")).trialClip(admin, input.clipId)) throw new Error("CLIP_NOT_IN_LIBRARY");
  return startAppPlan(admin, owner, { serial: input.serial, makes: "computer", accounts: input.accounts.map(name => ({ id: name, name })), socials: input.socials, rounds: 1, gapHours: 1, socialGapHours: 1, dailyCap: 10, testClip: input.clipId }, now);
}

/** Stops at once: nothing new is made or posted, and what waits on the phone is taken back. A post already started is held at
 * its last question (planLetsPost); one already pressed keeps its own record. */
export async function stopAppPlan(admin: SupabaseClient, owner: string, serial: string, now = new Date()) {
  const phone = { owner, serial };
  await oneAtATime(planPath(owner), async () => {
    const file = await readAppPlans(admin, owner), plan = file.plans[serial];
    if (!appPlanRunning(plan)) return;
    plan.stoppedAt = now.toISOString();
    await saveStateFile(admin, planPath(owner), file, "phone_plan_not_saved");
    const open = plan.items.flatMap(i => i.posts).filter(p => p.status === "OPEN" && p.id);
    if (plan.live && open.length) await admin.from("phone_post_jobs").update({ status: "CANCELLED", note: "หยุดแผนแล้ว ไม่ได้โพสต์", finished_at: now.toISOString(), updated_at: now.toISOString() }).eq("owner_id", owner).in("id", open.map(p => p.id!)).eq("status", "QUEUED");
    await endPlanJobs(admin, phone, plan.id, null, now);
    for (const item of plan.items) if (item.state === "MAKING" && item.pc?.stage === "MAKE") await (await import("./computer-clips")).COMPUTER.drop(admin, owner, item.pc.row).catch(error => console.error("[phone] clip not dropped", error));
  });
  await phoneChanged(owner, serial);
}
