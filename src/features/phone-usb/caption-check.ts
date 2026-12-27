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
  ["hair", /ไดร์|เป่าผม|ที่หนีบผม|hair dryer|straightener/i],
];
export function productKinds(text: string) {
  const t = text.normalize("NFKC");
  return KINDS.filter(([, re]) => re.test(t)).map(([k]) => k);
}
/** True when the caption names kinds of product and none of them is the clip's own (the clip's name says its kind). */
export function captionKindClash(title: string, caption: string) {
  const mine = productKinds(title), said = productKinds(caption);
  // 27 Dec 14:36: the bike's blender caption also said "จักรยานฟิตเนส": any kind the clip's name does not have is enough.
  return mine.length > 0 && said.some(k => !mine.includes(k));
}
