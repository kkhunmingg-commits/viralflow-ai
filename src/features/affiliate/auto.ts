import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type BestPick, chooseMostSellable } from "@/features/tiktok-shop/best-picks";
import { fillShowcaseLinks, sellableShowcase } from "@/features/tiktok-shop/catalog";
import { factsFromTitle } from "@/features/tiktok-shop/items";
import { createProductClip, furnitureNeedsSize, queueTikTokSizeLookup, TIKTOK_SIZE_LOOKUP } from "@/features/product-links/service";
import { isReelsClip, scenesFor, type ClipLength, type ShotSeconds } from "@/features/product-links/script";
import { makeDownTheList } from "./make-run";
import { daySeed, riskyKind, spreadKinds } from "./variety";
import { lineIndex } from "./product-line";
import { intimateProduct } from "./shape-risk";

/**
 * 9 Dec (Lucky): the one-button affiliate flow. "เริ่ม" ranks the products that pay the owner a commission (TikTok Shop
 * showcase, read by the extension) from the best down, and queues a clip for the best ones that have no clip yet.
 * Ranking is the live's "smart" ranking (real discount, repeat-purchase type, price, units sold, rating, balanced
 * commission), one product per shop.
 * 11 Dec: supplements and skincare left out, at most a few products of one kind, and a small daily shift (variety.ts).
 */
export const RANK_SIZE = 30;
export const MAX_PER_RUN = 10;
/** A product whose clip ended like this may get a new clip. */
const RETRY_STATUSES = new Set(["FAILED", "REJECTED"]);

export interface RankedProduct extends BestPick { rank: number; clipStatus: string | null }

/** 10 Dec (Lucky: the ranking kept showing the same products): a product whose clip was passed rests this long, then comes back. */
// 20 Dec 20:48 (Lucky: "สินค้าที่ถูกลงไปแล้วให้ปรับเว้นแค่ 3 วันจากเดิม 7 วัน"): 3 days.
export const REST_DAYS = 3;
const PASSED = ["APPROVED", "PUBLISHING", "PUBLISHED"];

/** A product name compared for resting: letters and digits only, its first 40. Short names are never compared. */
export const restKey = (title: string | null | undefined) => { const key = String(title ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 40); return key.length >= 16 ? key : ""; };

export interface RestingProduct { id: string; title: string; backAt: string }

