/**
 * 28 Dec (33 clips compared with their product photo by eye, evening of 27 Dec): Meta draws the ordinary version of a
 * product, so plain, common shapes come out right (earphones 2 of 2, bedding, an air fryer, a washing machine) and what
 * makes a model unusual gets lost (exercise gear 0 of 2, mic and webcam 0 of 2, a pump, a scale, a keyboard, a trolley,
 * a two-piece set; 28 Dec: two LUKA suitcases, another front pattern each). The sample is small: this only orders the picks, never leaves a kind out.
 */
const SAFE = /หูฟัง|earbud|earphone|headphone|ผ้าปู|ปลอกผ้านวม|ผ้านวม|ชุดเครื่องนอน|เครื่องนอน|ปลอกหมอน|พาวเวอร์แบงค์|พาวเวอร์แบงก์|power\s?bank|แบตสำรอง|หม้อทอด|air\s?fryer|เครื่องซักผ้า/i;
const RISKY = /ออกกำลังกาย|ฟิตเนส|fitness|ดัมเบล|dumbbell|twist|ทวิสต์|จักรยาน|ลู่วิ่ง|ไมค์|ไมโครโฟน|microphone|\bmic\b|webcam|เว็บแคม|กล้องเว็บ|ปั๊ม|pump|เครื่องชั่ง|ตาชั่ง|\bscale\b|คีย์บอร์ด|keyboard|รถเข็น|trolley|กระเป๋าเดินทาง|suitcase|luggage|\d\s*ชิ้น|\d\s*pcs|\bset\b|เซ็ต|เซท/i;

/** 0: a common shape, 1: bags, shoes, speakers and the rest, 2: a kind that came out another shape. */
export function shapeRisk(title: string, category?: string | null): 0 | 1 | 2 {
  const text = `${title} ${category ?? ""}`;
  if (SAFE.test(text)) return 0; // bedding sets ("ครบเซ็ต 7 ชิ้น") are bedding first
  return RISKY.test(text) ? 2 : 1;
}

/** How many places a kind moves back in the ranking: enough to go after the safe ones, not so far that the accounts
 * get only bedding and earphones. */
const MOVE_BACK = [0, 4, 12] as const;

/** 28 Dec 09:01 (COCOCHIC003 chain bag 825b1bd8: a clean photo of one bag, and Meta drew a quilted bag with a luxury
 * brand's interlocking clasp; a luxury logo can bring a counterfeit report): little-known bags in shapes luxury houses
 * are known for (chain shoulder bags, quilted bags) are never picked. */
const LUXURY_SHAPE = /โซ่|chain|ควิลท์|quilt|ข้าวหลามตัด|diamond|บุนวม|คาเวียร์|caviar|ลายตาราง|lambskin|หนังแกะ/i;
export function luxuryLookalike(title: string, category?: string | null) {
  const text = `${title} ${category ?? ""}`.normalize("NFKC");
  return /กระเป๋า|\bbags?\b|handbag|clutch|คลัทช์/i.test(text) && LUXURY_SHAPE.test(text);
}

/** The ranking with risky shapes moved back (stable; a later preferOnShopee keeps this order inside its tiers), and
 * luxury look-alike bags left out (every pick goes through here). */
export function preferSafeShapes<T extends { product: { title: string; category?: string | null } }>(todo: T[]): T[] {
  return todo.filter(p => !luxuryLookalike(p.product.title, p.product.category)).map((p, i) => ({ p, k: i + MOVE_BACK[shapeRisk(p.product.title, p.product.category)] + i / 1e6 }))
    .sort((a, b) => a.k - b.k).map(x => x.p);
}

/** 28 Dec 08:48 (CAMEL, Dr.flash, Tpartner Navis: three make-ups in a row held, each listing's one photo showing several
 * colours in an advert-style picture, so Meta drew a generic product): names that say the listing comes in several
 * colours or styles. Only a hint from the name; the photo itself cannot be read here. */
const COLOURS = /ดำ|ขาว|เทา|ชมพู|ฟ้า|น้ำเงิน|กรม|แดง|เขียว|ครีม|น้ำตาล|ม่วง|เหลือง|ส้ม|เบจ|กากี|black|white|gr[ae]y|pink|blue|navy|red|green|beige|brown|purple|yellow|orange|khaki/gi;
export function manyVariants(title: string) {
  const t = title.normalize("NFKC").replace(/\u0e4d\u0e32/g, "\u0e33"); // NFKC splits ำ (ดำ) in two
  if (/\d+\s*สี|หลายสี|คละสี|เลือกสี|สีให้เลือก|มีให้เลือก|หลายแบบ|หลายลาย|\d+\s*(แบบ|ลาย)(?!\p{L})|\d+\s*colou?rs?\b|multi-?colou?r|color options/iu.test(t)) return true;
  return new Set((t.match(COLOURS) ?? []).map(c => c.toLowerCase())).size >= 3;
}
