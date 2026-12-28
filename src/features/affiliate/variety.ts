import { DOG } from "@/features/creative/made-for";
import type { BestPick } from "@/features/tiktok-shop/best-picks";

/**
 * 11 Dec (Lucky: "I want products spread out, not the same groups every day; supplements and skincare are not needed,
 * few or none is better, because they risk violations"): the Affiliate ranking leaves out supplements, skincare and
 * cosmetics (claims about the body / skin are what TikTok and Meta flag most), keeps any one kind of product to a few
 * places, and shifts a little from day to day.
 */
const SUPPLEMENT = /อาหารเสริม|วิตามิน|vitamin|คอลลาเจน|collagen|กลูต้า|gluta|โปรตีน|protein|whey|เวย์|ไฟเบอร์|fiber|fibre|ดีท็อกซ์|detox|โพรไบโอติก|probiotic|พรีไบโอติก|แคปซูล|capsule|ลดน้ำหนัก|ลดพุง|คุมหิว|เผาผลาญ|เม็ดฟู่|อาหารเสริม|สมุนไพร|ถั่งเช่า|เห็ดหลินจือ|น้ำมันปลา|fish oil|omega|โอเมก้า|ซิงค์|zinc|แคลเซียม|calcium|ไบโอติน|biotin|supplement|บำรุงร่างกาย|บำรุงสายตา|บำรุงสมอง/i;
const SKINCARE = /สกินแคร์|skin\s*care|skincare|ครีม|cream|เซรั่ม|serum|โลชั่น|lotion|กันแดด|sunscreen|sun\s*screen|spf\s*\d|โทนเนอร์|toner|เอสเซนส์|essence|แอมพูล|ampoule|มาส์ก|มาสก์|mask\b|คลีนซิ่ง|cleansing|โฟมล้างหน้า|ล้างหน้า|สิว|acne|ฝ้า|กระ\b|จุดด่างดำ|หน้าใส|ผิวขาว|ผิวใส|ไวท์เทนนิ่ง|whitening|ริ้วรอย|anti.?aging|ยกกระชับ|ดูแลผิว|บำรุงผิว|ผิวหน้า|นวดหน้า|รองพื้น|foundation|คุชชั่น|cushion|คอนซีลเลอร์|concealer|แป้งพัฟ|แป้งฝุ่น|บลัช|blush|อายแชโดว์|eyeshadow|มาสคาร่า|mascara|อายไลเนอร์|eyeliner|ลิปสติก|lipstick|ลิปทินท์|ลิป\b|tint|ไพรเมอร์|primer|บีบี|bb\s*cream|cc\s*cream|เมคอัพ|makeup|make.?up|เครื่องสำอาง|cosmetic|beauty|radiance|\bskin\b|glow|ความงาม|ใบหน้า|ผิว(?!สัมผัส)/i;
/** "สีครีม" is a colour (bags, clothes), not a cream. */
const COLOUR = /สี\s*ครีม|cream\s*colou?r|ครีมเทียม|ครีมชีส|ไอศกรีม|ice\s*cream/gi;
export function riskyKind(title: string): "SUPPLEMENT" | "SKINCARE" | null {
  const t = title.replace(COLOUR, " ");
  if (SUPPLEMENT.test(t)) return "SUPPLEMENT";
  if (SKINCARE.test(t)) return "SKINCARE";
  return null;
}

