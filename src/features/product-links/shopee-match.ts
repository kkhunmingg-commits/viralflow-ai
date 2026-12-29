import { z } from "zod";

/**
 * 10 Dec (Lucky: "one product on every platform, but the Shopee commission must be real"): a TikTok Shop clip's product
 * found again in Shopee Affiliate by the owner's Chrome. Only an offer that shows a commission rate, whose name and
 * price are close to the TikTok product, is kept; its short commission link goes on Facebook / Instagram / YouTube.
 */
export const SHOPEE_MIN_NAME = 30, SHOPEE_MIN_PRICE = 60;
export const shopeeMatchSchema = z.object({
  itemId: z.string().regex(/^\d{4,24}$/),
  title: z.string().trim().min(2).max(200),
  price: z.number().positive().max(10_000_000).nullable(),
  rate: z.number().positive().max(100),
  link: z.string().regex(/^https:\/\/s\.shopee\.co\.th\/[A-Za-z0-9_-]{4,40}$/),
  image: z.string().regex(/^https:\/\/[a-z0-9.-]+\.susercontent\.com\/[\w./-]{4,300}$/).nullable().optional(),
  sold: z.string().max(40).nullable().optional(),
  nameMatch: z.number().int().min(SHOPEE_MIN_NAME).max(100),
  priceMatch: z.number().int().min(SHOPEE_MIN_PRICE).max(100).nullable(),
});
export type ShopeeMatch = z.infer<typeof shopeeMatchSchema> & { at: string };

/**
 * 26 Dec (Lucky: wrong Shopee tag, second day): TikTok "KULTHIRA รุ่น ผ้าแพรsilk cotton ปักลายซูพีเรีย … รุ่นขายดี!! Bestseller"
 * was matched to Shopee "KULTHIRA รุ่น Cotton Two tone … รุ่นขายดี!! Bestseller": same brand, same shop words, another
 * model. When both names say which model ("รุ่น X", not "รุ่นที่ 15" or "รุ่นขายดี"), the model must be the same.
 */
const NOT_A_MODEL = /^(ที่|ขายดี|ใหม่|ล่าสุด|ยอดนิยม|พิเศษ|อัพเกรด|อัปเกรด|ฮิต|hot|top|best)/i;
export function modelName(title: string) {
  const text = title.normalize("NFC").toLowerCase();
  for (const m of text.matchAll(/รุ่น\s*([^\s|｜,，/()【】\[\]!]+)/g)) {
    const word = m[1].replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
    if (word.length >= 3 && !NOT_A_MODEL.test(word)) return word;
  }
  return null;
}
/**
 * 27 Dec (BAGSMART laptop backpack with a bow, Shopee offer of a BAGSMART cosmetics organiser bag): one brand sells
 * many kinds of bag. Each name's kind of bag; two names that each say one, and none in common, are different products.
 */
const BAG_KINDS: Array<[string, RegExp]> = [
  ["backpack", /เป้|backpack|laptop|แล็ปท็อป|โน้ตบุ๊ก|โน๊ตบุ๊ค|notebook/i],
  ["organiser", /จัดระเบียบ|เครื่องสำอาง|ใส่เครื่องสำอาง|cosmetic|toiletry|makeup|ห้องน้ำ/i],
  ["luggage", /เดินทางล้อลาก|ล้อลาก|luggage|suitcase|กระเป๋าเดินทาง(?!ใบเล็ก)/i],
  ["wallet", /สตางค์|wallet|ใส่บัตร/i],
];
export function bagKinds(title: string) {
  const t = title.normalize("NFKC");
  return /กระเป๋า|bag|backpack|wallet|luggage|suitcase/i.test(t) ? BAG_KINDS.filter(([, re]) => re.test(t)).map(([kind]) => kind) : [];
}
/**
 * 27 Dec (Lucky: "หาสินค้ามาไม่ตรง"; KULTHIRA "รุ่น Cotton" / "รุ่น Soft sweet Collection" matched to "รุ่น Cotton Two tone" /
 * "รุ่น Mellow Line Collection"): the whole model phrase after "รุ่น", every Latin word of it ("cotton two tone"), not only
 * its first word. "Collection" and shop words are left out. Null when the name says no model this way.
 */
