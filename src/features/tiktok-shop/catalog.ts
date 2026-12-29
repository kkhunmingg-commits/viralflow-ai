import { clipFailReason } from "@/features/affiliate/make-run";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createProductClip, furnitureNeedsSize, queueTikTokSizeLookup, TIKTOK_SIZE_LOOKUP } from "@/features/product-links/service";
import type { ClipLength } from "@/features/product-links/script";
import { cleanItems, factsFromTitle, tiktokImageUrl, tiktokProductUrl } from "./items";
import { BEST_PICK_COUNT, DEFAULT_PICK_POLICY, chooseBest, type Freshness, type PickPolicy } from "./best-picks";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";

/** One TikTok Shop product as the owner's list shows it. */
export interface TikTokShopProduct {
  id: string; product_id: string; title: string; shop_name: string | null; category: string | null;
  price: number | null; original_price: number | null; sold_count: number | null; rating: number | null; review_count: number | null;
  image_url: string | null; product_url: string; seen_at: string; picked_at: string | null; live: boolean; clip_id: string | null;
  commission: number | null; stock: number | null; in_showcase: boolean;
}
const COLUMNS = "id,product_id,title,shop_name,category,price,original_price,sold_count,rating,review_count,image_url,product_url,seen_at,picked_at,live,clip_id,commission,stock,in_showcase";
const missingTable = (error: { code?: string } | null) => !!error && ["42P01", "PGRST205"].includes(error.code ?? "");
const num = (v: unknown) => v === null || v === undefined ? null : Number(v);
const row = (r: Record<string, unknown>): TikTokShopProduct => ({ ...(r as unknown as TikTokShopProduct),
  price: num(r.price), original_price: num(r.original_price), sold_count: num(r.sold_count), rating: num(r.rating), review_count: num(r.review_count),
  commission: num(r.commission), stock: num(r.stock), in_showcase: r.in_showcase === true });

/**
 * Saves a pull from TikTok Shop: new products are added, known ones get today's numbers (the owner's picks stay).
 * Only what this read saw is written: a shop page has sales but no commission, the showcase has commission but no
 * sales, so neither wipes the other's numbers. A showcase read also clears the mark on products no longer in it.
 */
export async function importTikTokProducts(admin: SupabaseClient, owner: string, raw: readonly unknown[], now = new Date()) {
  const items = cleanItems(raw).slice(0, 2500);
  if (!items.length) return { saved: 0 };
  const at = now.toISOString();
  const rows = items.map(i => {
    const row: Record<string, unknown> = { owner_id: owner, product_id: i.productId, title: i.title, product_url: tiktokProductUrl(i), seen_at: at, updated_at: at };
    const image = tiktokImageUrl(i.image);
    if (image) row.image_url = image;
    if (i.shopName != null) row.shop_name = i.shopName;
    if (i.category != null) row.category = i.category;
    if (i.price != null) row.price = i.price;
    if (i.originalPrice != null) row.original_price = i.originalPrice;
    if (i.sold != null) row.sold_count = i.sold;
    if (i.rating != null) row.rating = i.rating;
    if (i.reviews != null) row.review_count = i.reviews;
    if (i.commission != null) row.commission = i.commission;
    if (i.stock != null) row.stock = i.stock;
    if (i.showcase) { row.in_showcase = true; row.showcase_seen_at = at; }
    return row;
  });
  // One upsert per set of columns, so a missing number is left as it was rather than written as null.
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) { const key = Object.keys(row).sort().join(","); groups.set(key, [...(groups.get(key) ?? []), row]); }
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += 200) {
      const result = await admin.from("tiktok_shop_products").upsert(group.slice(i, i + 200), { onConflict: "owner_id,product_id" });
      if (result.error) throw new Error(missingTable(result.error) ? "TIKTOK_TABLE_MISSING" : "TIKTOK_PRODUCTS_NOT_SAVED");
    }
  }
  return { saved: rows.length };
}

