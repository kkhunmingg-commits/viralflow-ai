import { kindOf, productNoun } from "@/features/product-links/script";

/**
 * 27 Dec: the RIFOAM exercise bike's retry was queued with a blender's caption ("เครื่องปั่น … น้ำผลไม้ สมูทตี้ #เครื่องครัว"):
 * "เครื่องปั่น" is also the start of "เครื่องปั่นจักรยาน". A post whose caption sells another kind of product than its
 * clip's name is held, never posted.
 */
const KINDS: Array<[string, RegExp]> = [
  ["kitchen", /สมูทตี้|น้ำผลไม้|ปั่นผลไม้|เครื่องครัว|ทำอาหาร|ห้องครัว|blender|smoothie|juicer|หม้อทอด|air fryer/i],
  ["fitness", /ออกกำลังกาย|จักรยาน|ฟิตเนส|fitness|spinning|exercise|treadmill|ลู่วิ่ง|ดัมเบล|โยคะ|yoga|bike/i],
  ["bedding", /ผ้าปู|ผ้านวม|ชุดเครื่องนอน|ปลอกหมอน|ที่นอน|bedding|duvet/i],
  ["shoes", /รองเท้า|sneaker|shoe/i],
  ["watch", /นาฬิกา|watch/i],
  ["bag", /กระเป๋า|backpack|luggage|suitcase/i],
  ["hair", /ไดร์|เป่าผม|ที่หนีบผม|หนีบผม|hair dryer|straightener/i],
  // 27 Dec: a bedding set "ทนต่อไรฝุ่นและขนสัตว์เลี้ยง" was captioned as a pet product.
  ["pet", /สัตว์เลี้ยง|ทาสแมว|ทาสหมา|อาหารแมว|อาหารหมา|อาหารสุนัข|ทรายแมว|ปลอกคอ|\bpet\b|\bcat\b|\bdog\b/i],
  ["coffee", /กาแฟ|coffee/i],
  ["aircon", /แอร์(?!ไลน์)|เครื่องปรับอากาศ|air\s*condition/i],
];
/** Words that only say what a product resists or holds back ("ขนสัตว์เลี้ยง" on bedding), never its kind. */
export const NOT_KIND = /(?:กัน|ทนต่อ|ทน|ป้องกัน|ไม่ติด|ไม่เกาะ|ลด)?\s*(?:ไรฝุ่น(?:และ|\s)*)?ขน\s*(?:สัตว์เลี้ยง|แมว|หมา|สุนัข)|pet\s*hair|ไรฝุ่น/gi;
export function productKinds(text: string) {
  const t = text.normalize("NFKC").replace(NOT_KIND, " ");
  return KINDS.filter(([, re]) => re.test(t)).map(([k]) => k);
}
/** True when the caption names kinds of product and none of them is the clip's own (the clip's name says its kind). */
export function captionKindClash(title: string, caption: string) {
  const mine = productKinds(title), said = productKinds(caption);
  // 27 Dec 14:36: the bike's blender caption also said "จักรยานฟิตเนส": any kind the clip's name does not have is enough.
  return (mine.length > 0 && said.some(k => !mine.includes(k))) || captionTypeClash(title, caption);
}

/**
 * 28 Dec 22:45 (c9a65bfd: a wheeled TV stand went out as "สมาร์ททีวี TCL LG 75 นิ้ว 📺 … #สมาร์ททีวี"): the product a
 * caption opens with must be the one the clip's name is. Its kind must be the name's kind; with no kind, its noun must be
 * the name's own noun (or that noun made precise: "รองเท้าส้นสูง" for "รองเท้า").
 */
export function captionTypeClash(title: string, caption: string) {
  const head = caption.split("\n")[0] ?? "";
  if (!title.trim() || !head.trim()) return false;
  const mine = kindOf(title), saidNoun = productNoun(head), myNoun = productNoun(title);
  // Nothing in the name says what it is: nothing to hold the caption to.
  if (!mine && !myNoun) return false;
  // The name's own noun, or a word of its kind ("จักรยานปั่นในบ้าน" for an exercise bike), named in the opening line.
  if ((myNoun && head.includes(myNoun)) || (mine && new RegExp(mine.re.source, mine.re.flags.replace("g", "")).test(head))) return false;
  const said = kindOf(head);
  // The kind's own word ("เสื้อผ้า" for a dress) is the name's kind said once.
  if (said && mine && said.type === mine.type) return false;
  if (saidNoun) return saidNoun !== mine?.type && !(myNoun && (saidNoun.startsWith(myNoun) || myNoun.startsWith(saidNoun)));
  return !!said;
}