export function modelPhrase(title: string) {
  const text = title.normalize("NFC").toLowerCase();
  for (const m of text.matchAll(/รุ่น\s*([a-z0-9][a-z0-9.+-]*(?:\s+[a-z0-9][a-z0-9.+-]*)*)/g)) {
    const words = m[1].split(/\s+/).filter(w => !/^(collection|series|edition|bestseller)$/.test(w) && !/^\d+%?$/.test(w));
    if (words.length && !NOT_A_MODEL.test(words[0])) return words.join(" ");
  }
  return null;
}
const threads = (t: string) => /(\d{3,4})\s*เส้นด้าย/.exec(t.normalize("NFKC"))?.[1] ?? "";
/** Model numbers and letter-digit codes ("9928", "jm13", "e29"), not sizes, watts, years, "CODE 1" or "มอก." numbers. */
/** 28 Dec (usmile P10 pinned as Y1S: "P10" was too short to count and "IPX7" was taken as the model): ratings, versions,
 * resolutions and amounts are never a model. */
const SPEC_NOT_MODEL = /\bip[x]?\s*-?\d+\b|\bwi-?\s?fi\s*-?\d\b|\bbluetooth\s*v?\d(\.\d)?\b|\bbt\s*v?\d(\.\d)?\b|\bv\d\.\d\b|\b\d+\s*\+\s*\d+\s*gb\b|\b\d[\d,.]*\s*(cvia|ansi|lumens?|lm|lux|nits?|dpi|fps|ppi|db|cc)\b|\b(usb|type|gen|ddr|lte|hdmi|mp)\s*-?\d+\b|\b(480|720|1080|1440|2160)p\b|\b[2-8]k\b|\b[345]g\b/g;
export function modelCodesOf(title: string) {
  const text = title.normalize("NFKC").toLowerCase().replace(/มอก\.?\s*[\d-]+|\bcode\s*\d+\b|รับประกัน\s*\d+\s*ปี/g, " ").replace(SPEC_NOT_MODEL, " ");
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.,])([a-z]{0,5}-?\d{1,6}[a-z]{0,3})(?![\p{N}.,a-z])\s*(%|w\b|mah|นิ้ว|วัน|เดือน|ชั่วโมง|ชม|นาที|inch|mm|cm|ml|g\b|kg|บาท|฿|ปี|ชิ้น|เส้น|วัตต์|ลิตร|l\b|gb|tb|mbps|rpm|hz|v\b|btu|ซอง|แผ่น|ฟังก์ชั่น|ฟังก์ชัน|กิโลกรัม|กิโล|กรัม|กก|มิลลิลิตร|มล|เม็ด|แคปซูล|ขวด|กล่อง|ถุง|แพ็ค|ขั้นตอน|ดาว|เมตร|m\b|x\d)?/gu)) {
    const code = m[1].replace("-", "");
    if (m[2] || /^(19|20)\d{2}$/.test(code) || /^\d+(w|v|l|g|mm|cm|ml|kg|btu|mah|gb|tb|hz|d|k|in|pcs|h|m|x|s|th|st|nd|rd)$/.test(code)) continue;
    // 28 Dec: a short code counts only with a letter before its digits ("P10", "L6", "Y1S", "E29"); bare numbers need 3+ digits.
    if (/^\d{1,2}$/.test(code) || /^[a-z]+\d$/.test(code) && code.length < 2) continue;
    out.add(code);
  }
  return [...out];
}
/** True when both names name a model and the two models differ (one may be the other with letters added: "ZN" / "ZNU",
 * but "cotton" is not "cotton two tone"), another thread count, another model number, a model number only the Shopee
 * name has, or both say a kind of bag and the kinds differ. */
