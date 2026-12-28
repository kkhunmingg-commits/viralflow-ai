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
  // 28 Dec 18:20 (JOSE "2 แถม 1" / "1 แถม 1", tea "(โปร 4+1 )"): a deal's counts.
  for (const m of text.matchAll(/(?<![0-9.])(\d{1,2})\s*(?:แถม|free|\+)\s*(\d{1,2})(?![0-9.])/g)) { out.add(`${Number(m[1])}buy`); out.add(`${Number(m[2])}free`); }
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
/** Numbers outside brackets that are no size, count, deal, percent or part of a code ("palette 1", "สูตร 2"). */
export function bareNumbers(title: string) {
  let text = (title ?? "").normalize("NFKC").toLowerCase().replace(/[\[【(（{][^\]】)）}]{0,40}[\]】)）}]/g, " ").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .replace(/(?<![a-z0-9])\d+\s*in\s*\d+(?![0-9])/g, " ").replace(/(?<![0-9.])\d{1,2}\s*(?:แถม|free|\+)\s*\d{1,2}(?![0-9.])/g, " ");
  for (const [, units] of UNITS) text = text.replace(new RegExp(`\\d+(?:\\.\\d+)?(?:\\s*[/,]\\s*\\d+(?:\\.\\d+)?)*\\s*(?:${units})(?![a-z0-9])`, "g"), " ");
  return [...new Set([...text.matchAll(/(?<![a-z0-9.])\d+(?:\.\d+)?(?![a-z0-9.%])/g)].map(m => m[0]))].sort().join("|");
}

/** Letter-pair likeness of two names without marks and spaces (the phone's _dice). */
export function dice(a: string, b: string) {
  const pairs = (t: string) => { const x = flatName(t), m = new Map<string, number>(); for (let i = 0; i < x.length - 1; i++) m.set(x.slice(i, i + 2), (m.get(x.slice(i, i + 2)) ?? 0) + 1); return m; };
  const pa = pairs(a), pb = pairs(b);
  let both = 0, all = 0;
  for (const [k, n] of pa) { both += Math.min(n, pb.get(k) ?? 0); all += n; }
  for (const n of pb.values()) all += n;
  return (2 * both) / Math.max(1, all);
}
/** The phone's _norm_title: NFKC, lower case, letters and digits only (Thai marks dropped, as Python's isalnum does). */
const flatName = (t: string) => [...(t ?? "").normalize("NFKC").toLowerCase()].filter(c => /[\p{L}\p{N}]/u.test(c)).join("");

export function sameListing(a: string, b: string) {
  if (plain(a) === plain(b)) return true;
  if (listingKey(a) !== listingKey(b)) return false;
  const la = latin(a), lb = latin(b);
  if ([...la].some(w => !lb.has(w)) && [...lb].some(w => !la.has(w))) return false;
  const ta = tail(a), tb = tail(b);
  if (ta.size && tb.size && [...ta].filter(w => tb.has(w)).length / Math.min(ta.size, tb.size) < 0.5) return false;
  return bareNumbers(a) === bareNumbers(b) && dice(a, b) >= 0.85;
}

const head = (title: string) => (title ?? "").normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 30);

/** Product ids whose name's first 30 letters another listing shares while it is another product, size, count or model
 * (or the shared start is only a promotion in front of another product). */
export function boxTwinClashes(products: { product_id: string; title: string | null }[]) {
  // 28 Dec 18:25 (the phone thread's check: grouping by 18 letters left out 81 right products, the box holds 21 to 26):
  // a product is left out when another listing's whole name, without marks and spaces, starts with every letter of this
  // product's box and the two are not the same listing. Bucketed by the first 10 letters, so this stays cheap.
  const rows = products.map(p => ({ id: p.product_id, title: p.title ?? "", box: flatName(head(p.title ?? "")), flat: flatName(p.title ?? "") })).filter(r => r.box.length >= 10);
  const bucket = new Map<string, typeof rows>();
  for (const r of rows) bucket.set(r.flat.slice(0, 10), [...(bucket.get(r.flat.slice(0, 10)) ?? []), r]);
  const out = new Set<string>();
  for (const r of rows)
    if ((bucket.get(r.box.slice(0, 10)) ?? []).some(o => o.id !== r.id && o.flat.startsWith(r.box) && !sameListing(r.title, o.title))) out.add(r.id);
  return out;
}

/** 28 Dec 18:20 (the phone thread's check of the 1,995 names): products no pin check can pass yet (their box shows only
 * the deal): the two ปันนี่ 4+1 teas. (D.Dee SPF50+ passes from rev 177.) */
const UNPINNABLE = [/ปันนี่.*4\s*\+\s*1|4\s*\+\s*1.*ปันนี่/];
export const unpinnable = (title: string | null | undefined) => UNPINNABLE.some(r => r.test((title ?? "").normalize("NFKC")));
