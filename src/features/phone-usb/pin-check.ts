import { modelCodesOf, tierClash } from "@/features/product-links/shopee-match";
/**
 * 26 Dec (Lucky: "ต้องทำระบบตรวจสอบใหม่ให้ดีกว่านี้ไม่ใช่มานั่งตรวจเองทุกวัน"): what the phone really tagged on a Shopee
 * post, read from its screen, decides whether the post is right; the web's own match never counts as proof.
 */

/** The product name the phone read on the screen after adding it ("ปักจริง: …" in a POSTED note), or "". */
export function pinnedFrom(note: string | null | undefined) {
  return /ปักจริง:\s*([^·]+)/.exec(note ?? "")?.[1]?.trim() ?? "";
}

/** The names a look-only check read on the posted video: its basket strip and the product page it opens. */
export function basketFrom(note: string | null | undefined) {
  const read = (key: string) => new RegExp(`${key}:\\s*([^·]+)`).exec(note ?? "")?.[1]?.trim() ?? "";
  return { basket: read("ตะกร้า"), item: read("สินค้า") };
}

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Words after "รุ่น" that say what kind of product it is, or are shop talk: never the model. */
const KIND = /^(ชุดเครื่องนอน|เครื่องนอน|ผ้าปูที่นอน|ผ้าปู|ผ้านวม|หมอน|ปลอกหมอน|คอตตอน|กระเป๋าเดินทาง|กระเป๋า|รองเท้า)$/;
const SHOP = /^(ที่|ขายดี|ใหม่|ล่าสุด|ยอดนิยม|พิเศษ|อัพเกรด|อัปเกรด|ฮิต|hot|top|best|new)/i;
const GENERIC = /^(collection|series|edition|premium|set)$/i;
type Phrase = { words: string[]; cut: boolean };

/**
 * Every model a name states: "รุ่น Cozy Blossom Collection" → cozy blossom, "Elite รุ่นที่ 13" → elite13. The words after
 * "รุ่น" go on while they are Latin; a phrase that runs to the very end of the text was cut by the screen.
 */