const PLAIN_LATIN = /^(usb|led|lcd|pc|pp|tsa|lock|type|bluetooth|wifi|wireless|portable|digital|electric|auto|smart|mini|pro|max|plus|new|set|hot|sale|free|premium|original|official|black|white|pink|blue|baggage|luggage|cod)$/i;
/** 27 Dec (an unbranded rain shower, a USB suitcase): a name with no brand and no model number cannot prove which
 * product a Shopee listing is; any shop sells "ฝักบัวอาบน้ำเรนชาวเวอร์". Such a match is never used. */
export function nameUnprovable(title: string) {
  const latin = (title.normalize("NFKC").match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? []).filter(w => !PLAIN_LATIN.test(w) && !/^(pc|pp|abs)\d+$/i.test(w));
  return !latin.length && !modelCodesOf(title).length;
}
/** A line's own name said the way shops say models: "Century รุ่นที่ 15", "Marshmallow Collection", "Space 2", "mini 2"
 * (the coordinator, 27 Dec: these count as model words when both names carry them). */
export function lineNames(title: string) {
  const t = title.normalize("NFKC").toLowerCase();
  return [...new Set([...t.matchAll(/([a-z][a-z-]{2,})(?=\s*(?:collection|series|edition)\b|\s*รุ่นที่\s*\d|\s+\d{1,2}(?![\d.,]))/g)].map(m => m[1]))];
}
// 28 Dec (Llamito cacao 250 g: "250 กรัม" on one side, "250g" on the other): an amount reads the same in either language.
const AMOUNT_UNITS: Array<[RegExp, string]> = [[/กิโลกรัม|กก\.?/g, "kg"], [/กรัม/g, "g"], [/มิลลิลิตร|มล\.?/g, "ml"], [/ลิตร/g, "l"]];
const sameUnits = (t: string) => AMOUNT_UNITS.reduce((x, [re, unit]) => x.replace(re, unit), t.normalize("NFKC").toLowerCase());
/** 28 Dec 10:16 (VILILY White Bloom refused at 0.74: "ร้านเจ้าของแบรนด์" on TikTok, "（โปรโมชั่นจำกัดเวลา）" on Shopee):
 * seller words that say nothing about which product it is. LIVE and NEW only as words of their own, in capitals. */
const FILLER = /ร้านเจ้าของแบรนด์|ร้านค้าทางการ|ร้านค้าอย่างเป็นทางการ|โปรโมชั่น(?:จำกัดเวลา)?|โปรโมชัน(?:จำกัดเวลา)?|จำกัดเวลา|ส่งฟรี|พร้อมส่ง(?:ในไทย|จากไทย)?|ส่งจากไทย|ส่งไว|ส่งด่วน|ส่งเร็ว|ของแท้(?:\s*100\s*%)?|แท้\s*100\s*%|ลดราคา|ราคาพิเศษ|ราคาถูก|แถมฟรี|flash\s*sale|(?:สินค้า)?ขายดี(?:ที่สุด)?|best\s*seller|(?<![\p{L}\p{N}])(?:NEW\s+Package|NEW\s+PACKAGE|LIVE|NEW|HOT|SALE)(?![\p{L}\p{N}])/gu;
export function stripFiller(t: string) {
  // 28 Dec 11:14 (Q RUSS at 0.74 with "ของแท้/พร้อมส่ง"): sellers type เเ for แ and "พร้อม ส่ง"; the signs left between
  // two filler words ("/", "|", "+") go with them.
  const typed = t.normalize("NFKC").replace(/\u0e40\u0e40/g, "\u0e41").replace(/พร้อม\s+ส่ง/g, "พร้อมส่ง").replace(/ของ\s+แท้/g, "ของแท้");
  return typed.replace(FILLER, " ").replace(/(^|\s)[\/|+,&]+(?=\s|$)/g, " ").replace(/[\[【(（]\s*[\/|+,&]*\s*[\]】)）]/g, " ").replace(/\s+/g, " ").trim();
}
const plain = (t: string) => sameUnits(stripFiller(t)).replace(/[^\p{L}\p{N}]+/gu, "");
/** 28 Dec: the amounts a name states ("250g", "1.5 l"), in g / ml. */
export function amountsOf(title: string) {
  const out = new Set<string>();
  for (const m of sameUnits(title).matchAll(/(?<![\p{L}\p{N}.,])(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)(?![a-z])/gu)) {
    const n = Number(m[1].replace(",", ".")) * (m[2] === "kg" || m[2] === "l" ? 1000 : 1);
    out.add(`${n}${m[2] === "kg" || m[2] === "g" ? "g" : "ml"}`);
  }
  return [...out];
}
/** How much of the shorter name's letter triples the other has (1 = one name contains the other). */
/** 28 Dec 10:33 (Llamito psyllium 200 g at 0.77: the seller spells ไชเลี่ยม for ไซเลี่ยม): ซ and ช read as one letter, only
 * when both names have the same brand and the same amount; the 0.8 limit stays. */