/** The ranking without the products that rest, plus the resting ones (soonest back first). */
export async function affiliateBoard(admin: SupabaseClient, owner: string, now = new Date(), only?: (productId: string) => boolean): Promise<{ ranking: RankedProduct[]; resting: RestingProduct[] }> {
  const products = await sellableShowcase(admin, owner, { light: true, now: now.getTime() });
  const since = new Date(now.getTime() - REST_DAYS * 86_400_000).toISOString();
  const passed = await admin.from("product_link_clips").select("id,external_id,title,reviewed_at").eq("owner_id", owner).in("status", PASSED).gte("reviewed_at", since).limit(2000);
  const rows = (passed.data ?? []) as Array<{ id: string; external_id: string | null; title: string | null; reviewed_at: string }>;
  // 27 Dec (YOOLE's dryer came back a day later under another TikTok listing number): the same name rests too.
  const byTitle = new Map<string, string>();
  const keep = (title: string | null | undefined, at: string) => { const key = restKey(title); if (key && !(byTitle.get(key)! > at)) byTitle.set(key, at); };
  for (const r of rows) keep(r.title, r.reviewed_at);
  const byClip = new Map(rows.map(r => [r.id, r.reviewed_at])), byProduct = new Map(rows.filter(r => r.external_id).map(r => [r.external_id!, r.reviewed_at]));
  // 17 Dec (Lucky: the Thames sofa was made again the same day): a clip deleted after it was posted from the phone left
  // nothing to rest on. A product posted from the phone in the last REST_DAYS rests too.
  const phone = await admin.from("phone_post_jobs").select("product,created_at").eq("owner_id", owner).eq("status", "POSTED").gte("created_at", since).limit(2000);
  for (const j of (phone.data ?? []) as Array<{ product: { tiktokId?: string; title?: string; shopeeTitle?: string; deleted?: boolean } | null; created_at: string }>) {
    keep(j.product?.title, j.created_at);
    keep(j.product?.shopeeTitle, j.created_at); // 28 Dec 15:52: the Shopee item's own name too (another listing of it)
    const id = j.product?.tiktokId;
    if (id && !(byProduct.get(id) && byProduct.get(id)! > j.created_at)) byProduct.set(id, j.created_at);
  }
  // 31 Dec: products a phone's own plan took (phone-usb/app-plan.ts) rest for the computer's plan too.
  for (const u of await import("@/features/phone-usb/app-plan").then(m => m.appPlanProducts(admin, owner, now.getTime())).catch(() => [])) { keep(u.title, u.at); if (!byProduct.has(u.id)) byProduct.set(u.id, u.at); }
  // 27 Dec (ANKER Space 2 timed out at Meta four times): a product whose clip failed 3 times in a day rests like a posted one.
  const failed = (await admin.from("product_link_clips").select("external_id,updated_at").eq("owner_id", owner).eq("status", "FAILED")
    .gte("updated_at", new Date(now.getTime() - 86_400_000).toISOString()).not("external_id", "is", null).limit(500)).data as Array<{ external_id: string; updated_at: string }> | null;
  const fails = new Map<string, string[]>();
  for (const f of failed ?? []) fails.set(f.external_id, [...(fails.get(f.external_id) ?? []), f.updated_at]);
  for (const [id, times] of fails) if (times.length >= 3 && !byProduct.has(id)) byProduct.set(id, times.sort().at(-1)!);
  // 28 Dec 11:14: another listing of the same product line (another scent or flavour) rests too.
  const lines = lineIndex([...rows.map(r => ({ title: r.title, value: r.reviewed_at })),
    ...((phone.data ?? []) as Array<{ product: { title?: string; shopeeTitle?: string } | null; created_at: string }>).flatMap(j => [{ title: j.product?.title, value: j.created_at }, { title: j.product?.shopeeTitle, value: j.created_at }])]);
  const lineAt = (title: string | null | undefined) => lines(title).sort().at(-1);
  // 28 Dec 18:45 (Vercel CPU): worked out once per product (it was asked two or three times).
  const passedMemo = new Map<string, string | undefined>();
  const passedAt = (p: { id: string; clip_id: string | null; product_id: string; title?: string | null }) => {
    if (!passedMemo.has(p.id)) passedMemo.set(p.id, passedAtNow(p));
    return passedMemo.get(p.id);
  };
  const passedAtNow = (p: { clip_id: string | null; product_id: string; title?: string | null }) => (p.clip_id ? byClip.get(p.clip_id) : undefined) ?? byProduct.get(p.product_id) ?? byTitle.get(restKey(p.title)) ?? lineAt(p.title);
  const resting = products.filter(p => passedAt(p)).map(p => ({ id: p.id, title: p.title, backAt: new Date(Date.parse(passedAt(p)!) + REST_DAYS * 86_400_000).toISOString() }))
    .sort((a, b) => a.backAt.localeCompare(b.backAt));
  // 15 Dec 21:15 (Lucky): quality first (reviews, discount, sales, stock), then commission (see sellScore).
  // 11 Dec (Lucky): no supplements or skincare (violation risk), varied kinds, a slightly different order each day.
  // 27 Dec 22:30 (Lucky): the RIFOAM vibration machine is never posted again.
  const NEVER = /RIFOAM.*(เครื่องสั่น|สั่น|vibration)|(เครื่องสั่น|vibration).*RIFOAM/i;
  // 28 Dec 13:23: no intimate product in an automatic pick or the search ahead (intimateProduct).
  // 28 Dec 17:52: nor a product whose first 30 letters another listing of another size, count or model shares (box-twins.ts).
  const twins = await import("./box-twins"), clashes = twins.boxTwinClashes(products);
  const open = products.filter(p => !passedAt(p) && !NEVER.test(p.title ?? "") && !intimateProduct(p.title) && !clashes.has(p.product_id) && !twins.unpinnable(p.title)), safe = open.filter(p => !riskyKind(p.title));
  // 28 Dec 11:14 (coordinator: VILILY and Hanky House were confirmed on Shopee, then fell out of the top 30): with only,
  // every product it lets through is ranked, in the usual order, not just the top 30.
  const base = (safe.length >= RANK_SIZE ? safe : open).filter(p => !only || only(p.product_id));
  const size = only ? Math.max(1, base.length) : RANK_SIZE;
  const spread = spreadKinds(chooseMostSellable(base, only ? size : RANK_SIZE * 8, { seed: daySeed(now) }), size)
    .map(p => ({ ...p, reason: p.reason.replace(" · ของใช้ซื้อซ้ำ (เดาจากชื่อ)", "") }));
  const linked = new Map((await fillShowcaseLinks(admin, owner, spread.map(p => p.product))).map(p => [p.id, p]));
  const picks = spread.map(p => ({ ...p, product: linked.get(p.product.id) ?? p.product }));
  const clipIds = picks.map(p => p.product.clip_id).filter((v): v is string => !!v);
  const clips = clipIds.length ? await admin.from("product_link_clips").select("id,status").eq("owner_id", owner).in("id", clipIds) : { data: [] };
  const status = new Map(((clips.data ?? []) as Array<{ id: string; status: string }>).map(c => [c.id, c.status]));
  // A clip passed more than REST_DAYS ago is history: the product is back and may get a new clip.
  const clipStatus = (id: string | null) => { const value = id ? status.get(id) ?? null : null; return value && PASSED.includes(value) ? null : value; };
  return { ranking: picks.map((p, i) => ({ ...p, rank: i + 1, clipStatus: clipStatus(p.product.clip_id) })), resting };
}

