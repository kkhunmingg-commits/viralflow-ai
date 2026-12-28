/**
 * 28 Dec (a ฿6,399 coffee machine was filmed as a bag of coffee: held in one hand, poured into a cup): a machine, tool
 * or container is often named after what it makes, holds or treats. It is never that food or drink itself.
 */
/** "ํ" + "า" typed apart is the same word as "ำ" (NFC leaves it): "เครื่องทําอาหาร". */
export const thaiText = (text: string) => text.normalize("NFC").replace(/\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, "$1\u0E33");
/** A dog, not the "หมา" inside "เหมาะ", "หมายเลข", "หมาด" or "หมาก". */
export const DOG = "(?<!เ)หมา(?!ย|ด|กฝรั่ง|กรุก|กพร้าว)";
/** Food for a pet or for hair is not the presenter's food. */
export const PET_FOOD = new RegExp(`(?:อาหาร|ขนม)(?:เปียก|เม็ด)?(?:สำหรับ|\\s)*(?:แมว|สุนัข|สัตว์เลี้ยง|น้อง${DOG}|${DOG})|\\b(?:cat|dog|pet)\\s*(?:food|treats?)\\b`, "i");
export const HAIR_FOOD = /อาหาร(?:เส้น)?ผม|อาหารผิว/;

/** Words that only ever name a machine or appliance, wherever they stand. */
const MACHINE = /เครื่อง(?:ชง|บด|ทำ|ปั่น|คั้น|ซีล|ปิ้ง|อบ|นึ่ง|ตี|หั่น|สไลด์|สไลซ์|ให้อาหาร|กรอง|สกัด|คั่ว|ตัด|อุ่น|ซัก|ดูด|ฟอก|ชั่ง|เตรียม|สับ|ผสม|ตวง|พ่น|ฉีด)|ตาชั่ง|ช็?อปเปอร์|chopper|หม้อ(?:ทอด|หุง|อบ|นึ่ง)|กาต้ม|ตู้เย็น|ตู้แช่|air\s*fryer|juicer|blender|kettle|(?:coffee|rice|ice|bread|soy\s*milk|food)\s*(?:machine|maker|cooker|grinder|processor|feeder|sealer|dispenser)/i;
/** Containers and hand tools: only when they are named before the food ("แก้วกาแฟ", not "กาแฟ แถมแก้ว"). */
const VESSEL = /แก้ว(?!ตา|มังกร)|กระติก|กระบอก|กล่อง(?:ใส่|ถนอม|ข้าว|อาหาร|เก็บ)|(?<!\d\s?)โหล|ภาชนะ|ชาม(?!ะ)|จาน|กระทะ|หม้อ(?!ไฟ)|เตา|ที่(?:ให้อาหาร|ใส่|เก็บ|บด|ตี|กรอง|ตัก|ชง)|\bmug\b|tumbler|container|lunch\s*box|feeder|sealer|dispenser|grinder/i;
const EDIBLE = /กาแฟ|coffee|โกโก้|cocoa|cacao|ชา(?:เขียว|ไทย|นม)|matcha|ขนม|snack|อาหาร|food|เครื่องดื่ม|drink|ข้าว|น้ำผลไม้|น้ำแข็ง|คอลลาเจน|วิตามิน|vitamin|supplement/i;
/** Words that only say what comes along or what it is used with: "กาแฟ แถมแก้ว", "แคปซูลกาแฟ สำหรับเครื่องชง". */
const ASIDE = /(?:แถม|ฟรี|free|สำหรับ|ใช้กับ|เข้ากับ|\bfor\b)\s*\S+/gi;

export function isMachineOrVessel(title: string) {
  const text = thaiText(title).replace(ASIDE, " ");
  if (MACHINE.test(text)) return true;
  const vessel = VESSEL.exec(text);
  if (!vessel) return false;
  const food = EDIBLE.exec(text);
  // "ที่ให้อาหาร" holds its food word: the vessel wins when it starts no later.
  return !food || vessel.index <= food.index;
}
