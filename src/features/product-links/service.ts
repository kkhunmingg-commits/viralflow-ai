import "server-only";
import { PIPELINE_WAIT_NOTE, spendPipelineEgress } from "@/features/flow-farm/egress-budget";
import { countedDownload } from "@/lib/storage-egress";
import { localClipUrl } from "@/features/affiliate/local-clip";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bangkokDate } from "@/features/flow-farm/contracts";
import { clipStoragePath } from "@/features/flow-farm/service";
import { metaConfig, SOCIAL_PLATFORMS, socialReadiness, youtubeConfig, type PostPlatform, type SocialPlatform } from "@/features/social-publish/config";
import { advancePost, newPost, type PlatformPost } from "@/features/social-publish/publishers";
import { browserCaption, claimBrowserPost, expireBrowserPosts, finishBrowserPost, isBrowserPost, type BrowserResult } from "@/features/social-publish/browser";
import { PLATFORM_LABEL, productIdFromUrl, type ProductPlatform } from "./link";
import type { ProductCapture } from "./capture";
import { detailsFromBrowser, LOOKUP_MAX_ATTEMPTS, lookupErrorLabel, type LookupResult, type LookupState } from "./browser-lookup";
import { factCandidates } from "./source";
import { factsFromTitle } from "@/features/tiktok-shop/items";
import { accountCustomPresenter, accountPresenter } from "./presenter-choice";
import { defaultPresenterFor, PRESENTERS, presenterIndexOk, swapPresenterText } from "./presenters";
import { isReelsClip, furnitureDimensions, isFurniture, productCaption, writeProductClip, type ClipLength, type Offer, type PostSchedule, type ProductClipScript, type ShotSeconds } from "./script";
import { failedTake, freeDownload, onlyOneMissing, parkedShot, retryWait, simplePrompt } from "./retry";
import { shopeeSocialText, type ShopeeMatch } from "./shopee-match";
import { buildProductSubtitles } from "./subtitles";

const BUCKET = "video-assets";
const MAX_IMAGE_BYTES = 5_000_000;
const MAX_IMAGES = 4;
/** A failed or skipped take is made again up to this many times before the clip gives up. */
export const MAX_SHOT_ATTEMPTS = 3;
export const SHOT_RETRY_WAIT_MS = 10 * 60_000;
const LOCK_MS = 30_000;
const ASSEMBLY_STALE_MS = 10 * 60_000;
const COLUMNS = "id,owner_id,tiktok_account_id,platform,source,link,product_url,external_id,title,facts,image_paths,length_seconds,script,status,shot_clip_ids,shot_attempts,final_clip_id,targets,posts,assemble_attempts,error,ready_at,reviewed_at,published_at,created_at,updated_at";

export type JobStatus = "PRODUCING" | "ASSEMBLING" | "REVIEW" | "APPROVED" | "PUBLISHING" | "PUBLISHED" | "REJECTED" | "FAILED";
export interface ProductClipJob {
  id: string; owner_id: string; tiktok_account_id: string; platform: ProductPlatform; source: string; link: string; product_url: string | null;
  external_id: string | null; title: string; facts: string[]; image_paths: string[]; length_seconds: ClipLength;
  /** A clip still waiting for the owner's computer to read the product page has only `lookup` (no shots yet). */
  script: ProductClipScript & { lookup?: LookupState };
  status: JobStatus; shot_clip_ids: string[]; shot_attempts: number[]; final_clip_id: string | null; targets: PostPlatform[]; posts: PlatformPost[];
  assemble_attempts: number; error: string | null; ready_at: string | null; reviewed_at: string | null; published_at: string | null; created_at: string; updated_at: string;
}

function check<T>(result: { data: T; error: { message: string } | null }, code: string): T {
  if (result.error) throw new Error(code);
  return result.data;
}

// ---------------------------------------------------------------- Photos

