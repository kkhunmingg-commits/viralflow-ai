import "server-only";
import { changingState, rememberedState, rememberState, stateStamp } from "./state-memory";
import { countedDownload } from "@/lib/storage-egress";
import { spendVideoEgress } from "./egress-budget";
import { ANGLE_REFERENCE } from "@/features/drama/showrunner";
import { FACE_PICTURE_MARK } from "@/features/channel-girl/marks";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getProductRadar } from "@/features/products/services";
import { bangkokDate, bangkokDayRange, COUNTED_STATUSES, FLOW_CLIP_MAX_BYTES, LIBRARY_STATUSES, MAX_CLIPS_PER_BATCH, MAX_SHARED_FLOW_ACCOUNTS,
  decodeProgress, encodeProgress, type FlowAccountRow, type FlowClipStatus, type FlowLoginState, type FlowProgress, type FlowProgressStage } from "./contracts";
import { flowAccountViews } from "./capacity";
export { draftDelivered } from "./contracts";
import { planBatch, type FarmProduct } from "./planner";
import { productsForNiche, type NicheKey } from "./niches";

const BUCKET = "video-assets";
const ACCOUNT_COLUMNS = "id,tiktok_account_id,label,priority,clips_per_day_estimate,active,exhausted_on,clips_today,clips_today_on,last_used_at,created_at,purpose";
export const LIBRARY_COLUMNS = "id,tiktok_account_id,video_sha256,product_id,kind,title,caption,hashtags,status,error,ready_at,scheduled_at,posted_at,post_url,duration_seconds,width,height,created_at,flow_account_id";

function check<T>(result: { data: T; error: { message: string } | null }, code: string): T {
  if (result.error) throw new Error(code);
  return result.data;
}
/** Like check, but a table this database does not have yet (rights/evidence ship in a later migration) reads as empty. */
function optional<T>(result: { data: T[] | null; error: { message: string; code?: string } | null }, code: string): T[] {
  if (result.error && (result.error.code === "PGRST205" || result.error.code === "42P01")) return [];
  return check(result, code) ?? [];
}
export function clipStoragePath(owner: string, clipId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(owner) || !/^[0-9a-f-]{36}$/i.test(clipId)) throw new Error("INVALID_CLIP_PATH");
  return `owner/${owner}/flow-clips/${clipId}.mp4`;
}

// ---------------------------------------------------------------- Flow accounts (owner settings)

export async function listFlowAccounts(client: SupabaseClient, owner: string, now = new Date(), logins: FlowLogins = {}) {
  const rows = check(await client.from("flow_accounts").select(ACCOUNT_COLUMNS).eq("owner_id", owner), "flow_accounts_unavailable") as FlowAccountRow[];
  // An account the computer has not reported on yet still has to be signed in.
  return flowAccountViews(rows.map(row => ({ ...row, login_state: logins[row.id]?.state ?? "PENDING", login_note: logins[row.id]?.note ?? null })), bangkokDate(now));
}

