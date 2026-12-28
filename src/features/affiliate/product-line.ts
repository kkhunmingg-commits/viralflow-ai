import { brandOfTitle, gramLikeness, modelCodesOf, nameGrams } from "@/features/product-links/shopee-match";

/** 28 Dec 11:14 (coordinator: a second Withat Parfum listing came up after Withat was posted): two names of one product
 * line, another scent, colour or flavour aside: the same brand, and names alike (0.7; tried: VILILY White / Pink Bloom
 * 0.88, two Withat scents 0.77, Llamito cacao / chia seed 0.58, Q RUSS coffee / matcha 0.38). 11:24 (the phone thread,
 * over 1,860 showcase names): 0.7 kept; names alike at 0.9 or more are one line whatever the brand reads; two names whose
 * models differ never are. Only for picking and resting: the TikTok / Shopee match does not use it. */
export const LINE_LIKENESS = 0.7;
/** 28 Dec 18:45 (Vercel CPU): the readings of a name are worked out once (pure functions of the name; at most 5,000 kept). */
function remembered<V>(read: (t: string) => V) {
  const kept = new Map<string, V>();
  return (t: string) => {
    let v = kept.get(t);
    if (v === undefined && !kept.has(t)) { if (kept.size >= 5000) kept.clear(); v = read(t); kept.set(t, v); }
    return v as V;
  };
}
export const LINE_ANY_BRAND = 0.9;

