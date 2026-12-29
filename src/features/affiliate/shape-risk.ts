/**
 * 28 Dec (33 clips compared with their product photo by eye, evening of 27 Dec): Meta draws the ordinary version of a
 * product, so plain, common shapes come out right (earphones 2 of 2, bedding, an air fryer, a washing machine) and what
 * makes a model unusual gets lost (exercise gear 0 of 2, mic and webcam 0 of 2, a pump, a scale, a keyboard, a trolley,
 * a two-piece set; 28 Dec: two LUKA suitcases, another front pattern each). The sample is small: this only orders the picks, never leaves a kind out.
 */
const SAFE = /หูฟัง|earbud|earphone|headphone|ผ้าปู|ปลอกผ้านวม|ผ้านวม|ชุดเครื่องนอน|เครื่องนอน|ปลอกหมอน|พาวเวอร์แบงค์|พาวเวอร์แบงก์|power\s?bank|แบตสำรอง|หม้อทอด|air\s?fryer|เครื่องซักผ้า/i;
const RISKY = /ออกกำลังกาย|ฟิตเนส|fitness|ดัมเบล|dumbbell|twist|ทวิสต์|จักรยาน|ลู่วิ่ง|ไมค์|ไมโครโฟน|microphone|\bmic\b|webcam|เว็บแคม|กล้องเว็บ|ปั๊ม|pump|เครื่องชั่ง|ตาชั่ง|\bscale\b|คีย์บอร์ด|keyboard|รถเข็น|trolley|กระเป๋าเดินทาง|suitcase|luggage|\d\s*ชิ้น|\d\s*pcs|\bset\b|เซ็ต|เซท/i;

/** 28 Dec 09:49 (coordinator: five of the last six Shopee make-ups held: CAMEL blender, Dr.flash, Navis backpack,
 * COCOCHIC bag, JisuLife fan; only the PLAYBOY watch was right): simple packaged goods with a printed label first. */
const PACKAGED = /ขวด|หลอด|ซอง|กระป๋อง|ครีม|เซรั่ม|serum|โลชั่น|lotion|แชมพู|shampoo|ครีมนวด|conditioner|สบู่|\bsoap\b|ยาสีฟัน|toothpaste|วิตามิน|vitamin|อาหารเสริม|supplement|คอลลาเจน|collagen|ผงคา|ผงโกโก้|ผงชา|โกโก้|cocoa|cacao|กาแฟ|coffee|\btea\b|ชาเขียว|ชาไทย|ชานม|ขนม|snack|น้ำผึ้ง|honey|โปรตีน|protein|ซอส|sauce|เครื่องปรุง|น้ำมันมะพร้าว|แคปซูล|capsule|tablet|มาส์ก|กันแดด|sunscreen|น้ำหอม|perfume|โรลออน|deodorant|\bgel\b|เจลอาบน้ำ|ลิปสติก|lipstick|ลิปบาล์ม|แป้งฝุ่น|อาหารแมว|อาหารสุนัข|อาหารสัตว์|pet food|ทิชชู่|tissue|ผงซักฟอก|detergent|น้ำยาซักผ้า|น้ำยาล้างจาน|ปรับผ้านุ่ม|\d+(?:[.,]\d+)?\s*(?:ml|มล|กรัม|g)(?![a-z])/i;
/** Small appliances and electronics, bags and suitcases: last. */
const APPLIANCE = /พัดลม|\bfans?\b|ไดร์|hair\s?dryer|เครื่องเป่าผม|เครื่องหนีบผม|เครื่องปั่น|blender|เครื่องซักผ้า|washing|หม้อทอด|air\s?fryer|หม้อหุงข้าว|กาต้มน้ำ|เตารีด|เครื่องดูดฝุ่น|vacuum|ไฟฟ้า|electric|ลำโพง|speaker|นาฬิกาอัจฉริยะ|smart\s?watch|โปรเจคเตอร์|projector|กล้อง|camera|เครื่อง(?!นอน|สำอาง|ประดับ|ดื่ม|เขียน|ปรุง|หอม|แกง)|กระเป๋า|\bbags?\b|backpack|เป้|suitcase|luggage/i;

/** 0: packaged goods with a printed label, 1: simple one-piece items (bedding, shoes, earphones...), 2: small appliances,
 * electronics, bags and suitcases, and kinds that came out another shape. */