// Sign-in state lives in one small private file per owner in a service-only bucket the app creates itself,
// so linking accounts needs no schema change.
const STATE_BUCKET = "flow-farm-state";
export type FlowLogins = Record<string, { state: FlowLoginState; note: string | null; checkedAt: string }>;
const loginsPath = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/flow-logins.json`;
};
export async function readStateFile<T>(admin: SupabaseClient, path: string): Promise<T | null> {
  // 29 Dec (Supabase free egress): a big one (the Shopee search-ahead list, 32 KB, read 666 times a day) is downloaded again
  // only when its version changed; asking for the version is about 0.5 KB.
  // 30 Dec: on the owner's PC a file that did not change is not asked for at all (state-memory.ts).
  const stamp = stateStamp(path), known = rememberedState(path, stamp);
  if (known !== null) return JSON.parse(known) as T;
  const kept = bigStateFiles.get(path);
  // Read before the file: a change in between only costs one more download next time.
  const version = kept ? await stateVersion(admin, path) : null;
  if (kept && version && kept.version === version) { rememberState(path, stamp, kept.text); return JSON.parse(kept.text) as T; }
  const file = await admin.storage.from(STATE_BUCKET).download(path);
  if (file.error || !file.data) return null;
  try {
    const text = await file.data.text(), value = JSON.parse(text) as T;
    rememberState(path, stamp, text);
    if (text.length > BIG_STATE) bigStateFiles.set(path, { version, text }); else bigStateFiles.delete(path);
    return value;
  } catch { return null; }
}
const BIG_STATE = 4096;
const bigStateFiles = new Map<string, { version: string | null; text: string }>();
async function stateVersion(admin: SupabaseClient, path: string) {
  try {
    const info = (await admin.storage.from(STATE_BUCKET).info(path)).data as { etag?: string; lastModified?: string; size?: number } | null;
    return info?.etag ? `${info.etag}|${info.lastModified ?? ""}|${info.size ?? ""}` : null;
  } catch { return null; }
}
/** Writes one small JSON file to the private state bucket, creating the bucket the first time. */
export async function saveStateFile(admin: SupabaseClient, path: string, value: unknown, failure: string) {
  return changingState(path, () => putStateFile(admin, path, value, failure));
}
async function putStateFile(admin: SupabaseClient, path: string, value: unknown, failure: string) {
  const body = JSON.stringify(value), options = { contentType: "application/json", upsert: true };
  let saved = await admin.storage.from(STATE_BUCKET).upload(path, body, options);
  if (saved.error && /not.?found/i.test(saved.error.message)) {
    await admin.storage.createBucket(STATE_BUCKET, { public: false, fileSizeLimit: 65_536, allowedMimeTypes: ["application/json"] });
    saved = await admin.storage.from(STATE_BUCKET).upload(path, body, options);
  }
  if (saved.error) throw new Error(failure);
}
/** 20 Dec: creates the file only if it is not there yet (a one-time claim): true when this call created it. */
export async function claimStateFile(admin: SupabaseClient, path: string, value: unknown) {
  const saved = await changingState(path, () => admin.storage.from(STATE_BUCKET).upload(path, JSON.stringify(value), { contentType: "application/json", upsert: false }));
  return !saved.error;
}
export async function removeStateFile(admin: SupabaseClient, path: string) {
  await changingState(path, () => admin.storage.from(STATE_BUCKET).remove([path]));
}
export async function flowLogins(admin: SupabaseClient, owner: string): Promise<FlowLogins> {
  return await readStateFile<FlowLogins>(admin, loginsPath(owner)) ?? {};
}
async function saveLogin(admin: SupabaseClient, owner: string, id: string, entry: FlowLogins[string] | null) {
  const logins = await flowLogins(admin, owner);
  if (entry) logins[id] = entry; else delete logins[id];
  await saveStateFile(admin, loginsPath(owner), logins, "flow_login_not_saved");
}
/**
 * Links a Google account to the owner's one shared pool (10 Nov owner: every TikTok account uses every Google account).
 * `tiktokAccountId` only says which page it was added from; the account is stored unlinked (shared).
 */
export async function addFlowAccount(admin: SupabaseClient, owner: string, input: { tiktokAccountId: string; label: string; clipsPerDay: number }) {
  await shareFlowAccounts(admin, owner);
  const rows = check(await admin.from("flow_accounts").select("priority").eq("owner_id", owner).is("tiktok_account_id", null).eq("purpose", "CLIP"),
    "flow_accounts_unavailable") as Array<{ priority: number }>;
  if (rows.length >= MAX_SHARED_FLOW_ACCOUNTS) throw new Error("FLOW_ACCOUNT_LIMIT_5");
  const priority = Math.min(100, rows.reduce((max, row) => Math.max(max, row.priority), 0) + 1);
  const result = await admin.from("flow_accounts").insert({ owner_id: owner, tiktok_account_id: null, label: input.label,
    clips_per_day_estimate: input.clipsPerDay, priority });
  if (result.error?.code === "23505") throw new Error("FLOW_ACCOUNT_LABEL_TAKEN");
  check(result, "flow_account_not_saved");
  return { moved: false };
}
/**
 * Google accounts linked to one TikTok account before the pool was shared become shared, and drama repair accounts
 * join the pool too (10 Nov owner: every account makes every kind of clip). Signed-in profiles keep their id, and a
 * series that names an account for its repairs still sends those shots to it.
 */
export async function shareFlowAccounts(admin: SupabaseClient, owner: string) {
  const at = new Date().toISOString();
  await admin.from("flow_accounts").update({ tiktok_account_id: null, updated_at: at }).eq("owner_id", owner).eq("purpose", "CLIP").not("tiktok_account_id", "is", null);
  await admin.from("flow_accounts").update({ purpose: "CLIP", updated_at: at }).eq("owner_id", owner).eq("purpose", "REPAIR");
}
/** Adds a Google account from the drama tab: it joins the shared pool like any other (10 Nov: no separate repair accounts). */
export async function addRepairAccount(admin: SupabaseClient, owner: string, input: { label: string; clipsPerDay: number }) {
  const result = await admin.from("flow_accounts").insert({ owner_id: owner, tiktok_account_id: null, label: input.label,
    clips_per_day_estimate: input.clipsPerDay, priority: 100, purpose: "CLIP" });
  if (result.error?.code === "23505") throw new Error("FLOW_ACCOUNT_LABEL_TAKEN");
  check(result, "flow_account_not_saved");
}
/** Moves a Google account one place earlier or later in its TikTok account's drain order. */
export async function moveFlowAccount(admin: SupabaseClient, owner: string, id: string, direction: "UP" | "DOWN") {
  const all = await listFlowAccounts(admin, owner, new Date(), await flowLogins(admin, owner));
  const group = all.find(view => view.id === id)?.tiktokAccountId ?? null;
  const views = all.filter(view => view.tiktokAccountId === group);
  const index = views.findIndex(view => view.id === id), swap = direction === "UP" ? index - 1 : index + 1;
  if (index < 0 || swap < 0 || swap >= views.length) return;
  const order = views.map(view => view.id);
  [order[index], order[swap]] = [order[swap], order[index]];
  for (const [position, accountId] of order.entries()) {
    check(await admin.from("flow_accounts").update({ priority: position + 1, updated_at: new Date().toISOString() })
      .eq("owner_id", owner).eq("id", accountId), "flow_account_not_saved");
  }
}
export async function updateFlowAccount(admin: SupabaseClient, owner: string, id: string, patch: { active?: boolean; clipsPerDay?: number; resetCredits?: boolean }) {
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.active !== undefined) update.active = patch.active;
  if (patch.clipsPerDay !== undefined) update.clips_per_day_estimate = patch.clipsPerDay;
  // The owner topped up or switched plans: let the worker try this account again today.
  if (patch.resetCredits) update.exhausted_on = null;
  check(await admin.from("flow_accounts").update(update).eq("owner_id", owner).eq("id", id), "flow_account_not_saved");
}
/** Signed out or switched Google account: the owner's computer opens the sign-in window for it again. */
export async function requestFlowLogin(admin: SupabaseClient, owner: string, id: string) {
  await saveLogin(admin, owner, id, null);
}
export async function removeFlowAccount(admin: SupabaseClient, owner: string, id: string) {
  check(await admin.from("flow_accounts").delete().eq("owner_id", owner).eq("id", id), "flow_account_not_removed");
  await saveLogin(admin, owner, id, null).catch(() => {});
}

// ---------------------------------------------------------------- One click: find products and queue clips

/** Best-scoring available products that have a reviewed, commercially cleared photograph Flow can use. */
export async function findBatchProducts(admin: SupabaseClient, owner: string, limit = 5, now = new Date(), niche: NicheKey | null = null): Promise<FarmProduct[]> {
  const radar = await getProductRadar(admin, owner, { sort: "opportunity" }, now);
  // A channel with a main niche sells what fits it first (pets channel → pet supplies), best sellers within that.
  const available = radar.items.filter(item => item.product.status === "available");
  const candidates = productsForNiche(available.map(item => ({ item, title: item.product.title, categoryKey: item.product.category_key })), niche)
    .items.map(entry => entry.item).slice(0, 40);
  if (!candidates.length) return [];
  const ids = candidates.map(item => item.product.id);
  const assets = check(await admin.from("media_assets").select("id,product_id,storage_path,mime_type,created_at")
    .eq("owner_id", owner).in("product_id", ids).in("asset_type", ["PRODUCT_IMAGE", "IMAGE"]).like("mime_type", "image/%"), "product_media_unavailable") as
    Array<{ id: string; product_id: string; storage_path: string; created_at: string }>;
  if (!assets.length) return [];
  const rights = optional(await admin.from("media_asset_rights").select("media_asset_id,platform_scope,expires_at")
    .eq("owner_id", owner).in("media_asset_id", assets.map(asset => asset.id)).eq("review_state", "APPROVED").is("revoked_at", null)
    .eq("allows_commercial", true).eq("allows_promotion", true), "media_rights_unavailable") as
    Array<{ media_asset_id: string; platform_scope: string[]; expires_at: string | null }>;
  const cleared = new Set(rights.filter(r => r.platform_scope.includes("TIKTOK") && (!r.expires_at || Date.parse(r.expires_at) > now.getTime()))
    .map(r => r.media_asset_id));
  const facts = optional(await admin.from("content_evidence").select("id,product_id,statement,role")
    .eq("owner_id", owner).in("product_id", ids).is("revoked_at", null), "product_facts_unavailable") as
    Array<{ id: string; product_id: string; statement: string; role: "PROBLEM" | "SELLING_POINT" | "OBSERVATION" | null }>;
  const products: FarmProduct[] = [];
  for (const { product } of candidates) {
    const asset = assets.filter(a => a.product_id === product.id && cleared.has(a.id)).toSorted((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (!asset) continue;
    products.push({ id: product.id, title: product.title, categoryKey: product.category_key, imagePath: asset.storage_path, imageAssetId: asset.id,
      facts: facts.filter(f => f.product_id === product.id).map(f => ({ id: f.id, text: f.statement, role: f.role ?? undefined })) });
    if (products.length >= limit) break;
  }
  return products;
}

/** `selling` is the account's own mode; `mode` is what was queued (a selling account with no usable product gets warm-up clips). */
export interface BatchResult { accountId: string; added: number; mode: "GROWTH" | "AFFILIATE"; selling: boolean; products: number;
  /** 16 Nov owner: the old warm-up niches are gone; warm-up clips are the AI girl only, so none are made until her face is picked. */
  needsGirl?: boolean }

/** The one-click start: for each chosen TikTok account, tops today's clips up to `count` with new plans. */
export async function startBatch(admin: SupabaseClient, owner: string, accountId: string | "ALL", count: number, now = new Date()): Promise<BatchResult[]> {
  let query = admin.from("tiktok_accounts").select("id,effective_mode").eq("owner_id", owner).is("hidden_at", null);
  if (accountId !== "ALL") query = query.eq("id", accountId);
  const accounts = check(await query, "accounts_unavailable") as Array<{ id: string; effective_mode: string | null }>;
  if (!accounts.length) throw new Error("account_not_found");
  const today = bangkokDate(now), { start, end } = bangkokDayRange(today);
  await releaseTimeoutHolds(admin, owner).catch(() => {});
  const productsByNiche = new Map<string, FarmProduct[]>();
  const girl = await import("@/features/channel-girl/service").then(m => m.readyCharacter(admin, owner)).catch(() => null);
  const results: BatchResult[] = [];
  for (const [position, account] of accounts.entries()) {
    const existing = await admin.from("flow_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner)
      .eq("tiktok_account_id", account.id).in("status", COUNTED_STATUSES).in("kind", ["GROWTH", "AFFILIATE"]).gte("created_at", start).lt("created_at", end);
    if (existing.error) throw new Error("flow_clips_unavailable");
    // 16 Nov owner: no daily ceiling; the number typed is how many new clips to make now (a stock to choose from).
    const add = Math.max(0, Math.min(MAX_CLIPS_PER_BATCH, Math.floor(count)));
    const mode = account.effective_mode === "AFFILIATE" ? "AFFILIATE" : "GROWTH";
    // What this account's posted clips taught (views, engagement, follows, discards) steers the batch and its niche.
    const learning = add ? await import("./learning-store").then(m => m.guideForBatch(admin, owner, account.id, now)).catch(() => undefined) : undefined;
    const nicheKey = learning?.focusNiche ?? null;
    let products: FarmProduct[] | null = null;
    if (mode === "AFFILIATE") {
      products = productsByNiche.get(nicheKey ?? "ANY") ?? await findBatchProducts(admin, owner, 5, now, nicheKey);
      productsByNiche.set(nicheKey ?? "ANY", products);
    }
    if (add && !girl && !(mode === "AFFILIATE" && products?.length)) {
      results.push({ accountId: account.id, added: 0, mode: "GROWTH", selling: mode === "AFFILIATE", products: 0, needsGirl: true });
      continue;
    }
    // The channel's AI girl continues her saved story; otherwise the usual plan.
    const girlClips = add && girl && mode === "GROWTH"
      ? await import("@/features/channel-girl/service").then(m => m.planGirlBatch(admin, owner, add, learning)).catch(() => null) : null;
    const planned = girlClips ?? (add ? planBatch({ mode, count: add, products: products ?? [], offset: (existing.count ?? 0) + Number(today.slice(-2)) + position * 3, now, learning, girl }) : []);
    if (planned.length) {
      const batchId = crypto.randomUUID();
      check(await admin.from("flow_clips").insert(planned.map(clip => ({
        owner_id: owner, tiktok_account_id: account.id, batch_id: batchId, product_id: clip.productId, kind: clip.kind, title: clip.title,
        prompt: clip.prompt, caption: clip.caption, hashtags: clip.hashtags, reference_image_path: clip.referenceImagePath,
      }))), "flow_clips_not_queued");
    }
    results.push({ accountId: account.id, added: planned.length, mode: planned[0]?.kind ?? mode, selling: mode === "AFFILIATE", products: mode === "AFFILIATE" ? products?.length ?? 0 : 0 });
  }
  return results;
}

// ---------------------------------------------------------------- Local worker (service role, token-authenticated)

/** The worker's poll doubles as its heartbeat, so the page can tell whether the computer is running it. */
export async function workerAccounts(admin: SupabaseClient, owner: string, now = new Date()) {
  await admin.from("flow_worker_status").upsert({ owner_id: owner, last_seen_at: now.toISOString() });
  // Each TikTok account's own Google accounts first; shared accounts only pick up what is left.
  const views = (await listFlowAccounts(admin, owner, now, await flowLogins(admin, owner))).filter(view => view.active);
  return [...views.filter(view => view.tiktokAccountId), ...views.filter(view => !view.tiktokAccountId)];
}
/** The computer reports each step of the clip it is making; one row per owner, so it is also the heartbeat. */
export async function reportProgress(admin: SupabaseClient, owner: string, input: { clipId?: string; stage: FlowProgressStage; detail?: string }, now = new Date()) {
  check(await admin.from("flow_worker_status").upsert({ owner_id: owner, last_seen_at: now.toISOString(), note: encodeProgress(input, now) }), "flow_progress_not_saved");
}
export async function workerStatus(client: SupabaseClient, owner: string) {
  const row = await client.from("flow_worker_status").select("last_seen_at,note").eq("owner_id", owner).maybeSingle();
  const data = row.data as { last_seen_at: string; note: string | null } | null;
  return { lastSeen: data?.last_seen_at ?? null, progress: decodeProgress(data?.note) };
}
export async function workerLastSeen(client: SupabaseClient, owner: string) {
  const row = await client.from("flow_worker_status").select("last_seen_at").eq("owner_id", owner).maybeSingle();
  return (row.data as { last_seen_at: string } | null)?.last_seen_at ?? null;
}

/** Clips whose worker vanished mid-generation are not retried automatically: Flow may already have spent credits. */
export async function expireStaleGenerating(admin: SupabaseClient, owner: string, now = new Date()) {
  check(await admin.from("flow_clips").update({ status: "FAILED", error: "WORKER_LOST_CHECK_FLOW_LIBRARY", lease_until: null, updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("status", "GENERATING").lt("lease_until", now.toISOString()), "flow_clips_unavailable");
}

/** The note the worker leaves when it holds an account after a clip Flow never showed (farm-core NEW_VIDEO_TIMEOUT). */
export const TIMEOUT_HOLD_NOTE = /^รอวิดีโอนานเกิน/;
/**
 * Pressing "create" again means the owner has looked: a timeout hold from an earlier batch (often the day before)
 * must not leave today's queue sitting with no account allowed to claim it. A signed-out account stays held.
 */
export async function releaseTimeoutHolds(admin: SupabaseClient, owner: string, now = new Date()) {
  const logins = await flowLogins(admin, owner);
  const held = Object.entries(logins).filter(([, entry]) => entry.state === "FAILED" && TIMEOUT_HOLD_NOTE.test(entry.note ?? ""));
  if (!held.length) return 0;
  for (const [id] of held) logins[id] = { state: "READY", note: null, checkedAt: now.toISOString() };
  await saveStateFile(admin, loginsPath(owner), logins, "flow_login_not_saved");
  return held.length;
}

/** What the computer found when it opened (or showed) the account's sign-in window. */
export async function setLoginState(admin: SupabaseClient, owner: string, input: { flowAccountId: string; state: "READY" | "FAILED"; note?: string }) {
  const exists = check(await admin.from("flow_accounts").select("id").eq("owner_id", owner).eq("id", input.flowAccountId).maybeSingle(), "flow_accounts_unavailable");
  if (!exists) throw new Error("FLOW_ACCOUNT_UNAVAILABLE");
  await saveLogin(admin, owner, input.flowAccountId, { state: input.state, note: input.note || null, checkedAt: new Date().toISOString() });
}

export async function claimClip(admin: SupabaseClient, owner: string, flowAccountId: string) {
  await expireStaleGenerating(admin, owner);
  await import("@/features/product-links/service").then(m => m.cancelStaleProductQueue(admin, owner)).catch(() => 0);
  if ((await flowLogins(admin, owner))[flowAccountId]?.state !== "READY") throw new Error("FLOW_ACCOUNT_UNAVAILABLE");
  const result = await admin.rpc("claim_flow_clip", { p_owner: owner, p_flow_account: flowAccountId, p_lease_seconds: 1200 });
  if (result.error) throw new Error(result.error.message.includes("FLOW_ACCOUNT_UNAVAILABLE") ? "FLOW_ACCOUNT_UNAVAILABLE" : "claim_failed");
  return claimedClipTask(admin, owner, (result.data as ClaimedClip[] | null)?.[0]);
}

export type ClaimedClip = { id: string; title: string; prompt: string; reference_image_path: string | null; kind: string; batch_id: string | null };
/** What the clip maker (the PC's Flow worker, or the Chrome extension for Meta AI) needs for a clip it just claimed. */
export async function claimedClipTask(admin: SupabaseClient, owner: string, clip: ClaimedClip | undefined) {
  if (!clip) return null;
  if (clip.kind === "DRAMA_SHOT" && !(await dramaShotStillWanted(admin, owner, clip.id))) return null;
  let imageUrl: string | null = null;
  if (clip.reference_image_path) {
    const signed = await admin.storage.from(BUCKET).createSignedUrl(clip.reference_image_path, 900);
    if (signed.error || !signed.data) {
      await failClip(admin, owner, { clipId: clip.id, reason: "PRODUCT_IMAGE_UNAVAILABLE", notStarted: false });
      throw new Error("PRODUCT_IMAGE_UNAVAILABLE");
    }
    imageUrl = signed.data.signedUrl;
  }
  // Every shot of one drama episode goes into the same Flow project of the account (the worker remembers it by this key).
  // AI LIVE presenter takes do not: their sameness comes from the face picture, and reopening a project that holds a
  // failed take made the worker read the old failure card as a new one (14 Nov), so each take gets a fresh project.
  const projectKey = clip.kind === "DRAMA_SHOT" ? clip.batch_id : null;
  // An AI girl face is a picture from Flow's image mode, not a video (16 Nov). An older worker ignores this and makes a
  // video from the same prompt, whose last frame still gives a face.
  const media = isPictureClip(clip) ? "IMAGE" as const : "VIDEO" as const;
  // 17 Nov: a drama shot that changes camera angle in the same place gets the previous frame as a reference
  // (ingredients), not as its first frame. An older worker ignores this and starts on the frame as before.
  const imageAs = clip.kind === "DRAMA_SHOT" && imageUrl && clip.prompt.includes(ANGLE_REFERENCE) ? "INGREDIENT" as const : undefined;
  // 19 Nov (Lucky): a drama shot is 8 or 10 seconds; the prompt says which, and the worker sets Flow's length to match.
  const seconds = clip.kind === "DRAMA_SHOT" ? Number(/one continuous (8|10)-second shot/.exec(clip.prompt)?.[1] ?? 10) : undefined;
  // 12 Dec (Lucky: a second photo of the product so it looks exactly like the listing): a product take also carries one
  // more of the product's saved photos for Meta AI, when the product has more than one. The Flow worker ignores it.
  const imageUrls = imageUrl && clip.kind === "PRODUCT_SHOT" && clip.batch_id ? [imageUrl, ...await secondPhoto(admin, owner, clip.batch_id, clip.reference_image_path!)] : undefined;
  return { id: clip.id, title: clip.title, prompt: clip.prompt, kind: clip.kind, imageUrl, projectKey, media, ...(imageAs ? { imageAs } : {}), ...(seconds ? { seconds } : {}), ...(imageUrls && imageUrls.length > 1 ? { imageUrls } : {}) };
}

async function secondPhoto(admin: SupabaseClient, owner: string, jobId: string, used: string): Promise<string[]> {
  const job = await admin.from("product_link_clips").select("image_paths").eq("owner_id", owner).eq("id", jobId).maybeSingle();
  const other = ((job.data?.image_paths ?? []) as string[]).find(p => p !== used && p.startsWith(`owner/${owner}/`));
  if (!other) return [];
  const signed = await admin.storage.from(BUCKET).createSignedUrl(other, 900);
  return signed.data?.signedUrl ? [signed.data.signedUrl] : [];
}

/**
 * A shot queued before its series was paused or archived must not spend credits: the clip is discarded and the shot
 * goes back to PLANNED, so a paused series picks it up again when the owner presses "ผลิตต่อ".
 */
async function dramaShotStillWanted(admin: SupabaseClient, owner: string, clipId: string) {
  const shot = check(await admin.from("drama_shots").select("id,series_id").eq("owner_id", owner).eq("flow_clip_id", clipId).maybeSingle(), "drama_unavailable") as
    { id: string; series_id: string } | null;
  const series = shot ? check(await admin.from("drama_series").select("status").eq("owner_id", owner).eq("id", shot.series_id).maybeSingle(), "drama_unavailable") as
    { status: string } | null : null;
  if (series?.status === "ACTIVE") return true;
  const now = new Date().toISOString();
  await admin.from("flow_clips").update({ status: "DISCARDED", flow_account_id: null, lease_until: null, updated_at: now }).eq("owner_id", owner).eq("id", clipId);
  if (shot) await admin.from("drama_shots").update({ status: "PLANNED", flow_clip_id: null, updated_at: now }).eq("owner_id", owner).eq("id", shot.id).eq("status", "QUEUED");
  return false;
}

async function generatingClip(admin: SupabaseClient, owner: string, clipId: string) {
  const clip = check(await admin.from("flow_clips").select("id,status,flow_account_id").eq("owner_id", owner).eq("id", clipId).maybeSingle(), "flow_clips_unavailable") as
    { id: string; status: FlowClipStatus; flow_account_id: string | null } | null;
  if (!clip || clip.status !== "GENERATING") throw new Error("CLIP_NOT_GENERATING");
  return clip;
}

/** A signed one-time upload slot so the MP4 goes straight to private Storage, not through the web server. */
export async function clipUploadUrl(admin: SupabaseClient, owner: string, clipId: string) {
  await generatingClip(admin, owner, clipId);
  const path = clipStoragePath(owner, clipId);
  const signed = await admin.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
  if (signed.error || !signed.data) throw new Error("UPLOAD_URL_UNAVAILABLE");
  return { path, signedUrl: signed.data.signedUrl };
}

/** Flow image-mode clips: the AI girl's face pictures. */
export function isPictureClip(clip: { kind: string; title: string }) {
  return clip.kind === "PRESENTER_CLIP" && clip.title.includes(FACE_PICTURE_MARK);
}
/** JPEG, PNG or WebP by its first bytes. */
export function pictureType(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (Buffer.from(bytes.subarray(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

/** Re-checks the uploaded file on the server (size, MP4 signature, checksum) before it enters the library. */
export async function completeClip(admin: SupabaseClient, owner: string, input: { clipId: string; sha256: string; width: number; height: number; durationSeconds: number }, now = new Date()) {
  const clip = await generatingClip(admin, owner, input.clipId);
  const row = check(await admin.from("flow_clips").select("kind,title").eq("owner_id", owner).eq("id", input.clipId).maybeSingle(), "flow_clips_unavailable") as
    { kind: string; title: string } | null;
  const picture = Boolean(row && isPictureClip(row));
  const path = clipStoragePath(owner, input.clipId);
  // 20 Dec (Supabase free egress): downloading every finished MP4 again just to check it cost ~5 MB per clip. Read the
  // stored size and the first 16 bytes only; the checksum is the one the signed-in worker computed before uploading.
  const info = await admin.storage.from(BUCKET).info(path);
  if (info.error || !info.data) throw new Error("UPLOADED_VIDEO_MISSING");
  const size = Number(info.data.size ?? 0);
  const signed = await admin.storage.from(BUCKET).createSignedUrl(path, 60);
  if (signed.error || !signed.data) throw new Error("UPLOADED_VIDEO_MISSING");
  const head = await fetch(signed.data.signedUrl, { headers: { Range: "bytes=0-15" }, cache: "no-store" });
  if (!head.ok) throw new Error("UPLOADED_VIDEO_MISSING");
  const bytes = Buffer.from(await head.arrayBuffer()).subarray(0, 16);
  const reject = async (reason: string) => {
    await admin.storage.from(BUCKET).remove([path]);
    await failClip(admin, owner, { clipId: input.clipId, reason, notStarted: false });
    throw new Error(reason);
  };
  if (size < 32 || size > FLOW_CLIP_MAX_BYTES || bytes.length < 8) return reject("INVALID_MP4");
  if (picture ? !pictureType(bytes) && bytes.toString("ascii", 4, 8) !== "ftyp" : bytes.toString("ascii", 4, 8) !== "ftyp") return reject(picture ? "INVALID_PICTURE" : "INVALID_MP4");
  if (!pictureType(bytes) && input.durationSeconds <= 0) return reject("INVALID_MP4");
  if (!/^[0-9a-f]{64}$/.test(input.sha256)) return reject("CHECKSUM_MISMATCH");
  if (Math.abs(input.width / input.height - 9 / 16) > .02) return reject("NOT_PORTRAIT_9_16");
  // 26 Dec: the LUKA suitcase take was the FNKvision camera video from 00:30, byte for byte (Meta AI's chat showed the old
  // video again and it was taken for the new one). The unique index skips DISCARDED takes, so ask about every status.
  const same = check(await admin.from("flow_clips").select("id").eq("owner_id", owner).eq("video_sha256", input.sha256).neq("id", input.clipId).limit(1),
    "flow_clips_unavailable") as { id: string }[] | null;
  if (same?.length) return reject("DUPLICATE_VIDEO");
  const update = await admin.from("flow_clips").update({ status: "READY", storage_path: path, video_sha256: input.sha256, video_bytes: size,
    width: input.width, height: input.height, duration_seconds: input.durationSeconds > 0 ? input.durationSeconds : null, ready_at: now.toISOString(), lease_until: null, error: null,
    updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", input.clipId).eq("status", "GENERATING");
  if (update.error?.code === "23505") return reject("DUPLICATE_VIDEO");
  check(update, "flow_clip_not_saved");
  if (clip.flow_account_id) await countFlowUse(admin, owner, clip.flow_account_id, now);
  return { status: "READY" as const };
}

async function countFlowUse(admin: SupabaseClient, owner: string, flowAccountId: string, now: Date) {
  const today = bangkokDate(now);
  const row = check(await admin.from("flow_accounts").select("clips_today,clips_today_on").eq("owner_id", owner).eq("id", flowAccountId).maybeSingle(), "flow_accounts_unavailable") as
    { clips_today: number; clips_today_on: string | null } | null;
  if (!row) return;
  const clipsToday = (row.clips_today_on === today ? row.clips_today : 0) + 1;
  check(await admin.from("flow_accounts").update({ clips_today: clipsToday, clips_today_on: today, updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("id", flowAccountId), "flow_account_not_saved");
}

/** A clip the worker gave up on (timed out, or skipped after a late no-credit banner) although Flow made it: back to GENERATING briefly so its MP4 can be uploaded by hand (--recover). */
export async function reopenMissedClip(admin: SupabaseClient, owner: string, clipId: string, now = new Date()) {
  const rows = check(await admin.from("flow_clips").update({ status: "GENERATING", error: null, lease_until: new Date(now.getTime() + 15 * 60_000).toISOString(), updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("id", clipId).or("status.eq.SKIPPED_NO_CREDIT,and(status.eq.FAILED,or(error.like.NEW_VIDEO_TIMEOUT%,error.like.WORKER_LOST%,error.like.UPLOAD_FAILED%))").select("id"), "flow_clip_not_saved") as unknown[] | null;
  if (!rows?.length) throw new Error("CLIP_NOT_RECOVERABLE");
}
export async function failClip(admin: SupabaseClient, owner: string, input: { clipId: string; reason: string; notStarted: boolean }) {
  const now = new Date().toISOString();
  const quiet = input.reason === "NO_CREDIT" || input.reason === "DRY_RUN";
  // The same screen problem twice in a row (10 Nov: IMAGE_INPUT_NOT_FOUND every 40 seconds) stops the clip instead of
  // opening Flow again and again; the clip's owner (product clip, drama) decides when to try once more.
  let repeated = false;
  if (input.notStarted && !quiet) {
    const row = await admin.from("flow_clips").select("error").eq("owner_id", owner).eq("id", input.clipId).maybeSingle();
    const before = (row.data as { error: string | null } | null)?.error;
    // 28 Dec: "no video" may come with Meta's own sentence, different each time: the code alone is compared.
    repeated = input.reason.startsWith("META_NO_VIDEO") ? !!before?.startsWith("ยังไม่ได้สร้าง: META_NO_VIDEO") : before === `ยังไม่ได้สร้าง: ${input.reason}`.slice(0, 300);
  }
  const patch = input.notStarted && !repeated
    // Back in the queue, but the reason stays visible until the clip is made (the worker log is on another computer).
    ? { status: "QUEUED", flow_account_id: null, lease_until: null, error: quiet ? null : `ยังไม่ได้สร้าง: ${input.reason}`.slice(0, 300), updated_at: now }
    : { status: "FAILED", lease_until: null, error: input.reason.slice(0, 300), updated_at: now };
  check(await admin.from("flow_clips").update(patch).eq("owner_id", owner).eq("id", input.clipId).eq("status", "GENERATING"), "flow_clip_not_saved");
}

export async function markExhausted(admin: SupabaseClient, owner: string, flowAccountId: string, now = new Date()) {
  check(await admin.from("flow_accounts").update({ exhausted_on: bangkokDate(now), updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("id", flowAccountId), "flow_account_not_saved");
}

/** After a pass: queued clips that no Google account with credits left may make are skipped; what was made stays. */
export async function finishWithoutCredits(admin: SupabaseClient, owner: string, now = new Date()) {
  const result = await admin.rpc("skip_unreachable_flow_clips", { p_owner: owner, p_today: bangkokDate(now) });
  if (result.error) throw new Error("flow_clips_unavailable");
  return { skipped: Number(result.data ?? 0) };
}

// ---------------------------------------------------------------- Library (owner)

export interface LibraryClip {
  id: string; tiktok_account_id: string; product_id: string | null; kind: "GROWTH" | "AFFILIATE" | "DRAMA"; title: string; caption: string;
  hashtags: string[]; status: FlowClipStatus; error: string | null; ready_at: string | null; scheduled_at: string | null; posted_at: string | null;
  post_url: string | null; duration_seconds: number | null; width: number | null; height: number | null; created_at: string; flow_account_id: string | null;
  video_sha256: string | null;
}

/** Promo clips (the clip studio). Drama has its own menu: shots (DRAMA_SHOT) and cut episodes (DRAMA) never show here. */
export const PROMO_KINDS = ["GROWTH", "AFFILIATE"] as const;
export type LibraryKind = "GROWTH" | "AFFILIATE" | "DRAMA";

export async function listTodayClips(client: SupabaseClient, owner: string, accountId?: string, now = new Date()) {
  const { start, end } = bangkokDayRange(bangkokDate(now));
  let query = client.from("flow_clips").select(LIBRARY_COLUMNS).eq("owner_id", owner).in("kind", PROMO_KINDS).gte("created_at", start).lt("created_at", end)
    .order("created_at", { ascending: true });
  if (accountId) query = query.eq("tiktok_account_id", accountId);
  return check(await query, "flow_clips_unavailable") as LibraryClip[];
}
export interface LiveClip { id: string; title: string; status: FlowClipStatus; error: string | null; created_at: string; updated_at: string; ready_at: string | null }
export interface LiveClipProgress { clips: LiveClip[]; lastSeen: string | null; progress: FlowProgress | null; now: string }
/** Today's clips plus recent unfinished ones (a batch queued last night is still running), oldest first. */
export async function liveClipProgress(client: SupabaseClient, owner: string, accountId: string, now = new Date()): Promise<LiveClipProgress> {
  const { start } = bangkokDayRange(bangkokDate(now));
  const columns = "id,title,status,error,created_at,updated_at,ready_at";
  const [today, open, worker] = await Promise.all([
    client.from("flow_clips").select(columns).eq("owner_id", owner).eq("tiktok_account_id", accountId).in("kind", PROMO_KINDS).gte("created_at", start).order("created_at", { ascending: true }).limit(60),
    client.from("flow_clips").select(columns).eq("owner_id", owner).eq("tiktok_account_id", accountId).in("kind", PROMO_KINDS).in("status", ["QUEUED", "GENERATING"]).lt("created_at", start)
      .order("created_at", { ascending: true }).limit(30),
    workerStatus(client, owner),
  ]);
  const clips = [...(check(open, "flow_clips_unavailable") ?? []), ...(check(today, "flow_clips_unavailable") ?? [])] as LiveClip[];
  return { clips, lastSeen: worker.lastSeen, progress: worker.progress, now: now.toISOString() };
}
export async function listLibrary(client: SupabaseClient, owner: string, accountId?: string, kinds: readonly LibraryKind[] = PROMO_KINDS) {
  let query = client.from("flow_clips").select(LIBRARY_COLUMNS).eq("owner_id", owner).in("status", LIBRARY_STATUSES).in("kind", kinds)
    .order("scheduled_at", { ascending: true, nullsFirst: false }).order("ready_at", { ascending: true }).limit(200);
  if (accountId) query = query.eq("tiktok_account_id", accountId);
  return check(await query, "flow_clips_unavailable") as LibraryClip[];
}

async function libraryClip(admin: SupabaseClient, owner: string, id: string, keptDrama = false) {
  const clip = check(await admin.from("flow_clips").select("id,kind,status,storage_path,video_bytes").eq("owner_id", owner).eq("id", id).maybeSingle(), "flow_clips_unavailable") as
    { id: string; kind: string; status: FlowClipStatus; storage_path: string | null; video_bytes: number | null } | null;
  const kept = keptDrama && clip?.kind === "DRAMA" && clip.status === "POSTED";
  if (!clip || !(kept || LIBRARY_STATUSES.includes(clip.status)) || !clip.storage_path) throw new Error("CLIP_NOT_IN_LIBRARY");
  return clip as { id: string; kind: string; status: FlowClipStatus; storage_path: string; video_bytes: number | null };
}

/** A short-lived link for watching a library clip, or a posted drama episode (its cut is kept so the season can be rewatched). */
export async function clipSignedUrl(admin: SupabaseClient, owner: string, id: string, download: boolean, enforceBudget = false) {
  const clip = await libraryClip(admin, owner, id, true);
  // 20 Dec: every Storage read of a clip counts toward the cycle's video budget; the browser is refused past it.
  if (!(await spendVideoEgress(admin, clip.video_bytes, enforceBudget))) throw new Error("VIDEO_BUDGET_REACHED");
  // The page's player fetches this link when the page opens and keeps reading parts of it while playing: a 10-minute
  // link stopped a clip after ~2 s when the owner pressed play later (10 Nov). Four hours covers an open tab.
  const signed = await admin.storage.from(BUCKET).createSignedUrl(clip.storage_path, download ? 600 : 4 * 3600, download ? { download: `viralflow-${id.slice(0, 8)}.mp4` } : undefined);
  if (signed.error || !signed.data) throw new Error("VIDEO_UNAVAILABLE");
  return signed.data.signedUrl;
}

/** The library MP4 itself, for sending to TikTok from the server (never through the browser). */
export async function clipVideo(admin: SupabaseClient, owner: string, id: string) {
  const clip = check(await admin.from("flow_clips").select("id,status,storage_path,tiktok_account_id,video_bytes").eq("owner_id", owner).eq("id", id).maybeSingle(), "flow_clips_unavailable") as
    { id: string; status: FlowClipStatus; storage_path: string | null; tiktok_account_id: string; video_bytes: number | null } | null;
  if (!clip || !LIBRARY_STATUSES.includes(clip.status) || !clip.storage_path) throw new Error("CLIP_NOT_IN_LIBRARY");
  const file = await countedDownload(admin, BUCKET, clip.storage_path);
  if (file.error || !file.data) throw new Error("VIDEO_UNAVAILABLE");
  return { tiktokAccountId: clip.tiktok_account_id, bytes: new Uint8Array(await file.data.arrayBuffer()) };
}

export async function scheduleClip(admin: SupabaseClient, owner: string, id: string, at: string | null) {
  await libraryClip(admin, owner, id);
  check(await admin.from("flow_clips").update({ status: at ? "SCHEDULED" : "READY", scheduled_at: at, updated_at: new Date().toISOString() })
    .eq("owner_id", owner).eq("id", id).in("status", LIBRARY_STATUSES), "flow_clip_not_saved");
}

/**
 * Posted (or thrown away): the MP4 is deleted from Storage straight away; the row stays for counts and results.
 * A posted drama episode is the exception: its cut (about 12 MB) is kept so the owner can rewatch the season.
 */
export async function closeClip(admin: SupabaseClient, owner: string, id: string, outcome: { posted: true; url: string | null } | { posted: false }, now = new Date()) {
  const clip = await libraryClip(admin, owner, id);
  if (outcome.posted && clip.kind === "DRAMA") {
    check(await admin.from("flow_clips").update({ status: "POSTED", posted_at: now.toISOString(), post_url: outcome.url, updated_at: now.toISOString() })
      .eq("owner_id", owner).eq("id", id).in("status", LIBRARY_STATUSES), "flow_clip_not_saved");
    return;
  }
  const removed = await admin.storage.from(BUCKET).remove([clip.storage_path]);
  if (removed.error) throw new Error("VIDEO_NOT_DELETED");
  check(await admin.from("flow_clips").update({
    status: outcome.posted ? "POSTED" : "DISCARDED", posted_at: outcome.posted ? now.toISOString() : null, post_url: outcome.posted ? outcome.url : null,
    storage_path: null, file_deleted_at: now.toISOString(), updated_at: now.toISOString(),
  }).eq("owner_id", owner).eq("id", id).in("status", LIBRARY_STATUSES), "flow_clip_not_saved");
}

/**
 * Once TikTok confirms a draft reached the owner's app, the library copy is no longer needed: the clip is closed as
 * posted and its MP4 deleted. Matched by the MP4 hash the draft was sent with. Returns the ids removed.
 */
export async function closeDeliveredDraftClips(admin: SupabaseClient, owner: string, accountId: string, hashes: string[]) {
  if (!hashes.length) return [];
  const clips = check(await admin.from("flow_clips").select("id").eq("owner_id", owner).eq("tiktok_account_id", accountId)
    .in("video_sha256", hashes).in("status", LIBRARY_STATUSES).not("storage_path", "is", null), "flow_clips_unavailable") as Array<{ id: string }> | null;
  const removed: string[] = [];
  for (const clip of clips ?? []) {
    try { await closeClip(admin, owner, clip.id, { posted: true, url: null }); removed.push(clip.id); }
    catch { /* Left in the library; the next status check or page load tries again. */ }
  }
  return removed;
}

/**
 * Marks a library clip as being posted to TikTok so a double click cannot post it twice; a mark older than ten minutes
 * (the request died) can be taken again. Returns what the post needs, or throws when the clip is busy or gone.
 */
export async function claimPrivatePost(admin: SupabaseClient, owner: string, id: string, marker: string, now = new Date()) {
  const stale = new Date(now.getTime() - 10 * 60_000).toISOString();
  const rows = check(await admin.from("flow_clips").update({ error: marker, updated_at: now.toISOString() })
    .eq("owner_id", owner).eq("id", id).in("status", LIBRARY_STATUSES).not("storage_path", "is", null)
    .or(`error.is.null,error.neq.${marker},updated_at.lt.${stale}`)
    .select("id,kind,caption,hashtags,tiktok_account_id"), "flow_clip_not_saved") as
    Array<{ id: string; kind: "GROWTH" | "AFFILIATE"; caption: string; hashtags: string[]; tiktok_account_id: string }> | null;
  if (!rows?.length) throw new Error("CLIP_BUSY_OR_GONE");
  return rows[0];
}

/** Sets or clears the clip's post note (null when the post never reached TikTok, so it can simply be tried again). */
export async function notePrivatePost(admin: SupabaseClient, owner: string, id: string, note: string | null) {
  check(await admin.from("flow_clips").update({ error: note, updated_at: new Date().toISOString() })
    .eq("owner_id", owner).eq("id", id).in("status", LIBRARY_STATUSES), "flow_clip_not_saved");
}