function sameBesidesSpelling(a: string, b: string) {
  const ba = brandOfTitle(a)?.toLowerCase(), bb = brandOfTitle(b)?.toLowerCase(), aa = amountsOf(a), ab = amountsOf(b);
  if (!ba || ba !== bb || !aa.length || aa.length !== ab.length || aa.some(x => !ab.includes(x))) return false;
  const one = (t: string) => t.replace(/ช/g, "ซ");
  return nameLikeness(one(a), one(b)) >= SAME_NAME_MIN;
}
/** The three-letter pieces nameLikeness compares (exported so a long list can keep them). */
export const nameGrams = (t: string) => { const n = plain(t), g = new Set<string>(); for (let i = 0; i + 3 <= n.length; i++) g.add(n.slice(i, i + 3)); return g; };
export function gramLikeness(x: Set<string>, y: Set<string>) {
  let shared = 0;
  for (const g of x) if (y.has(g)) shared++;
  return shared / Math.max(1, Math.min(x.size, y.size));
}
export function nameLikeness(a: string, b: string) {
  const x = nameGrams(a), y = nameGrams(b);
  let shared = 0;
  for (const g of x) if (y.has(g)) shared++;
  return shared / Math.max(1, Math.min(x.size, y.size));
}
/** 27 Dec: a match whose clip name states no model is proven only by a practically identical Shopee name ("RIFOAM
 * จักรยานออกกำลังกาย … Spin Bike" both sides); "RIFOAM เครื่องสั่น…" vs "… Vibration Plate 150W", or two Twisting Boards
 * worded differently, are not. Tested on the phone thread's pairs: right ones 0.83 and up, wrong ones 0.75 and below. */
export const SAME_NAME_MIN = 0.8;
/** 28 Dec ("Liberty 5" is not "Liberty 5 Pro"): the tier words right after each number or code of a name. */
function tiersOf(title: string) {
  const out = new Map<string, Set<string>>();
  for (const m of title.normalize("NFKC").toLowerCase().matchAll(/(?<![\p{L}\p{N}.,])([a-z]*\d+[a-z]*)(?![\p{N}.,])(?:\s*(pro|max|plus|ultra|lite|neo|air(?!\s*-?\s*(?:conditioner|conditioning|cooler|cooling|purifier|fryer|pump|filter|cushion|mattress|bed|flow|freshener|humidifier|compressor|duster|blower)\b)(?!\s*แอร์))(?![a-z]))?/gu))
    if (!/^\d+(w|v|mah|gb|tb|hz|mm|cm|kg|g|l|ml|k|p)$/.test(m[1])) out.set(m[1], (out.get(m[1]) ?? new Set<string>()).add(m[2] ?? ""));
  return out;
}
export function tierClash(a: string, b: string) {
  const ta = tiersOf(a), tb = tiersOf(b);
  // A name that lists both ("E29 / E29 Ultra") fits either; clash only when the two share no tier for that number.
  return [...ta].some(([n, t]) => tb.has(n) && ![...t].some(x => tb.get(n)!.has(x)));
}