/** A rough kind of product from its name, so one kind does not fill the ranking. */
const KINDS: Array<[string, RegExp]> = [
  ["ไอที/เกม", /คีย์บอร์ด|keyboard|เมาส์|mouse|หูฟัง|earbud|headphone|ลำโพง|speaker|โน้ตบุ๊ก|notebook|laptop|แท็บเล็ต|tablet|มือถือ|smartphone|จอ|monitor|โปรเจคเตอร์|projector|ชาร์จ|charger|power\s*bank|พาวเวอร์แบงค์|สายชาร์จ|usb|bluetooth|เกม|game|จอย|controller|กล้อง|camera|ไมโครโฟน|microphone|ไมค์|router|smart\s*watch/i],
  ["เครื่องใช้ไฟฟ้า", /เครื่องดูดฝุ่น|vacuum|หุ่นยนต์|robot|พัดลม|fan\b|แอร์|เครื่องฟอก|purifier|หม้อทอด|air\s*fryer|ไมโครเวฟ|เตา|เครื่องปั่น(?!จักรยาน)|blender|กาต้มน้ำ|kettle|ไดร์|dryer|เตารีด|iron\b|เครื่องซักผ้า|เครื่องชง|ตู้เย็น/i],
  ["ห้องนอน", /ผ้าปู|ที่นอน|หมอน|ผ้าห่ม|ผ้านวม|เครื่องนอน|เตียง|bed\b|mattress/i],
  ["บ้าน/ครัว", /โซฟา|sofa|ชั้นวาง|กล่อง|ตะกร้า|ครัว|kitchen|กระทะ|หม้อ|จาน|แก้ว|ขวดน้ำ|ม่าน|พรม|ไฟ|led|โคม|ห้องน้ำ|ทำความสะอาด|ผงซักฟอก|น้ำยา|ไม้ถูพื้น|ถังขยะ|เฟอร์นิเจอร์/i],
  ["แฟชั่น", /เสื้อ|กางเกง|กระโปรง|เดรส|dress|รองเท้า|shoe|sneaker|กระเป๋า|bag\b|หมวก|เข็มขัด|ถุงเท้า|ชุดชั้นใน|แว่น|นาฬิกา|watch|สร้อย|แหวน|ต่างหู|เครื่องประดับ/i],
  ["อาหาร/เครื่องดื่ม", /ขนม|snack|อาหาร|กาแฟ|coffee|ชา\b|tea\b|เครื่องดื่ม|น้ำพริก|ซอส|เส้น|บะหมี่|ข้าว|ช็อกโกแลต|chocolate/i],
  ["แม่และเด็ก/ของเล่น", /เด็ก|baby|kid|ของเล่น|toy|ตุ๊กตา|doll|ผ้าอ้อม|diaper|รถเข็น|lego|เลโก้/i],
  ["สัตว์เลี้ยง", new RegExp(`แมว|${DOG}|สุนัข|\\bcats?\\b|\\bdogs?\\b|\\bpets?\\b|สัตว์เลี้ยง|ทรายแมว`, "i")],
  ["ของใช้ส่วนตัว", /แชมพู|shampoo|สบู่|soap|ยาสีฟัน|แปรงสีฟัน|น้ำหอม|perfume|โรลออน|ดีโอ|มีดโกน|ผ้าอนามัย|ทิชชู่/i],
  ["รถ/เครื่องมือ", /รถ|car\b|มอเตอร์ไซค์|เครื่องมือ|tool|สว่าน|drill|ไขควง|ประแจ/i],
];
export const kindOf = (title: string) => KINDS.find(([, re]) => re.test(title))?.[0] ?? "อื่นๆ";

/** At most this many products of one kind in the ranking ("อื่นๆ" counts as many kinds). */
export const MAX_PER_KIND = 3;

/** Bangkok calendar day: the daily shift of the ranking. */
export const daySeed = (now: Date) => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

/** Keeps the order of `ranked` but lets no kind take more than MAX_PER_KIND places; fills from the rest if short. */
export function spreadKinds(ranked: BestPick[], count: number): BestPick[] {
  const out: BestPick[] = [], left: BestPick[] = [], per = new Map<string, number>();
  for (const pick of ranked) {
    const kind = kindOf(pick.product.title), n = per.get(kind) ?? 0;
    if (out.length < count && (kind === "อื่นๆ" || n < MAX_PER_KIND)) { out.push(pick); per.set(kind, n + 1); } else left.push(pick);
  }
  return out.length >= count ? out : [...out, ...left.slice(0, count - out.length)];
}