/** After a full showcase read (saved in parts within minutes): products it did not list are not in the showcase any more. */
export async function closeShowcaseRead(admin: SupabaseClient, owner: string, now = new Date()) {
  const before = new Date(now.getTime() - 15 * 60_000).toISOString();
  const result = await admin.from("tiktok_shop_products").update({ in_showcase: false }).eq("owner_id", owner).eq("in_showcase", true).lt("showcase_seen_at", before);
  if (result.error) throw new Error("TIKTOK_PRODUCTS_NOT_SAVED");
}

/** The owner's TikTok Shop products, best-selling first (picked ones are listed by the page separately). */
export async function listTikTokProducts(client: SupabaseClient, owner: string, limit = 300,
  { sort = "sold", commissionOnly = false }: { sort?: "sold" | "commission"; commissionOnly?: boolean } = {}) {
  let query = client.from("tiktok_shop_products").select(COLUMNS).eq("owner_id", owner);
  // Commission products only, and none that are sold out (they cannot be added to a LIVE basket or bought).
  if (commissionOnly) query = query.eq("in_showcase", true).gt("commission", 0).or("stock.is.null,stock.gt.0");
  query = sort === "commission"
    ? query.order("commission", { ascending: false, nullsFirst: false }).order("sold_count", { ascending: false, nullsFirst: false })
    : query.order("sold_count", { ascending: false, nullsFirst: false }).order("commission", { ascending: false, nullsFirst: false });
  const result = await query.limit(limit);
  if (result.error) { if (missingTable(result.error)) return { available: false, products: [] as TikTokShopProduct[] }; throw new Error("TIKTOK_PRODUCTS_UNAVAILABLE"); }
  return { available: true, products: (result.data ?? []).map(r => row(r as Record<string, unknown>)) };
}

/** The products Praew presents in the TikTok LIVE: the owner's picks that are switched on, newest pick first. */
export async function liveTikTokPicks(client: SupabaseClient, owner: string, limit = 12) {
  const result = await client.from("tiktok_shop_products").select(COLUMNS).eq("owner_id", owner).eq("live", true)
    .order("picked_at", { ascending: false, nullsFirst: false }).limit(limit);
  if (result.error) { if (missingTable(result.error)) return []; throw new Error("TIKTOK_PICKS_UNAVAILABLE"); }
  const picks = (result.data ?? []).map(r => row(r as Record<string, unknown>));
  // The facts the clip kept are what Praew may say about it too.
  const clipIds = picks.map(p => p.clip_id).filter((v): v is string => !!v);
  const clips = clipIds.length ? await client.from("product_link_clips").select("id,facts,image_paths").eq("owner_id", owner).in("id", clipIds) : { data: [] };
  const byClip = new Map(((clips.data ?? []) as Array<{ id: string; facts: unknown; image_paths: unknown }>).map(c => [c.id, c]));
  return picks.map(p => {
    const clip = p.clip_id ? byClip.get(p.clip_id) : undefined;
    const facts = Array.isArray(clip?.facts) ? clip.facts.map(String) : factsFromTitle(p.title);
    const imagePath = Array.isArray(clip?.image_paths) && typeof clip.image_paths[0] === "string" ? clip.image_paths[0] : null;
    return { ...p, facts, imagePath };
  });
}
/** What the LIVE Manager tab needs: each switched-on pick's TikTok product id, link and title, newest pick first. */
export async function liveBasket(client: SupabaseClient, owner: string, limit = 20) {
  const result = await client.from("tiktok_shop_products").select("product_id,title").eq("owner_id", owner).eq("live", true)
    .order("picked_at", { ascending: false, nullsFirst: false }).limit(limit);
  if (result.error) { if (missingTable(result.error)) return []; throw new Error("TIKTOK_PICKS_UNAVAILABLE"); }
  // LIVE Manager's "Product URL" box was checked (26 Nov) to accept this plain form; slugged links are not promised.
  return ((result.data ?? []) as Array<{ product_id: string; title: string }>)
    .map(r => ({ productId: r.product_id, url: tiktokProductUrl({ productId: r.product_id, url: null }), title: r.title }));
}
export type TikTokPick = Awaited<ReturnType<typeof liveTikTokPicks>>[number];