export function shapeRisk(title: string, category?: string | null): 0 | 1 | 2 {
  const text = `${title} ${category ?? ""}`.normalize("NFKC").replace(/\u0e4d\u0e32/g, "\u0e33");
  if (/ผ้าปู|ผ้านวม|เครื่องนอน|ปลอกหมอน/.test(text)) return 1; // bedding sets ("ครบเซ็ต 7 ชิ้น") are bedding first
  if (RISKY.test(text) || APPLIANCE.test(text)) return 2;
  if (SAFE.test(text)) return 1; // earphones came out right 2 of 2
  return PACKAGED.test(text) ? 0 : 1;
}

/** 28 Dec 09:01 (COCOCHIC003 chain bag 825b1bd8: a clean photo of one bag, and Meta drew a quilted bag with a luxury
 * brand's interlocking clasp; a luxury logo can bring a counterfeit report): little-known bags in shapes luxury houses
 * are known for (chain shoulder bags, quilted bags) are never picked. */
const LUXURY_SHAPE = /โซ่|chain|ควิลท์|quilt|ข้าวหลามตัด|diamond|บุนวม|คาเวียร์|caviar|ลายตาราง|lambskin|หนังแกะ/i;
export function luxuryLookalike(title: string, category?: string | null) {
  const text = `${title} ${category ?? ""}`.normalize("NFKC");
  return /กระเป๋า|\bbags?\b|handbag|clutch|คลัทช์/i.test(text) && LUXURY_SHAPE.test(text);
}

/** 28 Dec 16:58 (จานหมุนเอว 1591258d on lunarissie drawn as a palm-sized gadget held in one hand): gear a person stands
 * or steps on (twisting boards, balance boards, steppers, treadmills, vibration plates) keeps shrinking to hand size,
 * so automatic picks leave it out. Hand-held gear (dumbbells, grips, bands) and a kitchen turntable are not this kind. */
const STAND_ON = /จาน\s?(?:หมุน|บิด|ทวิส(?:ต์)?)\s?(?:ลด|บิด)?\s?(?:เอว|พุง)|จานทวิส(?:ต์)?|ทวิส(?:ต์)?\s?บอร์ด|twist(?:ing)?\s?(?:board|disc|disk|plate)|waist\s?twist|balance\s?board|บาลานซ์\s?บอร์ด|(?:กระดาน|แผ่น|บอร์ด)\s?ทรงตัว|\bsteppers?\b|สเต็ป(?:เปอร์|เปอ)|สเต็ปเปอ|เครื่อง\s?(?:เหยียบ|สเต็ป|ก้าว)|แท่น\s?สเต็ป|step\s?(?:platform|board)|aerobic\s?step|ลู่วิ่ง|treadmill|vibration\s?plate|แผ่นสั่น|เครื่องสั่น.{0,20}แบบยืน/i;
export function standOnGear(title: string, category?: string | null) {
  return STAND_ON.test(`${title} ${category ?? ""}`.normalize("NFKC").replace(/\u0e4d\u0e32/g, "\u0e33"));
}

/**
 * 28 Dec (night run, drawn wrong by Meta): a robot vacuum with its base (Lefant L12 PRO), a glass-box air fryer (Ninja
 * Crispi), a pack of gel tubs (SURE, drawn as one bottle of liquid) and a 3-bottle perfume set (drawn as one bottle).
 * Meta draws one ordinary piece, so automatic picks leave out these three narrow kinds; a deal alone ("2 แถม 1") and
 * bedding sets are not this.
 */
