import { brandOfTitle, gramLikeness, modelCodesOf, nameGrams, nameLikeness } from "@/features/product-links/shopee-match";

/** 28 Dec 11:14 (coordinator: a second Withat Parfum listing came up after Withat was posted): two names of one product
 * line, another scent, colour or flavour aside: the same brand, and names alike (0.7; tried: VILILY White / Pink Bloom
 * 0.88, two Withat scents 0.77, Llamito cacao / chia seed 0.58, Q RUSS coffee / matcha 0.38). 11:24 (the phone thread,
 * over 1,860 showcase names): 0.7 kept; names alike at 0.9 or more are one line whatever the brand reads; two names whose
 * models differ never are. Only for picking and resting: the TikTok / Shopee match does not use it. */
export const LINE_LIKENESS = 0.7;
export const LINE_ANY_BRAND = 0.9;

/** Words sellers put first that are not a brand ("LIVE", "New Shade", "FLASHSALE"...). */
const NOT_BRAND = /(?<![A-Za-z])(?:live|new\s+shade|new|hot|sale|flash\s*sale|flashsale|affiliate|official|bcd|magcharge|hair|promo|best|seller)(?![A-Za-z])/gi;
/** The brand a line is known by: "PB:" at the start is PLAYBOY; marks dropped ("KAÏ" is KAI). */
export function lineBrand(title: string) {
  const plain = title.normalize("NFKD").replace(/\p{M}/gu, "").replace(/^\s*[\[【(（]?\s*PB\s*[:：]/i, "PLAYBOY ").replace(NOT_BRAND, " ");
  return brandOfTitle(plain)?.toLowerCase() ?? null;
}

const VARIANT = /^(white|black|pink|red|blue|green|yellow|purple|violet|orange|brown|beige|grey|gray|silver|gold|golden|navy|cream|ivory|nude|coral|peach|mint|rose|lavender|jasmine|vanilla|musk|sakura|lily|citrus|lemon|ocean|chocolate|cocoa|coffee|matcha|strawberry|berry|mango|coconut|honey|caramel|milk)$/;
const THAI_UNIT = "นิ้ว|ชิ้น|ซอง|กก|กิโล|กรัม|ลิตร|มล|ถัง|ใบ|ชุด|ปี|เดือน|วัน|ช่อง|ขวด|กล่อง|แพ็ค|คู่|ล้อ|ที่|คน|ลิตร|เมตร|ซม|มม|วัตต์|แอมป์";
/** What tells one model of a line from another: model codes, short numbers after a word ("Elite 13"), "3 in 1", the
 * word after รุ่น, and long all-capital words ("LITEVLO"), but never the brand, a colour, scent or flavour. */
export function lineModels(title: string) {
  const t = title.normalize("NFKC"), brand = lineBrand(title);
  const out = new Set(modelCodesOf(t));
  for (const m of t.toLowerCase().matchAll(/(\d)\s*in\s*(\d)(?![\p{L}\p{N}])/gu)) out.add(`${m[1]}in${m[2]}`);
  for (const m of t.matchAll(new RegExp(String.raw`(?<![\p{L}\p{N}])[A-Za-z]{3,}\s+(\d{1,2})(?![\p{N}.,])(?![a-zA-Z%"\u0e00-\u0e7f])(?!\s*(?:in\b|[a-z]{1,3}\b|${THAI_UNIT}))`, "gu"))) out.add(`#${m[1]}`);
  for (const m of t.matchAll(/รุ่น\s*([\p{L}\p{M}\p{N}-]+)/gu)) out.add(m[1].toLowerCase().replace(/-/g, ""));
  for (const m of t.matchAll(/(?<![\p{L}\p{N}])([A-Z]{5,})(?![\p{L}\p{N}])/gu)) {
    const w = m[1].toLowerCase();
    if (w !== brand && !VARIANT.test(w) && !NOT_BRAND.test(m[1])) out.add(w);
    NOT_BRAND.lastIndex = 0;
  }
  return out;
}
/** Each name states a model the other lacks. */
export function modelsDiffer(a: string, b: string) {
  const x = lineModels(a), y = lineModels(b);
  return [...x].some(m => !y.has(m)) && [...y].some(m => !x.has(m));
}

export function sameLine(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  const like = nameLikeness(a, b);
  if (like < LINE_LIKENESS || modelsDiffer(a, b)) return false;
  if (like >= LINE_ANY_BRAND) return true;
  const x = lineBrand(a);
  return !!x && x === lineBrand(b);
}
/** The titles grouped by brand, so a name is compared only with names of its own brand; and with every name it is at
 * least 0.9 alike to, whatever the brand reads. */
export function lineIndex<T>(rows: { title: string | null | undefined; value: T }[]) {
  const by = new Map<string, { title: string; value: T }[]>(), all: { title: string; value: T; grams: Set<string> }[] = [];
  for (const r of rows) {
    if (!r.title) continue;
    all.push({ title: r.title, value: r.value, grams: nameGrams(r.title) });
    const b = lineBrand(r.title);
    if (b) by.set(b, [...(by.get(b) ?? []), { title: r.title, value: r.value }]);
  }
  return (title: string | null | undefined) => {
    if (!title) return [];
    const b = lineBrand(title), near = b ? by.get(b) ?? [] : [], grams = nameGrams(title);
    const far = all.filter(r => !near.some(n => n.title === r.title && n.value === r.value) && gramLikeness(grams, r.grams) >= LINE_ANY_BRAND);
    return [...near, ...far].filter(r => sameLine(title, r.title)).map(r => r.value);
  };
}