export async function setTikTokLive(admin: SupabaseClient, owner: string, ids: string[], live: boolean, now = new Date()) {
  if (!ids.length) return;
  const at = now.toISOString();
  const result = await admin.from("tiktok_shop_products").update({ live, updated_at: at, ...(live ? { picked_at: at } : {}) }).eq("owner_id", owner).in("id", ids);
  if (result.error) throw new Error("TIKTOK_PRODUCTS_NOT_SAVED");
}

/**
 * The owner picked these best-sellers: each one gets an automatic clip (same Flow pipeline as the link clips, TikTok
 * wording: "กดตะกร้าด้านล่าง") and goes into Praew's live list. A product that already has a clip only goes into the live.
 */
export async function pickTikTokProducts(admin: SupabaseClient, owner: string, input: { ids: string[]; tiktokAccountId: string; lengthSeconds: ClipLength; makeClips: boolean },
  now = new Date()) {
  const result = await admin.from("tiktok_shop_products").select(COLUMNS).eq("owner_id", owner).in("id", input.ids.slice(0, 20));
  if (result.error) throw new Error("TIKTOK_PRODUCTS_UNAVAILABLE");
  const products = (result.data ?? []).map(r => row(r as Record<string, unknown>));
  let made = 0; const failed: string[] = [];
  for (const p of products) {
    let clipId = p.clip_id;
    if (input.makeClips && !clipId && furnitureNeedsSize(p.title, p.category) && !TIKTOK_SIZE_LOOKUP) {
      failed.push(`${p.title.slice(0, 40)} (เฟอร์นิเจอร์ไม่มีขนาด ก×ย×ส ข้ามไป)`);
    } else if (input.makeClips && !clipId && furnitureNeedsSize(p.title, p.category)) {
      // 17 Dec (Lucky): furniture with no size in its name: its size is read from the product page first.
      try { clipId = (await queueTikTokSizeLookup(admin, owner, { tiktokAccountId: input.tiktokAccountId, lengthSeconds: input.lengthSeconds, product: p }, now)).id; made++; }
      catch (error) { failed.push(`${p.title.slice(0, 40)} (${clipFailReason(error)})`); }
    } else if (input.makeClips && !clipId) {
      try {
        const clip = await createProductClip(admin, owner, { tiktokAccountId: input.tiktokAccountId, platform: "TIKTOK", source: "TIKTOK_SHOP", link: p.product_url,
          productUrl: p.product_url, externalId: p.product_id, title: p.title, facts: factsFromTitle(p.title), lengthSeconds: input.lengthSeconds, category: p.category,
          imageUrls: p.image_url ? [p.image_url] : [], uploads: [], offer: { price: p.price, originalPrice: p.original_price } }, now);
        clipId = clip.id; made++;
      } catch (error) { failed.push(`${p.title.slice(0, 40)} (${clipFailReason(error)})`); }
    }
    const at = now.toISOString();
    await admin.from("tiktok_shop_products").update({ live: true, picked_at: at, updated_at: at, ...(clipId ? { clip_id: clipId } : {}) }).eq("owner_id", owner).eq("id", p.id);
  }
  return { picked: products.length, made, failed };
}

/**
 * 30 Nov: put the best showcase products into the live (see best-picks.ts) and take the rest out. Rank 1 gets the newest
 * picked_at, so the live list, the basket the extension fills and Praew's talk order all follow the ranking.
 */
