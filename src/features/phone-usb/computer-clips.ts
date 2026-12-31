import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppPlan, AppPlanItem, AppPlanProduct } from "./app-plan";

/**
 * 31 Dec 2026 ("คอมทำคลิป มือถือโพสต์"): the clips of a phone's plan made by the owner's computer, the normal way
 * (createProductClip, Meta AI in Chrome, cut by the clip maker). The rows carry rotation.appPlan and hold, and no rotation.plan,
 * so the computer's own auto-post never counts, hands out or replaces them. Finished clips that were never posted go first.
 */
export type ComputerLook = { state: "MAKING" } | { state: "FAILED"; why: string }
  | { state: "READY"; clip: { clipId: string; sha256: string; bytes: number }; /** Meta AI's last answer about this file, asked in the computer's Chrome. */ word?: string; why?: string };
export interface ComputerTools {
  /** A finished clip never posted on TikTok, with its product; null: none left. */
  made(admin: SupabaseClient, owner: string, plan: AppPlan, used: string[], now: Date): Promise<{ row: string; product: AppPlanProduct } | null>;
  make(admin: SupabaseClient, owner: string, plan: AppPlan, item: AppPlanItem, product: AppPlanProduct, now: Date): Promise<{ row: string; caption: string; hashtags: string[] }>;
  look(admin: SupabaseClient, owner: string, row: string): Promise<ComputerLook>;
  /** The product check, asked (again) in the computer's Chrome. */
  ask(admin: SupabaseClient, owner: string, row: string, plan: string): Promise<void>;
  drop(admin: SupabaseClient, owner: string, row: string): Promise<void>;
}
/** A product TikTok showed from this owner in the last week rests; older ones may come again with another clip. */
const POSTED_REST_MS = 7 * 86_400_000;
/** Seen to show another look, or never to be posted, with no mark in the database. */
const NEVER = ["9d348019", "be678db0"];
const SHOP_PHOTO = /^https:\/\/[a-z0-9.-]+\.(?:ibyteimg|byteimg|tiktokcdn|tiktokcdn-us|tiktokcdn-eu|susercontent)\.com\//i;
type Mark = Record<string, unknown> & { appPlan?: string };
/** Why a clip must not be posted. A double pick, or Shopee not selling it, says nothing against the clip on TikTok. */
async function heldFor(error: string | null, why: string | null) {
  const { DUPLICATE_HOLD } = await import("@/features/affiliate/rotation");
  return why || (error && !error.startsWith(DUPLICATE_HOLD) && !error.startsWith("Shopee Affiliate ไม่มีสินค้านี้") ? error : null);
}
async function changeMark(admin: SupabaseClient, owner: string, row: string, change: (mark: Mark) => Mark) {
  const read = await admin.from("product_link_clips").select("script").eq("owner_id", owner).eq("id", row).maybeSingle();
  const script = (read.data as { script: Record<string, unknown> & { rotation?: Mark | null } } | null)?.script;
  if (read.error || !script) throw new Error("product_clips_unavailable");
  const saved = await admin.from("product_link_clips").update({ script: { ...script, rotation: change(script.rotation ?? {}) } }).eq("owner_id", owner).eq("id", row);
  if (saved.error) throw new Error("product_clip_not_saved");
}