/** Listing photos are only fetched from the marketplaces' own image hosts (the URLs come back from the browser). */
const IMAGE_HOSTS = /(^|\.)(shopee\.[a-z.]+|susercontent\.com|shopeemobile\.com|lazcdn\.com|slatic\.net|alicdn\.com|lazada\.[a-z.]+|ibyteimg\.com|byteimg\.com|tiktokcdn\.com|tiktokcdn-[a-z]+\.com)$/i;
export function allowedImageUrl(value: string) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.port && !url.username && IMAGE_HOSTS.test(url.hostname); } catch { return false; }
}
/** JPEG, PNG or WebP by their first bytes; anything else is refused whatever the server called it. */
export function imageType(bytes: Uint8Array): "jpg" | "png" | "webp" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (Buffer.from(bytes.slice(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.slice(8, 12)).toString("ascii") === "WEBP") return "webp";
  return null;
}
async function fetchImage(url: string) {
  if (!allowedImageUrl(url)) throw new Error("IMAGE_HOST_NOT_ALLOWED");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`IMAGE_HTTP_${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("IMAGE_TOO_LARGE");
  return bytes;
}
const MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

async function saveImages(admin: SupabaseClient, owner: string, jobId: string, images: Uint8Array[]) {
  const paths: string[] = [];
  for (const [i, bytes] of images.entries()) {
    const type = imageType(bytes);
    if (!type || bytes.byteLength < 2000 || bytes.byteLength > MAX_IMAGE_BYTES) continue;
    const path = `owner/${owner}/product-links/${jobId}/${i + 1}.${type}`;
    const upload = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: MIME[type], upsert: true });
    if (!upload.error) paths.push(path);
  }
  return paths;
}

// ---------------------------------------------------------------- Create

export interface NewProductClip {
  tiktokAccountId: string; platform: ProductPlatform; source: "MANUAL_LINK" | "AFFILIATE_API" | "TIKTOK_SHOP"; link: string; productUrl: string | null; externalId: string | null;
  title: string; facts: string[]; lengthSeconds: ClipLength;
  /** 8 = Google Flow takes, 10 = Meta AI takes (9 Dec). Default: 8 when the length allows it. */
  shotSeconds?: ShotSeconds;
  /** Listing photo URLs chosen by the owner (marketplace hosts only) and/or photos uploaded from the computer. */
  imageUrls: string[]; uploads: Uint8Array[];
  /** A remake reuses the photos already saved. */
  imagePaths?: string[]; variant?: number;
  /** The marketplace's own category when known (TikTok Shop: "เฟอร์นิเจอร์"). */
  category?: string | null;
  /** 28 Dec: the real price now (TikTok Shop showcase), for the 60-second clip's promotion scene. */
  offer?: Offer | null;
}

/** Saves the photos and writes the script. Throws SCRIPT_REJECTED / NO_USABLE_IMAGE. */
async function prepare(admin: SupabaseClient, owner: string, id: string, input: NewProductClip) {
  let paths = input.imagePaths?.filter(p => p.startsWith(`owner/${owner}/`)) ?? [];
  if (!paths.length) {
    const fetched: Uint8Array[] = [];
    for (const url of input.imageUrls.slice(0, MAX_IMAGES)) { try { fetched.push(await fetchImage(url)); } catch { /* one bad photo does not stop the clip */ } }
    paths = await saveImages(admin, owner, id, [...input.uploads, ...fetched].slice(0, MAX_IMAGES));
  }
  if (!paths.length) throw new Error("NO_USABLE_IMAGE");
  const presenterIndex = await accountPresenter(admin, owner, input.tiktokAccountId).catch(() => defaultPresenterFor(input.tiktokAccountId));
  // 24 Dec (Lucky): an account that uses a presenter made on the AI-girl page shows her, in her own words.
  const presenterText = (await accountCustomPresenter(admin, owner, input.tiktokAccountId).catch(() => null))?.description ?? null;
  const script = writeProductClip({ presenterText, platform: input.platform, link: input.link, title: input.title, facts: input.facts, imageCount: paths.length,
    lengthSeconds: input.lengthSeconds, variant: input.variant, presenterIndex, category: input.category, offer: input.offer, sceneSeed: crypto.getRandomValues(new Uint32Array(1))[0], shotSeconds: input.shotSeconds ?? (input.lengthSeconds % 8 === 0 ? 8 : 10) });
  if (script.compliance.status === "REJECT") throw new Error("SCRIPT_REJECTED");
  // 17 Dec (Lucky: furniture clips were flagged): no clip of a furniture product whose listing gives no size.
  if (script.furniture && !script.furniture.size) throw new Error("FURNITURE_SIZE_MISSING");
  return { paths, script };
}

/** Saves the photos, writes the script, and queues one Flow take per shot. Throws SCRIPT_REJECTED / NO_USABLE_IMAGE. */
export async function createProductClip(admin: SupabaseClient, owner: string, input: NewProductClip, now = new Date()) {
  const account = check(await admin.from("tiktok_accounts").select("id").eq("owner_id", owner).eq("id", input.tiktokAccountId).maybeSingle(), "accounts_unavailable");
  if (!account) throw new Error("account_not_found");
  const id = crypto.randomUUID();
  const { paths, script } = await prepare(admin, owner, id, input);
  const shotIds = script.shots.map(() => crypto.randomUUID());
  check(await admin.from("product_link_clips").insert({
    id, owner_id: owner, tiktok_account_id: input.tiktokAccountId, platform: input.platform, source: input.source, link: input.link,
    product_url: input.productUrl, external_id: input.externalId, title: input.title.slice(0, 300), facts: script.facts, image_paths: paths,
    length_seconds: input.lengthSeconds, script, status: "PRODUCING", shot_clip_ids: shotIds, shot_attempts: shotIds.map(() => 1),
    created_at: now.toISOString(), updated_at: new Date(now.getTime() - LOCK_MS).toISOString(),
  }), "product_clip_not_saved");
  const queued = await admin.from("flow_clips").insert(script.shots.map((shot, i) => shotRow(owner, input.tiktokAccountId, id, script, i, shotIds[i], paths)));
  if (queued.error) {
    await admin.from("product_link_clips").delete().eq("owner_id", owner).eq("id", id);
    throw new Error("flow_clips_not_queued");
  }
  return { id, script };
}

// ---------------------------------------------------------------- Read the product page on the owner's computer

/** Facts for an automatic clip: the seller's own feature lines (the script screens them again). */
export const autoFacts = (description: string, title = "") => factCandidates(description, 8, title);

/**
 * The marketplace refused the server: the clip waits (status PRODUCING, no shots yet) until the owner's Flow worker
 * opens the link in its Chrome and sends the page back (finishProductLookup), then the script and takes follow by themselves.
 */
export async function queueProductLookup(admin: SupabaseClient, owner: string,
  input: { tiktokAccountId: string; platform: ProductPlatform; link: string; externalId: string | null; lengthSeconds: ClipLength;
    source?: NewProductClip["source"]; known?: LookupState["known"] }, now = new Date()) {
  const account = check(await admin.from("tiktok_accounts").select("id").eq("owner_id", owner).eq("id", input.tiktokAccountId).maybeSingle(), "accounts_unavailable");
  if (!account) throw new Error("account_not_found");
  const id = crypto.randomUUID();
  const lookup: LookupState = { state: "PENDING", attempts: 0, requestedAt: now.toISOString(), claimedAt: null, note: null, ...(input.known ? { known: input.known } : {}) };
  check(await admin.from("product_link_clips").insert({
    id, owner_id: owner, tiktok_account_id: input.tiktokAccountId, platform: input.platform, source: input.source ?? "MANUAL_LINK", link: input.link,
    product_url: input.known ? input.link : null,
    external_id: input.externalId, title: input.known ? `${input.known.title.slice(0, 200)} · กำลังอ่านขนาดจากหน้าสินค้า` : `${PLATFORM_LABEL[input.platform]} · กำลังดึงข้อมูลสินค้า`, facts: [], image_paths: [], length_seconds: input.lengthSeconds,
    script: { lookup }, status: "PRODUCING", shot_clip_ids: [], shot_attempts: [], created_at: now.toISOString(), updated_at: now.toISOString(),
  }), "product_clip_not_saved");
  return { id };
}

/**
 * 17 Dec (Lucky: "ใส่เองออโต้ตั้งแต่ตอนสร้างคลิป"): a TikTok Shop furniture product whose name gives no width × length
 * × height is not skipped: the owner's Chrome opens its product page (like a Shopee link), the ViralFlow extension reads
 * the size the seller wrote there, and the clip is made with it. Still no size there: the clip is not made.
 */
export const furnitureNeedsSize = (title: string, category?: string | null) => isFurniture(title, category) && !furnitureDimensions(title);
/**
 * 18 Dec (Lucky: the clip maker runs on a customer's notebook): reading the size from the TikTok Shop page stays off
 * until it is proven on Lucky's own computer; meanwhile furniture with no size in its name is skipped, as on 17 Dec.
 */
export const TIKTOK_SIZE_LOOKUP = false;
export async function queueTikTokSizeLookup(admin: SupabaseClient, owner: string, input: { tiktokAccountId: string; lengthSeconds: ClipLength; shotSeconds?: ShotSeconds;
  product: { product_url: string; product_id: string; title: string; image_url: string | null; category: string | null } }, now = new Date()) {
  const p = input.product;
  return queueProductLookup(admin, owner, { tiktokAccountId: input.tiktokAccountId, platform: "TIKTOK", link: p.product_url, externalId: p.product_id,
    lengthSeconds: input.lengthSeconds, source: "TIKTOK_SHOP", known: { title: p.title, imageUrl: p.image_url, category: p.category, shotSeconds: input.shotSeconds } }, now);
}

const LOOKUP_CLAIM_MS = 4 * 60_000;
/** Pages for the worker to open: waiting ones, and ones a worker took but never answered within 4 minutes. */
export async function claimProductLookups(admin: SupabaseClient, owner: string, now = new Date()) {
  const result = await admin.from("product_link_clips").select("id,platform,link,script,updated_at").eq("owner_id", owner).eq("status", "PRODUCING")
    .order("created_at", { ascending: true }).limit(20);
  if (result.error) return [];
  const out: Array<{ id: string; platform: ProductPlatform; link: string; attempts: number }> = [];
  for (const row of (result.data ?? []) as Array<{ id: string; platform: ProductPlatform; link: string; script: { lookup?: LookupState }; updated_at: string }>) {
    const lookup = row.script?.lookup;
    if (!lookup || lookup.state === "FAILED") continue;
    const stale = lookup.claimedAt && now.getTime() - Date.parse(lookup.claimedAt) > LOOKUP_CLAIM_MS;
    // LOGIN: the shop blocked the worker's window; it waits for the owner's "ส่งเข้า ViralFlow" button instead of looping.
    if (lookup.state === "LOGIN" || (lookup.state !== "PENDING" && !stale)) continue;
    // A claim that ran out with no answer (a Shopee page opened in the owner's Chrome without the extension) counts as a try.
    const attempts = lookup.attempts + (stale ? 1 : 0);
    if (attempts >= LOOKUP_MAX_ATTEMPTS || (stale && lookup.known)) {
      await save(admin, owner, row.id, { script: { lookup: { ...lookup, state: "FAILED", attempts, claimedAt: null, note: "NO_EXTENSION" } }, status: "FAILED",
        error: `ดึงข้อมูลสินค้าไม่สำเร็จ: ${lookupErrorLabel("NO_EXTENSION")}`, updated_at: now.toISOString() }).catch(() => {});
      continue;
    }
    const next: LookupState = { ...lookup, state: "CLAIMED", attempts, claimedAt: now.toISOString() };
    const taken = await admin.from("product_link_clips").update({ script: { lookup: next }, updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", row.id)
      .eq("updated_at", row.updated_at).select("id");
    if (!taken.error && taken.data?.length) out.push({ id: row.id, platform: row.platform, link: row.link, attempts: lookup.attempts });
    if (out.length >= 2) break;
  }
  return out;
}

function decodeImage(base64: string) {
  try { return new Uint8Array(Buffer.from(base64, "base64")); } catch { return null; }
}

/** What the worker's Chrome saw on the product page: write the script and queue the takes, or retry / give up. */
export async function finishProductLookup(admin: SupabaseClient, owner: string, result: LookupResult, now = new Date()) {
  const job = await loadJob(admin, owner, result.jobId);
  const lookup = job.script.lookup;
  if (job.status !== "PRODUCING" || !lookup || lookup.state === "FAILED") return { status: "IGNORED" as const };
  const giveUpOrRetry = async (code: string) => {
    if (code === "LOGIN_REQUIRED") {
      // Not counted as a try: the worker opens a window for the owner to sign in, then reads the page again.
      await save(admin, owner, job.id, { script: { lookup: { ...lookup, state: "LOGIN", note: code } }, error: lookupErrorLabel(code), updated_at: now.toISOString() });
      return { status: "LOGIN" as const };
    }
    // 18 Dec (Lucky: tabs piled up): a TikTok Shop page read only for a furniture size gets one try; the product is then skipped.
    const attempts = lookup.attempts + 1, last = attempts >= LOOKUP_MAX_ATTEMPTS || !!lookup.known;
    await save(admin, owner, job.id, { script: { lookup: { ...lookup, state: last ? "FAILED" : "PENDING", attempts, claimedAt: null, note: code.slice(0, 160) } },
      status: last ? "FAILED" : "PRODUCING", error: `${last ? "ดึงข้อมูลสินค้าไม่สำเร็จ" : `ดึงข้อมูลไม่สำเร็จ ลองใหม่ (ครั้งที่ ${attempts})`}: ${lookupErrorLabel(code)}`.slice(0, 480),
      updated_at: now.toISOString() });
    return { status: last ? "FAILED" as const : "RETRY" as const };
  };
  if (!result.ok) return giveUpOrRetry(result.error ?? "READ_FAILED");
  const details = detailsFromBrowser(job.platform, result);
  // 17 Dec: a TikTok Shop furniture product was opened only for its size; the showcase already gave its name, photo and category.
  const known = lookup.known;
  if (known) {
    details.title = known.title || details.title;
    if (!details.imageUrls.length && known.imageUrl) details.imageUrls = [known.imageUrl];
    details.externalId ??= job.external_id;
    details.productUrl ??= job.link;
  }
  if (!details.title) return giveUpOrRetry("NO_TITLE");
  const uploads = (result.images ?? []).map(i => decodeImage(i.base64)).filter((b): b is Uint8Array<ArrayBuffer> => !!b && !!imageType(b));
  const input: NewProductClip = { tiktokAccountId: job.tiktok_account_id, platform: job.platform, source: "MANUAL_LINK", link: job.link, productUrl: details.productUrl,
    externalId: details.externalId ?? job.external_id, title: details.title, lengthSeconds: job.length_seconds,
    facts: known ? [...autoFacts(details.description, details.title), ...factsFromTitle(details.title)].slice(0, 10) : autoFacts(details.description, details.title),
    imageUrls: uploads.length ? [] : details.imageUrls.filter(allowedImageUrl), uploads,
    ...(known ? { source: "TIKTOK_SHOP" as const, category: known.category, shotSeconds: known.shotSeconds } : {}) };
  let prepared;
  try { prepared = await prepare(admin, owner, job.id, input); }
  catch (error) {
    const code = error instanceof Error ? error.message : "SCRIPT_FAILED";
    if (code === "NO_USABLE_IMAGE") return giveUpOrRetry("NO_IMAGES");
    await save(admin, owner, job.id, { status: "FAILED", script: { lookup: { ...lookup, state: "FAILED", note: code } }, title: details.title,
      error: code === "SCRIPT_REJECTED" ? "ข้อมูลหน้าร้านมีคำกล่าวอ้างที่ห้ามใช้ ระบบไม่สร้างคลิปนี้"
        : code === "FURNITURE_SIZE_MISSING" ? "สินค้าเฟอร์นิเจอร์แต่หน้าสินค้าไม่บอกขนาด กว้าง × ยาว × สูง ระบบจึงไม่สร้างคลิปนี้ (กันโดนละเมิด)" : `เขียนสคริปต์ไม่สำเร็จ: ${code}`.slice(0, 480), updated_at: now.toISOString() });
    return { status: "FAILED" as const };
  }
  const { paths, script } = prepared;
  const shotIds = script.shots.map(() => crypto.randomUUID());
  check(await admin.from("product_link_clips").update({
    title: details.title, product_url: details.productUrl, external_id: input.externalId, facts: script.facts, image_paths: paths, script,
    shot_clip_ids: shotIds, shot_attempts: shotIds.map(() => 1), error: null, updated_at: new Date(now.getTime() - LOCK_MS).toISOString(),
  }).eq("owner_id", owner).eq("id", job.id).eq("status", "PRODUCING"), "product_clip_not_saved");
  const queued = await admin.from("flow_clips").insert(script.shots.map((_, i) => shotRow(owner, job.tiktok_account_id, job.id, script, i, shotIds[i], paths)));
  if (queued.error) await save(admin, owner, job.id, { status: "FAILED", error: "เข้าคิว Flow ไม่ได้", updated_at: now.toISOString() });
  return { status: "QUEUED" as const, shots: script.shots.length, title: details.title };
}

/**
 * The owner sent the product page from their own Chrome (the "ส่งเข้า ViralFlow" bookmark). It fills the clip waiting
 * for that product, else the newest clip still waiting for product details, else starts a new clip on the first account.
 */
export async function captureProductPage(admin: SupabaseClient, owner: string, capture: ProductCapture, platform: ProductPlatform, now = new Date(), preferredJobId?: string | null) {
  let externalId: string | null = null;
  try { externalId = productIdFromUrl(platform, new URL(capture.finalUrl)); } catch { externalId = null; }
  const rows = check(await admin.from("product_link_clips").select("id,platform,external_id,script,shot_clip_ids,created_at").eq("owner_id", owner).eq("status", "PRODUCING")
    .order("created_at", { ascending: false }).limit(30), "product_clips_unavailable") as Array<{ id: string; platform: ProductPlatform; external_id: string | null;
      script: { lookup?: LookupState }; shot_clip_ids: string[] }>;
  const waiting = rows.filter(r => r.platform === platform && r.script?.lookup && r.script.lookup.state !== "FAILED" && !r.shot_clip_ids?.length);
  let jobId = (preferredJobId && waiting.find(r => r.id === preferredJobId)?.id) || (externalId && waiting.find(r => r.external_id === externalId)?.id) || waiting.find(r => !r.external_id)?.id || waiting[0]?.id || null;
  let created = false;
  if (!jobId) {
    const account = check(await admin.from("tiktok_accounts").select("id").eq("owner_id", owner).is("hidden_at", null).order("created_at", { ascending: true }).limit(1).maybeSingle(), "accounts_unavailable") as { id: string } | null;
    if (!account) throw new Error("account_not_found");
    jobId = (await queueProductLookup(admin, owner, { tiktokAccountId: account.id, platform, link: capture.finalUrl, externalId, lengthSeconds: 16 }, now)).id;
    created = true;
  }
  const result = await finishProductLookup(admin, owner, { ...capture, jobId, ok: true }, now);
  return { jobId, created, ...result };
}

function shotRow(owner: string, tiktokAccountId: string, jobId: string, script: ProductClipScript, index: number, clipId: string, paths: string[]) {
  const shot = script.shots[index];
  // Shots inserted together share one created_at and Flow took them in random (id) order: 1 ms apart keeps shot 1 first.
  return { id: clipId, owner_id: owner, tiktok_account_id: tiktokAccountId, batch_id: jobId, product_id: null, kind: "PRODUCT_SHOT",
    created_at: new Date(Date.now() + index).toISOString(),
    title: `${script.shortName} · ช็อต ${index + 1}/${script.shots.length} ${shot.roleTh}`.slice(0, 200), prompt: shot.prompt,
    caption: script.caption.slice(0, 2200), hashtags: script.hashtags, reference_image_path: paths[shot.imageIndex % paths.length] ?? paths[0] };
}

// ---------------------------------------------------------------- Read

export async function productClipsAvailable(client: SupabaseClient) {
  const result = await client.from("product_link_clips").select("id", { head: true, count: "exact" }).limit(1);
  return !result.error;
}
export interface ShotState { id: string; status: string; error: string | null; updated_at?: string }
export async function listProductClips(client: SupabaseClient, owner: string) {
  const jobs = check(await client.from("product_link_clips").select(COLUMNS).eq("owner_id", owner)
    .order("created_at", { ascending: false }).limit(40), "product_clips_unavailable") as ProductClipJob[];
  const ids = jobs.flatMap(j => j.status === "PRODUCING" ? j.shot_clip_ids : []);
  const shots = ids.length ? (check(await client.from("flow_clips").select("id,status,error,updated_at").eq("owner_id", owner).in("id", ids), "flow_clips_unavailable") as ShotState[]) : [];
  const byId = new Map(shots.map(s => [s.id, s]));
  // 9 Dec: where each finished clip is kept (cloud copy still there? saved in the computer's clip library?).
  const finals = jobs.map(j => j.final_clip_id).filter((v): v is string => !!v);
  const finalRows = finals.length ? ((await client.from("flow_clips").select("id,storage_path,file_deleted_at,local_path,local_saved_at,local_removed_at").eq("owner_id", owner).in("id", finals)).data as
    Array<{ id: string; storage_path: string | null; file_deleted_at: string | null; local_path?: string | null; local_saved_at?: string | null; local_removed_at?: string | null }> | null) ?? [] : [];
  const finalById = new Map(finalRows.map(f => [f.id, { cloud: !!f.storage_path && !f.file_deleted_at,
    localPath: f.local_saved_at && !f.local_removed_at ? f.local_path ?? null : null }]));
  return jobs.map(job => ({ ...job, shots: job.shot_clip_ids.map(id => byId.get(id) ?? null),
    final: job.final_clip_id ? finalById.get(job.final_clip_id) ?? { cloud: true, localPath: null } : null }));
}
export type ProductClipView = Awaited<ReturnType<typeof listProductClips>>[number];

async function loadJob(admin: SupabaseClient, owner: string, id: string) {
  const job = check(await admin.from("product_link_clips").select(COLUMNS).eq("owner_id", owner).eq("id", id).maybeSingle(), "product_clips_unavailable") as ProductClipJob | null;
  if (!job) throw new Error("PRODUCT_CLIP_NOT_FOUND");
  return job;
}

// ---------------------------------------------------------------- Tick (driven by the worker's poll and by page loads)

/**
 * Takes a short lock on the job by moving updated_at forward only if nobody touched it in the last 30 seconds, so two
 * ticks at once (worker poll + page load) never queue a shot twice or post a clip twice.
 */
async function lock(admin: SupabaseClient, owner: string, job: ProductClipJob, now: Date) {
  const rows = check(await admin.from("product_link_clips").update({ updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", job.id).eq("status", job.status)
    .lt("updated_at", new Date(now.getTime() - LOCK_MS).toISOString()).select("id"), "product_clips_unavailable") as unknown[] | null;
  return Boolean(rows?.length);
}
async function save(admin: SupabaseClient, owner: string, id: string, patch: Record<string, unknown>) {
  check(await admin.from("product_link_clips").update(patch).eq("owner_id", owner).eq("id", id), "product_clip_not_saved");
}

export async function tickProductClips(admin: SupabaseClient, owner: string, now = new Date()) {
  if (await import("@/lib/pc-ticks").then(m => m.tickedOnPc(owner))) return { jobs: 0 };
  await runDueSchedules(admin, owner, now).catch(error => console.error("[product-clips] schedules failed", error));
  // 20 Dec (Lucky): the auto-post run over several TikTok accounts (affiliate/rotation.ts).
  await import("@/features/affiliate/rotation").then(m => m.tickRotation(admin, owner, now)).catch(error => console.error("[product-clips] rotation failed", error));
  const result = await admin.from("product_link_clips").select(COLUMNS).eq("owner_id", owner).in("status", ["PRODUCING", "ASSEMBLING", "PUBLISHING"])
    // 28 Dec (HAN RIVER air fryer 4a0afbc5 sat on PRODUCING after META_TIMEOUT): the least recently handled first, so with
    // more than 20 open clips none is left out of the retry of a failed take.
    .order("updated_at", { ascending: true }).limit(20);
  if (result.error) return { jobs: 0 }; // migration not applied yet
  const jobs = (result.data ?? []) as ProductClipJob[];
  for (const job of jobs) {
    try {
      // A cut the computer took gets twice as long before the server cuts it itself.
      if (job.status === "ASSEMBLING" && now.getTime() - Date.parse(job.updated_at) < ASSEMBLY_STALE_MS * (job.script?.pc?.claimedAt ? 2 : 1)) continue;
      // Still waiting for the owner's computer to read the product page; after a day without it, give up.
      if (job.script?.lookup) {
        if (now.getTime() - Date.parse(job.script.lookup.requestedAt) > 24 * 3600_000 && job.script.lookup.state !== "CLAIMED")
          await save(admin, owner, job.id, { status: "FAILED", script: { lookup: { ...job.script.lookup, state: "FAILED" } },
            error: "เครื่องสร้างคลิปไม่ได้เปิดหน้าสินค้าภายใน 1 วัน กด “ลองใหม่” ตอนเปิดคอมอยู่", updated_at: now.toISOString() });
        continue;
      }
      if (!(await lock(admin, owner, job, now))) continue;
      if (job.status === "PUBLISHING") await publishStep(admin, owner, job, now);
      else await produceStep(admin, owner, job, now);
    } catch (error) { console.error("[product-clips] tick failed", job.id, error); }
  }
  return { jobs: jobs.length };
}

async function produceStep(admin: SupabaseClient, owner: string, job: ProductClipJob, now: Date) {
  // 27 Dec (the held suitcase got a new take after its takes were dropped): a run clip that was held or stopped is never
  // made further; its open takes are dropped and it ends as failed.
  const held = (job.script as { rotation?: { error?: string } } | null)?.rotation?.error;
  if (held) {
    if (job.shot_clip_ids.length) await admin.from("flow_clips").update({ status: "DISCARDED", lease_until: null, updated_at: now.toISOString() })
      .eq("owner_id", owner).in("id", job.shot_clip_ids).in("status", ["QUEUED", "GENERATING"]);
    await save(admin, owner, job.id, { status: "FAILED", error: held.slice(0, 480), updated_at: now.toISOString() });
    return;
  }
  const clips = check(await admin.from("flow_clips").select("id,status,error,storage_path,duration_seconds,updated_at").eq("owner_id", owner).in("id", job.shot_clip_ids), "flow_clips_unavailable") as
    Array<{ id: string; status: string; error: string | null; storage_path: string | null; duration_seconds: number | null; updated_at: string }>;
  const byId = new Map(clips.map(c => [c.id, c]));
  const ids = [...job.shot_clip_ids], attempts = [...job.shot_attempts];
  const downloads = { ...((job.script as { downloadRetries?: Record<string, number> }).downloadRetries ?? {}) };
  let downloadsUsed = false;
  let changed = false;
  // 28 Dec: the 60 s clip's own retry rules (retry.ts).
  const reels = isReelsClip(job.length_seconds, job.script.shotSeconds ?? 8);
  const usedUp = (i: number) => byId.get(job.shot_clip_ids[i])?.status === "FAILED" && (job.shot_attempts[i] ?? 1) >= MAX_SHOT_ATTEMPTS;
  for (const [i, id] of ids.entries()) {
    const clip = byId.get(id);
    if (clip && ["QUEUED", "GENERATING", "READY"].includes(clip.status)) continue;
    // Every Google account ran out of credits: wait for tomorrow's credits, then queue the take again (not counted as a try).
    const noCredit = clip?.status === "SKIPPED_NO_CREDIT";
    if (noCredit && bangkokDate(clip.updated_at) === bangkokDate(now)) continue;
    // A failed take waits 10 minutes before the next try, so Flow never sees the same shot started again and again.
    if (clip && !noCredit && now.getTime() - Date.parse(clip.updated_at) < retryWait(reels, clip.error, SHOT_RETRY_WAIT_MS)) continue;
    // Failed, out of credits, or the row is gone: make this take again, up to MAX_SHOT_ATTEMPTS.
    const free = !noCredit && freeDownload(reels, clip?.error, downloads[i] ?? 0);
    const verdict = noCredit || free ? "AGAIN" : failedTake({ reels, tries: attempts[i] ?? 1, max: MAX_SHOT_ATTEMPTS,
      othersUsedUp: ids.some((_, k) => k !== i && usedUp(k)), othersPending: ids.some((other, k) => k !== i && byId.get(other)?.status !== "READY") });
    if (verdict === "WAIT" || verdict === "PARK") continue;
    if (verdict === "GIVE_UP") {
      await save(admin, owner, job.id, { status: "FAILED", error: `ช็อต ${i + 1} สร้างไม่สำเร็จ ${attempts[i]} ครั้ง (${clip?.error ?? clip?.status ?? "ไม่พบ"})`.slice(0, 480), updated_at: now.toISOString() });
      return;
    }
    const next = crypto.randomUUID();
    const row = shotRow(owner, job.tiktok_account_id, job.id, job.script, i, next, job.image_paths);
    // A download fault says nothing about the prompt.
    if (reels && !noCredit && !free) row.prompt = simplePrompt(row.prompt);
    if (free) { downloads[i] = (downloads[i] ?? 0) + 1; downloadsUsed = true; }
    check(await admin.from("flow_clips").insert(row), "flow_clips_not_queued");
    ids[i] = next; attempts[i] = (attempts[i] ?? 1) + (noCredit || free ? 0 : 1); changed = true;
  }
  if (changed) return save(admin, owner, job.id, { shot_clip_ids: ids, shot_attempts: attempts, ...(downloadsUsed ? { script: { ...job.script, downloadRetries: downloads } } : {}), error: null, updated_at: now.toISOString() });
  if (!ids.every(id => byId.get(id)?.status === "READY")) return;
  // 20 Dec (Lucky: Vercel's free CPU was at 3 h of 4 h): the owner's computer cuts the clip (it still has Flow's takes,
  // so nothing is downloaded either). Vercel cuts it only when the computer has not taken it within PC_CUT_WAIT_MS, or failed.
  const pc = job.script.pc;
  // Only for owners whose computer runs a worker that can cut and checked in lately; everyone else is cut here at once, as before.
  if (PC_CUT && !pc?.failed && !pc?.claimedAt && (pc?.readyAt || await pcCutAvailable(admin, owner, now))) {
    if (!pc?.readyAt) return save(admin, owner, job.id, { script: { ...job.script, pc: { readyAt: now.toISOString() } }, updated_at: new Date(now.getTime() - LOCK_MS).toISOString() });
    if (now.getTime() - Date.parse(pc.readyAt) < PC_CUT_WAIT_MS) return;
  }
  await assemble(admin, owner, job, ids.map(id => byId.get(id)!), now);
}

/** The retry button of a 60 s clip that waits on its one missing take: one more row, the tries stay past the limit. */
export async function retryProductShot(admin: SupabaseClient, owner: string, id: string, now = new Date()) {
  const job = await loadJob(admin, owner, id);
  const rows = check(await admin.from("flow_clips").select("id,status").eq("owner_id", owner).in("id", job.shot_clip_ids), "flow_clips_unavailable") as Array<{ id: string; status: string }>;
  const status = new Map(rows.map(r => [r.id, r.status]));
  const i = job.status === "PRODUCING" ? parkedShot(isReelsClip(job.length_seconds, job.script.shotSeconds ?? 8), job.shot_clip_ids.map(c => status.get(c)), job.shot_attempts, MAX_SHOT_ATTEMPTS) : null;
  if (i === null) return false;
  const next = crypto.randomUUID(), ids = [...job.shot_clip_ids];
  check(await admin.from("flow_clips").insert(shotRow(owner, job.tiktok_account_id, job.id, job.script, i, next, job.image_paths)), "flow_clips_not_queued");
  ids[i] = next;
  // Pressed twice at once: only the first takes the place, the other row is dropped.
  const taken = check(await admin.from("product_link_clips").update({ shot_clip_ids: ids, error: null, updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("id", job.id).eq("updated_at", job.updated_at).select("id"), "product_clips_unavailable") as unknown[] | null;
  if (!taken?.length) await admin.from("flow_clips").update({ status: "DISCARDED", updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", next);
  return !!taken?.length;
}

export const PC_CUT = true;
const PC_CUT_WAIT_MS = 20 * 60_000;
/** The cut on the computer settings, shared with the worker (workers/flow-browser/farm.mjs cutClip). */
export const PC_CUT_SETTINGS = { trimStart: 0.75, cutAt: 7, dissolve: 0.25 };

/**
 * 20 Dec (Lucky: "ไม่กระทบงานที่ลูกค้ากำลังทำอยู่"): a worker that can cut says so on its regular check (at most every
 * 10 minutes, one tiny private file per owner). Without it (older worker, computer off) nothing changes.
 */
const pcCutPath = (owner: string) => `owner/${owner}/pc-cut.json`;
export async function notePcCutWorker(admin: SupabaseClient, owner: string, now = new Date()) {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) return;
  const { saveStateFile } = await import("@/features/flow-farm/service");
  await saveStateFile(admin, pcCutPath(owner), { seenAt: now.toISOString() }, "pc_cut_not_saved");
}
async function pcCutAvailable(admin: SupabaseClient, owner: string, now: Date) {
  const { readStateFile } = await import("@/features/flow-farm/service");
  const file = await readStateFile<{ seenAt?: string }>(admin, pcCutPath(owner)).catch(() => null);
  return !!file?.seenAt && now.getTime() - Date.parse(file.seenAt) < 15 * 60_000;
}

/** Is a product clip waiting for the computer to cut it? (one tiny count, on the worker's regular check) */
/** 24 Dec: whether a pasted link waits for the worker's Chrome to read its page (PENDING, or a claim that may have run out). */
export async function productLookupWaiting(admin: SupabaseClient, owner: string, now = new Date()) {
  const stale = new Date(now.getTime() - LOOKUP_CLAIM_MS).toISOString();
  const result = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "PRODUCING")
    .or(`script->lookup->>state.eq.PENDING,and(script->lookup->>state.eq.CLAIMED,script->lookup->>claimedAt.lt.${stale})`);
  return result.error ? true : (result.count ?? 0) > 0;
}

export async function pcCutWaiting(admin: SupabaseClient, owner: string) {
  const result = await admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "PRODUCING")
    .not("script->pc->>readyAt", "is", null).is("script->pc->>claimedAt", null).is("script->pc->>failed", null);
  return (result.count ?? 0) > 0;
}

/** 29 Dec (Supabase free egress): a frame of every second of a finished clip in one small picture. Checks read this, never the clip. */
export const clipSheetPath = (owner: string, clipId: string) => `owner/${owner}/clip-sheets/${clipId}.jpg`;
const SHEETS_KEPT = 200;
async function dropOldSheets(admin: SupabaseClient, owner: string) {
  const folder = `owner/${owner}/clip-sheets`;
  const old = await admin.storage.from(BUCKET).list(folder, { limit: 20, offset: SHEETS_KEPT, sortBy: { column: "created_at", order: "desc" } });
  if (old.data?.length) await admin.storage.from(BUCKET).remove(old.data.map(f => `${folder}/${f.name}`));
}

/** The computer takes one clip to cut: its takes (the computer keeps Flow's own copies; links for the others) and where the cut goes. */
/**
 * `have`: the takes already in the computer's shot cache (a worker from before 31 Dec sends nothing: every take counts
 * as a download). A clip whose missing takes do not fit this cycle's cutting budget is skipped with a note (PIPELINE_WAIT_NOTE).
 */
export async function claimPcCut(admin: SupabaseClient, owner: string, now = new Date(), have?: readonly string[]) {
  const rows = check(await admin.from("product_link_clips").select(COLUMNS).eq("owner_id", owner).eq("status", "PRODUCING")
    .not("script->pc->>readyAt", "is", null).is("script->pc->>claimedAt", null).is("script->pc->>failed", null).order("created_at", { ascending: true }).limit(5), "product_clips_unavailable") as ProductClipJob[];
  const cached = new Set((have ?? []).map(id => id.toLowerCase()));
  let job: ProductClipJob | undefined, shots: Array<{ id: string; storage_path: string | null; duration_seconds: number | null; video_bytes: number | null }> = [];
  for (const candidate of rows) {
    if (!candidate.script.pc) continue;
    const found = check(await admin.from("flow_clips").select("id,storage_path,duration_seconds,video_bytes").eq("owner_id", owner).in("id", candidate.shot_clip_ids), "flow_clips_unavailable") as typeof shots;
    const missing = found.filter(s => !cached.has(s.id.toLowerCase())).reduce((sum, s) => sum + Number(s.video_bytes || 5_000_000), 0);
    if (!(await spendPipelineEgress(admin, missing, now))) {
      if (candidate.error !== PIPELINE_WAIT_NOTE) await save(admin, owner, candidate.id, { error: PIPELINE_WAIT_NOTE });
      continue;
    }
    job = candidate; shots = found; break;
  }
  if (!job?.script.pc) return null;
  const claimed = check(await admin.from("product_link_clips").update({ status: "ASSEMBLING", assemble_attempts: job.assemble_attempts + 1, updated_at: now.toISOString(),
    ...(job.error === PIPELINE_WAIT_NOTE ? { error: null } : {}),
    script: { ...job.script, pc: { ...job.script.pc, claimedAt: now.toISOString() } } }).eq("owner_id", owner).eq("id", job.id).eq("status", "PRODUCING")
    .eq("updated_at", job.updated_at).select("id"), "product_clips_unavailable") as unknown[] | null;
  if (!claimed?.length) return null;
  const byId = new Map(shots.map(s => [s.id, s]));
  const clipId = crypto.randomUUID(), path = clipStoragePath(owner, clipId);
  const upload = await admin.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
  if (upload.error || !upload.data) throw new Error("UPLOAD_URL_UNAVAILABLE");
  const sheet = await admin.storage.from(BUCKET).createSignedUploadUrl(clipSheetPath(owner, clipId), { upsert: true }).catch(() => null);
  const { localClipFile } = await import("@/features/affiliate/library");
  const name = `${job.script.shortName} · ${job.length_seconds} วิ`.slice(0, 200);
  const out = [];
  for (const [i, id] of job.shot_clip_ids.entries()) {
    const shot = byId.get(id);
    if (!shot?.storage_path) throw new Error("SHOT_VIDEO_MISSING");
    // The link is used only when the computer no longer has its own copy of the take (Meta AI takes, a reinstall).
    // 31 Dec: no link for a take the computer said it has (it cuts from its cache).
    const signed = cached.has(id.toLowerCase()) ? null : await admin.storage.from(BUCKET).createSignedUrl(shot.storage_path, 3600);
    out.push({ clipId: id, url: signed?.data?.signedUrl ?? null, durationSeconds: Number(shot.duration_seconds ?? 8), trimStartSeconds: PC_CUT_SETTINGS.trimStart,
      ...(i < job.shot_clip_ids.length - 1 && !/-v[12]$/.test(job.script.version) ? { maxSeconds: job.script.cutAt ?? (job.script.shotSeconds ?? 8) - (8 - PC_CUT_SETTINGS.cutAt) } : {}) });
  }
  return { jobId: job.id, clipId, uploadUrl: upload.data.signedUrl, ...(sheet?.data ? { sheetUrl: sheet.data.signedUrl } : {}), transitionSeconds: PC_CUT_SETTINGS.dissolve, shots: out, caption: job.script.caption,
    ...localClipFile(clipId, name, now.toISOString()) };
}

/** The computer's cut is uploaded: it becomes the clip's final cut (waits for review, as the server's own cut does). */
export async function finishPcCut(admin: SupabaseClient, owner: string, input: { jobId: string; clipId: string; ok: boolean; error?: string; sha256?: string;
  bytes?: number; durationSeconds?: number; width?: number; height?: number; localPath?: string }, now = new Date()) {
  const job = await loadJob(admin, owner, input.jobId);
  if (job.status !== "ASSEMBLING" || !job.script.pc?.claimedAt || job.final_clip_id) return { ok: false };
  if (!input.ok) {
    // The server cuts it on the next tick instead.
    await save(admin, owner, job.id, { status: "PRODUCING", script: { ...job.script, pc: { ...job.script.pc, failed: (input.error ?? "FAILED").slice(0, 160) } },
      updated_at: new Date(now.getTime() - LOCK_MS).toISOString() });
    return { ok: true };
  }
  const path = clipStoragePath(owner, input.clipId);
  const folder = path.slice(0, path.lastIndexOf("/")), file = path.slice(path.lastIndexOf("/") + 1);
  const listed = await admin.storage.from(BUCKET).list(folder, { search: file, limit: 1 });
  if (listed.error || !listed.data?.some(f => f.name === file)) throw new Error("UPLOADED_VIDEO_MISSING");
  check(await admin.from("flow_clips").insert({
    id: input.clipId, owner_id: owner, tiktok_account_id: job.tiktok_account_id, batch_id: job.id, kind: "PRODUCT_CLIP",
    title: `${job.script.shortName} · ${job.length_seconds} วิ`.slice(0, 200), prompt: `Product clip cut on the owner's computer from ${job.shot_clip_ids.length} takes (${job.platform})`,
    caption: job.script.caption.slice(0, 2200), hashtags: job.script.hashtags, status: "READY", storage_path: path, video_sha256: input.sha256 ?? null,
    video_bytes: input.bytes ?? null, duration_seconds: input.durationSeconds ?? null, width: input.width ?? 720, height: input.height ?? 1280, ready_at: now.toISOString(),
    ...(input.localPath ? { local_path: input.localPath.slice(0, 500), local_saved_at: now.toISOString() } : {}),
  }), "product_clip_not_saved");
  await save(admin, owner, job.id, { status: "REVIEW", final_clip_id: input.clipId, ready_at: now.toISOString(), error: null, updated_at: now.toISOString() });
  await dropOldSheets(admin, owner).catch(() => {});
  return { ok: true };
}

