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
const NOT_MODEL = /^(ที่|ขายดี|ใหม่|ล่าสุด|ยอดนิยม|พิเศษ|อัพเกรด|อัปเกรด|ฮิต|hot|top|best)/i;
export function modelName(title: string) {
  const text = title.normalize("NFC").toLowerCase();
  for (const m of text.matchAll(/รุ่น\s*([^\s|｜,，/()【】\[\]!]+)/g)) {
    const word = m[1].replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
    if (word.length >= 3 && !NOT_MODEL.test(word)) return word;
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
/** True when both names name a model and the two models differ (one may be the other with letters added: "ZN" / "ZNU"),
 * or both say a kind of bag and the kinds differ. */
export function modelNameClash(tiktokTitle: string, shopeeTitle: string) {
  const ka = bagKinds(tiktokTitle), kb = bagKinds(shopeeTitle);
  if (ka.length && kb.length && !ka.some(k => kb.includes(k))) return true;
  const a = modelName(tiktokTitle), b = modelName(shopeeTitle);
  if (!a || !b) return false;
  return !(a.startsWith(b) || b.startsWith(a));
}

/** What to type in Shopee's search: the start of the product name without brackets, emoji or promo words. */
export function shopeeQuery(title: string) {
  const plain = title.replace(/[\[【(（][^\]】)）]{0,40}[\]】)）]/g, " ").replace(/[^\p{L}\p{M}\p{N}.+\- ]+/gu, " ")
    .replace(/(ส่งฟรี|พร้อมส่ง(?:ในไทย|จากไทย)?|ส่งจากไทย|ส่งไว|ส่งด่วน|ของแท้|ลดราคา|ราคาถูก|แถมฟรี|flash\s*sale|(?:สินค้า)?ขายดี(?:ที่สุด)?|อันดับ\s*(?:1|หนึ่ง)(?!\d)|no\.?\s*1(?!\d)|best\s*seller)/gi, " ").replace(/\s+/g, " ").trim();
  if (plain.length <= 48) return plain;
  const cut = plain.slice(0, 48), space = cut.lastIndexOf(" ");
  return (space > 20 ? cut.slice(0, space) : cut).trim();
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