const made: ComputerTools["made"] = async (admin, owner, plan, used, now) => {
  const [rotation, { heldLately, PAUSED_PRODUCTS }, { mayBeOut }] = await Promise.all([import("@/features/affiliate/rotation"), import("./app-plan"), import("./service")]);
  const read = await admin.from("product_link_clips").select("id,final_clip_id,external_id,title,product_url,posts,caption:script->>caption,hashtags:script->hashtags,shopee:script->shopee,error:script->rotation->>error,why:script->rotation->>holdWhy,hold:script->rotation->>hold,app:script->rotation->>appPlan,of:script->rotation->>plan,ok:script->rotation->checked->>ok")
    .eq("owner_id", owner).eq("platform", "TIKTOK").in("status", ["REVIEW", "APPROVED"]).not("final_clip_id", "is", null).order("created_at", { ascending: false }).limit(150);
  if (read.error) throw new Error("product_clips_unavailable");
  type Row = { id: string; final_clip_id: string; external_id: string | null; title: string; product_url: string | null; posts: unknown; caption: string | null; hashtags: string[] | null; shopee: AppPlanProduct["shopee"] | null;
    error: string | null; why: string | null; hold: string | null; app: string | null; of: string | null; ok: string | null };
  const running = await rotation.readRotation(admin, owner), current = running && (await import("@/features/affiliate/rotation-plan")).planRunning(running) ? running.id : null;
  const no = new Set([...used, ...PAUSED_PRODUCTS, ...await rotation.tiktokRefused(admin, owner, now), ...await heldLately(admin, owner, now)]);
  const rows: Row[] = [];
  for (const r of (read.data ?? []) as unknown as Row[]) {
    if (!r.external_id || !r.caption || no.has(r.external_id) || r.ok === "false" || (r.hold === "true" && !r.app) || (current && r.of === current) || (Array.isArray(r.posts) && r.posts.length)) continue;
    if ([...NEVER, ...rotation.HOLD_LOOK_CLIPS].some(p => r.id.startsWith(p) || r.final_clip_id.startsWith(p)) || await heldFor(r.error, r.why)) continue;
    rows.push(r);
  }
  if (!rows.length) return null;
  // Any TikTok post of the clip that is out, may be out or still waits; and any of the product in the last week.
  const jobs = () => admin.from("phone_post_jobs").select("clip_id,status,note,tiktokId:product->>tiktokId,from:product->>fromClip").eq("owner_id", owner).eq("platform", "tiktok").eq("live", true);
  const reads = await Promise.all([jobs().in("clip_id", rows.map(r => r.final_clip_id)).limit(500), jobs().not("product->>fromClip", "is", null).limit(500),
    jobs().in("status", ["POSTED", "QUEUED", "RUNNING"]).gte("updated_at", new Date(now.getTime() - POSTED_REST_MS).toISOString()).limit(1000)]);
  if (reads.some(r => r.error)) throw new Error("phone_jobs_unavailable");
  type Job = { clip_id: string; status: string; note: string | null; tiktokId: string | null; from: string | null };
  const [byClip, byFile, lately] = reads.map(r => (r.data ?? []) as unknown as Job[]), out = (j: Job) => ["POSTED", "QUEUED", "RUNNING"].includes(j.status) || mayBeOut(j.note);
  const clips = new Set([...byClip.filter(out).map(j => j.clip_id), ...byFile.filter(out).map(j => j.from)]), products = new Set(lately.map(j => j.tiktokId));
  const left = rows.filter(r => !clips.has(r.final_clip_id) && !products.has(r.external_id));
  if (!left.length) return null;
  const [files, shop] = await Promise.all([admin.from("flow_clips").select("id,video_sha256,video_bytes,local_path,local_removed_at").eq("owner_id", owner).in("id", left.map(r => r.final_clip_id)),
    admin.from("tiktok_shop_products").select("product_id,image_url,category").eq("owner_id", owner).in("product_id", left.map(r => r.external_id!))]);
  if (files.error || shop.error) throw new Error("flow_clips_unavailable");
  const { MAX_CLIP_BYTES } = await import("./phone-files");
  const here = new Set(((files.data ?? []) as { id: string; video_sha256: string | null; video_bytes: number | null; local_path: string | null; local_removed_at: string | null }[])
    .filter(f => f.video_sha256 && f.video_bytes && f.video_bytes <= MAX_CLIP_BYTES && f.local_path && !f.local_removed_at).map(f => f.id));
  for (const r of left) {
    const p = ((shop.data ?? []) as { product_id: string; image_url: string | null; category: string | null }[]).find(s => s.product_id === r.external_id);
    if (!here.has(r.final_clip_id) || !p?.image_url || !SHOP_PHOTO.test(p.image_url)) continue;
    await changeMark(admin, owner, r.id, mark => ({ ...mark, appPlan: plan.id }));
    return { row: r.id, product: { id: r.external_id!, title: r.title.slice(0, 300), url: r.product_url, photo: p.image_url, category: p.category, caption: r.caption!, hashtags: r.hashtags ?? [],
      ...(r.shopee?.itemId && !r.error?.startsWith("Shopee Affiliate") ? { shopee: r.shopee } : {}) } };
  }
  return null;
};