const SHOT_TRIM_START = PC_CUT_SETTINGS.trimStart, SHOT_CUT_AT = PC_CUT_SETTINGS.cutAt, SHOT_DISSOLVE = PC_CUT_SETTINGS.dissolve;
async function assemble(admin: SupabaseClient, owner: string, job: ProductClipJob, shots: Array<{ id: string; storage_path: string | null; duration_seconds: number | null }>, now: Date) {
  // 31 Dec: the server's cut downloads every take: it shares the cycle's cutting budget with the computer's cuts.
  const sizes = check(await admin.from("flow_clips").select("id,video_bytes").eq("owner_id", owner).in("id", shots.map(s => s.id)), "flow_clips_unavailable") as Array<{ video_bytes: number | null }>;
  if (!(await spendPipelineEgress(admin, sizes.reduce((sum, s) => sum + Number(s.video_bytes || 5_000_000), 0), now))) {
    if (job.error !== PIPELINE_WAIT_NOTE) await save(admin, owner, job.id, { error: PIPELINE_WAIT_NOTE });
    return;
  }
  if (job.error === PIPELINE_WAIT_NOTE) await save(admin, owner, job.id, { error: null });
  const claimed = check(await admin.from("product_link_clips").update({ status: "ASSEMBLING", assemble_attempts: job.assemble_attempts + 1, updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("id", job.id).in("status", ["PRODUCING", "ASSEMBLING"]).select("id"), "product_clips_unavailable") as unknown[] | null;
  if (!claimed?.length) return;
  const clipId = crypto.randomUUID(), path = clipStoragePath(owner, clipId);
  try {
    const inputs = [];
    for (const [i, shot] of shots.entries()) {
      if (!shot.storage_path) throw new Error("SHOT_VIDEO_MISSING");
      const file = await countedDownload(admin, BUCKET, shot.storage_path);
      if (file.error || !file.data) throw new Error("SHOT_VIDEO_MISSING");
      // 10 Nov (owner): the first frames showed the shop's banner photo fading into the scene; each take starts after it.
      inputs.push({ bytes: new Uint8Array(await file.data.arrayBuffer()), durationSeconds: Number(shot.duration_seconds ?? 8), subtitle: job.script.shots[i]?.narration ?? "",
        trimStartSeconds: SHOT_TRIM_START,
        // 17 Nov: every take but the last is cut at 7 s (speech ends by 6 s), so the edit keeps moving.
        // 9 Dec: Meta AI takes are 10 s: cut at 9 s.
        ...(i < shots.length - 1 && !/-v[12]$/.test(job.script.version) ? { maxSeconds: job.script.cutAt ?? (job.script.shotSeconds ?? 8) - (8 - SHOT_CUT_AT) } : {}) });
    }
    const { assembleEpisode } = await import("@/features/drama/media");
    const video = await assembleEpisode({ shots: inputs, transitionSeconds: SHOT_DISSOLVE, ass: durations => buildProductSubtitles({ lines: [], durations,
      // 10 Nov (owner): no subtitles or headline on the video. 10 Dec (Lucky): the end "link" card is gone too.
    }) });
    const sha256 = createHash("sha256").update(video.bytes).digest("hex");
    const upload = await admin.storage.from(BUCKET).upload(path, video.bytes, { contentType: "video/mp4", upsert: true });
    if (upload.error) throw new Error("CLIP_NOT_SAVED");
    check(await admin.from("flow_clips").insert({
      id: clipId, owner_id: owner, tiktok_account_id: job.tiktok_account_id, batch_id: job.id, kind: "PRODUCT_CLIP",
      title: `${job.script.shortName} · ${job.length_seconds} วิ`.slice(0, 200), prompt: `Product clip cut from ${shots.length} Flow takes (${job.platform})`,
      caption: job.script.caption.slice(0, 2200), hashtags: job.script.hashtags, status: "READY", storage_path: path, video_sha256: sha256,
      video_bytes: video.bytes.length, duration_seconds: video.durationSeconds, width: video.width, height: video.height, ready_at: now.toISOString(),
    }), "product_clip_not_saved");
    await save(admin, owner, job.id, { status: "REVIEW", final_clip_id: clipId, ready_at: now.toISOString(), error: null, updated_at: now.toISOString() });
  } catch (error) {
    await admin.storage.from(BUCKET).remove([path]).catch(() => {});
    const reason = error instanceof Error ? error.message.slice(0, 300) : "ASSEMBLY_FAILED";
    await save(admin, owner, job.id, { status: job.assemble_attempts + 1 >= 3 ? "FAILED" : "PRODUCING", error: `ตัดต่อไม่สำเร็จ: ${reason}`,
      updated_at: new Date(now.getTime() - LOCK_MS).toISOString() });
  }
}

async function publishStep(admin: SupabaseClient, owner: string, job: ProductClipJob, now: Date) {
  let posts = expireBrowserPosts(job.posts, now) ?? job.posts;
  if (posts.some(p => !isBrowserPost(p) && p.status !== "DONE" && p.status !== "FAILED")) {
    const clip = job.final_clip_id ? check(await admin.from("flow_clips").select("storage_path").eq("owner_id", owner).eq("id", job.final_clip_id).maybeSingle(), "flow_clips_unavailable") as
      { storage_path: string | null } | null : null;
    if (!clip?.storage_path) return save(admin, owner, job.id, { status: "FAILED", error: "ไม่พบไฟล์คลิป", updated_at: now.toISOString() });
    const signed = await admin.storage.from(BUCKET).createSignedUrl(clip.storage_path, 3600);
    if (signed.error || !signed.data) throw new Error("SIGNED_URL_UNAVAILABLE");
    let bytes: Uint8Array | null = null;
    const text = socialText(job);
    const ctx = { videoUrl: signed.data.signedUrl, caption: text.caption, comment: text.comment, youtubeTitle: job.script.youtubeTitle,
      meta: metaConfig(), youtube: youtubeConfig(), now,
      videoBytes: async () => {
        if (bytes) return bytes;
        const file = await countedDownload(admin, BUCKET, clip.storage_path!);
        if (file.error || !file.data) throw new Error("CLIP_FILE_MISSING");
        return (bytes = new Uint8Array(await file.data.arrayBuffer()));
      } };
    const advanced: PlatformPost[] = [];
    for (const post of posts) advanced.push(await advancePost(post, ctx));
    posts = advanced;
  } else if (posts === job.posts) return;
  // Saved only if Chrome did not claim or finish a browser post meanwhile (the lock set updated_at to `now`).
  check(await admin.from("product_link_clips").update(publishPatch(posts, now)).eq("owner_id", owner).eq("id", job.id).eq("updated_at", now.toISOString()), "product_clip_not_saved");
}
/** Facebook / Instagram / YouTube text: a TikTok Shop clip carries its Shopee commission link there instead of the basket. */
function socialText(job: Pick<ProductClipJob, "platform" | "script">) {
  return job.platform === "TIKTOK" && job.script.shopee ? shopeeSocialText(job.script.caption, job.script.shopee) : { caption: job.script.caption, comment: job.script.comment };
}
function publishPatch(posts: PlatformPost[], now: Date) {
  const finished = posts.every(p => p.status === "DONE" || p.status === "FAILED");
  // A TikTok post that did not go up leaves the clip ready to post again (from Chrome or from the phone).
  if (finished && posts.some(p => p.platform === "TIKTOK" && p.status === "FAILED")) return { posts, status: "APPROVED", published_at: null, updated_at: now.toISOString() };
  return { posts, status: finished ? "PUBLISHED" : "PUBLISHING", published_at: finished ? now.toISOString() : null, updated_at: now.toISOString() };
}

// ---------------------------------------------------------------- Posting from the user's Chrome (ViralFlow extension)

export interface BrowserPostTask { jobId: string; platform: PostPlatform; videoUrl: string; caption: string; title: string; name: string;
  /** TikTok: the showcase product to attach as the basket (TikTok Shop product id). */
  productId?: string;
  /** 20 Dec: TikTok, a clip of the multi-account auto-post: post only as this @handle (Chrome switches to it first). */
  account?: string;
  /** 20 Dec: the cloud copy, when videoUrl is the copy on the owner's computer (used only if that one cannot be read). */
  cloudUrl?: string }
/** Hands the next waiting browser post of this user to their Chrome (one at a time), or null. */
export async function nextBrowserPost(admin: SupabaseClient, owner: string, now = new Date()): Promise<BrowserPostTask | null> {
  const jobs = check(await admin.from("product_link_clips").select(COLUMNS).eq("owner_id", owner).eq("status", "PUBLISHING")
    .order("reviewed_at", { ascending: true }).limit(20), "product_clips_unavailable") as ProductClipJob[];
  for (const job of jobs) {
    const live = expireBrowserPosts(job.posts, now) ?? job.posts, claim = claimBrowserPost(live, now);
    if (!claim) continue;
    const clip = job.final_clip_id ? check(await admin.from("flow_clips").select("storage_path,local_saved_at,local_removed_at").eq("owner_id", owner).eq("id", job.final_clip_id).maybeSingle(), "flow_clips_unavailable") as
      { storage_path: string | null; local_saved_at: string | null; local_removed_at: string | null } | null : null;
    // 14 Dec: a clip kept only on the computer is read by the extension from the worker on that computer.
    // 20 Dec (Supabase Free egress over 5 GB): a clip saved on the computer is read from there first even while the cloud
    // copy is still there; the cloud link goes along only as the fallback (cloudUrl, extension 1.11.30+).
    const local = !!clip?.local_saved_at && !clip.local_removed_at;
    if (!clip?.storage_path && !local) continue;
    const signed = clip?.storage_path ? await admin.storage.from(BUCKET).createSignedUrl(clip.storage_path, 2 * 3600) : null;
    if (signed && (signed.error || !signed.data)) throw new Error("SIGNED_URL_UNAVAILABLE");
    const cloudUrl = signed?.data?.signedUrl;
    const videoUrl = local ? localClipUrl(job.final_clip_id as string) : cloudUrl!;
    // Only if nothing else changed the clip since it was read: two Chromes never get the same post.
    const saved = check(await admin.from("product_link_clips").update(publishPatch(claim.posts, now)).eq("owner_id", owner).eq("id", job.id)
      .eq("updated_at", job.updated_at).select("id"), "product_clip_not_saved") as unknown[] | null;
    if (!saved?.length) continue;
    // 20 Dec: a clip of the multi-account auto-post names its account, so Chrome never posts it on another one.
    const account = claim.platform === "TIKTOK" && job.script.rotation
      ? ((await admin.from("tiktok_accounts").select("username").eq("owner_id", owner).eq("id", job.tiktok_account_id).maybeSingle()).data as { username: string | null } | null)?.username?.replace(/^@+/, "") || undefined
      : undefined;
    // TikTok carries the product as its basket, never as a link in the caption.
    return { ...(account ? { account } : {}), ...(local && cloudUrl ? { cloudUrl } : {}), jobId: job.id, platform: claim.platform, videoUrl,
      // 13 Dec (Lucky): clips made before the new post text get it too when they are posted.
      caption: claim.platform === "TIKTOK" ? productCaption({ title: job.title, facts: job.script.facts ?? [], family: job.script.family, platform: "TIKTOK" }).caption
        : browserCaption(socialText(job).caption, socialText(job).comment),
      ...(claim.platform === "TIKTOK" && job.external_id ? { productId: job.external_id } : {}),
      title: (job.script.youtubeTitle || job.title).slice(0, 100), name: (job.script.shortName ?? job.title).slice(0, 120) };
  }
  return null;
}

/** Records what the extension reported for a post it was given. */
export async function reportBrowserPost(admin: SupabaseClient, owner: string, jobId: string, result: BrowserResult, now = new Date()) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const job = await loadJob(admin, owner, jobId);
    if (job.status !== "PUBLISHING") return false;
    const posts = finishBrowserPost(job.posts, result, now);
    if (!posts) return false;
    // Never in the past of the row: the conditional save below must see a newer time than any lock.
    const at = new Date(Math.max(now.getTime(), Date.parse(job.updated_at) + 1));
    const saved = check(await admin.from("product_link_clips").update(publishPatch(posts, at)).eq("owner_id", owner).eq("id", jobId)
      .eq("updated_at", job.updated_at).select("id"), "product_clip_not_saved") as unknown[] | null;
    if (saved?.length) return true;
  }
  throw new Error("PRODUCT_CLIP_BUSY");
}

