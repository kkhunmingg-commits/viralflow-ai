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
  const parts = [`ค่าคอม ฿${fmt(p.commission ?? 0)}/ชิ้น`, `ราคา ฿${fmt(p.price ?? 0)}`];
  if (p.sold_count) parts.push(`ขายแล้ว ${fmt(p.sold_count)} ชิ้น`);
  if (p.rating != null) parts.push(`คะแนน ${p.rating.toFixed(1)}`);
  parts.push(p.stock == null ? "มีของ" : `สต็อก ${fmt(p.stock)}`);
  return parts.join(" · ");
}
const key = (t: string) => t.toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, "").replace(/[^a-z0-9฀-๿]+/g, "").slice(0, 24);

/** The top `count` sellable products by score; at most one per shop and no near-duplicate titles, so the live has variety. */
export function chooseBest(products: TikTokShopProduct[], count = BEST_PICK_COUNT): BestPick[] {
  const ranked = products.filter(p => !notSellable(p)).map(p => ({ product: p, score: bestScore(p), reason: reasonFor(p) }))
    .sort((a, b) => b.score - a.score);
  const out: BestPick[] = []; const shops = new Set<string>(); const titles = new Set<string>();
  for (const r of ranked) {
    const shop = (r.product.shop_name ?? "").trim().toLowerCase(); const t = key(r.product.title);
    if ((shop && shops.has(shop)) || titles.has(t)) continue;
    out.push(r); if (shop) shops.add(shop); titles.add(t);
    if (out.length >= count) break;
  }
  return out;
}