/** Latin words that name a variant of one product: colours, scents and flavours. */
const VARIANT_WORD = /^(white|black|pink|red|blue|green|yellow|purple|violet|orange|brown|beige|grey|gray|silver|gold|golden|navy|cream|ivory|nude|coral|peach|mint|rose|lavender|jasmine|vanilla|musk|oud|sakura|lily|lilac|citrus|lemon|lime|ocean|aqua|amber|woody|floral|fruity|chocolate|cocoa|cacao|coffee|espresso|mocha|latte|matcha|strawberry|blueberry|berry|mango|coconut|banana|melon|watermelon|grape|apple|cherry|honey|caramel|milk|cheese|durian|taro)$/;
/** 28 Dec 12:39 (Llamito matcha 250 g, clip 62e6907f): Shopee items whose name copies the product's but whose photo
 * shows another product (a matcha whisk set, no tin). Never this product's match, whatever the name says. */
export const REFUSED_ITEMS: Record<string, string> = { "53621052048": "รูปเป็นชุดตีมัทฉะ ไม่ใช่สินค้านี้" };
export const itemRefused = (itemId: string | null | undefined) => !!itemId && Object.hasOwn(REFUSED_ITEMS, String(itemId));
/** A Shopee match that is not this product: another model by name, or a refused item. */
export const matchRefused = (tiktokTitle: string, match: { title?: string | null; itemId?: string | null } | null | undefined) =>
  !!match && (itemRefused(match.itemId) || modelNameClash(tiktokTitle, match.title ?? ""));
/** Why a Shopee name is not this clip's product (null: no clash). The reason is kept with a refused lookup. */
/** 28 Dec 16:12 (folding bike 62b7b86c: "AENXRD …" confirmed as "ANCHI …", item 27654680603, names 90% alike, other
 * frames): the brand each name leads with (in its first three words), when neither name has the other's anywhere. A
 * brand written in Thai only, a shop name in front of the brand (the other brand then appears later) or a brand in
 * styled letters (NFKC) do not clash. */