// ---------------------------------------------------------------- Review

/**
 * Approve: post to the chosen platforms: with the operator's keys where Vercel has them, otherwise from the user's own
 * Chrome through the ViralFlow extension. Reject: the cut is thrown away.
 */
export async function reviewProductClip(admin: SupabaseClient, owner: string, id: string, decision: { approved: boolean; targets: SocialPlatform[] }, now = new Date()) {
  const job = await loadJob(admin, owner, id);
  if (job.status !== "REVIEW") throw new Error("NOT_WAITING_FOR_REVIEW");
  if (!decision.approved) {
    await save(admin, owner, id, { status: "REJECTED", reviewed_at: now.toISOString(), updated_at: now.toISOString() });
    await discardFiles(admin, owner, job, true);
    return { posting: [] as SocialPlatform[], browser: [] as SocialPlatform[] };
  }
  // TikTok Shop clips are posted from the TikTok app (the basket is attached there), never to Facebook / Instagram / YouTube.
  const ready = socialReadiness(owner).ready, targets = job.platform === "TIKTOK" ? [] : [...new Set(decision.targets)].filter(t => (SOCIAL_PLATFORMS as string[]).includes(t));
  await save(admin, owner, id, { status: targets.length ? "PUBLISHING" : "APPROVED", targets, posts: targets.map(t => newPost(t, now, ready.includes(t) ? "API" : "BROWSER")), reviewed_at: now.toISOString(),
    updated_at: new Date(now.getTime() - LOCK_MS).toISOString() });
  await discardFiles(admin, owner, job, false);
  return { posting: targets, browser: targets.filter(t => !ready.includes(t)) };
}

