/**
 * 30 Nov (Lucky: "always pick the best products before every live"): which showcase products go into Praew's live, and why.
 *
 * Only data ViralFlow really has for a showcase product is used: the commission per sale (baht), the stock, the price, and,
 * when a TikTok Shop page was read, the units sold, the rating and the review count. Nothing is guessed.
 *
 * "Best" = the most commission a viewer is likely to bring in:
 *   commission per sale × how easily it sells in a live
 * where "easily" comes from the price (impulse range sells more), proven sales and a good rating.
 * Products the live account cannot sell are never chosen: not in its showcase, no commission, sold out or nearly sold out.
 */
import type { TikTokShopProduct } from "./catalog";

export const BEST_PICK_COUNT = 5;
/** A live buys on impulse: above this a product rarely sells from a live; far above it the listing is usually a trap/test. */
export const PRICE_MIN = 100;
export const PRICE_MAX = 5_000;
export const STOCK_MIN = 20;
export const RATING_MIN = 4.0;

export type BestPick = { product: TikTokShopProduct; score: number; reason: string };

/** Why a product cannot go into the live, or null when it can. */
export function notSellable(p: TikTokShopProduct): string | null {
  if (!p.in_showcase) return "ไม่อยู่ในโชว์เคสของบัญชีที่ไลฟ์";
  if (!p.commission || p.commission <= 0) return "ไม่ได้ค่าคอม";
  if (p.stock != null && p.stock < STOCK_MIN) return "ของใกล้หมด";
  if (p.price == null || p.price < PRICE_MIN) return "ราคาต่ำเกิน/ไม่รู้ราคา";
  if (p.price > PRICE_MAX) return "ราคาสูงเกินสำหรับไลฟ์";
  // A commission larger than half the price is not a real offer (e.g. ฿555,555 with ฿55,555 commission).
  if (p.commission > p.price * 0.5) return "ค่าคอมผิดปกติ";
  if (p.rating != null && p.rating < RATING_MIN) return "คะแนนรีวิวต่ำ";
  return null;
}

export function bestScore(p: TikTokShopProduct) {
  const commission = p.commission ?? 0;
  const price = p.price ?? PRICE_MAX;
  const ease = 1 / Math.sqrt(Math.max(price, PRICE_MIN) / 1_000);   // a ฿250 item sells ~2× as easily as a ฿1,000 one
  const sold = p.sold_count && p.sold_count > 0 ? 1 + Math.log10(1 + p.sold_count) / 2 : 1;   // 10k sold ≈ ×3
  const rated = p.rating == null ? 1 : p.rating >= 4.7 ? 1.15 : p.rating >= 4.4 ? 1.05 : 0.95;
  return commission * ease * sold * rated;
}

const fmt = (n: number) => n.toLocaleString("th-TH", { maximumFractionDigits: 0 });
function reasonFor(p: TikTokShopProduct) {
  const pct = p.price ? Math.round(((p.commission ?? 0) / p.price) * 100) : 0;
  const off = p.original_price && p.price && p.original_price > p.price ? Math.round((1 - p.price / p.original_price) * 100) : 0;
  const parts = [off ? `ลด ${off}% (จาก ฿${fmt(p.original_price ?? 0)} เหลือ ฿${fmt(p.price ?? 0)})` : `ราคา ฿${fmt(p.price ?? 0)}`, `ค่าคอม ฿${fmt(p.commission ?? 0)} (${pct}%)`];
  if (p.sold_count) parts.push(`ขายแล้ว ${fmt(p.sold_count)} ชิ้น`);
  if (isRepeatType(p)) parts.push("ของใช้ซื้อซ้ำ (เดาจากชื่อ)");
  if (p.rating != null) parts.push(`คะแนน ${p.rating.toFixed(1)}`);
  parts.push(p.stock == null ? "มีของ" : `สต็อก ${fmt(p.stock)}${p.stock >= 5_000 ? " (สต็อกเยอะ = น่าจะขายได้เรื่อยๆ, เดา)" : ""}`);
  return parts.join(" · ");
}
/** 1 Dec: brand/model words (Latin, 4+ letters, not generic): two titles sharing 2 of them are one product family. */
const GENERIC = new Set(["promotion", "official", "free", "with", "skin", "care", "skincare", "pro", "max", "plus", "set", "pack", "size", "new", "original", "brand", "shop", "store", "mall"]);
export const family = (t: string) => new Set((t.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? []).filter(w => !GENERIC.has(w)));
export const sameFamily = (a: string, b: string) => { const fa = family(a); let n = 0; for (const w of family(b)) if (fa.has(w) && ++n >= 2) return true; return false; };
const key = (t: string) => t.toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, "").replace(/[^a-z0-9฀-๿]+/g, "").slice(0, 24);