const ROBOT_VACUUM = /หุ่น\s?ยนต์\s?ดูดฝุ่น|robot(?:ic)?\s?vacuum|robot\s?cleaner/i;
const ROBOT_BASE = /แท่น|ฐาน|สถานี|\bdock|\bstation|ถังเก็บฝุ่นอัตโนมัติ|เทฝุ่นอัตโนมัติ|self[-\s]?empty/i;
const CARE_ITEM = /น้ำหอม|perfume|parfum|\bedp\b|\bedt\b|เจล|\bgel\b|ครีม|cream|โลชั่น|lotion|เซรั่ม|serum|บาล์ม|balm|ลิป|\blip|สครับ|scrub|โฟม|foam|ระงับกลิ่นกาย|deodorant|โรลออน|roll[-\s]?on|แป้ง|สบู่|soap/i;
const PIECES = /(?<![\d.,])(?:[2-9]|1\d)\s?(?:ขวด|กระปุก|หลอด|ตลับ|ชิ้น|แท่ง|bottles?|tubs?|jars?|pcs|pieces)(?![a-z])|(?:เซ็ต|เซท|gift\s?set|box\s?set)|(?:^|[\s(])x\s?[2-6](?![\d])|แพ็[คก]\s?[2-9](?!\d)|pack\s?(?:of\s?)?[2-9](?!\d)/i;
const GLASS_COOKER = /(?:หม้อทอด|เตาอบ|air\s?fryer|oven)\S{0,20}\s?(?:กระจก|glass)|(?:กระจก|glass)\S{0,10}\s?(?:หม้อทอด|air\s?fryer)|\bcrispi\b/i;
/** 29 Dec (Kera "5 กล่อง 50 หลอด" drawn as one box, Jeffy "10 แถม 2 ห่อ" drawn with another pack): a product sold as
 * several boxes, sachets, packs, bottles or tubs of anything (2 to 99), as the showcase count of 29 Dec measured (about 7 %). */
const PACK_ANY = /(?<![\d.,])(?:[2-9]|[1-9]\d)\s?(?:กล่อง|ซอง|ห่อ|แพ็[คก]|ขวด|หลอด|กระปุก|ตลับ|ถุง|boxes|sachets|packs?)(?![a-z])|แพ็[คก]\s?(?:[2-9]|[1-9]\d)(?![\d.])|pack\s?(?:of\s?)?(?:[2-9]|[1-9]\d)(?![\d.])/i;
/** Which of the kinds it is, or "" (see above). */
export function manyPieceShape(title: string, category?: string | null): "" | "robot-base" | "care-set" | "glass-cooker" | "pack" {
  const text = `${title} ${category ?? ""}`.normalize("NFKC").replace(/\u0e4d\u0e32/g, "\u0e33");
  if (ROBOT_VACUUM.test(text) && ROBOT_BASE.test(text)) return "robot-base";
  if (GLASS_COOKER.test(text)) return "glass-cooker";
  if (CARE_ITEM.test(text) && PIECES.test(text.replace(/\d+\s?(?:แถม|\+|free)\s?\d+/gi, " ")) && !/ผ้าปู|ผ้านวม|เครื่องนอน|ปลอกหมอน/.test(text)) return "care-set";
  if (PACK_ANY.test(text) && !/ผ้าปู|ผ้านวม|เครื่องนอน/.test(text)) return "pack";
  return "";
}

/** The ranking in three groups, in this order (see shapeRisk), the ranking kept inside each; luxury look-alike bags,
 * stand-on gear and the three many-piece shapes left out (every pick goes through here). Only an order: a group is used when the ones before it run out. */
export function preferSafeShapes<T extends { product: { title: string; category?: string | null } }>(todo: T[]): T[] {
  return todo.filter(p => !luxuryLookalike(p.product.title, p.product.category) && !standOnGear(p.product.title, p.product.category)
    && !manyPieceShape(p.product.title, p.product.category))
    .map((p, i) => ({ p, i, g: shapeRisk(p.product.title, p.product.category) })).sort((a, b) => a.g - b.g || a.i - b.i).map(x => x.p);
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

/** 28 Dec 13:23 (coordinator: QUEENBERRY "สเปรย์ฉีดน้องสาว … ชิมได้กินได้" came up in the search ahead): intimate products,
 * which TikTok may flag as adult content, never go into an automatic pick or the search ahead. "น้องสาว" (also "a
 * sister") counts only beside a care or spray word; underwear, sanitary pads and body wash stay. */
const INTIMATE = /จุดซ่อนเร้น|หล่อลื่น|ถุงยาง|ช่องคลอด|อวัยวะเพศ|สมรรถภาพทางเพศ|ปลุกอารมณ์|กระตุ้นอารมณ์|ของเล่นผู้ใหญ่|เซ็กส์ทอย|เซ็กซ์ทอย|(?<![a-z])(?:condoms?|lubricants?|lube|sex\s*toys?|vibrators?|dildos?|yoni|intimate\s+(?:wash|spray|care|gel))(?![a-z])/i;
const SISTER_CARE = /(?:สเปรย์|ฉีด|ล้าง|ทำความสะอาด|ฟิต|กระชับ|เจล|บำรุง|ชิมได้|กินได้)\S{0,6}\s?น้องสาว|น้องสาว\s?(?:ฟิต|กระชับ|หอม|ชิมได้|กินได้|สะอาด|ชมพู)/;
export function intimateProduct(title: string | null | undefined) {
  const t = String(title ?? "").normalize("NFKC").replace(/\u0e4d\u0e32/g, "\u0e33");
  return INTIMATE.test(t) || SISTER_CARE.test(t);
}