/**
 * 10 Dec (Lucky: pin the basket to this clip's product when posting): an approved TikTok Shop clip is handed to the
 * owner's Chrome, which uploads it in TikTok Studio and attaches the same showcase product before posting.
 */
export async function postProductClipToTikTok(admin: SupabaseClient, owner: string, id: string, socials: SocialPlatform[] = [], now = new Date()) {
  const job = await loadJob(admin, owner, id);
  if (job.status !== "APPROVED") throw new Error("NOT_APPROVED");
  if (job.platform !== "TIKTOK" || !job.external_id) throw new Error("NOT_TIKTOK_PRODUCT");
  const clip = job.final_clip_id ? (await admin.from("flow_clips").select("storage_path").eq("owner_id", owner).eq("id", job.final_clip_id).maybeSingle()).data as { storage_path: string | null } | null : null;
  if (!clip?.storage_path) throw new Error("CLIP_FILE_GONE");
  // 16 Dec (Lucky: auto-post from the computer goes everywhere): Facebook / Instagram / YouTube get the clip every time,
  // with the Shopee commission link when one was matched, and the clip's own caption when not.
  const extra = [...new Set(socials)].filter(t => (SOCIAL_PLATFORMS as string[]).includes(t));
  const ready = socialReadiness(owner).ready, targets: PostPlatform[] = ["TIKTOK", ...extra];
  // A place that already has this clip (an earlier try where only TikTok failed) is not posted to twice.
  const posts = targets.map(t => job.posts.find(p => p.platform === t && p.status === "DONE") ?? newPost(t, now, t !== "TIKTOK" && ready.includes(t) ? "API" : "BROWSER"));
  if (posts.every(p => p.status === "DONE")) throw new Error("ALREADY_POSTED");
  await save(admin, owner, id, { status: "PUBLISHING", targets, posts, updated_at: new Date(now.getTime() - LOCK_MS).toISOString() });
  return { targets };
}