/**
 * 30 Nov (Lucky: "the picks are all quite expensive"): how prices are chosen.
 *   budget    : all ≤ ฿500, highest commission % first (then commission baht)
 *   mix       : 4 of "budget" + 1 highest-commission product up to ฿5,000 (default)
 *   under1000 : all ≤ ฿1,000, highest commission % first
 *   commission: the first version, commission baht × ease of selling up to ฿5,000
 */
export const PICK_POLICIES = ["smart", "mix", "budget", "under1000", "commission"] as const;
export type PickPolicy = typeof PICK_POLICIES[number];
export const DEFAULT_PICK_POLICY: PickPolicy = "smart";
export const PICK_POLICY_TH: Record<PickPolicy, string> = {
  smart: "คุ้มจริง ขายได้เรื่อยๆ: ส่วนลดจริง + ของใช้ซื้อซ้ำ + ราคากลางๆ + ค่าคอมสมดุล",
  mix: "ผสม: ราคาไม่เกิน ฿500 4 ตัว + ค่าคอมสูงสุด 1 ตัว",
  budget: "ราคาไม่เกิน ฿500 ทั้งหมด (ค่าคอม % สูงสุดก่อน)",
  under1000: "ราคาไม่เกิน ฿1,000 ทั้งหมด (ค่าคอม % สูงสุดก่อน)",
  commission: "ค่าคอมเป็นบาทสูงสุด (ราคาถึง ฿5,000)",
};
const rate = (p: TikTokShopProduct) => (p.commission ?? 0) / Math.max(p.price ?? 1, 1);

function distinct(ranked: BestPick[], count: number, taken: BestPick[] = []): BestPick[] {
  const out: BestPick[] = []; const shops = new Set<string>(); const titles = new Set<string>();
  for (const r of taken) { const shop = (r.product.shop_name ?? "").trim().toLowerCase(); if (shop) shops.add(shop); titles.add(key(r.product.title)); }
  for (const r of ranked) {
    if (out.length >= count) break;
    const shop = (r.product.shop_name ?? "").trim().toLowerCase(); const t = key(r.product.title);
    if ((shop && shops.has(shop)) || titles.has(t)) continue;
    if ([...taken, ...out].some(x => sameFamily(x.product.title, r.product.title))) continue;   // e.g. PB / PLAYBOY "Bella Flap Bag"
    out.push(r); if (shop) shops.add(shop); titles.add(t);
  }
  return out;
}
function byRate(products: TikTokShopProduct[], maxPrice: number): BestPick[] {
  return products.filter(p => !notSellable(p) && (p.price ?? Infinity) <= maxPrice)
    .map(p => ({ product: p, score: rate(p), reason: reasonFor(p) }))
    .sort((a, b) => b.score - a.score || (b.product.commission ?? 0) - (a.product.commission ?? 0));
}
function byScore(products: TikTokShopProduct[]): BestPick[] {
  return products.filter(p => !notSellable(p)).map(p => ({ product: p, score: bestScore(p), reason: reasonFor(p) })).sort((a, b) => b.score - a.score);
}

/**
 * 30 Nov, Lucky's own definition of "best": (1) selling well / trending now, (2) a special price or promotion so viewers buy
 * easily, (3) few cancellations/returns and good ratings, (4) commission high or medium, not the main factor.
 * What is real data today: the discount (original vs current price in the showcase), the price, the commission and the stock.
 * Units sold and rating are used when a TikTok Shop page gave them (none of the showcase has them yet); cancellation/return
 * rates are not available anywhere ViralFlow can read.
 */
export const discountPct = (p: TikTokShopProduct) =>
  p.original_price && p.price && p.original_price > p.price ? Math.round((1 - p.price / p.original_price) * 100) : 0;
/**
 * 30 Nov 15:26 (Lucky: "sells steadily", commission balanced by the system itself). No real sales data exists for the showcase,
 * so these honest PROXIES are used and named as such in the reason:
 *   - repeat-purchase type, guessed from the title (consumables: beauty, personal care, food/supplements, cleaning)
 *   - stock depth: a seller keeping thousands in stock expects steady orders (mild)
 *   - mid price for a live (฿150-1,500 best, up to ฿5,000 allowed)
 * Expected earning = how likely a viewer buys × commission^0.3 (a big commission alone does not win).
 */