export function modelsOf(title: string): Phrase[] {
  const text = title.normalize("NFKC").replace(/[｜|,，/()【】[\]!…]+/g, " ").replace(/\s+/g, " ").trim();
  const out: Phrase[] = [];
  for (const m of text.matchAll(/(?:([A-Za-z][A-Za-z'-]*)\s*)?รุ่นที่\s*(\d+)/g)) if (m[1]) out.push({ words: [norm(m[1] + m[2])], cut: false });
  for (const m of text.matchAll(/รุ่น(?!ที่)\s*/g)) {
    const tokens = text.slice((m.index ?? 0) + m[0].length).split(" ").filter(Boolean);
    while (tokens.length && KIND.test(tokens[0])) tokens.shift();
    if (!tokens.length || tokens[0].startsWith("รุ่น") || SHOP.test(tokens[0])) continue;
    const words = [tokens[0]];
    for (const t of tokens.slice(1)) { if (!/^[A-Za-z][A-Za-z'-]+$/.test(t)) break; words.push(t); }
    const used = words.length, cut = used === tokens.length;
    const clean = words.map(norm).filter((w, i) => w && !(i > 0 && GENERIC.test(w)));
    // "Cozy Blossom Collect…": a cut word that is the start of a generic word is that word.
    if (cut && clean.length > 1 && ["collection", "series", "edition", "premium"].some(g => g.startsWith(clean[clean.length - 1]))) clean.pop();
    if (clean.length && !(cut && clean.length === 1 && [...clean[0]].length < 3)) out.push({ words: clean, cut });
  }
  return out;
}

function phrasesMatch(mine: Phrase, shown: Phrase, title: string, shownText: string) {
  if (shown.cut) { // the screen cut the name: what is shown must be the start of the clip's model
    const n = shown.words.length;
    return n <= mine.words.length && shown.words.every((w, i) => i < n - 1 ? w === mine.words[i] : mine.words[i].startsWith(w) && [...w].length >= 3);
  }
  if (mine.words[0] !== shown.words[0]) return false;
  const inShown = norm(shownText), inTitle = norm(title);
  return mine.words.slice(1).every(w => inShown.includes(w)) && shown.words.slice(1).every(w => inTitle.includes(w));
}

/**
 * 27 Dec (PLAYBOY watch "… 3026" on both sides): a model number of 3+ digits, or a code such as "CM1480B", that is not a
 * size, a percentage, watts, a price, an amount or a year.
 */
export function modelCodes(title: string) {
  // 27 Dec: shop boilerplate ("มอก. 1985-2549", "CODE 1") is never a model.
  const text = title.normalize("NFKC").toLowerCase().replace(/มอก\.?\s*[\d-]+|\bcode\s*\d+\b/g, " ");
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.,])([a-z]{0,4}\d{3,6}[a-z]{0,3})(?![\p{N}.,])\s*(%|w\b|mah|นิ้ว|inch|mm|cm|ml|g\b|kg|บาท|฿|ปี|ชิ้น|เส้น|วัตต์|ลิตร|l\b|gb|tb|mbps|rpm|hz|v\b|btu|ซอง|แผ่น|เม็ด)?/gu)) {
    const code = m[1];
    if (m[2] || /^(19|20)\d{2}$/.test(code) || /^\d+(w|v|l|g|mm|cm|ml|kg|btu|mah|gb|tb|hz)$/.test(code)) continue;
    out.add(code);
  }
  for (const p of text.matchAll(/฿\s*([\d,]+)/g)) out.delete(p[1].replace(/,/g, ""));
  return [...out];
}

const BOILER = /มอก\.?\s*[\d-]+|รับประกัน\S*|สำหรับมืออาชีพ|มืออาชีพ|\bcode\s*\d+\b|ของแท้|ส่งฟรี|พร้อมส่ง|ขายดี/gi;
/** Letter-and-digit model codes, hyphens dropped ("ZNPAC-12A" → "znpac12a"), as the phone's gate reads them. */
export function alnumCodes(title: string) {
  const t = title.normalize("NFKC").replace(BOILER, " ");
  return [...new Set([...t.matchAll(/[A-Za-z][A-Za-z0-9-]*\d[A-Za-z0-9-]*/g)].map(m => m[0].toLowerCase().replace(/[^a-z0-9]/g, "")).filter(c => c.length >= 5))];
}
const codeLike = (x: string, y: string) => x === y || (Math.min(x.length, y.length) >= 5 && (x.startsWith(y) || y.startsWith(x)) && Math.abs(x.length - y.length) <= 2);
/** The same name letter for letter as far as the shorter goes (Shopee cuts long names), at least 20 letters. */
const sameWords = (a: string, b: string) => { const x = norm(a), y = norm(b), n = Math.min(x.length, y.length); return n >= 20 && x.slice(0, n) === y.slice(0, n); };

/**
 * "same" model, "other" model, or the names cannot be compared ("unknown"). 27 Dec: the same proof as the phone's
 * gate (pin_confirmed): a shared model number or code, the clip's own name, or, when neither name states any model,
 * the same brand worded almost the same. Two different numbers stay "unknown" here (a number alone never deletes).
 */
/** The phone's screens cut names at about 55-62 letters, or end them with "…". */
export const maybeCut = (t: string) => /(…|\.\.\.)\s*$/.test(t) || ([...t.trim()].length >= 55 && [...t.trim()].length <= 62);
/** "600 เส้นด้าย": a sheet's thread count, which tells one line of a bedding brand from another. */
export const threadCount = (t: string) => /(\d{3,4})\s*เส้นด้าย/.exec(t.normalize("NFKC"))?.[1] ?? "";

export function modelsSay(title: string, shown: string): "same" | "other" | "unknown" {
  // 27 Dec (KULTHIRA ผ้าแพร 3D 600 เส้นด้าย vs "… Forest … 500 เส้นด้าย"): another thread count is another product.
  const ta = threadCount(title), tb = threadCount(shown);
  if (ta && tb && ta !== tb) return "other";
  const mine = modelsOf(title), theirs = modelsOf(shown);
  if (!mine.length || !theirs.length) {
    const codes = modelCodes(title), seen = new Set(modelCodes(shown));
    const al = alnumCodes(title), seenAl = alnumCodes(shown);
    if (codes.some(c => seen.has(c)) || al.some(x => seenAl.some(y => codeLike(x, y)))) return "same";
    // A name cut before its model ("รุ่น D" for "รุ่น Duraguard") reads like the start of the clip's: only names that
    // state no model at all are matched by their words.
    if (codes.length || seen.size || al.length || seenAl.length || mine.length || theirs.length || /รุ่น/.test(shown)) return "unknown";
    if (sameWords(title, shown)) return "same";
    const brand = brandOf(title).toLowerCase();
    const words = (t: string) => new Set(t.toLowerCase().replace(BOILER, " ").match(/[a-z]{3,}|[\u0E00-\u0E7F]{3,}/g) ?? []);
    const a = words(title), b = words(shown);
    const overlap = [...a].filter(w => b.has(w)).length / Math.max(1, Math.min(a.size, b.size));
    // A name the screen cut (about 55+ letters) never proves a match by its words: what was cut may be the model.
    return brand.length >= 2 && shown.toLowerCase().includes(brand) && overlap >= 0.6 && !maybeCut(shown) ? "same" : "unknown";
  }
  return mine.some(a => theirs.some(b => phrasesMatch(a, b, title, shown))) ? "same" : "other";
}

/** "right" only when the shown name positively states the clip's model; "wrong" for another model; else "unknown". */
export function pinVerdict(title: string, shown: string): "right" | "wrong" | "unknown" {
  if (!shown.trim()) return "unknown";
  // 28 Dec (usmile P10 tagged as Y1S): the web's model reading: short codes count, ratings and versions do not; a code of
  // the clip that the shown name lacks while it states another, or another tier ("Liberty 5 Pro"), is another model.
  // Bare numbers ("3026" / "3027") still decide nothing here (a strip can cut or misread them).
  const lettered = (t: string) => modelCodesOf(t).filter(c => /[a-z]/.test(c));
  const ca = lettered(title), cb = lettered(shown);
  if ((ca.length && cb.length && ca.some(c => !cb.includes(c))) || tierClash(title, shown)) return "wrong";
  const says = modelsSay(title, shown);
  return says === "same" ? "right" : says === "other" ? "wrong" : "unknown";
}

/** The brand: the first word of the clip's name, without brackets (the basket strip starts with it). */
export function brandOf(title: string) {
  return title.replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)/g, " ").trim().split(/[\s—–-]+/)[0]?.slice(0, 30) ?? "";
}

/**
 * Two phrases of the caption's first line that the posted video's page shows (Shopee shows the caption whole in its
 * comment panel): the phone opens videos until one shows both, so it looks at that clip and no other.
 */
/** 28 Dec: the caption's first line (hashtags and signs dropped, cut between words, at most 40 letters): a phrase only
 * that post carries, for a look or deletion whose brand words fit other posts of the same shop too. */
export function captionLine(caption: string) {
  const line = caption.split("\n").map(l => l.replace(/#\S+/g, " ").replace(/[^\p{L}\p{M}\p{N}\s'.]/gu, " ").replace(/\s+/g, " ").trim()).find(l => [...l].length >= 8) ?? "";
  if ([...line].length <= 40) return line;
  const cut = line.slice(0, 40).replace(/\s+\S*$/, "");
  return [...cut].length >= 8 ? cut : "";
}

export function checkPhrases(caption: string) {
  const lines = caption.split("\n").filter(l => l.trim() && !l.trim().startsWith("#"))
    .map(l => l.replace(/#\S+/g, " ").replace(/[^\p{L}\p{M}\p{N}\s'.]/gu, " "));
  // 27 Dec: a first line of one word ("สินค้า 🔥") takes its other phrase from the next lines.
  const out: string[] = [];
  for (const line of lines) {
    const words = [...new Set(line.split(/\s+/).filter(w => [...w].length >= 4 && !out.includes(w)))].sort((a, b) => [...b].length - [...a].length);
    out.push(...words.slice(0, 2 - out.length));
    if (out.length >= 2) break;
  }
  return out;
}