export function brandClashWhy(tiktokTitle: string, shopeeTitle: string): string | null {
  const plain = (t: string) => t.normalize("NFKC").replace(/[\[【(（][^\]】)）]{0,40}[\]】)）]/g, " ");
  const lead = (t: string) => {
    const brand = brandOfTitle(t.normalize("NFKC"));
    if (!brand) return null;
    const first = plain(t).split(/\s+/).filter(Boolean).slice(0, 3).join(" ").toLowerCase();
    return first.includes(brand.toLowerCase()) ? brand : null;
  };
  const a = lead(tiktokTitle), b = lead(shopeeTitle);
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return null;
  const has = (t: string, w: string) => new RegExp(`(?<![A-Za-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "i").test(plain(t).normalize("NFKD").replace(/\p{M}/gu, ""));
  if (has(shopeeTitle, a) || has(tiktokTitle, b)) return null;
  return `another brand (${a} vs ${b})`;
}

/** 29 Dec 19:35 (Colgate 40c355aa: the clip sells "2 แถม 1 … รวม 3 หลอด … x3", the saved Shopee item was "แพ็ค 2 หลอด"):
 * how many pieces a name sells, when it says so: "รวม N", "N แถม M", "แพ็ค N" / "pack of N" / "N pack", "xN", or
 * "N หลอด/ขวด/ชิ้น…" (never "หลอดละ 100"). null when the name does not say. */
const PIECE = "หลอด|ขวด|ชิ้น|ซอง|กล่อง|ถุง|กระปุก|ตลับ|แท่ง|ก้อน|ห่อ|แพ็ค|แพค|pcs|pieces|tubes|bottles";
export function packCountOf(title: string): number | null {
  const t = title.normalize("NFKC").toLowerCase().replace(/,/g, "");
  const n = (x: number) => (x >= 1 && x <= 99 ? x : null);
  const rx = (body: string) => new RegExp(body.replaceAll("P", `(?:${PIECE})`));
  let m = rx(String.raw`รวม\s*(\d{1,2})\s*P`).exec(t);
  if (m) return n(Number(m[1]));
  m = rx(String.raw`(?<![\d.])(\d{1,2})\s*P?\s*แถม\s*(\d{1,2})(?![\d.])`).exec(t);
  if (m) return n(Number(m[1]) + Number(m[2]));
  m = /(?:แพ็ค|แพค|pack(?:\s*of)?)\s*(\d{1,2})(?![\d.])/.exec(t) ?? /(?<![\d.])(\d{1,2})\s*(?:pack|แพ็ค)(?![a-z])/.exec(t);
  if (m) return n(Number(m[1]));
  // "100g x3", "x 3": not a model code such as "X10".
  m = /(?:\d\s*(?:g|ml|kg|l|oz|กรัม|มล\.?|ก\.|ลิตร)|\d)\s*[x×*]\s?(\d{1,2})(?![\d.a-z])/.exec(t) ?? /(?<![a-z0-9])[x×]\s+(\d{1,2})(?![\d.a-z])/.exec(t);
  if (m) return n(Number(m[1]));
  m = rx(String.raw`(?<![\d.])(\d{1,2})\s*P(?!ละ)`).exec(t);
  return m ? n(Number(m[1])) : null;
}

export function modelClashWhy(tiktokTitle: string, shopeeTitle: string): string | null {
  if (nameUnprovable(tiktokTitle)) return "no brand or model in the clip name";
  const pa = packCountOf(tiktokTitle), pb = packCountOf(shopeeTitle);
  if (pa !== null && pb !== null && pa !== pb) return `another pack count (${pa} vs ${pb})`;
  const brand = brandClashWhy(tiktokTitle, shopeeTitle);
  if (brand) return brand;
  if (tierClash(tiktokTitle, shopeeTitle)) return "another tier (pro/max/ultra...)";
  // 28 Dec: a name with no model code: both state an amount and none is the same (250 g is not 500 g).
  const aa = amountsOf(tiktokTitle), ab = amountsOf(shopeeTitle);
  if (!modelCodesOf(tiktokTitle).length && aa.length && ab.length && !aa.some(x => ab.includes(x))) return `another amount (${aa.join("/")} vs ${ab.join("/")})`;
  if (!modelPhrase(tiktokTitle) && !modelName(tiktokTitle) && !modelCodesOf(tiktokTitle).length && !lineNames(tiktokTitle).some(w => new RegExp(`(?<![a-z])${w}(?![a-z])`).test(shopeeTitle.normalize("NFKC").toLowerCase()))
    && nameLikeness(tiktokTitle, shopeeTitle) < SAME_NAME_MIN && !sameBesidesSpelling(tiktokTitle, shopeeTitle)) return `no model: names too unlike (${nameLikeness(tiktokTitle, shopeeTitle).toFixed(2)} < ${SAME_NAME_MIN})`;
  // 28 Dec 10:16: a name with no model code whose Latin product words differ on both sides ("White Bloom" / "Pink Bloom").
  if (!modelCodesOf(tiktokTitle).length) {
    const words = (t: string) => new Set((stripFiller(t).toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []).filter(w => !/^(the|and|for|with|from|new|eau|parfum|edp|edt|perfume|set|size|pcs|free|sale|official|shop|store)$/.test(w)));
    const wa = words(tiktokTitle), wb = words(shopeeTitle);
    const onlyA = [...wa].filter(w => !wb.has(w)), onlyB = [...wb].filter(w => !wa.has(w));
    // 28 Dec 11:14 (KARI Red Dose 50X 500 ml refused for "intensive/formula vs skin"): only words that name a variant
    // (a colour, scent or flavour) refuse a pair; general words (skin, intensive, formula, original...) do not.
    const va = onlyA.filter(w => VARIANT_WORD.test(w)), vb = onlyB.filter(w => VARIANT_WORD.test(w));
    if ([...wa].some(w => wb.has(w)) && va.length && vb.length) return `another variant word (${va.join("/")} vs ${vb.join("/")})`;
  }
  const ka = bagKinds(tiktokTitle), kb = bagKinds(shopeeTitle);
  if (ka.length && kb.length && !ka.some(k => kb.includes(k))) return "another kind of bag";
  const ta = threads(tiktokTitle), tb = threads(shopeeTitle);
  if (ta && tb && ta !== tb) return "another thread count";
  const ca = modelCodesOf(tiktokTitle), cb = modelCodesOf(shopeeTitle);
  // 28 Dec: codes must be the same code ("100p" is not "100"); a clip code the Shopee name lacks, while it states another, clashes.
  const sameCode = ca.some(x => cb.includes(x));
  if (ca.length && cb.length && ca.some(x => !cb.includes(x))) return `another model code (${ca.join("/")} vs ${cb.join("/")})`;
  // 27 Dec (straightener "เครื่องหนีบร้อยล้าน" matched to "… 9928"): the Shopee name says a model the clip's name does not.
  if (cb.length && !sameCode && (ca.length || !modelPhrase(tiktokTitle))) return `Shopee name states a model the clip does not (${cb.join("/")})`;
  const na = modelPhrase(tiktokTitle) ?? modelName(tiktokTitle), nb = modelPhrase(shopeeTitle) ?? modelName(shopeeTitle);
  if (!na || !nb) return null;
  if (na === nb) return null;
  if (sameCode) return null;
  const one = (p: string) => !p.includes(" ");
  return one(na) && one(nb) && (na.startsWith(nb) || nb.startsWith(na)) ? null : `another model name (${na} vs ${nb})`;
}
export function modelNameClash(tiktokTitle: string, shopeeTitle: string) {
  return modelClashWhy(tiktokTitle, shopeeTitle) !== null;
}

/** What to type in Shopee's search: the start of the product name without brackets, emoji or promo words. */
/** 28 Dec 09:39 ("New Year's Gift" was searched as PLAYBOY's brand): words shops put in brackets that are no brand. */
const PROMO_WORD = /^(new|year'?s?|gift|gifts|christmas|xmas|free|hot|sale|promo|promotion|flash|best|seller|official|shop|store|mall|ready|stock|deal|deals|special|limited|edition|top|sell|premium|original|genuine|authentic|thailand|th|\d+(\.\d+)?)$/i;
function bracketBrandOf(title: string) {
  const inner = /^[\[【(（]\s*([A-Za-z][A-Za-z0-9&.' -]{1,24}?)\s*[\]】)）]/.exec(title.trim())?.[1];
  if (!inner || /ส่ง|ของแท้/.test(inner)) return null;
  // A brand that has such a word in it ("New Balance") stays; one made of such words only is no brand.
  return inner.split(/\s+/).some(w => !PROMO_WORD.test(w)) ? inner : null;
}
/** The product's brand: a bracketed one, else the first Latin word that is not a common word. */
export function brandOfTitle(title: string) {
  const bracket = bracketBrandOf(title);
  if (bracket) return bracket;
  const plainTitle = title.replace(/[\[【(（][^\]】)）]{0,40}[\]】)）]/g, " ");
  return (plainTitle.normalize("NFKC").match(/[A-Za-z][A-Za-z0-9&-]{2,}/g) ?? []).find(w => !PLAIN_LATIN.test(w) && !PROMO_WORD.test(w) && !modelCodesOf(w).length) ?? null;
}
/** 28 Dec 09:39 (coordinator): a short search for a later lookup, brand and model number only ("PLAYBOY 3535"). */
export function shortShopeeQuery(title: string) {
  const brand = brandOfTitle(title), code = modelCodesOf(title)[0];
  return brand && code ? `${brand} ${code.toUpperCase()}` : null;
}
/** 28 Dec 15:45 (the phone thread, over 59 saved Shopee names): a slogan before "|" ("Carry On Backpack | Tpartner Navis",
 * "ขายดีอันดับ 1 | Tpartner Maxxie"), shop words ("มีส่งทันที"), a material's share ("PP100%") and a run of praise words
 * ("Super Professional Premium") say nothing about which product it is. For the search words only. */
const SLOGAN_PART = /^\s*(?:(?:carry|on|backpack|best|seller|hot|sale|new|ขายดี\S*|อันดับ|\d+|no\.?|#)\s*)+\|/i;
const SHOP_WORDS = /มีส่งทันที|ส่งเร็ว\S*|พร้อมส่ง\S*|สร้างได้ด้วยตัวเรา|ส่งไว\S*|ส่งฟรี\S*/g;
const MATERIAL_SHARE = /(?<![A-Za-z0-9])(?:PP|PC|PU|PE|ABS|PVC|TPU|EVA)\s*\d{2,3}\s*%/gi;
const PRAISE_RUN = /(?<![A-Za-z])(?:(?:super|professional|premium|quality|high)\s+){1,}(?:super|professional|premium|quality|high)(?![A-Za-z])/gi;
export const searchName = (title: string) => title.replace(SLOGAN_PART, " ").replace(SHOP_WORDS, " ").replace(MATERIAL_SHARE, " ").replace(PRAISE_RUN, " ").replace(/\s+/g, " ").trim();

export function shopeeQuery(title: string) {
  title = searchName(title);
  const plain = stripFiller(title).replace(/[\[【(（][^\]】)）]{0,40}[\]】)）]/g, " ").replace(/[^\p{L}\p{M}\p{N}.+\- ]+/gu, " ")
    .replace(/(อันดับ\s*(?:1|หนึ่ง)(?!\d)|no\.?\s*1(?!\d))/gi, " ").replace(/\s+/g, " ").trim();
  const cut = plain.length <= 48 ? plain : plain.slice(0, 48), space = cut.lastIndexOf(" ");
  let query = (plain.length <= 48 || space <= 20 ? cut : cut.slice(0, space)).trim();
  // 28 Dec 10:16 ("… โปรโมชั่นน้ำหอมGlam ขนาด"): never ends on a word that waits for its number; the size goes in if it fits.
  query = query.replace(/\s*(ขนาด|รุ่น|สี|แบบ|ปริมาณ|size)$/i, "").trim();
  const amount = /(\d+(?:[.,]\d+)?\s*(?:ml|มล\.?|g|กรัม|kg|ลิตร|l))(?![\p{L}])/iu.exec(stripFiller(title))?.[1];
  if (amount && !query.replace(/\s/g, "").toLowerCase().includes(amount.replace(/\s/g, "").toLowerCase()) && query.length + amount.length < 60) query = `${query} ${amount}`;
  // 28 Dec 09:01 (PLAYBOY watch 3535: no match in 77 items): the brand of a "【BRAND】" name and the model numbers stay in
  // the search even when the brackets or the 48-letter cut took them out.
  const low = query.toLowerCase();
  const brand = bracketBrandOf(title);
  if (brand && !low.includes(brand.toLowerCase())) query = `${brand} ${query}`;
  for (const code of modelCodesOf(title).slice(0, 2)) if (!query.toLowerCase().replace(/[-\s]/g, "").includes(code)) query = `${query} ${code.toUpperCase()}`;
  return query.trim();
}

const TIKTOK_ONLY = /ตะกร้า|TikTok\s*Shop/i;
/** The caption and first comment of a TikTok Shop clip when it goes to Facebook / Instagram / YouTube with the Shopee link. */
export function shopeeSocialText(caption: string, match: Pick<ShopeeMatch, "link">) {
  const lines = caption.split("\n").filter(line => !TIKTOK_ONLY.test(line) || /^#/.test(line.trim()));
  const tags = lines.findIndex(line => /^#/.test(line.trim()));
  const body = (tags < 0 ? lines : lines.slice(0, tags)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const hashtags = tags < 0 ? "" : lines.slice(tags).join(" ").split(/\s+/).filter(tag => tag && !/^#TikTokShop/i.test(tag)).concat("#ShopeeTH").filter((t, i, all) => all.indexOf(t) === i).join(" ");
  return {
    caption: [body, "", `🛒 ดูสินค้าใน Shopee: ${match.link}`, "ราคาและโปรโมชันดูที่ลิงก์ (อาจเปลี่ยนตามร้าน)", "คลิปนี้สร้างด้วย AI จากภาพสินค้า · มีลิงก์ affiliate (อาจได้ค่าคอมมิชชัน)", hashtags]
      .filter((line, i) => line || i === 1).join("\n").slice(0, 2000),
    comment: `🛒 ลิงก์สินค้า (Shopee): ${match.link}`,
  };
}