const REPEAT = /สบู่|แชมพู|ครีมนวด|ครีม|เซรั่ม|โลชั่น|กันแดด|ลิป|รองพื้น|แป้ง|มาส์ก|มาสก์|โทนเนอร์|คลีนซิ่ง|ยาสีฟัน|น้ำยา|ผงซักฟอก|ปรับผ้านุ่ม|ทิชชู|ถุงขยะ|ผ้าอ้อม|กาแฟ|ชาเขียว|ชาไทย|โกโก้|ขนม|เครื่องดื่ม|โปรตีน|วิตามิน|คอลลาเจน|อาหารเสริม|ไฟเบอร์|น้ำผึ้ง|ทำความสะอาด|ก้านไม้หอม|เทียนหอม|shampoo|serum|cream|lotion|coffee|protein|vitamin|collagen|soap|toothpaste|whey|kera/i;
// a machine/device that mentions coffee or vitamins is not itself a repeat purchase
// (1 Dec: "สีครีม" = cream colour of a bag/clothes, not a cream product)
export const isRepeatType = (p: TikTokShopProduct) => REPEAT.test(p.title.replace(/สี\s*ครีม|cream\s*colou?r/gi, "")) && !/เครื่อง|อุปกรณ์|machine|device|กระเป๋า|เสื้อ|กางเกง|รองเท้า|bag/i.test(p.title);
export function smartScore(p: TikTokShopProduct) {
  const price = p.price ?? 5_000;
  const d = discountPct(p);
  const promo = Math.min(d, 60) / 60;                                                 // real discount (70%+ listings skipped)
  const repeat = isRepeatType(p) ? 1 : 0;                                             // proxy
  const depth = p.stock ? Math.min(1, Math.log10(1 + p.stock) / 4.5) : 0.3;           // proxy: ~30k in stock = full
  const priceFit = price >= 150 && price <= 1_500 ? 1 : price < 150 ? 0.7 : price <= 3_000 ? 0.7 : 0.45;
  const sells = p.sold_count && p.sold_count > 0 ? Math.min(1, Math.log10(1 + p.sold_count) / 4) : 0;   // real, when known
  const trust = p.rating != null ? Math.max(0, Math.min(1, (p.rating - 4) / 0.8)) : 0;                  // real, when known
  const likely = 0.15 + 0.30 * promo + 0.20 * repeat + 0.10 * depth + 0.20 * priceFit + 0.30 * sells + 0.10 * trust;
  return likely * Math.pow(Math.min(p.commission ?? 0, 600), 0.3);
}

/**
 * 1 Dec (Lucky: "why are the products always the same"): the same showcase always gave the same top 5. Rotation:
 *   - products of the last live score x0.55, of the live before x0.8 (they still come back when clearly the best)
 *   - at most MAX_CARRY products of the last live are kept
 *   - a small random nudge (+-8 %) between products that score about the same, from a seed (the preview matches the next pick)
 */
