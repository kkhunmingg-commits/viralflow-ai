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
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.,])([a-z]{0,4}\d{3,6}[a-z]{0,3})(?![\p{N}.,])\s*(%|w\b|mah|นิ้ว|inch|mm|cm|ml|g\b|kg|บาท|฿|ปี|ชิ้น|เส้น|วัตต์|ลิตร|l\b|gb|tb|mbps|rpm|hz|v\b)?/gu)) {
    const code = m[1];
    if (m[2] || /^(19|20)\d{2}$/.test(code) || /^\d+(w|v|l|g|mm|cm)$/.test(code)) continue;
    out.add(code);
  }
  for (const p of text.matchAll(/฿\s*([\d,]+)/g)) out.delete(p[1].replace(/,/g, ""));
  return [...out];
}

/** "same" model, "other" model, or the names cannot be compared ("unknown"): one or both state no model. */
export function modelsSay(title: string, shown: string): "same" | "other" | "unknown" {
  const mine = modelsOf(title), theirs = modelsOf(shown);
  if (!mine.length || !theirs.length) {
    // No "รุ่น" to compare: the same model number on both sides is a match (another number decides nothing).
    const codes = modelCodes(title), seen = new Set(modelCodes(shown));
    return codes.some(c => seen.has(c)) ? "same" : "unknown";
  }
  return mine.some(a => theirs.some(b => phrasesMatch(a, b, title, shown))) ? "same" : "other";
}

/** "right" only when the shown name positively states the clip's model; "wrong" for another model; else "unknown". */
export function pinVerdict(title: string, shown: string): "right" | "wrong" | "unknown" {
  if (!shown.trim()) return "unknown";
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