/** Words sellers put first that are not a brand ("LIVE", "New Shade", "FLASHSALE"...). */
const NOT_BRAND = /(?<![A-Za-z])(?:live|new\s+shade|new|hot|sale|flash\s*sale|flashsale|affiliate|official|bcd|magcharge|hair|promo|best|seller)(?![A-Za-z])/gi;
/** The brand a line is known by: "PB:" at the start is PLAYBOY; marks dropped ("KAÏ" is KAI). */
export const lineBrand = remembered(lineBrandNow);
function lineBrandNow(title: string) {
  const plain = title.normalize("NFKD").replace(/\p{M}/gu, "").replace(/^\s*[\[【(（]?\s*PB\s*[:：]/i, "PLAYBOY ").replace(NOT_BRAND, " ");
  // 28 Dec 11:32: a Thai brand after ตรา ("ตราหมีปรุง") when no Latin one is read.
  return brandOfTitle(plain)?.toLowerCase() ?? /(?<![\u0e00-\u0e7f])ตรา\s*([\u0e01-\u0e2e\u0e40-\u0e44][\u0e00-\u0e7f]{1,30})/u.exec(title.normalize("NFKC"))?.[1] ?? null;
}
/** The brands of two names agree: the same, or one's brand is a word of the other ("NARLARICH HAIR TONIC ON CARE" /
 * "HAIR TONIC ON CARE"). */
function brandsAgree(a: string, b: string) {
  const x = lineBrand(a), y = lineBrand(b);
  if (!x || !y) return false;
  const has = (t: string, w: string) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(t.normalize("NFKD").replace(/\p{M}/gu, ""));
  return x === y || has(b, x) || has(a, y);
}

const VARIANT = /^(white|black|pink|red|blue|green|yellow|purple|violet|orange|brown|beige|grey|gray|silver|gold|golden|navy|cream|ivory|nude|coral|peach|mint|rose|lavender|jasmine|vanilla|musk|sakura|lily|citrus|lemon|ocean|chocolate|cocoa|coffee|matcha|strawberry|berry|mango|coconut|honey|caramel|milk)$/;
const THAI_UNIT = "นิ้ว|ชิ้น|ซอง|กก|กิโล|กรัม|ลิตร|มล|ถัง|ใบ|ชุด|ปี|เดือน|วัน|ช่อง|ขวด|กล่อง|แพ็ค|คู่|ล้อ|ที่|คน|ลิตร|เมตร|ซม|มม|วัตต์|แอมป์";
/** What tells one model of a line from another: model codes, short numbers after a word ("Elite 13"), "3 in 1", the
 * word after รุ่น, and long all-capital words ("LITEVLO"), but never the brand, a colour, scent or flavour. */
const lineModelsKept = remembered(lineModelsNow);
/** (A copy: callers may change the set.) */
export const lineModels = (title: string) => new Set(lineModelsKept(title));
function lineModelsNow(title: string) {
  const t = title.normalize("NFKC"), brand = lineBrand(title);
  // 28 Dec 11:32 (Downy x2 / x4): a pack count is an amount, never a model.
  const packs = new Set([...t.toLowerCase().matchAll(/\d\s*(?:ml|มล|g|กรัม|l|ลิตร|ชิ้น|ซอง|ขวด|ถุง|กก|kg)?\.?\s*(x\s*\d{1,2})(?![\p{N}])/gu)].map(m => m[1].replace(/\s/g, "")));
  const out = new Set(modelCodesOf(t).filter(c => !packs.has(c)));
  // "Elite รุ่นที่ 13": the word before รุ่นที่ and its number.
  for (const m of t.matchAll(/([A-Za-z]{3,})\s*รุ่นที่\s*(\d{1,3})/gu)) out.add(`${m[1].toLowerCase()}${m[2]}`);
  for (const m of t.toLowerCase().matchAll(/(\d)\s*in\s*(\d)(?![\p{L}\p{N}])/gu)) out.add(`${m[1]}in${m[2]}`);
  for (const m of t.matchAll(new RegExp(String.raw`(?<![\p{L}\p{N}])[A-Za-z]{3,}\s+(\d{1,2})(?![\p{N}.,])(?![a-zA-Z%"\u0e00-\u0e7f])(?!\s*(?:in\b|[a-z]{1,3}\b|${THAI_UNIT}))`, "gu"))) out.add(`#${m[1]}`);
  for (const m of t.matchAll(/รุ่น(?:ที่)?\s*([\p{L}\p{M}\p{N}-]+)/gu)) out.add(m[1].toLowerCase().replace(/-/g, ""));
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

/** 28 Dec 15:52 (TIME PHORIA Lunara Frost under two TikTok listings, worded apart): two Latin name words in a row, not
 * the brand, a colour or a common word ("lunara frost"). */
const NAME_PAIR_SKIP = /^(lip|gloss|matte|cream|serum|spray|set|pack|size|color|colour|with|and|for|the|new|hot|sale|live|pro|max|mini|plus|ultra|super|premium|original|official|shop|store|free|gift)$/;
const namePairsKept = remembered(namePairsNow);
export const namePairs = (title: string) => new Set(namePairsKept(title));
function namePairsNow(title: string) {
  const brand = lineBrand(title) ?? "";
  const words = title.normalize("NFKD").replace(/\p{M}/gu, "").replace(NOT_BRAND, " ").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  NOT_BRAND.lastIndex = 0;
  const ok = (w: string) => w.length >= 4 && !brand.split(/\s+/).includes(w) && !VARIANT.test(w) && !NAME_PAIR_SKIP.test(w);
  const out = new Set<string>();
  for (let i = 0; i + 1 < words.length; i++) if (ok(words[i]) && ok(words[i + 1])) out.add(`${words[i]} ${words[i + 1]}`);
  return out;
}
const sharePair = (a: string, b: string) => { const y = namePairs(b); return [...namePairs(a)].some(p => y.has(p)); };

const gramsKept = remembered(nameGrams);
export function sameLine(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  const like = gramLikeness(gramsKept(a), gramsKept(b));
  // Worded apart, the same brand and the same two name words: one line (models still tell lines apart).
  if (like < LINE_LIKENESS) return brandsAgree(a, b) && sharePair(a, b) && !modelsDiffer(a, b);
  if (like < LINE_LIKENESS || modelsDiffer(a, b)) return false;
  if (like >= LINE_ANY_BRAND || brandsAgree(a, b)) return true;
  // 28 Dec 11:32 (two DD cream "6in1" listings, one with "X10Super" read as a brand): a name with no brand joins only
  // through a model both state; plain names alike stay apart (almonds / sunflower seeds at 0.83).
  if (lineBrand(a) && lineBrand(b)) return false;
  const x = lineModels(a), y = lineModels(b);
  return [...x].some(m => y.has(m));
}
/** Every name of the list that is of one line with a given name (names under 0.7 alike are passed over cheaply).
 * 28 Dec 18:45 (coordinator: Vercel just over its free 4 h CPU; about 1.3 s per pass against 50 posts and 4 s against
 * 400): the shared letter triples are counted through an index of the list instead of comparing every name with each
 * one asked, and a name asked again gets its earlier answer. The answer is the same, in the same order. */
export function lineIndex<T>(rows: { title: string | null | undefined; value: T }[]) {
  const all = rows.filter((r): r is { title: string; value: T } => !!r.title).map(r => ({ ...r, grams: nameGrams(r.title), pairs: namePairs(r.title) }));
  const byGram = new Map<string, number[]>(), byPair = new Map<string, number[]>();
  all.forEach((r, i) => {
    for (const g of r.grams) { const list = byGram.get(g); if (list) list.push(i); else byGram.set(g, [i]); }
    for (const p of r.pairs) { const list = byPair.get(p); if (list) list.push(i); else byPair.set(p, [i]); }
  });
  const asked = new Map<string, T[]>();
  return (title: string | null | undefined) => {
    if (!title) return [];
    const known = asked.get(title);
    if (known) return [...known];
    const grams = nameGrams(title), pairs = namePairs(title);
    const shared = new Map<number, number>();
    for (const g of grams) for (const i of byGram.get(g) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    const near = new Set<number>();
    for (const [i, n] of shared) if (n / Math.max(1, Math.min(grams.size, all[i].grams.size)) >= LINE_LIKENESS) near.add(i);
    for (const p of pairs) for (const i of byPair.get(p) ?? []) near.add(i);
    const found = [...near].sort((x, y) => x - y).filter(i => sameLine(title, all[i].title)).map(i => all[i].value);
    asked.set(title, found);
    return [...found];
  };
}