/** 10 Dec: keeps (or clears) the Shopee Affiliate offer the owner's Chrome matched to a TikTok Shop clip's product. */
export async function saveShopeeMatch(admin: SupabaseClient, owner: string, id: string, match: Omit<ShopeeMatch, "at"> | null, now = new Date()) {
  for (let tries = 0; tries < 3; tries++) {
    const job = await loadJob(admin, owner, id);
    if (!["REVIEW", "APPROVED", "PUBLISHED"].includes(job.status)) throw new Error("NOT_APPROVED");
    if (job.platform !== "TIKTOK") throw new Error("NOT_TIKTOK_PRODUCT");
    // 26 Dec: another model of the same brand is never kept as this clip's Shopee product.
    if (match && (await import("./shopee-match")).matchRefused(job.title, match)) throw new Error("SHOPEE_OTHER_MODEL");
    const { shopee: _old, ...rest } = job.script;
    void _old;
    if (await saveScript(admin, owner, id, job.script, { script: match ? { ...rest, shopee: { ...match, at: now.toISOString() } } : rest, updated_at: now.toISOString() })) return;
  }
  throw new Error("product_clip_not_saved");
}

/** 25 Dec: writes a whole script back only when auto-post has not handed the clip off since it was read, so that mark is never lost. */
async function saveScript(admin: SupabaseClient, owner: string, id: string, read: { rotation?: { handedAt?: string } }, patch: Record<string, unknown>) {
  let query = admin.from("product_link_clips").update(patch).eq("owner_id", owner).eq("id", id);
  if (!read.rotation?.handedAt) query = query.is("script->rotation->>handedAt", null);
  return (check(await query.select("id"), "product_clip_not_saved") as unknown[]).length > 0;
}

/** 9 Dec: an approved clip the owner posted from the phone (TikTok basket, Shopee Video). */
export async function markProductClipPosted(admin: SupabaseClient, owner: string, id: string, now = new Date()) {
  const job = await loadJob(admin, owner, id);
  if (job.status !== "APPROVED") throw new Error("NOT_APPROVED");
  await save(admin, owner, id, { status: "PUBLISHED", published_at: now.toISOString(), updated_at: now.toISOString() });
}

/** Shot MP4s are no longer needed once the cut is reviewed; a rejected cut goes too. */
async function discardFiles(admin: SupabaseClient, owner: string, job: ProductClipJob, includeFinal: boolean) {
  const ids = [...job.shot_clip_ids, ...(includeFinal && job.final_clip_id ? [job.final_clip_id] : [])];
  if (!ids.length) return;
  const rows = (await admin.from("flow_clips").select("id,storage_path,status").eq("owner_id", owner).in("id", ids)).data as Array<{ id: string; storage_path: string | null; status: string }> | null;
  const files = (rows ?? []).map(r => r.storage_path).filter((p): p is string => !!p);
  if (files.length) await admin.storage.from(BUCKET).remove(files).catch(() => {});
  const at = new Date().toISOString();
  await admin.from("flow_clips").update({ status: "DISCARDED", file_deleted_at: at, lease_until: null, updated_at: at }).eq("owner_id", owner).in("id", ids)
    .in("status", ["READY", "QUEUED", "FAILED", "SKIPPED_NO_CREDIT"]);
}

/** Make the same product again with another set and hook (after a rejected or failed clip). Uses the saved photos. */
/** A clip whose takes were all made but whose cut failed can be cut again from the same takes. */
export function canRecut(job: Pick<ProductClipJob, "status" | "error" | "final_clip_id" | "shot_clip_ids">) {
  return job.status === "FAILED" && !job.final_clip_id && job.shot_clip_ids.length > 0 && /^ตัดต่อไม่สำเร็จ/.test(job.error ?? "");
}
/** 28 Dec: a TikTok Shop product's price now and the shop's list price (the 60 s clip's promotion scene); null when unknown. */
export async function currentOffer(admin: SupabaseClient, owner: string, platform: string, externalId: string | null): Promise<Offer | null> {
  if (platform !== "TIKTOK" || !externalId) return null;
  const row = (await admin.from("tiktok_shop_products").select("price,original_price").eq("owner_id", owner).eq("product_id", externalId).limit(1).maybeSingle()).data as
    { price: number | null; original_price: number | null } | null;
  return row ? { price: row.price, originalPrice: row.original_price } : null;
}
export async function remakeProductClip(admin: SupabaseClient, owner: string, id: string, now = new Date()) {
  const job = await loadJob(admin, owner, id);
  if (!["REJECTED", "FAILED", "APPROVED", "PUBLISHED"].includes(job.status)) throw new Error("STILL_IN_PROGRESS");
  // The product page was never read: read it again on the same card.
  if (!job.image_paths.length) {
    const known = job.script.lookup?.known;
    const lookup: LookupState = { state: "PENDING", attempts: 0, requestedAt: now.toISOString(), claimedAt: null, note: null, ...(known ? { known } : {}) };
    await save(admin, owner, id, { status: "PRODUCING", script: { lookup }, shot_clip_ids: [], shot_attempts: [], error: null, updated_at: now.toISOString() });
    return { id, script: null };
  }
  // 19 Nov: only the cut failed (e.g. the old NaN-audio bug) and every take is still there: cut it again, no Flow credits.
  if (canRecut(job)) {
    const shots = check(await admin.from("flow_clips").select("id,status,storage_path").eq("owner_id", owner).in("id", job.shot_clip_ids), "flow_clips_unavailable") as
      Array<{ id: string; status: string; storage_path: string | null }>;
    if (shots.length === job.shot_clip_ids.length && shots.every(s => s.status === "READY" && s.storage_path)) {
      await save(admin, owner, id, { status: "PRODUCING", assemble_attempts: 0, error: null, updated_at: new Date(now.getTime() - LOCK_MS).toISOString() });
      return { id, script: null, recut: true };
    }
  }
  const offer = await currentOffer(admin, owner, job.platform, job.external_id);
  const created = await createProductClip(admin, owner, { tiktokAccountId: job.tiktok_account_id, platform: job.platform, source: job.source === "AFFILIATE_API" ? "AFFILIATE_API" : "MANUAL_LINK",
    link: job.link, productUrl: job.product_url, externalId: job.external_id, title: job.title, facts: job.facts, lengthSeconds: job.length_seconds, shotSeconds: job.script.shotSeconds,
    imageUrls: [], uploads: [], imagePaths: job.image_paths, variant: Date.parse(job.created_at) % 97 + 1, offer }, now);
  if (job.status === "FAILED") await discardFiles(admin, owner, job, true);
  return created;
}