const make: ComputerTools["make"] = async (admin, owner, plan, item, product, now) => {
  const [{ createProductClip }, { factsFromTitle }, { pickedPhotos }] = await Promise.all([import("@/features/product-links/service"), import("@/features/tiktok-shop/items"), import("@/features/affiliate/photo-pick")]);
  const shop = (await admin.from("tiktok_shop_products").select("id,price,original_price").eq("owner_id", owner).eq("product_id", product.id).limit(1).maybeSingle()).data as { id: string; price: number | null; original_price: number | null } | null;
  const clip = await createProductClip(admin, owner, { tiktokAccountId: item.accountId, platform: "TIKTOK", source: "TIKTOK_SHOP", link: product.url ?? "", productUrl: product.url, externalId: product.id, title: product.title,
    facts: factsFromTitle(product.title, 6), lengthSeconds: 10, shotSeconds: 10, category: product.category, variant: item.clips, uploads: [],
    imageUrls: await pickedPhotos(admin, owner, product.id, product.photo, now).catch(() => [product.photo]), offer: shop ? { price: shop.price, originalPrice: shop.original_price } : null }, now);
  if (shop) await admin.from("tiktok_shop_products").update({ clip_id: clip.id, updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", shop.id);
  const saved = await admin.from("product_link_clips").update({ script: { ...clip.script, ...(product.shopee ? { shopee: { ...product.shopee, at: now.toISOString() } } : {}), rotation: { hold: true, appPlan: plan.id } } }).eq("owner_id", owner).eq("id", clip.id);
  if (saved.error) throw new Error("product_clip_not_saved");
  return { row: clip.id, caption: clip.script.caption, hashtags: clip.script.hashtags };
};

const look: ComputerTools["look"] = async (admin, owner, row) => {
  const read = await admin.from("product_link_clips").select("status,error,final_clip_id,held:script->rotation->>error,why:script->rotation->>holdWhy,ok:script->rotation->checked->>ok,mcClip:script->rotation->metaCheck->>clipId,word:script->rotation->metaCheck->>word,said:script->rotation->metaCheck->>why")
    .eq("owner_id", owner).eq("id", row).maybeSingle();
  if (read.error) throw new Error("product_clips_unavailable");
  const r = read.data as { status: string; error: string | null; final_clip_id: string | null; held: string | null; why: string | null; ok: string | null; mcClip: string | null; word: string | null; said: string | null } | null;
  if (!r) return { state: "FAILED", why: "คลิปถูกลบแล้ว" };
  const held = await heldFor(r.held, r.why);
  if (held || r.ok === "false") return { state: "FAILED", why: held || "ตรวจแล้วไม่ตรงสินค้า" };
  if (["FAILED", "REJECTED"].includes(r.status)) return { state: "FAILED", why: r.error || "คอมทำคลิปไม่สำเร็จ" };
  if (!r.final_clip_id) return { state: "MAKING" };
  const file = await admin.from("flow_clips").select("video_sha256,video_bytes").eq("owner_id", owner).eq("id", r.final_clip_id).maybeSingle();
  if (file.error) throw new Error("flow_clips_unavailable");
  const f = file.data as { video_sha256: string | null; video_bytes: number | null } | null;
  if (!f?.video_sha256 || !f.video_bytes) return { state: "FAILED", why: "ไม่พบไฟล์คลิป" };
  return { state: "READY", clip: { clipId: r.final_clip_id, sha256: f.video_sha256, bytes: Number(f.video_bytes) }, ...(r.mcClip === r.final_clip_id && r.word ? { word: r.word, why: r.said ?? undefined } : {}) };
};

const ask: ComputerTools["ask"] = async (admin, owner, row, plan) => {
  await changeMark(admin, owner, row, ({ metaCheck: _m, ...mark }) => { void _m; return { ...mark, appPlan: plan, metaCheckAsk: true }; });
  (await import("@/features/affiliate/meta-check")).checkWaits(owner);
};
/** The plan was stopped: a clip not made yet is not made (service.ts produceStep drops its open takes). */
const drop: ComputerTools["drop"] = async (admin, owner, row) => {
  const open = (await admin.from("product_link_clips").select("id").eq("owner_id", owner).eq("id", row).is("final_clip_id", null).maybeSingle()).data;
  if (open) await changeMark(admin, owner, row, mark => ({ ...mark, error: "ยกเลิก: หยุดแผนในมือถือ" }));
};
export const COMPUTER: ComputerTools = { made, make, look, ask, drop };

/** For a practice plan with one named clip (app-plan.ts testClip): read only, nothing is marked. Posted before is fine, it is never posted here.
 * Its file must be on this PC already, (fetchTrialFile), so it may be of another account that makes clips here. */
export async function trialClip(admin: SupabaseClient, clipId: string): Promise<{ owner: string; row: string; product: AppPlanProduct } | null> {
  const kept = await admin.from("flow_clips").select("owner_id,video_bytes").eq("id", clipId).maybeSingle();
  if (kept.error) throw new Error("flow_clips_unavailable");
  const file = kept.data as { owner_id: string; video_bytes: number | null } | null, owner = file?.owner_id ?? "";
  if (!file?.video_bytes || !(await import("./phone-files")).hasClipFile(clipId, Number(file.video_bytes))) return null;
  const read = await admin.from("product_link_clips").select("id,external_id,title,product_url,caption:script->>caption,hashtags:script->hashtags,shopee:script->shopee,error:script->rotation->>error").eq("owner_id", owner).eq("platform", "TIKTOK").eq("final_clip_id", clipId).limit(1).maybeSingle();
  if (read.error) throw new Error("product_clips_unavailable");
  const r = read.data as { id: string; external_id: string | null; title: string; product_url: string | null; caption: string | null; hashtags: string[] | null; shopee: AppPlanProduct["shopee"] | null; error: string | null } | null;
  if (!r?.external_id || !r.caption) return null;
  const shop = await admin.from("tiktok_shop_products").select("image_url,category").eq("owner_id", owner).eq("product_id", r.external_id).limit(1).maybeSingle();
  if (shop.error) throw new Error("product_clips_unavailable");
  const p = shop.data as { image_url: string | null; category: string | null } | null;
  if (!p?.image_url || !SHOP_PHOTO.test(p.image_url)) return null;
  return { owner, row: r.id, product: { id: r.external_id, title: r.title.slice(0, 300), url: r.product_url, photo: p.image_url, category: p.category, caption: r.caption, hashtags: r.hashtags ?? [], ...(r.shopee?.itemId && !r.error?.startsWith("Shopee Affiliate") ? { shopee: r.shopee } : {}) } };
}
/** The clip's own file, unless this PC has it: one download from the clip store, once. */
export async function fetchTrialFile(admin: SupabaseClient, clipId: string) {
  const { hasClipFile, saveClipFile, MAX_CLIP_BYTES } = await import("./phone-files");
  const read = await admin.from("flow_clips").select("video_sha256,video_bytes,storage_path").eq("id", clipId).maybeSingle();
  if (read.error) throw new Error("flow_clips_unavailable");
  const f = read.data as { video_sha256: string | null; video_bytes: number | null; storage_path: string | null } | null, bytes = Number(f?.video_bytes ?? 0);
  if (!f?.video_sha256 || !bytes || bytes > MAX_CLIP_BYTES) throw new Error("CLIP_NOT_IN_LIBRARY");
  if (hasClipFile(clipId, bytes)) return;
  if (!f.storage_path) throw new Error("VIDEO_UNAVAILABLE");
  const file = await (await import("@/lib/storage-egress")).countedDownload(admin, "video-assets", f.storage_path);
  if (file.error || !file.data) throw new Error("VIDEO_UNAVAILABLE");
  await saveClipFile({ clipId, sha256: f.video_sha256, bytes }, new Uint8Array(await file.data.arrayBuffer()));
}
