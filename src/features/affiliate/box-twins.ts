import { modelCodesOf } from "@/features/product-links/shopee-match";

/**
 * 28 Dec 17:52 (coordinator, after 628d229): TikTok's product name box holds about the first 30 letters of a listing's
 * name. When a shop has another listing of another size, count or model whose name starts with the same 30 letters, the
 * phone cannot tell which one it pinned and refuses the post, every time (6 to 9 minutes of phone time each try). Such
 * products are left out of automatic picks before a clip is made. The phone's same_product_listing reads names the same way.
 */
const UNITS: [string, string][] = [["kg", "kg|กก\\.?|กิโลกรัม|กิโล"], ["g", "g|กรัม|gram"], ["ml", "ml|มล\\.?|มิลลิลิตร"], ["l", "l|ลิตร|litre|liter"],
  ["pc", "ชิ้น|pcs?|pieces?"], ["bag", "ถุง|ห่อ|ซอง|sachets?|bags?"], ["pack", "แพ็ค|แพค|packs?|กล่อง|box(?:es)?"],
  ["bottle", "ขวด|กระปุก|bottles?|jars?|หลอด|tubes?"], ["tab", "เม็ด|แคปซูล|capsules?|tablets?"], ["in", "นิ้ว|inch(?:es)?|in"],
  ["cm", "cm|ซม\\.?|เซนติเมตร|เซน"], ["mm", "mm|มม\\.?"], ["w", "w|วัตต์|watts?"], ["mah", "mah"], ["roll", "ม้วน|rolls?"],
  ["pair", "คู่|pairs?"], ["btu", "btu"], ["q", "คิว|q"]];
const TIER = /(?<![a-z])(ultra|pro|max|plus|mini|lite|neo|prime|se)(?![a-z])/g;

/** Sizes, weights, counts, model codes and tier words a listing's name states, as one comparable key. */
export function listingKey(title: string) {
  // 28 Dec 18:00 (the phone thread's check): "7,000 g" is 7000 g, "20,25,31 นิ้ว" three sizes, "2 In 1" no size.
  const text = (title ?? "").normalize("NFKC").toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(/(?<=\d)\s*,\s*(?=\d)/g, "/")
    .replace(/(?<![a-z0-9])\d+\s*in\s*\d+(?![0-9])/g, " ");
  const out = new Set<string>();
  for (const [key, units] of UNITS)
    for (const m of text.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?(?:\\s*/\\s*\\d+(?:\\.\\d+)?)*)\\s*(?:${units})(?![a-z0-9])`, "g")))
      for (const n of m[1].split(/\s*\/\s*/)) out.add(`${Number(n)}${key}`);
  for (const m of text.matchAll(/(?<![a-z0-9])(?:x|×)\s*(\d{1,2})(?![0-9.])|(?<![0-9.])(\d{1,2})\s*(?:x|×)(?![a-z0-9])|แพ็คคู่|แพคคู่|(?:pack|แพ็ค)\s*(\d{1,2})/g))
    out.add(`${Number(m[1] ?? m[2] ?? m[3] ?? 2)}times`);
  for (const m of text.matchAll(/(?<![a-z])gen(?:eration)?\s*-?\s*(\d{1,2})(?![0-9])/g)) out.add(`${Number(m[1])}gen`);
  // A count of 1 ("1ชิ้น") is what a name without a count means too (KATHY LIP DUO).
  for (const one of ["1pc", "1bag", "1pack", "1bottle", "1times"]) out.delete(one);
  for (const code of modelCodesOf(title ?? "")) out.add(`model:${code.toLowerCase().replace(/[\s-]+/g, "")}`);
  for (const m of text.matchAll(TIER)) out.add(`tier:${m[1]}`);
  return [...out].sort().join("|");
}

const COMMON = new Set("sofa bed with for the and pro max mini plus new set auto smart machine coffee portable wireless bluetooth original official store shop free gift size color black white pink blue green premium style home edition series model version hot sale live flash flashsale promo bestseller".split(" "));
const latin = (t: string) => new Set([...(t ?? "").toLowerCase().matchAll(/[a-z]{4,}/g)].map(m => m[0]).filter(w => !COMMON.has(w)));
const tail = (t: string) => new Set([...raw(t).slice(30).toLowerCase().matchAll(/[a-z0-9]{2,}|[\u0e00-\u0e7f]{2,}/g)].map(m => m[0]).filter(w => !COMMON.has(w)));
const raw = (t: string) => (t ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
const plain = (t: string) => (t ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The phone's same_product_listing: the same size, count, model and tier, the same name words, and names that share
 * most of what comes after the box's 30 letters. The same name twice is the same product (two prices). */
export function sameListing(a: string, b: string) {
  if (plain(a) === plain(b)) return true;
  if (listingKey(a) !== listingKey(b)) return false;
  const la = latin(a), lb = latin(b);
  if ([...la].some(w => !lb.has(w)) && [...lb].some(w => !la.has(w))) return false;
  const ta = tail(a), tb = tail(b);
  return !(ta.size && tb.size && [...ta].filter(w => tb.has(w)).length / Math.min(ta.size, tb.size) < 0.5);
}

const head = (title: string) => (title ?? "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 30);

/** Product ids whose name's first 30 letters another listing shares while it is another product, size, count or model
 * (or the shared start is only a promotion in front of another product). */
export function boxTwinClashes(products: { product_id: string; title: string | null }[]) {
  const byHead = new Map<string, { id: string; title: string }[]>();
  for (const p of products) {
    const h = head(p.title ?? "");
    if (h.length < 30) continue; // a whole name fits the box: the box tells it apart
    byHead.set(h, [...(byHead.get(h) ?? []), { id: p.product_id, title: p.title ?? "" }]);
  }
  const out = new Set<string>();
  for (const group of byHead.values()) {
    if (group.length < 2) continue;
    for (const p of group) if (group.some(o => o.id !== p.id && !sameListing(p.title, o.title))) out.add(p.id);
  }
  return out;
}