/** Removes a clip that is not posting right now, with its queued takes and files (saved photos stay for remakes of other clips). */
export async function deleteProductClip(admin: SupabaseClient, owner: string, id: string) {
  const job = await loadJob(admin, owner, id);
  if (job.status === "PUBLISHING" || job.status === "ASSEMBLING") throw new Error("STILL_IN_PROGRESS");
  await discardFiles(admin, owner, job, true);
  const used = check(await admin.from("product_link_clips").select("id,image_paths").eq("owner_id", owner).neq("id", id), "product_clips_unavailable") as Array<{ image_paths: string[] }>;
  const keep = new Set(used.flatMap(j => j.image_paths));
  const photos = job.image_paths.filter(p => !keep.has(p));
  if (photos.length) await admin.storage.from(BUCKET).remove(photos).catch(() => {});
  check(await admin.from("product_link_clips").delete().eq("owner_id", owner).eq("id", id), "product_clip_not_saved");
}

/**
 * 16 Dec (Lucky: "ลบคิวเก่าออกทุกวันเลย ถ้าคิวค้าง"): product clips still being made from an earlier Bangkok day (and at
 * least 6 hours old) are cancelled with their unmade scenes, so a stuck queue never comes back to life the next day.
 * Runs on the clip claims that already happen, at most once an hour per owner per server; nothing is deleted.
 */