export type Freshness = { recent?: string[][]; seed?: string };
export const RECENT_RUNS = 6;
export const JITTER = 0.16;
export function seededRandom(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
/** Products that pass the smart policy's filters (the pool the rotation picks from). */
export const smartPool = (products: TikTokShopProduct[]) => products.filter(p => !notSellable(p) && discountPct(p) <= 70);
function rotate(ranked: BestPick[], count: number, fresh: Freshness): BestPick[] {
  // 1 Dec 11:50 (Lucky: "always find new ones"): nothing used in the last RECENT_RUNS lives comes back (the same product family
  // counts as used: Kera 5 boxes -> Kera 3 boxes is not new) unless fewer than `count` new ones qualify.
  const titleOf = new Map(ranked.map(r => [r.product.id, r.product.title]));
  const used = (fresh.recent ?? []).slice(0, RECENT_RUNS).flat();
  const usedTitles = used.map(id => titleOf.get(id)).filter((x): x is string => !!x);
  const isUsed = (r: BestPick) => used.includes(r.product.id) || usedTitles.some(x => sameFamily(x, r.product.title));
  const rnd = seededRandom(fresh.seed ?? "");
  const scored = ranked.map(r => ({ ...r, score: r.score * (1 + JITTER * (rnd() - 0.5)) })).sort((a, b) => b.score - a.score);
  const fresh_ = distinct(scored.filter(r => !isUsed(r)), count);
  return fresh_.length >= count ? fresh_ : [...fresh_, ...distinct(scored.filter(isUsed), count - fresh_.length, fresh_)];
}

/**
 * 15 Dec 21:15 (Lucky: "any price is fine, cheap or expensive, but reviews must be good, the shop good, the discount very
 * good, enough stock to be worth a clip; the more commission the better, but never a poor product just for commission").
 * Two steps, so commission can never lift a poor product:
 *   1. quality 0..1 = rating 35 % + real discount 25 % + proven sales 15 % + review count 10 % + stock 15 %
 *      (unknown rating counts as average-low, unknown stock as some); a product under AFFILIATE_QUALITY_MIN is left out
 *      while enough good ones exist.
 *   2. score = quality x (1 + 0.6 x commission), commission on a log scale (฿1,000+ a sale = full).
 * The shop's own rating is not in the data ViralFlow reads (showcase list and product page), so it is not used yet.
 */
export const AFFILIATE_QUALITY_MIN = 0.45;
export const AFFILIATE_RATING_MIN = 4.3;
export const AFFILIATE_STOCK_MIN = 50;
export function qualityScore(p: TikTokShopProduct) {
  const rating = p.rating != null ? Math.max(0, Math.min(1, (p.rating - 4) / 0.9)) : 0.35;             // 4.9+ = full
  const promo = Math.min(discountPct(p), 60) / 60;                                                      // 60 % off = full
  const sells = p.sold_count && p.sold_count > 0 ? Math.min(1, Math.log10(1 + p.sold_count) / 4) : 0;    // 10k sold = full
  const reviews = p.review_count && p.review_count > 0 ? Math.min(1, Math.log10(1 + p.review_count) / 3) : 0; // 1k reviews = full
  const stock = p.stock != null ? Math.min(1, Math.log10(1 + p.stock) / 3) : 0.4;                       // 1k in stock = full
  return 0.35 * rating + 0.25 * promo + 0.15 * sells + 0.10 * reviews + 0.15 * stock;
}
export const commissionScore = (p: TikTokShopProduct) => Math.min(1, Math.log10(1 + Math.max(0, p.commission ?? 0)) / 3);
export function sellScore(p: TikTokShopProduct) {
  return qualityScore(p) * (1 + 0.6 * commissionScore(p));
}
/** Affiliate clips: any price (฿50 to ฿50,000), good reviews, enough stock, a real discount (70 %+ "discounts" are fake). */
export function affiliateWorthy(p: TikTokShopProduct) {
  if (!p.in_showcase || !p.commission || p.commission <= 0 || p.price == null || p.price < 50 || p.price > 50_000) return false;
  if (p.commission > p.price * 0.5 || discountPct(p) > 70) return false;
  if (p.rating != null && p.rating < AFFILIATE_RATING_MIN) return false;
  if (p.stock != null && p.stock < AFFILIATE_STOCK_MIN) return false;
  return true;
}
/** Price bands, so the list has cheap and expensive products side by side. */
const band = (p: TikTokShopProduct) => (p.price ?? 0) < 300 ? 0 : (p.price ?? 0) < 1_500 ? 1 : 2;
export function chooseMostSellable(products: TikTokShopProduct[], count = BEST_PICK_COUNT, fresh?: Freshness): BestPick[] {
  const pool = products.filter(affiliateWorthy);
  const good = pool.filter(p => qualityScore(p) >= AFFILIATE_QUALITY_MIN);
  const ranked = (good.length >= Math.min(count, 30) ? good : pool).map(p => ({ product: p, score: sellScore(p), reason: reasonFor(p) }))
    .sort((a, b) => b.score - a.score || (b.product.commission ?? 0) - (a.product.commission ?? 0));
  const picked = fresh ? rotate(ranked, count, fresh) : distinct(ranked, count);
  // No price band takes more than half of the list while the others have candidates.
  const cap = Math.ceil(picked.length / 2), per = [0, 0, 0], out: BestPick[] = [], rest: BestPick[] = [];
  for (const pick of picked) { const b = band(pick.product); if (per[b] < cap) { out.push(pick); per[b]++; } else rest.push(pick); }
  return [...out, ...rest];
}

/** The top `count` sellable products under the price policy; at most one per shop and no near-duplicate titles. */
export function chooseBest(products: TikTokShopProduct[], count = BEST_PICK_COUNT, policy: PickPolicy = DEFAULT_PICK_POLICY, fresh?: Freshness): BestPick[] {
  // smart: a 70%+ "discount" is an inflated original price, not a real deal: such listings are skipped
  if (policy === "smart") {
    const ranked = smartPool(products).map(p => ({ product: p, score: smartScore(p), reason: reasonFor(p) }))
      .sort((a, b) => b.score - a.score || (b.product.commission ?? 0) - (a.product.commission ?? 0));
    return fresh ? rotate(ranked, count, fresh) : distinct(ranked, count);
  }
  if (policy === "budget") return distinct(byRate(products, 500), count);
  if (policy === "under1000") return distinct(byRate(products, 1_000), count);
  if (policy === "commission") return distinct(byScore(products), count);
  // mix: one big earner first (highest commission baht up to ฿5,000), then the cheap ones
  const top = distinct([...products].filter(p => !notSellable(p)).sort((a, b) => (b.commission ?? 0) - (a.commission ?? 0))
    .map(p => ({ product: p, score: p.commission ?? 0, reason: reasonFor(p) })), 1);
  const cheap = distinct(byRate(products, 500), count - top.length, top);
  return [...cheap, ...top].slice(0, count);
}