export async function affiliateRanking(admin: SupabaseClient, owner: string, now = new Date(), only?: (productId: string) => boolean): Promise<RankedProduct[]> {
  return (await affiliateBoard(admin, owner, now, only)).ranking;
}

export const needsClip = (p: Pick<RankedProduct, "clipStatus">) => !p.clipStatus || RETRY_STATUSES.has(p.clipStatus);

/** Queues clips for the best-ranked products without one, from rank 1 down. */
export async function startAffiliateRun(admin: SupabaseClient, owner: string,
  input: { tiktokAccountId: string; count: number; lengthSeconds: ClipLength; shotSeconds: ShotSeconds }, now = new Date()) {
  const ranking = await affiliateRanking(admin, owner, now);
  // 17 Dec (Lucky): a furniture product whose name gives no width × length × height has its size read from its product
  // page first (queueTikTokSizeLookup); one whose page had no size either (its clip failed) is skipped from then on.
  const noSize = (p: RankedProduct) => furnitureNeedsSize(p.product.title, p.product.category);
  const asked = Math.max(1, Math.min(MAX_PER_RUN, input.count));
  const titles: string[] = [];
  const run = await makeDownTheList(ranking.filter(needsClip), asked, p => noSize(p) && (!!p.clipStatus || !TIKTOK_SIZE_LOOKUP), async pick => {
    const p = pick.product;
    const clip = noSize(pick)
      ? await queueTikTokSizeLookup(admin, owner, { tiktokAccountId: input.tiktokAccountId, lengthSeconds: input.lengthSeconds, shotSeconds: input.shotSeconds, product: p }, now)
      : await createProductClip(admin, owner, { tiktokAccountId: input.tiktokAccountId, platform: "TIKTOK", source: "TIKTOK_SHOP", link: p.product_url,
        productUrl: p.product_url, externalId: p.product_id, title: p.title, facts: factsFromTitle(p.title, 6), lengthSeconds: input.lengthSeconds, category: p.category,
        shotSeconds: input.shotSeconds, imageUrls: p.image_url ? [p.image_url] : [], uploads: [], offer: { price: p.price, originalPrice: p.original_price } }, now);
    await admin.from("tiktok_shop_products").update({ clip_id: clip.id, updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", p.id);
    titles.push(`#${pick.rank} ${p.title.slice(0, 30)}${noSize(pick) ? " (อ่านขนาดจากหน้าสินค้าก่อน)" : ""}`);
  });
  return { ranked: ranking.length, asked, made: run.made.length, titles, skippedNoSize: run.skipped.length,
    failed: run.failed.map(f => `#${f.item.rank} ${f.item.product.title.slice(0, 30)} (${f.reason})`),
    scenes: isReelsClip(input.lengthSeconds, input.shotSeconds) ? 7 : scenesFor(input.lengthSeconds, input.shotSeconds) };
}