/** 1 Dec: which products each auto pick chose (newest first, last 6 runs), so the next live rotates instead of repeating. */
export type PickHistory = { runs: Array<{ at: string; ids: string[]; early?: boolean; started?: boolean }> };
const historyPath = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/praew-live/pick-history.json`;
};
export const readPickHistory = async (admin: SupabaseClient, owner: string): Promise<PickHistory> =>
  (await readStateFile<PickHistory>(admin, historyPath(owner)).catch(() => null)) ?? { runs: [] };
/** The history, or (first run with rotation) what is in the live now as the last live. */
export async function pickHistory(admin: SupabaseClient, owner: string): Promise<PickHistory> {
  const history = await readPickHistory(admin, owner);
  if (!history.runs.length) {
    const live = (await admin.from("tiktok_shop_products").select("id").eq("owner_id", owner).eq("live", true)).data ?? [];
    if (live.length) history.runs.push({ at: "", ids: (live as Array<{ id: string }>).map(r => r.id) });
  }
  return history;
}
/** The rotation inputs for the next pick: the last two runs, and a seed that changes every run and every hour. */
export function freshnessFor(history: PickHistory, now = new Date()): Freshness {
  return { recent: history.runs.slice(0, 6).map(r => r.ids), seed: `${history.runs.length}:${history.runs[0]?.at ?? ""}:${now.toISOString().slice(0, 13)}` };
}

/**
 * early = picked ahead of the live (button / right after the last live), so the basket and Praew are ready before going live;
 * the next start then goes live with that pick (marked started) instead of picking again. Otherwise every start picks new.
 */
export async function autoPickLive(admin: SupabaseClient, owner: string, count = BEST_PICK_COUNT, policy: PickPolicy = DEFAULT_PICK_POLICY, now = new Date(), early = false) {
  const products = await sellableShowcase(admin, owner);
  const history = await pickHistory(admin, owner);
  const top = history.runs[0];
  if (!early && top?.early && !top.started && now.getTime() - Date.parse(top.at) < 12 * 3600_000) {
    const byId = new Map(products.map(p => [p.id, p]));
    const kept = top.ids.map(id => byId.get(id)).filter((p): p is TikTokShopProduct => !!p);
    if (kept.length >= Math.min(count, top.ids.length)) {
      await saveStateFile(admin, historyPath(owner), { runs: [{ ...top, started: true }, ...history.runs.slice(1)] }, "PICK_HISTORY_NOT_SAVED").catch(() => {});
      return chooseBest(kept, count, policy);
    }
  }
  const picks = chooseBest(products, count, policy, freshnessFor(history, now));
  if (!picks.length) return picks;   // nothing sellable read yet: keep whatever is in the live
  await saveStateFile(admin, historyPath(owner), { runs: [{ at: now.toISOString(), ids: picks.map(p => p.product.id), early }, ...history.runs].slice(0, 8) }, "PICK_HISTORY_NOT_SAVED")
    .catch(error => console.error("[best-picks] history not saved", error));
  const chosen = new Set(picks.map(p => p.product.id));
  const off = (await admin.from("tiktok_shop_products").select("id").eq("owner_id", owner).eq("live", true)).data ?? [];
  await setTikTokLive(admin, owner, (off as Array<{ id: string }>).map(r => r.id).filter(id => !chosen.has(id)), false, now);
  for (let i = 0; i < picks.length; i++) {
    const at = new Date(now.getTime() - i * 1000).toISOString();
    const r = await admin.from("tiktok_shop_products").update({ live: true, picked_at: at, updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", picks[i].product.id);
    if (r.error) throw new Error("TIKTOK_PRODUCTS_NOT_SAVED");
  }
  return picks;
}

// 20 Dec (Supabase free egress): the whole showcase is ~3,800 rows (~3 MB) and the affiliate page read it on every
// re-render. The ranking needs no picture, link or dates (fillShowcaseLinks adds them to the few products shown), and a
// warm server keeps the list while the showcase's newest change and size stay the same (checked with a 1-row query).
const LIGHT_COLUMNS = "id,product_id,title,shop_name,category,price,original_price,sold_count,rating,review_count,clip_id,commission,stock";
// 29 Dec: every made clip marks its product (updated_at), and each time the whole list (~2,000 rows, 1 MB) was read again,
// about 130 times a day. Now only the rows changed since the last read come over; the whole list again when the number of
// showcase products changed, many rows changed (a new showcase read) or the kept list is 6 hours old.
const SHOWCASE_CACHE_MS = 6 * 3600_000, SHOWCASE_DELTA_MAX = 200;
const showcaseCache = new Map<string, { count: number; newest: string; at: number; seen: number; products: TikTokShopProduct[] }>();
const sellable = (p: TikTokShopProduct) => (p.commission ?? 0) > 0 && (p.stock === null || p.stock === undefined || p.stock > 0);

/** Every showcase product with commission and stock (the whole showcase, not only the 1,000 highest commissions). */
export async function sellableShowcase(client: SupabaseClient, owner: string, options: { light?: boolean; now?: number } = {}) {
  if (!options.light) return readShowcase(client, owner, COLUMNS);
  const sig = await client.from("tiktok_shop_products").select("updated_at", { count: "exact" }).eq("owner_id", owner).eq("in_showcase", true)
    .order("updated_at", { ascending: false }).limit(1);
  const count = sig.count ?? 0, newest = sig.error ? "" : (sig.data?.[0] as { updated_at?: string } | undefined)?.updated_at ?? "";
  const now = options.now ?? Date.now(), hit = showcaseCache.get(owner);
  if (newest && hit && hit.count === count && now - hit.at < SHOWCASE_CACHE_MS) {
    if (hit.newest === newest) return hit.products;
    // A showcase read stamps ~2,000 rows with one time: those are left out once that time was long past when they were read.
    const since = client.from("tiktok_shop_products").select(LIGHT_COLUMNS).eq("owner_id", owner).eq("in_showcase", true);
    const changed = await (hit.seen - Date.parse(hit.newest) > 5 * 60_000 ? since.gt("updated_at", hit.newest) : since.gte("updated_at", hit.newest)).limit(SHOWCASE_DELTA_MAX);
    if (!changed.error && (changed.data ?? []).length < SHOWCASE_DELTA_MAX) {
      const rows = (changed.data ?? []).map(x => ({ ...row(x as unknown as Record<string, unknown>), in_showcase: true }));
      const ids = new Set(rows.map(r => r.id));
      const products = [...hit.products.filter(p => !ids.has(p.id)), ...rows.filter(sellable)].sort((a, b) => (b.commission ?? 0) - (a.commission ?? 0));
      showcaseCache.set(owner, { ...hit, newest, seen: now, products });
      return products;
    }
  }
  const products = await readShowcase(client, owner, LIGHT_COLUMNS);
  if (newest) showcaseCache.set(owner, { count, newest, at: now, seen: now, products });
  return products;
}

/** The picture and link of the few products a page shows, after a light showcase read. */
export async function fillShowcaseLinks<T extends Pick<TikTokShopProduct, "id" | "image_url" | "product_url">>(client: SupabaseClient, owner: string, products: T[]) {
  const ids = [...new Set(products.map(p => p.id))];
  if (!ids.length) return products;
  const r = await client.from("tiktok_shop_products").select("id,image_url,product_url").eq("owner_id", owner).in("id", ids);
  const links = new Map(((r.data ?? []) as Array<{ id: string; image_url: string | null; product_url: string }>).map(x => [x.id, x]));
  return products.map(p => { const l = links.get(p.id); return l ? { ...p, image_url: l.image_url, product_url: l.product_url } : p; });
}

async function readShowcase(client: SupabaseClient, owner: string, columns: string) {
  const all: TikTokShopProduct[] = [];
  for (let from = 0; from < 10_000; from += 1000) {
    const r = await client.from("tiktok_shop_products").select(columns).eq("owner_id", owner).eq("in_showcase", true).gt("commission", 0)
      .or("stock.is.null,stock.gt.0").order("commission", { ascending: false }).range(from, from + 999);
    if (r.error) { if (missingTable(r.error)) return all; throw new Error("TIKTOK_PRODUCTS_UNAVAILABLE"); }
    all.push(...(r.data ?? []).map(x => ({ ...row(x as unknown as Record<string, unknown>), in_showcase: true })));
    if ((r.data ?? []).length < 1000) break;
  }
  return all;
}