export const STALE_QUEUE_MIN_AGE_MS = 6 * 3_600_000;
const markOf = (job: { script: ProductClipScript | null }) => (job.script as { rotation?: { appPlan?: string } } | null)?.rotation ?? {};
const staleSweepAt = new Map<string, number>();
export function staleQueueCutoff(now = new Date()) {
  const dayStart = Date.parse(`${bangkokDate(now)}T00:00:00+07:00`);
  return new Date(Math.min(dayStart, now.getTime() - STALE_QUEUE_MIN_AGE_MS));
}
export async function cancelStaleProductQueue(admin: SupabaseClient, owner: string, now = new Date()) {
  if (now.getTime() - (staleSweepAt.get(owner) ?? 0) < 3_600_000) return 0;
  staleSweepAt.set(owner, now.getTime());
  let old = (await admin.from("product_link_clips").select("id,shot_clip_ids,length_seconds,script").eq("owner_id", owner).eq("status", "PRODUCING")
    .lt("created_at", staleQueueCutoff(now).toISOString())).data as Array<{ id: string; shot_clip_ids: string[]; length_seconds: number; script: ProductClipScript | null }> | null;
  // 31 Dec: clips a phone's running plan waits for are the plan's to give up, not this sweep's.
  if (old?.some(job => markOf(job).appPlan)) {
    const running = await import("@/features/phone-usb/app-plan").then(async m => Object.values((await m.readAppPlans(admin, owner)).plans).filter(m.appPlanRunning).map(p => p.id));
    old = old.filter(job => !running.includes(markOf(job).appPlan ?? ""));
  }
  if (!old?.length) return 0;
  // 28 Dec: a 60 s clip that misses only one take is not thrown away.
  const reels = old.filter(job => isReelsClip(job.length_seconds, job.script?.shotSeconds ?? 8));
  if (reels.length) {
    const rows = ((await admin.from("flow_clips").select("id,status").eq("owner_id", owner).in("id", reels.flatMap(job => job.shot_clip_ids))).data ?? []) as Array<{ id: string; status: string }>;
    const status = new Map(rows.map(r => [r.id, r.status]));
    const kept = new Set(reels.filter(job => onlyOneMissing(true, job.shot_clip_ids.map(c => status.get(c)))).map(job => job.id));
    old = old.filter(job => !kept.has(job.id));
    if (!old.length) return 0;
  }
  const shots = old.flatMap(job => job.shot_clip_ids ?? []);
  if (shots.length) await admin.from("flow_clips").update({ status: "DISCARDED", lease_until: null, updated_at: now.toISOString() })
    .eq("owner_id", owner).in("id", shots).in("status", ["QUEUED", "GENERATING"]);
  await admin.from("product_link_clips").update({ status: "FAILED", error: "ยกเลิกอัตโนมัติ: คิวค้างข้ามวัน (สั่งทำใหม่ได้)", updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("status", "PRODUCING").in("id", old.map(job => job.id));
  return old.length;
}

/**
 * 16 Dec (Lucky): clips made with Play wait in the library; after "ผ่าน" each one is posted now, or later by itself:
 * one clip in N hours, or several at once, the first in N hours and the rest spaced M hours apart so posts are not
 * too close together. The time is kept on the clip; the worker's regular one-minute check posts it when it is due.
 */
export const SCHEDULE_MAX_HOURS = 24 * 14;
export interface ScheduleChoice { device: "PC" | "PHONE"; socials: SocialPlatform[]; phoneTargets: string[] }
export function scheduleTimes(count: number, startHours: number, gapHours: number, now = new Date()) {
  if (!(startHours >= 0 && startHours <= SCHEDULE_MAX_HOURS) || !(gapHours >= 0.25 && gapHours <= 72)) throw new Error("SCHEDULE_HOURS_INVALID");
  return Array.from({ length: count }, (_, i) => new Date(now.getTime() + (startHours + i * gapHours) * 3_600_000));
}
export async function scheduleProductClips(admin: SupabaseClient, owner: string, ids: string[], startHours: number, gapHours: number, choice: ScheduleChoice, now = new Date()) {
  const unique = [...new Set(ids)].slice(0, 50);
  if (!unique.length) throw new Error("NOTHING_TO_SCHEDULE");
  const times = scheduleTimes(unique.length, startHours, gapHours, now);
  // 18 Dec (Lucky: every batch must keep the hours set between clips): clips already waiting for their time count too,
  // so a new time never lands closer than the gap to one of them (it moves to after it instead).
  const gapMs = gapHours * 3_600_000;
  const taken = ((await admin.from("product_link_clips").select("id,script->schedule->>at").eq("owner_id", owner).eq("status", "APPROVED")
    .not("script->schedule", "is", null).limit(200)).data ?? []) as unknown as Array<{ id: string; at: string | null }>;
  const busy = taken.filter(row => row.at && !unique.includes(row.id)).map(row => Date.parse(row.at!)).filter(Number.isFinite);
  for (let i = 0; i < times.length; i++) {
    let at = Math.max(times[i].getTime(), i ? times[i - 1].getTime() + gapMs : 0);
    for (let moved = true; moved;) { moved = false; for (const b of busy) if (Math.abs(at - b) < gapMs) { at = b + gapMs; moved = true; } }
    times[i] = new Date(at);
  }
  for (const [i, id] of unique.entries()) {
    const job = await loadJob(admin, owner, id);
    if (job.status !== "APPROVED") throw new Error("NOT_APPROVED");
    const schedule: PostSchedule = { at: times[i].toISOString(), device: choice.device, socials: [...new Set(choice.socials)], phoneTargets: [...new Set(choice.phoneTargets)].slice(0, 8) };
    await save(admin, owner, id, { script: { ...job.script, schedule }, updated_at: new Date(now.getTime() - LOCK_MS).toISOString() });
  }
  return times;
}
export async function unscheduleProductClip(admin: SupabaseClient, owner: string, id: string) {
  const job = await loadJob(admin, owner, id);
  const { schedule: _old, ...rest } = job.script;
  void _old;
  await save(admin, owner, id, { script: rest });
}
async function runDueSchedules(admin: SupabaseClient, owner: string, now: Date) {
  const due = (await admin.from("product_link_clips").select("id").eq("owner_id", owner).eq("status", "APPROVED")
    .lte("script->schedule->>at", now.toISOString()).limit(5)).data as Array<{ id: string }> | null;
  for (const { id } of due ?? []) {
    const job = await loadJob(admin, owner, id);
    const schedule = job.script.schedule;
    if (!schedule || Date.parse(schedule.at) > now.getTime() || !(await lock(admin, owner, job, now))) continue;
    const { schedule: _done, ...rest } = job.script;
    void _done;
    await save(admin, owner, id, { script: rest });
    try {
      if (schedule.device === "PHONE") {
        const phone = await import("@/features/phone-usb/service");
        for (const target of schedule.phoneTargets) await phone.queuePhoneJob(admin, owner, { clipId: job.final_clip_id ?? "", target, caption: job.script.caption ?? "" }).catch(() => {});
      } else {
        await postProductClipToTikTok(admin, owner, id, schedule.socials.filter((t): t is SocialPlatform => (SOCIAL_PLATFORMS as string[]).includes(t)), now);
      }
    } catch (error) {
      await save(admin, owner, id, { error: `โพสต์ตามเวลาไม่สำเร็จ (${error instanceof Error ? error.message : "ERROR"}) กดโพสต์เองได้`.slice(0, 480) });
    }
  }
}

/**
 * 17 Dec (Lucky: "search Shopee by itself as soon as the clip is made, no button"): the extension's regular check takes
 * one made TikTok clip with no Shopee link and looks it up in Shopee Affiliate in the background. A clip is handed out
 * once per 12 hours (a lookup that found nothing waits before it is tried again).
 */
let aheadTurn = false;
type LookupScript = Record<string, unknown> & { shopeeTry?: { at?: string; error?: string; uiTries?: number; lookups?: number }; rotation?: { handedAt?: string; hold?: unknown; error?: string; shopeeOnly?: unknown } };
export async function claimShopeeLookup(admin: SupabaseClient, owner: string, now = new Date()) {
  const light = ((await admin.from("product_link_clips").select("id,title,external_id,shopeeTry:script->shopeeTry,rotation:script->rotation").eq("owner_id", owner).eq("platform", "TIKTOK")
    .in("status", ["REVIEW", "APPROVED", "PUBLISHED"]).is("script->shopee", null)
    .gte("created_at", new Date(now.getTime() - 30 * 86_400_000).toISOString()).order("created_at", { ascending: false }).limit(20)).data ?? []) as
    Array<{ id: string; title: string; external_id: string | null; shopeeTry: LookupScript["shopeeTry"] | null; rotation: LookupScript["rotation"] | null }>;
  // 29 Dec (Supabase free egress): 20 whole scripts came over 300 times a day; now the two marks, and one script when it is taken.
  const rows = light.map(({ shopeeTry, rotation, ...rest }) => ({ ...rest, script: { ...(shopeeTry ? { shopeeTry } : {}), ...(rotation ? { rotation } : {}) } as LookupScript }));
  // 28 Dec 09:21 (coordinator: three closed clips came due every 10 minutes and took every turn): a held or closed clip
  // is never looked up. A Shopee-only make-up's second lookup comes 10 minutes after its first miss, not 12 hours.
  const wait = (r: (typeof rows)[number]) => uiRetry(r.script.shopeeTry) || lookupLost(r.script.shopeeTry) || emptySearchAgain(r.title, r.script.shopeeTry) || (r.script.rotation?.shopeeOnly && ((r.script.shopeeTry?.lookups ?? 0) < 2 || !(r.script.shopeeTry as { short?: boolean } | undefined)?.short)) ? 10 * 60_000 : 12 * 3_600_000;
  const next = rows.find(r => !r.script.rotation?.hold && !r.script.rotation?.error && (!r.script.shopeeTry?.at || now.getTime() - Date.parse(r.script.shopeeTry.at) > wait(r)));
  const precheck = await import("@/features/affiliate/shopee-precheck");
  // 27 Dec: with no made clip to look up, the same lookup confirms the next ranked products ahead (see shopee-precheck-plan.ts).
  // 28 Dec: while Shopee places wait for a confirmed product, every second turn goes to the search ahead.
  if (!next || (aheadTurn = !aheadTurn) && await precheck.deeperWanted(admin, owner, now).catch(() => false)) {
    const ahead = await precheck.claimPrecheck(admin, owner, now).catch(() => null);
    // 29 Dec 19:50: with nothing of TikTok's to look up, a pick of Shopee's own best sellers (shopee-best.ts).
    if (!ahead && !next) return (await import("@/features/affiliate/shopee-best")).claimOfferLookup(admin, owner, now).catch(() => null);
    if (ahead || !next) return ahead;
  }
  const whole = (await admin.from("product_link_clips").select("script").eq("owner_id", owner).eq("id", next.id).maybeSingle()).data as { script: LookupScript } | null;
  if (!whole) return null;
  next.script = whole.script;
  const { shopeeQuery, shortShopeeQuery, brandOfTitle } = await import("./shopee-match");
  // 28 Dec 09:39: after a miss, brand and model number only ("PLAYBOY 3535"), once.
  // 29 Dec 19:35 (LaLalist: "มอยส์ว่านปลาดาว LaLalist 30g" showed nothing at all): a search that listed nothing goes once
  // more with the brand alone; the match that follows is the same strict one.
  const tried = next.script.shopeeTry as ShopeeTry | undefined;
  const short = (tried?.lookups ?? 0) >= 1 && !tried?.short ? shortShopeeQuery(next.title) ?? (tried?.seen === 0 ? brandOfTitle(next.title) || null : null) : null;
  const query = short ?? shopeeQuery(next.title);
  // 29 Dec 19:35 (MAPLE'S: taken at 17:13, never answered, so it waited 12 hours): an unanswered lookup is counted.
  const lost = lookupLost(tried, Infinity) ? (tried?.lost ?? 0) + 1 : tried?.lost;
  // 28 Dec: the earlier answer is kept (lookups, uiTries); only the time and the search words are new.
  if (!(await saveScript(admin, owner, next.id, next.script, { script: { ...next.script, shopeeTry: { ...(next.script.shopeeTry ?? {}), at: now.toISOString(), query, ...(short ? { short: true } : {}), ...(lost ? { lost } : {}) } } }))) return null; // changed meanwhile: the next check takes it
  const price = next.external_id ? ((await admin.from("tiktok_shop_products").select("price").eq("owner_id", owner).eq("product_id", next.external_id).maybeSingle()).data as { price: number | null } | null)?.price ?? null : null;
  return { job: next.id, query, title: next.title, price: price === null ? null : Number(price) };
}

type ShopeeTry = { at?: string; error?: string; seen?: number | null; lookups?: number; short?: boolean; lost?: number };
/** 29 Dec 19:35 (MAPLE'S 8d24cfe7): a lookup handed out that never came back (no answer kept) is handed out again 10
 * minutes on, up to `most` times, instead of waiting 12 hours. */
export const lookupLost = (tried: ShopeeTry | null | undefined, most = 3) => !!tried?.at && tried.error === undefined && tried.seen === undefined && (tried.lost ?? 0) < most;
/** 29 Dec 19:35 (LaLalist a6db8207): a search that listed nothing (seen 0) is tried once more soon, by the brand alone. */
export const emptySearchAgain = (title: string, tried: ShopeeTry | null | undefined) => tried?.seen === 0 && (tried.lookups ?? 0) === 1 && !tried.short && !!title;
/** 29 Dec 20:05 (coordinator: CAMEL and hoco E91 lost their Shopee places while their lookup had no answer yet): the
 * clip's Shopee lookup will be handed out again soon (within about 10 minutes), so its Shopee post can wait for it. */
export const lookupDueSoon = (title: string, tried: ShopeeTry | null | undefined, shopeeOnly: boolean) => !tried?.at || lookupLost(tried) || emptySearchAgain(title, tried)
  || uiRetry(tried as { error?: string; uiTries?: number }) || (shopeeOnly && ((tried?.lookups ?? 0) < 2 || !tried?.short));
/** Times a lookup whose page failed ("UI: …", not "Shopee has no such product") is tried again, 10 minutes apart. */
export const SHOPEE_UI_RETRIES = 3;
/** 27 Dec ("UI: no link" for BAGSMART and MAONO): a lookup the page broke is tried again soon, a few times. */
export const uiRetry = (tried: { error?: string; uiTries?: number } | null | undefined) => !!tried?.error?.startsWith("UI:") && (tried.uiTries ?? 1) < SHOPEE_UI_RETRIES;

/** The background lookup's answer: a match is saved like the page's; nothing found is noted so it waits 12 hours. */
export async function reportShopeeLookup(admin: SupabaseClient, owner: string, id: string, result: { ok?: boolean; error?: string; match?: unknown; seen?: number; paying?: number }, now = new Date()) {
  const ahead = await (await import("@/features/affiliate/shopee-precheck")).reportPrecheck(admin, owner, id, result, now);
  if (ahead !== null) return ahead;
  const offer = await (await import("@/features/affiliate/shopee-best")).reportOfferLookup(admin, owner, id, result, now).catch(() => null);
  if (offer !== null) return offer;
  const { shopeeMatchSchema } = await import("./shopee-match");
  const parsed = result.ok ? shopeeMatchSchema.safeParse(result.match) : null;
  let error = String(result.error ?? "BAD_MATCH");
  if (parsed?.success) {
    try { await saveShopeeMatch(admin, owner, id, parsed.data, now); return true; }
    catch (e) { if (!(e instanceof Error) || e.message !== "SHOPEE_OTHER_MODEL") throw e; error = "SHOPEE_OTHER_MODEL"; }
  }
  const job = await loadJob(admin, owner, id);
  // 28 Dec (Llamito b9082675: refused with nothing kept): the refused item and the rule that refused it.
  const refused = error === "SHOPEE_OTHER_MODEL" && parsed?.success
    ? { title: parsed.data.title.slice(0, 200), price: parsed.data.price, itemId: parsed.data.itemId, ...(parsed.data.image ? { image: parsed.data.image } : {}), why: (((m) => m.REFUSED_ITEMS[parsed.data.itemId] ?? m.modelClashWhy(job.title, parsed.data.title))(await import("./shopee-match")) ?? "").slice(0, 120) } : null;
  const before = (job.script as { shopeeTry?: { error?: string; uiTries?: number; query?: string; short?: boolean } }).shopeeTry;
  const uiTries = error.startsWith("UI:") ? (before?.error?.startsWith("UI:") ? (before.uiTries ?? 1) + 1 : 1) : undefined;
  await saveScript(admin, owner, id, job.script, { script: { ...job.script, shopeeTry: { at: now.toISOString(), ...(before?.query ? { query: before.query } : {}), ...(before?.short ? { short: true } : {}), error: error.slice(0, 80), seen: result.seen ?? null, paying: result.paying ?? null, ...(uiTries ? { uiTries } : {}), ...(refused ? { refused } : {}),
    // 28 Dec: how many lookups have ended without a match (a Shopee-only make-up stops after two).
    // A page that broke ("UI: …") is not a finished lookup.
    lookups: ((before as { lookups?: number } | undefined)?.lookups ?? 0) + (error.startsWith("UI:") ? 0 : 1) } } });
  return false;
}

/**
 * 23 Dec (Lucky: "ถ้ากดเลือกใหม่ก็ให้เปลี่ยนเป็นคนใหม่ทั้งหมด ไม่กลับเป็นคนเก่า"): a newly picked presenter also takes over
 * the account's clips that are queued but not started yet (every take still QUEUED), so no clip made after the pick
 * shows the old person. A clip with a take already being made keeps its person, so one clip never mixes two people.
 * "สุ่ม" (null) changes nothing that is already queued. Returns how many clips were switched.
 */
export async function recastWaitingClips(admin: SupabaseClient, owner: string, accountId: string, index: number | null, customText?: string | null) {
  // 24 Dec: a made presenter (her words) takes over the waiting clips the same way a built-in one does.
  const toText = customText?.trim() || (index !== null && presenterIndexOk(index) ? PRESENTERS[index] : null);
  if (!toText) return 0;
  const jobs = ((await admin.from("product_link_clips").select("id,script,shot_clip_ids,updated_at").eq("owner_id", owner).eq("tiktok_account_id", accountId)
    .eq("status", "PRODUCING").limit(50)).data ?? []) as Array<{ id: string; script: ProductClipScript; shot_clip_ids: string[]; updated_at: string }>;
  let switched = 0;
  for (const job of jobs) {
    const fromIndex = job.script?.presenterIndex;
    const fromText = job.script?.presenterText || (presenterIndexOk(fromIndex) ? PRESENTERS[fromIndex] : null);
    if (!job.shot_clip_ids?.length || !fromText || fromText === toText || !Array.isArray(job.script.shots)) continue;
    const rows = ((await admin.from("flow_clips").select("id,status,prompt").eq("owner_id", owner).in("id", job.shot_clip_ids)).data ?? []) as Array<{ id: string; status: string; prompt: string }>;
    if (rows.length !== job.shot_clip_ids.length || rows.some(r => r.status !== "QUEUED")) continue;
    // Every take that shows a person must carry the old person's words in full, or the swap would leave one take behind.
    if (rows.some(r => /^(PERSON|PRESENTER)\b/m.test(r.prompt) && !r.prompt.includes(fromText))) continue;
    const swap = (text: string) => swapPresenterText(text, fromText, toText);
    const done: Array<{ id: string; prompt: string }> = [];
    for (const row of rows) {
      const taken = (await admin.from("flow_clips").update({ prompt: swap(row.prompt) }).eq("owner_id", owner).eq("id", row.id).eq("status", "QUEUED").select("id")).data;
      if (!taken?.length) break;
      done.push(row);
    }
    if (done.length !== rows.length) {
      // A take started meanwhile: put the ones already changed back, so the clip keeps one person.
      for (const row of done) await admin.from("flow_clips").update({ prompt: row.prompt }).eq("owner_id", owner).eq("id", row.id).eq("status", "QUEUED");
      continue;
    }
    const script = { ...job.script, presenterIndex: customText ? null : index, presenterText: customText ? toText : null, shots: job.script.shots.map(s => ({ ...s, prompt: swap(s.prompt) })) };
    await admin.from("product_link_clips").update({ script }).eq("owner_id", owner).eq("id", job.id);
    switched++;
  }
  return switched;
}
