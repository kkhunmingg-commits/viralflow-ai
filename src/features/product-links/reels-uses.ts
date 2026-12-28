import { HAIR_FOOD, isMachineOrVessel, PET_FOOD, thaiText } from "@/features/creative/made-for";
import type { RoomId } from "./scene-match";

/**
 * 28 Dec (Lucky, with an example ad: 1 a worried face over the problem, 2 really using the product, 3 holding it up
 * happily: "ถ้าเป็นสินค้าแนวอื่นก็มีทดลองแบบทุกหมวด แบบเป็นธรรมชาติ ไม่ใช่เอาไม้กวาดมาทาหน้า ทำให้สมเหตุสมผล"):
 * the 60-second clip opens on an everyday problem that fits the product, and its trying takes show the product used
 * the way it really is used: where, how and on what. One row per kind of product, the more particular rows first.
 * A product no row knows gets the neutral row (NEUTRAL_USE): held where it is normally kept, never a guessed use.
 *
 * Every line is about the moment and the use, never a result: the presenter is AI, so no personal results, no
 * before/after, no cure, no "it fixed my skin". Beauty rows set `beauty`, which also tells Meta AI the skin looks the
 * same in every shot.
 */
export interface ProductUse {
  /** Matched against the title and the marketplace category. */
  re: RegExp;
  /** What the product is, in plain Thai ("ผงโกโก้"), for the standout scene; empty: the title's own noun. */
  noun: string;
  /** The everyday problem, spoken in the opening (Thai), and how the presenter looks while saying it (English). */
  problem: string; problemShow: string;
  /** The two trying takes: spoken (Thai) and filmed (English). */
  say: string; show: string; say2: string; show2: string;
  /** A true standout of the kind when the listing gives none. */
  point?: string;
  /** The one room all takes are in. */
  room?: RoomId;
  /** A small thing held in one hand (filmed as a small item even when its size is not known). */
  pack?: boolean;
  /** Skin care and make-up: no skin change may be shown or said. */
  beauty?: boolean;
}

const tired = "with a slightly tired, thoughtful face, one hand touching the cheek";
const thinking = "looking at the camera with a small puzzled frown, as if thinking about an everyday hassle";

/** Ordered: the first row whose pattern matches is used. */
export const PRODUCT_USES: ProductUse[] = [
  // ---- drinks and food (kitchen)
  { re: /โกโก้|คาเคา|cacao|cocoa/i, noun: "ผงโกโก้", problem: "บ่าย ๆ แบบนี้ อยากได้อะไรเย็น ๆ ดื่มสักแก้ว", problemShow: `${tired}, fanning herself a little in the warm afternoon`,
    say: "ตักผงใส่แก้วนมเย็นก่อนเลย", show: "spooning a little of the powder from the product into a glass of cold milk with ice, the product held in the other hand with its front facing the camera",
    say2: "คนให้เข้ากัน ได้โกโก้เย็นแก้วนึงแล้ว", show2: "stirring the glass of iced cocoa milk until it is evenly brown, then raising the glass toward the camera, the product standing beside it with its front facing the camera",
    point: "ใช้ได้ทั้งชงเครื่องดื่มและทำขนม", room: "KITCHEN", pack: true },
  { re: /ซองชา|tea\s*bag|ชาซอง|ชาไทยเฮิร์บ/i, noun: "ชา", problem: "บ่าย ๆ แบบนี้ อยากได้อะไรอุ่น ๆ ดื่มสักแก้ว", problemShow: tired,
    say: "ใส่ซองชาลงแก้ว เติมน้ำร้อนเลย", show: "putting a tea bag from the product into a cup and pouring hot water, the box held with its front facing the camera",
    say2: "แช่ไว้แป๊บนึง แล้วจิบได้เลย", show2: "lifting the tea bag out and taking a sip, the product standing beside the cup with its front facing the camera", room: "KITCHEN", pack: true },
  { re: /ยูสุ|yuja|citron|ชาส้ม|ชามะนาว|honey\s*tea/i, noun: "", problem: "บ่าย ๆ แบบนี้ อยากได้อะไรดื่มชื่นใจสักแก้ว", problemShow: tired,
    say: "ตักใส่แก้วก่อนเลย", show: "spooning some of the product from its jar into a glass, the jar held with its front facing the camera",
    say2: "เติมน้ำ คนให้เข้ากัน แล้วจิบได้เลย", show2: "pouring water into the glass, stirring and taking a sip, the jar beside it with its front facing the camera", room: "KITCHEN", pack: true },
  { re: /ชาเขียว|มัทฉะ|matcha/i, noun: "ผงชาเขียว", problem: "บ่าย ๆ แบบนี้ อยากได้อะไรเย็น ๆ ดื่มสักแก้ว", problemShow: `${tired}, fanning herself a little in the warm afternoon`,
    say: "ตักผงใส่แก้วนมเย็นก่อนเลย", show: "spooning a little of the powder from the product into a glass of cold milk with ice, the product held in the other hand with its front facing the camera",
    say2: "คนให้เข้ากัน ได้ชาเขียวเย็นแก้วนึงแล้ว", show2: "stirring the glass of iced green tea milk until it is evenly green, then raising the glass toward the camera, the product standing beside it with its front facing the camera",
    point: "ใช้ได้ทั้งชงเครื่องดื่มและทำขนม", room: "KITCHEN", pack: true },
  { re: /กาแฟ|coffee/i, noun: "กาแฟ", problem: "เช้านี้ตื่นมายังไม่ค่อยสดชื่นเลย", problemShow: `${tired}, stretching a little after waking up`,
    say: "ใส่กาแฟลงแก้วก่อนเลย", show: "putting coffee from the product into a cup, the product held with its front facing the camera",
    say2: "เติมน้ำร้อน คนให้เข้ากันก็ได้แล้ว", show2: "pouring hot water into the cup and stirring, a little steam rising, the product standing beside the cup with its front facing the camera", room: "KITCHEN", pack: true },
  // Baby food is prepared on camera, never fed to a baby.
  { re: /เด็ก\s*\d+\s*เดือน|\d+\s*เดือนขึ้นไป|baby\s*food|อาหารเด็ก|เบบี๋/i, noun: "", problem: "ใกล้เวลามื้อของลูกแล้ว", problemShow: thinking,
    say: "ตักใส่ถ้วยข้าวบดให้ดูเลย", show: "spooning a little of the product over a small bowl of mashed rice on the kitchen counter, the product held with its front facing the camera",
    say2: "คลุกให้เข้ากัน เตรียมเสร็จแล้ว", show2: "mixing the small bowl with a baby spoon and setting it on a tray, the product beside it with its front facing the camera; no baby in the shot", room: "KITCHEN", pack: true },
  { re: /น้ำพริก|ซอส|sauce|เครื่องปรุง|ผงปรุง/i, noun: "", problem: "หิวแล้ว แต่ไม่อยากทำอะไรยุ่งยาก", problemShow: `${thinking}, a plate of plain rice on the table`,
    say: "ตักใส่ข้าวให้ดูเลย", show: "spooning a little from the product onto a plate of rice, the product held with its front facing the camera",
    say2: "คลุกนิดนึง แล้วชิมเลย", show2: "mixing it into the rice and tasting a spoonful with a happy face, the product standing beside the plate with its front facing the camera", room: "DINING", pack: true },
  { re: /ขนม|snack|หมึกบด|หมึก|ข้าวเกรียบ|มันฝรั่ง|chips|คุกกี้|cookie|ช็อกโกแลต|chocolate|เยลลี่|jelly|ถั่ว|nuts|อาหารว่าง|เวเฟอร์|wafer/i, noun: "ขนม", problem: "บ่าย ๆ แบบนี้ เริ่มหิวแล้วอะ", problemShow: `${thinking}, a hand on the stomach`,
    say: "แกะซองแล้วชิมให้ดูเลย", show: "opening the product and taking one piece out, the pack held with its front facing the camera",
    say2: "ชิมอีกชิ้น ดูให้เห็นชัด ๆ", show2: "tasting a piece with a happy face, holding the open pack beside the face with its front facing the camera", room: "DINING", pack: true },
  { re: /บะหมี่|มาม่า|noodle|โจ๊ก|ข้าวต้ม|อาหารกึ่งสำเร็จ|instant|หม่าล่า|hot\s*pot|สำเร็จรูป/i, noun: "", problem: "ดึกแล้ว หิวขึ้นมาอีกแล้ว", problemShow: `${thinking}, a hand on the stomach in a kitchen at night`,
    say: "ฉีกซอง ใส่ถ้วยแล้วเติมน้ำร้อนเลย", show: "opening the product and pouring hot water into a bowl, the pack held with its front facing the camera",
    say2: "รอแป๊บนึง แล้วชิมเลย", show2: "tasting a spoonful from the bowl with a happy face, the pack standing beside it with its front facing the camera", room: "KITCHEN", pack: true },
  // ---- kitchen appliances and cookware
  { re: /เครื่องบดกาแฟ|ที่บดกาแฟ|coffee\s*grinder/i, noun: "เครื่องบดกาแฟ", problem: "อยากได้กาแฟบดใหม่ ๆ สักแก้ว", problemShow: thinking,
    say: "ใส่เมล็ดกาแฟลงไปก่อนเลย", show: "pouring coffee beans into the product on the kitchen counter", say2: "บดเสร็จ เทออกมาได้เลย", show2: "grinding with the product and tipping out the ground coffee; the product stays on the counter", room: "KITCHEN" },
  { re: /เครื่องชงกาแฟ|เครื่องทำกาแฟ|กาชงกาแฟ|coffee\s*(?:machine|maker)|espresso/i, noun: "เครื่องชงกาแฟ", problem: "เช้า ๆ อยากได้กาแฟสดสักแก้ว", problemShow: tired,
    say: "วางแก้ว แล้วกดชงให้ดูเลย", show: "placing a cup under the spout of the product standing on the counter and pressing its button as fresh coffee flows into the cup", say2: "ได้กาแฟแก้วนึงแล้ว จิบได้เลย", show2: "lifting the filled cup from under the spout and taking a sip, the product standing on the counter with its front facing the camera", room: "KITCHEN" },
  { re: /เครื่องทำน้ำแข็ง|ice\s*maker/i, noun: "เครื่องทำน้ำแข็ง", problem: "อากาศร้อน ๆ อยากได้น้ำแข็ง", problemShow: thinking,
    say: "เติมน้ำลงเครื่องก่อนเลย", show: "pouring water into the product on the counter", say2: "ตักน้ำแข็งใส่แก้วได้เลย", show2: "scooping ice cubes from the product into a glass", room: "KITCHEN" },
  { re: /เครื่องทำขนมปัง|เครื่องปิ้ง|bread\s*maker|toaster/i, noun: "", problem: "เช้า ๆ อยากได้ขนมปังอุ่น ๆ", problemShow: tired,
    say: "ใส่ลงเครื่องให้ดูเลย", show: "putting bread or dough into the product on the counter", say2: "กดเริ่ม แล้วรอได้เลย", show2: "pressing the product's button and waiting beside it", room: "KITCHEN" },
  { re: /เครื่องซีล|food\s*sealer|vacuum\s*sealer/i, noun: "เครื่องซีล", problem: "ของกินเปิดแล้ว ยังไม่ได้ปิดถุงเลย", problemShow: thinking,
    say: "ซีลปากถุงให้ดูเลย", show: "sealing the mouth of a food bag with the product on the counter", say2: "ปิดเรียบร้อย เก็บได้เลย", show2: "holding up the sealed bag beside the product", room: "KITCHEN" },
  { re: /เครื่องให้อาหาร|ที่ให้อาหาร|ชามอาหาร(?:แมว|หมา|สุนัข)|pet\s*feeder/i, noun: "ที่ให้อาหาร", problem: "ถึงเวลาอาหารของน้องอีกแล้ว", problemShow: thinking,
    say: "เติมอาหารลงไปให้น้องเลย", show: "pouring pet food into the product on the floor", say2: "น้องมากินแล้ว ดูดิ", show2: "a pet eating from the product while the presenter watches" },
  { re: /กล่องใส่อาหาร|กล่องถนอมอาหาร|กล่องข้าว|กล่องอาหาร|lunch\s*box|food\s*container/i, noun: "กล่องใส่อาหาร", problem: "ทำกับข้าวไว้ แต่ยังไม่มีที่เก็บ", problemShow: thinking,
    say: "ใส่อาหารลงกล่องให้ดูเลย", show: "spooning food into the product on the counter", say2: "ปิดฝา แล้วเก็บได้เลย", show2: "closing the product's lid and lifting it", room: "KITCHEN" },
  { re: /หม้อทอด|air\s*fryer/i, noun: "หม้อทอดไร้น้ำมัน", problem: "หิวแล้ว อยากทำอะไรกินง่าย ๆ", problemShow: thinking,
    say: "ใส่อาหารลงตะกร้าก่อน", show: "putting food into the product's basket", say2: "แล้วตั้งเวลาได้เลย", show2: "sliding the basket back in and setting the time on the product's controls", room: "KITCHEN" },
  { re: /เครื่องปั่น|blender|ปั่นน้ำผลไม้|คั้นน้ำ|juicer|น้ำผลไม้/i, noun: "เครื่องปั่น", problem: "เช้า ๆ อยากได้น้ำผลไม้สักแก้ว", problemShow: thinking,
    say: "ใส่ผลไม้ลงโถก่อนเลย", show: "putting cut fruit into the product's jar", say2: "กดปั่น แล้วเทใส่แก้วได้เลย", show2: "pressing the product's button as it blends, then pouring the smoothie into a glass", room: "KITCHEN" },
  { re: /หม้อหุงข้าว|rice\s*cooker/i, noun: "หม้อหุงข้าว", problem: "ใกล้เวลากินข้าวแล้ว", problemShow: thinking,
    say: "ใส่ข้าวกับน้ำลงหม้อก่อนเลย", show: "pouring rice and water into the product's inner pot", say2: "ปิดฝา แล้วกดหุงได้เลย", show2: "closing the product's lid and pressing its button", room: "KITCHEN" },
  { re: /กาต้มน้ำ|kettle/i, noun: "กาต้มน้ำ", problem: "อยากได้น้ำร้อนชงเครื่องดื่มสักแก้ว", problemShow: thinking,
    say: "เติมน้ำลงไปก่อนเลย", show: "filling the product with water at the sink", say2: "กดต้ม แล้วรินใส่แก้วได้เลย", show2: "switching the product on, then pouring hot water into a mug", room: "KITCHEN" },
  { re: /เตาอบ|oven|ไมโครเวฟ|microwave/i, noun: "", problem: "อยากอุ่นอาหารกินแบบง่าย ๆ", problemShow: thinking,
    say: "ใส่อาหารเข้าไปก่อนเลย", show: "putting a plate of food into the product", say2: "ตั้งเวลา แล้วรอได้เลย", show2: "closing the product's door and setting the time on its controls", room: "KITCHEN" },
  { re: /กระทะ|\bwok\b|\bpan\b|frying/i, noun: "กระทะ", problem: "หิวแล้ว อยากทำอะไรกินง่าย ๆ", problemShow: thinking,
    say: "ตั้งบนเตา แล้วทอดไข่ให้ดูเลย", show: "putting the product on the stove and cracking an egg into it", say2: "พลิกไข่ แล้วตักใส่จานได้เลย", show2: "flipping the egg in the product and sliding it onto a plate", room: "KITCHEN" },
  { re: /หม้อ|\bpot\b|saucepan/i, noun: "หม้อ", problem: "อยากทำซุปร้อน ๆ กินสักถ้วย", problemShow: thinking,
    say: "ตั้งบนเตา ใส่น้ำกับผักลงไปเลย", show: "putting the product on the stove and adding water and vegetables", say2: "คนนิดนึง แล้วตักใส่ถ้วยได้เลย", show2: "stirring the soup in the product and ladling it into a bowl", room: "KITCHEN" },
  { re: /มีด|knife|เขียง|cutting\s*board/i, noun: "", problem: "จะทำกับข้าวแล้ว ต้องหั่นผักก่อน", problemShow: thinking,
    say: "หั่นผักให้ดูเลย", show: "slicing vegetables on a board with the product", say2: "หั่นต่ออีกนิด ดูให้ชัด ๆ", show2: "slicing more vegetables slowly with the product, the camera close", room: "KITCHEN" },
  { re: /ขวดน้ำ|กระบอกน้ำ|แก้วเก็บ|tumbler|bottle|แก้วน้ำ|\bmug\b|\bcup\b|แก้วกาแฟ/i, noun: "", problem: "ออกไปข้างนอกทั้งวัน อยากมีน้ำติดตัว", problemShow: thinking,
    say: "เทน้ำใส่ให้ดูเลย", show: "pouring water into the product", say2: "ปิดฝา แล้วพกไปได้เลย", show2: "closing the product's lid and taking a sip, then putting it into a tote bag", pack: true },
  { re: /^(?!.*(?:นวดหน้า|face))(?=.*(?:เครื่องนวด|massager|นวดหลัง|นวดคอ))/i, noun: "", problem: "ทำงานมาทั้งวัน ปวดเมื่อยไปหมดเลย", problemShow: tired,
    say: "วางที่พนักเก้าอี้ แล้วพิงให้ดูเลย", show: "placing the product against the back of a chair, switching it on and leaning back on it", say2: "นั่งพักสบาย ๆ เลย", show2: "sitting back on the product with a relaxed face" },
  // ---- pets, kids, others
  // ---- beauty (no skin change, no result)
  // A device is shown, never put on the skin like a cream.
  { re: /(?<!ส่ง\s?)\bEMS\b|\bIPL\b|RubyWave|LED\s*(?:mask|light|photon|therapy)|skin\s*glow|beauty\s*device|เครื่อง(?:ยกกระชับ|กำจัดขน|เลเซอร์|ผลักวิตามิน|บำรุงผิว)/i, noun: "", problem: "ว่าง ๆ แบบนี้ มาดูเครื่องตัวนี้กัน", problemShow: thinking,
    say: "หยิบเครื่องมาให้ดูใกล้ ๆ เลย", show: "holding the device up and turning it slowly to show every side; it is not put on the skin and no cream is used",
    say2: "ดูปุ่มกับรายละเอียดกันนะ", show2: "pointing at the buttons of the device on the table; it is not put on the skin and no cream is used", room: "BEDROOM", pack: true, beauty: true },
  { re: /ปุ๋ยผม|hair\s*tonic|แฮร์โทนิค|เซรั่มผม|hair\s*serum|hair\s*oil|ออยล์ใส่ผม/i, noun: "", problem: "ช่วงนี้อยากดูแลหนังศีรษะหน่อย", problemShow: `${thinking}, touching her hair`,
    say: "ฉีดที่หนังศีรษะเบา ๆ ให้ดูเลย", show: "spraying the product lightly onto the scalp at the parting and massaging gently with the fingertips", say2: "นวดเบา ๆ แค่นี้เลย", show2: "massaging the scalp gently, then holding the product up toward the camera", room: "BEDROOM", pack: true, beauty: true },
  { re: /hair\s*mask|มาส์กผม|ทรีทเม้นท์|ทรีตเมนต์|treatment|ครีมหมักผม/i, noun: "", problem: "สระผมเสร็จ อยากบำรุงผมหน่อย", problemShow: `${thinking}, a towel around the damp hair`,
    say: "ตักใส่มือ แล้วลูบให้ทั่วผมเลย", show: "taking some of the product in the hand and smoothing it through damp hair at the basin", say2: "หมักไว้แป๊บนึง แล้วล้างออกได้เลย", show2: "combing it through the hair with the fingers, then holding the product up toward the camera", room: "BATHROOM", pack: true, beauty: true },
  { re: /แวกซ์|wax|เจลแต่งผม|pomade|โพเมด/i, noun: "", problem: "จะออกไปข้างนอก ผมยังไม่ได้จัดทรงเลย", problemShow: `${thinking}, touching his messy hair`,
    say: "ตักนิดเดียว ลูบที่ผมให้ดูเลย", show: "taking a little of the product on the fingertips and styling the hair in a mirror", say2: "จัดทรงอีกนิด เสร็จแล้ว", show2: "finishing the hairstyle and smiling at the mirror, the product held up", room: "BATHROOM", pack: true },
  { re: /ผ้าปิดตา|eye\s*mask|sleep\s*mask/i, noun: "", problem: "ถึงเวลานอนแล้ว แต่แสงในห้องยังสว่างอยู่", problemShow: `${tired}, yawning in bed`,
    say: "ใส่ผ้าปิดตาให้ดูเลย", show: "putting the product over the eyes in bed", say2: "นอนพักสบาย ๆ เลย", show2: "lying back on the pillow wearing the product with a calm smile", room: "BEDROOM", pack: true },
  { re: /toner\s*pad|โทนเนอร์แพด|แผ่นเช็ดหน้า|cotton\s*pad/i, noun: "", problem: "กลับมาถึงบ้าน อยากเช็ดหน้าให้สบาย ๆ", problemShow: tired,
    say: "หยิบแผ่น แล้วเช็ดหน้าเบา ๆ ให้ดูเลย", show: "taking one pad from the product's jar and wiping it gently over the cheek, the jar held with its front facing the camera", say2: "เช็ดอีกข้าง แค่นี้เลย", show2: "wiping the other cheek, then holding the jar up toward the camera", room: "BEDROOM", pack: true, beauty: true },
  { re: /สครับ|scrub/i, noun: "", problem: "อาบน้ำแล้ว อยากขัดผิวสบาย ๆ หน่อย", problemShow: tired,
    say: "ตักใส่มือ แล้วถูที่แขนเบา ๆ ให้ดูเลย", show: "taking some of the product and rubbing it gently on the forearm at the basin", say2: "ล้างออก แค่นี้เลย", show2: "rinsing the arm under the tap, then holding the product up toward the camera", room: "BATHROOM", pack: true, beauty: true },
  { re: /กัวซา|gua\s*sha|เครื่องนวดหน้า|face\s*massager/i, noun: "", problem: "ทำงานมาทั้งวัน อยากผ่อนคลายหน่อย", problemShow: tired,
    say: "เปิดเครื่อง แล้วไล่เบา ๆ ที่แก้มให้ดูเลย", show: "switching the product on and gliding it gently along the cheek", say2: "ไล่อีกข้าง สบาย ๆ", show2: "gliding it along the other cheek with a relaxed face", room: "BEDROOM", pack: true, beauty: true },
  { re: /เครื่องพ่นสเปรย์|สเปรย์น้ำแร่|facial\s*mist|mist\s*spray|นาโนสเปรย์/i, noun: "", problem: "อยู่ในห้องแอร์ทั้งวันเลย", problemShow: tired,
    say: "พ่นเบา ๆ ที่หน้าให้ดูเลย", show: "holding the product a little away from the face and misting it once", say2: "อีกที สดชื่นเลย", show2: "misting once more and smiling, the product held up toward the camera", room: "BEDROOM", pack: true, beauty: true },
  { re: /mask\s*stick|มาส์กสติ๊ก|clay\s*mask|มาส์กโคลน/i, noun: "", problem: "ทำงานมาทั้งวัน อยากพักผิวสบาย ๆ หน่อย", problemShow: tired,
    say: "เปิดฝา แล้วทาบาง ๆ ที่แก้มให้ดูเลย", show: "opening the product and gliding it thinly over the cheek", say2: "ทาไว้แป๊บนึง แล้วนั่งพักสบาย ๆ", show2: "sitting relaxed, holding the product up toward the camera with a calm smile", room: "BATHROOM", pack: true, beauty: true },
  { re: /มาส์กหน้า|แผ่นมาส์ก|sheet\s*mask|มาร์กหน้า|มาส์ก|\bmask\b/i, noun: "แผ่นมาส์กหน้า", problem: "ทำงานมาทั้งวัน อยากพักผิวสบาย ๆ หน่อย", problemShow: tired,
    say: "แกะซอง แล้วแปะมาส์กให้ดูเลย", show: "taking one mask out of the product exactly as it looks in the photo (its box or sachet) and smoothing it onto the face, the product held in the other hand with its front facing the camera",
    say2: "แปะไว้ แล้วนั่งพักสบาย ๆ", show2: "sitting relaxed with the mask on the face, holding the product (its box or sachet, as in the photo) up toward the camera with a happy smile", room: "BEDROOM", pack: true, beauty: true },
  { re: /กันแดด|sunscreen|sunblock|spf/i, noun: "กันแดด", problem: "แดดข้างนอกแรงมาก กำลังจะออกไปพอดี", problemShow: `${thinking}, squinting a little at the bright window`,
    say: "บีบใส่นิ้ว แล้วแตะลงหน้าให้ดูเลย", show: "squeezing a little of the product onto the fingertips and dabbing it onto the cheeks, the tube held with its front facing the camera",
    say2: "เกลี่ยเบา ๆ ให้ทั่ว แล้วพร้อมออกไปเลย", show2: "gently spreading it over the face, then picking up a bag to go out, the product held up with its front facing the camera", room: "BATHROOM", pack: true, beauty: true },
  { re: /คุชชั่น|cushion|รองพื้น|foundation|แป้ง|โทนอัพ|tone\s*up|powder\s*pact/i, noun: "", problem: "จะออกไปข้างนอก แต่ยังไม่ได้แต่งหน้าเลย", problemShow: thinking,
    say: "เปิดตลับ แล้วแตะลงหน้าให้ดูเลย", show: "opening the product and dabbing its puff gently onto the cheek, the open compact held with its front facing the camera",
    say2: "แตะเบา ๆ ให้ทั่ว แล้วพร้อมออกไปเลย", show2: "dabbing the puff lightly across the face, then closing the compact and holding it up toward the camera", room: "BEDROOM", pack: true, beauty: true },
  { re: /ลิป|lip|ทาปาก/i, noun: "", problem: "จะออกไปข้างนอก ยังไม่ได้ทาปากเลย", problemShow: thinking,
    say: "เปิดแท่ง แล้วทาปากให้ดูเลย", show: "opening the product and applying it to the lips in a small mirror", say2: "เม้มปากนิดนึง แล้วพร้อมไปเลย", show2: "pressing the lips together and smiling, holding the product up toward the camera", room: "BEDROOM", pack: true, beauty: true },
  { re: /มาสคาร่า|mascara|อายไลน์|eyeliner|อายแชโดว์|eyeshadow|บลัช|blush|ดินสอเขียนคิ้ว|eyebrow/i, noun: "", problem: "จะออกไปข้างนอก แต่งหน้ายังไม่เสร็จเลย", problemShow: thinking,
    say: "เปิดแล้วแต่งให้ดูเลย", show: "opening the product and applying it carefully in a small mirror", say2: "อีกนิดเดียว เสร็จแล้ว", show2: "finishing with the product and smiling at the camera, the product held up", room: "BEDROOM", pack: true, beauty: true },
  { re: /เซรั่ม|serum|แอมพูล|ampoule|เอสเซนส์|essence|โทนเนอร์|toner/i, noun: "", problem: "ก่อนนอนแบบนี้ อยากดูแลผิวแบบง่าย ๆ", problemShow: tired,
    say: "หยดใส่มือ แล้วลูบลงหน้าเบา ๆ", show: "dropping a little of the product into the palm and patting it gently onto the face, the bottle held with its front facing the camera",
    say2: "ตบเบา ๆ ให้ซึม แล้วพร้อมนอนเลย", show2: "patting the face gently with both hands, then holding the bottle up toward the camera with a calm smile", room: "BEDROOM", pack: true, beauty: true },
  { re: /ครีม|cream|โลชั่น|lotion|บอดี้|body\s*butter|เจลบำรุง|มอยส์เจอไรเซอร์|moisturi[sz]er/i, noun: "", problem: "อาบน้ำเสร็จแล้ว อยากบำรุงผิวแบบง่าย ๆ", problemShow: tired,
    say: "ตักนิดเดียว แล้วทาให้ดูเลย", show: "taking a little of the product on the fingertips and smoothing it onto the back of the hand and the arm, the product held with its front facing the camera",
    say2: "ลูบเบา ๆ ให้ทั่ว แค่นี้เลย", show2: "gently smoothing it in, then holding the product up toward the camera with a calm smile", room: "BEDROOM", pack: true, beauty: true },
  { re: /น้ำหอมรถ|น้ำหอมในรถ|car\s*(?:perfume|fragrance|freshener)|ปรับอากาศในรถ/i, noun: "น้ำหอมรถยนต์", problem: "ขับรถทุกวัน อยากให้ในรถหอม ๆ", problemShow: `${thinking}, sitting in the driver's seat`,
    say: "แขวนในรถให้ดูเลย", show: "hanging the product inside the car", say2: "ดูใกล้ ๆ อีกที", show2: "pointing at the product hanging in the car" },
  { re: /น้ำหอม|perfume|parfum|cologne|โคโลญ|body\s*mist|บอดี้มิสต์/i, noun: "น้ำหอม", problem: "จะออกไปเจอเพื่อน อยากหอม ๆ หน่อย", problemShow: thinking,
    say: "ฉีดที่ข้อมือกับซอกคอให้ดูนะ", show: "spraying the product once on the wrist and once at the side of the neck", say2: "ถูข้อมือเบา ๆ แล้วพร้อมออกไปเลย", show2: "rubbing the wrists together lightly and smiling, holding the bottle up toward the camera", room: "BEDROOM", pack: true },
  { re: /โฟมล้างหน้า|เจลล้างหน้า|ล้างหน้า|facial\s*(?:cleanser|foam|wash)|face\s*wash/i, noun: "", problem: "กลับมาถึงบ้าน อยากล้างหน้าให้สบาย ๆ", problemShow: tired,
    say: "บีบใส่มือ แล้วถูให้เป็นฟองให้ดูเลย", show: "squeezing a little of the product into the palm at the basin and rubbing the hands into a soft lather", say2: "ล้างหน้า แล้วซับให้แห้งเลย", show2: "splashing water on the face at the basin, then patting it dry with a towel and holding the product up toward the camera", room: "BATHROOM", pack: true, beauty: true },
  { re: /ตัวกรองน้ำ|ไส้กรองน้ำ|กรองน้ำ|water\s*filter/i, noun: "", problem: "อยากได้น้ำที่ก๊อกใช้สบายใจขึ้น", problemShow: thinking,
    say: "ใส่ที่ก๊อกน้ำให้ดูเลย", show: "screwing the product onto a tap", say2: "เปิดน้ำให้ดูเลย", show2: "turning the tap on so water flows through the product" },
  { re: /แชมพู|shampoo|ครีมนวด|conditioner|สบู่|soap|เจลอาบน้ำ|shower\s*gel|body\s*wash|โฟมล้างหน้า|เจลล้างหน้า|ล้างหน้า|cleanser/i, noun: "", problem: "กลับมาถึงบ้าน อยากล้างตัวให้สบาย ๆ", problemShow: tired,
    say: "บีบใส่มือ แล้วถูให้เป็นฟองให้ดูเลย", show: "squeezing a little of the product into the palm at the basin and rubbing the hands into a soft lather", say2: "ล้างออก แล้วสบายตัวเลย", show2: "rinsing the hands under the tap, then holding the product up toward the camera with a smile", room: "BATHROOM", pack: true },
  // Supplements and powders to drink, the drink made, never a body or health effect (after the beauty rows: 'วิตามิน' and 'คอลลาเจน' also name soaps and creams).
  { re: /ผงบีทรูท|beetroot|คอลลาเจน|collagen|ผงชง|ผงผัก|ผงผลไม้/i, noun: "", problem: "ใครกำลังหาตัวนี้อยู่ ฟังก่อนนะ", problemShow: thinking,
    say: "ฉีกซองเทใส่แก้วน้ำให้ดูเลย", show: "pouring the powder from the product into a glass of water, the pack held with its front facing the camera",
    say2: "คนให้เข้ากัน แล้วจิบได้เลย", show2: "stirring the glass and taking a sip, the product beside it with its front facing the camera", room: "KITCHEN", pack: true },
  { re: /แคปซูล|capsule|วิตามิน|vitamin|กลูต้า|gluta|อาหารเสริม|supplement/i, noun: "", problem: "ใครกำลังหาตัวนี้อยู่ ฟังก่อนนะ", problemShow: thinking,
    say: "หยิบออกมาให้ดูกันชัด ๆ เลย", show: "holding the product beside a glass of water on the kitchen counter and turning it slowly to show every side",
    say2: "วางไว้ตรงนี้ หยิบง่ายเลย", show2: "setting the product down on the counter beside the glass and pointing to it", room: "KITCHEN", pack: true },
  // ---- hair
  { re: /หวีไฟฟ้า|นวดหนังศีรษะ|scalp\s*massag/i, noun: "", problem: "ทำงานมาทั้งวัน อยากผ่อนคลายหน่อย", problemShow: tired,
    say: "เปิดเครื่อง แล้วหวีผมเบา ๆ ให้ดูเลย", show: "switching the product on and combing it slowly through the hair", say2: "หวีต่ออีกนิด สบาย ๆ", show2: "combing slowly with a relaxed face", room: "BEDROOM", pack: true },
  { re: /หนีบผม|ที่หนีบ|straighten|ยืดผม/i, noun: "เครื่องหนีบผม", problem: "จะออกไปข้างนอก ผมยังไม่ได้จัดทรงเลย", problemShow: `${thinking}, touching her messy hair`,
    say: "หนีบผมทีละช่อให้ดูเลย", show: "straightening one lock of hair at a time with the product", say2: "อีกช่อนึง แล้วเสร็จเลย", show2: "straightening another lock slowly, then smiling at the mirror", room: "BEDROOM" },
  { re: /ไดร์|hair\s*dryer|air\s*styler|หวีไดร์|ม้วนผม|curl/i, noun: "ไดร์เป่าผม", problem: "สระผมเสร็จ ผมยังเปียกอยู่เลย", problemShow: `${thinking}, a towel around the wet hair`,
    say: "เป่าผมให้ดูเลย", show: "blow-drying the hair with the product", say2: "เป่าต่ออีกนิด แล้วเสร็จเลย", show2: "drying the ends of the hair with the product and smiling at the mirror", room: "BEDROOM" },
  { re: /แปรงสีฟัน|toothbrush|ยาสีฟัน|toothpaste/i, noun: "", problem: "ตื่นมาแล้ว ไปแปรงฟันกันก่อน", problemShow: `${tired}, just woken up`,
    say: "บีบยาสีฟัน แล้วแปรงให้ดูเลย", show: "putting toothpaste on the product and brushing the teeth at the basin", say2: "แปรงต่ออีกนิด แล้วบ้วนปากเลย", show2: "brushing a little more, then rinsing and smiling at the mirror", room: "BATHROOM", pack: true },
  { re: /มีดโกน|ที่โกน|razor|shaver|เครื่องโกน/i, noun: "", problem: "ตื่นมา หนวดขึ้นแล้วต้องโกนก่อนออกไป", problemShow: thinking,
    say: "โกนให้ดูเลย", show: "shaving the chin slowly with the product at the basin", say2: "อีกนิด แล้วเสร็จเลย", show2: "finishing with the product and rinsing the face", room: "BATHROOM", pack: true },
  // ---- wearables
  { re: /นาฬิกาปลุก|alarm\s*clock|นาฬิกาตั้งโต๊ะ|นาฬิกาแขวน|นาฬิกาหัวเตียง|หัวเตียง|clock/i, noun: "นาฬิกา", problem: "ตอนเช้าชอบตื่นสายอยู่เรื่อย", problemShow: `${tired}, yawning`,
    say: "วางข้างเตียง แล้วตั้งเวลาให้ดูเลย", show: "placing the product on the bedside table and setting it", say2: "ดูหน้าปัดชัด ๆ อีกที", show2: "lying down and glancing at the product on the bedside table", room: "BEDROOM" },
  { re: /นาฬิกา|watch/i, noun: "นาฬิกา", problem: "เช้านี้รีบออกจากบ้าน ต้องคอยดูเวลาตลอด", problemShow: thinking,
    say: "ใส่ข้อมือให้ดูเลย", show: "putting the product on the wrist and closing the strap, the watch face turned toward the camera",
    say2: "ยกข้อมือขึ้นดูเวลา หน้าปัดเห็นชัด", show2: "raising the wrist close to the camera and glancing at the product, its face filling the lower third and turned toward the camera" },
  { re: /กำไล|bracelet|สร้อยข้อมือ/i, noun: "", problem: "ชุดวันนี้ ยังดูขาดอะไรไปนิดนึง", problemShow: thinking,
    say: "ใส่ข้อมือให้ดูเลย", show: "slipping the product onto the wrist", say2: "ยกข้อมือให้ดูชัด ๆ", show2: "raising the wrist close to the camera so the product is clearly visible", pack: true },
  { re: /สร้อยคอ|necklace|จี้/i, noun: "", problem: "ชุดวันนี้ ยังดูขาดอะไรไปนิดนึง", problemShow: thinking,
    say: "ใส่ให้ดูเลย", show: "fastening the product around the neck in front of a mirror", say2: "ดูใกล้ ๆ ให้ชัดเลย", show2: "touching the product at the neck and smiling at the camera", pack: true },
  { re: /ต่างหู|earring/i, noun: "", problem: "ชุดวันนี้ ยังดูขาดอะไรไปนิดนึง", problemShow: thinking,
    say: "ใส่ให้ดูเลย", show: "putting the product on the ear in front of a mirror", say2: "หันให้ดูชัด ๆ", show2: "turning the head slowly so the product is clearly visible", pack: true },
  { re: /ไฟวงแหวน|ring\s*light|วงแหวน/i, noun: "", problem: "จะไลฟ์สดหรืออัดคลิป แต่ในห้องแสงไม่พอ", problemShow: `${thinking}, holding a phone in a dim room`,
    say: "ตั้งขึ้น หนีบมือถือ แล้วเปิดไฟให้ดูเลย", show: "setting up the product on the desk, clipping a phone into it and switching its light on", say2: "แล้วอัดคลิปได้เลย", show2: "talking to the phone in the product's light", room: "BEDROOM" },
  { re: /(?<!วง)แหวน|\bring\b(?!\s*light)/i, noun: "", problem: "ชุดวันนี้ ยังดูขาดอะไรไปนิดนึง", problemShow: thinking,
    say: "ใส่นิ้วให้ดูเลย", show: "slipping the product onto a finger", say2: "ยกมือให้ดูชัด ๆ", show2: "raising the hand close to the camera so the product is clearly visible", pack: true },
  { re: /แว่นกันแดด|sunglasses|แว่นตา|แว่น|glasses/i, noun: "", problem: "แดดข้างนอกแรงมาก กำลังจะออกไปพอดี", problemShow: `${thinking}, squinting a little`,
    say: "ใส่ให้ดูเลย", show: "putting the product on the face", say2: "หันให้ดูอีกด้าน", show2: "turning the head slowly to show the product from the side" , pack: true },
  { re: /หมวก|\bcap\b|\bhat\b/i, noun: "", problem: "จะออกไปข้างนอก แดดแรงมาก", problemShow: `${thinking}, squinting a little`,
    say: "ใส่ให้ดูเลย", show: "putting the product on the head", say2: "หันให้ดูอีกด้าน", show2: "turning slowly to show the product from the side" },
  { re: /รองเท้า|shoe|sneaker|sandal|slipper|boot|ส้นสูง|ส้น\s*\d/i, noun: "รองเท้า", problem: "จะออกไปเดินเล่น หารองเท้าคู่ใหม่อยู่พอดี", problemShow: thinking,
    say: "สวมให้ดูเลย", show: "sitting down and slipping the product onto the feet, the camera low at the feet",
    say2: "ลุกขึ้นเดินให้ดูหน่อย", show2: "standing up and walking a few steps, the camera low following the feet" },
  { re: /ผ้าขนหนู|towel/i, noun: "ผ้าขนหนู", problem: "อาบน้ำเสร็จแล้ว ผมยังเปียกอยู่เลย", problemShow: `${thinking}, the hair damp`,
    say: "หยิบมาเช็ดผมให้ดูเลย", show: "drying the hair gently with the product in the bathroom", say2: "เช็ดมือต่ออีกนิด", show2: "drying the hands with the product, then folding it over the rail", room: "BATHROOM" },
  { re: /ชุดเครื่องนอน|ผ้าปู|tencel|ปลอกหมอน|ผ้านวม|ผ้าห่ม|bed\s*sheet|duvet|blanket|bedding/i, noun: "", problem: "ถึงเวลาเปลี่ยนผ้าปูที่นอนใหม่แล้ว", problemShow: thinking,
    say: "ปูลงบนเตียงให้ดูเลย", show: "spreading the product over the bed", say2: "เกลี่ยให้เรียบ แล้วนอนพักเลย", show2: "smoothing the product with the hands, then lying down on it", room: "BEDROOM" },
  { re: /เดรส|dress|เสื้อ|shirt|t-shirt|กางเกง|pants|jeans|กระโปรง|skirt|แจ็คเก็ต|jacket|ชุดนอน|pajama|ชุดเซ็ต|เสื้อผ้า/i, noun: "", problem: "เปิดตู้เสื้อผ้า ไม่รู้จะใส่อะไรดีเลย", problemShow: `${thinking}, standing in front of an open wardrobe`,
    say: "ใส่ให้ดูเลย", show: "wearing the product and turning slowly in front of a mirror", say2: "หมุนให้ดูอีกด้านนะ", show2: "turning around slowly so the back of the product is visible", room: "BEDROOM" },
  { re: /เข็มขัด|\bbelt\b/i, noun: "เข็มขัด", problem: "ชุดวันนี้ ยังดูขาดอะไรไปนิดนึง", problemShow: thinking,
    say: "ใส่ให้ดูเลย", show: "putting the product through the belt loops of jeans and fastening it in front of a mirror", say2: "ดูใกล้ ๆ ให้ชัดเลย", show2: "turning a little in front of the mirror, the product clearly visible", room: "BEDROOM" },
  // ---- bags
  { re: /กระเป๋าเดินทาง|luggage|suitcase|carry\s*on/i, noun: "กระเป๋าเดินทาง", problem: "ใกล้วันเที่ยวแล้ว ยังไม่ได้จัดกระเป๋าเลย", problemShow: `${thinking}, clothes piled on the bed`,
    say: "เปิดกระเป๋า จัดเสื้อผ้าลงไปให้ดูเลย", show: "opening the product on the floor and packing folded clothes into it",
    say2: "ปิดซิป แล้วลากไปได้เลย", show2: "zipping the product closed, standing it up on its wheels and rolling it a few steps", room: "BEDROOM" },
  { re: /กระเป๋าสตางค์|wallet|purse|กระเป๋าเงิน|ที่ใส่บัตร/i, noun: "", problem: "บัตรกับเงินเยอะ หยิบไม่ค่อยเจอเลย", problemShow: `${thinking}, a few cards and notes in the hand`,
    say: "ใส่บัตรกับเงินลงไปให้ดูเลย", show: "putting cards and banknotes into the product", say2: "พับเก็บ ใส่กระเป๋าได้เลย", show2: "closing the product and slipping it into a bag", pack: true },
  { re: /กระเป๋า|backpack|\bbag\b|tote|clutch/i, noun: "กระเป๋า", problem: "จะออกไปข้างนอก ของเยอะจนไม่รู้จะใส่อะไร", problemShow: `${thinking}, a phone, wallet and keys in the hands`,
    say: "ใส่ของลงไปก่อน", show: "putting a phone, wallet and keys into the product", say2: "แล้วสะพายให้ดูเลย", show2: "closing the product and carrying it on the shoulder, turning a little so it is fully visible" },
  // ---- electronics
  { re: /หูฟัง|earbud|earphone|headphone|headset|ear\s*buds?/i, noun: "หูฟัง", problem: "เดินทางทุกวัน อยากฟังเพลงระหว่างทาง", problemShow: thinking,
    say: "หยิบออกมา แล้วใส่หูให้ดูเลย", show: "taking the product out and putting it on the ears", say2: "เปิดเพลง ฟังสบาย ๆ เลย", show2: "tapping the phone and nodding gently to music with a relaxed smile" , pack: true },
  { re: /soundbar|ซาวด์บาร์/i, noun: "ซาวด์บาร์", problem: "ดูหนังที่บ้าน อยากได้บรรยากาศเหมือนโรงหนัง", problemShow: thinking,
    say: "วางใต้ทีวี แล้วเปิดให้ดูเลย", show: "switching on the product lying under the TV with a remote", say2: "นั่งดูหนังสบาย ๆ เลย", show2: "sitting back on the sofa watching the TV, the product under it", room: "LIVING" },
  { re: /ลำโพง|speaker/i, noun: "ลำโพง", problem: "อยู่บ้านเงียบ ๆ อยากฟังเพลงหน่อย", problemShow: thinking,
    say: "เชื่อมมือถือ แล้วเปิดเพลงให้ดูเลย", show: "tapping the phone, then placing the product on the table", say2: "ฟังเพลงสบาย ๆ เลย", show2: "nodding gently to music beside the product with a relaxed smile" },
  { re: /ไมค์|microphone|\bmic\b/i, noun: "ไมค์", problem: "จะอัดคลิปลงโซเชียลพอดี", problemShow: thinking,
    say: "หนีบไมค์ที่คอเสื้อให้ดูเลย", show: "clipping the product onto the collar", say2: "แล้วพูดอัดคลิปได้เลย", show2: "talking toward a phone on a small stand with the product on the collar", pack: true },
  { re: /power\s*bank|พาวเวอร์แบงค์|แบตสำรอง/i, noun: "แบตสำรอง", problem: "ออกไปข้างนอกทั้งวัน แบตมือถือใกล้หมดแล้ว", problemShow: `${thinking}, looking at a phone`,
    say: "เสียบสายชาร์จมือถือให้ดูเลย", show: "plugging the phone into the product", say2: "ใส่กระเป๋า แล้วพกไปได้เลย", show2: "putting the product with the phone into a bag", pack: true },
  { re: /เคสโทรศัพท์|เคสมือถือ|phone\s*case|ฟิล์ม|สายชาร์จ|charger|หัวชาร์จ|cable/i, noun: "", problem: "มือถือเครื่องใหม่ ยังไม่มีอุปกรณ์เลย", problemShow: thinking,
    say: "ใส่กับมือถือให้ดูเลย", show: "fitting the product to a phone", say2: "ดูให้ชัด ๆ อีกที", show2: "holding the phone with the product close to the camera", pack: true },
  { re: /เมาส์|mouse|คีย์บอร์ด|keyboard/i, noun: "", problem: "ทำงานหน้าคอมทั้งวันเลย", problemShow: tired,
    say: "ต่อกับโน้ตบุ๊ก แล้วใช้ให้ดูเลย", show: "using the product at the desk with a laptop", say2: "ทำงานต่อได้เลย", show2: "working at the laptop with the product", room: "OFFICE", pack: true },
  { re: /โปรเจคเตอร์|projector/i, noun: "โปรเจคเตอร์", problem: "อยากดูหนังจอใหญ่ ๆ ที่บ้าน", problemShow: thinking,
    say: "เปิดฉายขึ้นผนังให้ดูเลย", show: "switching on the product on a side table and a bright nature picture appears on the bedroom wall", say2: "นั่งดูสบาย ๆ เลย", show2: "sitting back on the bed watching the picture on the wall, the product beside", room: "BEDROOM" },
  { re: /ทีวี|โทรทัศน์|smart\s*tv|\btv\b|มอนิเตอร์|monitor/i, noun: "", problem: "อยากดูหนังจอใหญ่ ๆ ที่บ้าน", problemShow: thinking,
    say: "เปิดดูให้ดูเลย", show: "switching on the product with a remote, a colourful nature picture on its screen", say2: "นั่งดูสบาย ๆ เลย", show2: "sitting back on the sofa watching the product's screen", room: "LIVING" },
  { re: /ไฟเชอรี่|ไฟปิงปอง|ไฟประดับ|ไฟกระพริบ|string\s*light|fairy\s*light/i, noun: "ไฟประดับ", problem: "มุมนี้ในห้องยังดูโล่ง ๆ อยู่เลย", problemShow: thinking,
    say: "แขวนไฟให้ดูเลย", show: "hanging the product along a wall", say2: "เปิดไฟ แล้วดูบรรยากาศเลย", show2: "switching the product on, warm little lights glowing", room: "BEDROOM" },
  { re: /ไฟฉาย|flashlight|torch/i, noun: "ไฟฉาย", problem: "ไฟดับกลางคืน มองอะไรไม่เห็นเลย", problemShow: `${thinking}, in a dark room`,
    say: "กดเปิดไฟฉายให้ดูเลย", show: "switching on the product in a dark room, its beam lighting the room", say2: "ส่องไปรอบ ๆ ให้ดูนะ", show2: "pointing the product's beam around the dark room" },
  { re: /ตัวขยายสัญญาณ|wi-?fi|router|เราเตอร์|repeater/i, noun: "", problem: "อยู่ห้องนอนทีไร เน็ตชอบช้า", problemShow: `${thinking}, looking at a phone`,
    say: "เสียบปลั๊กให้ดูเลย", show: "plugging the product into a wall socket in the bedroom, its lights coming on", say2: "แล้วเล่นมือถือต่อได้เลย", show2: "sitting on the bed using a phone, the product in the socket behind", room: "BEDROOM", pack: true },
  { re: /โคมไฟ|lamp|ไฟ\s*led|led\s*light|ไฟตั้งโต๊ะ/i, noun: "โคมไฟ", problem: "อ่านหนังสือตอนกลางคืน ไฟในห้องไม่พอ", problemShow: `${thinking}, holding a book in a dim room`,
    say: "เปิดไฟให้ดูเลย", show: "switching on the product at the desk", say2: "นั่งอ่านหนังสือต่อได้เลย", show2: "reading a book under the product's light" },
  { re: /พัดลม|\bfan\b/i, noun: "พัดลม", problem: "อากาศวันนี้ร้อนมากเลย", problemShow: `${tired}, fanning herself with a hand`,
    say: "เปิดพัดลมให้ดูเลย", show: "switching on the product", say2: "นั่งพักสบาย ๆ เลย", show2: "sitting in front of the product, the hair moving gently in the breeze" },
  { re: /แอร์(?!ไลน์)|เครื่องปรับอากาศ|air\s*condition/i, noun: "แอร์", problem: "อากาศวันนี้ร้อนมากเลย", problemShow: `${tired}, fanning herself with a hand`,
    say: "กดเปิดแอร์ให้ดูเลย", show: "switching on the product with its remote", say2: "นั่งพักสบาย ๆ เลย", show2: "relaxing on the sofa under the product", room: "LIVING" },
  { re: /ฟอกอากาศ|air\s*purifier/i, noun: "เครื่องฟอกอากาศ", problem: "อยู่ในห้องทั้งวันเลย", problemShow: thinking,
    say: "กดเปิดเครื่องให้ดูเลย", show: "switching on the product, its light coming on", say2: "นั่งทำงานต่อได้เลย", show2: "working at a desk with the product running nearby" },
  // ---- cleaning and laundry
  { re: /หุ่นยนต์ดูดฝุ่น|robot\s*vacuum|robot/i, noun: "หุ่นยนต์ดูดฝุ่น", problem: "งานเยอะ ไม่มีเวลาทำความสะอาดบ้านเลย", problemShow: tired,
    say: "กดเปิด แล้วปล่อยให้มันวิ่งเลย", show: "pressing the product's button and it starts moving across the floor", say2: "นั่งพักได้เลย", show2: "sitting on the sofa while the product moves across the floor" , room: "LIVING" },
  { re: /เครื่องดูดฝุ่น|vacuum/i, noun: "เครื่องดูดฝุ่น", problem: "พื้นบ้านมีฝุ่นเต็มเลย ต้องทำความสะอาดแล้ว", problemShow: thinking,
    say: "ดูดฝุ่นที่พื้นให้ดูเลย", show: "vacuuming the floor with the product", say2: "ดูดใต้โซฟาต่ออีกนิด", show2: "vacuuming under the sofa with the product", room: "LIVING" },
  { re: /ไม้ถูพื้น|ถังปั่น|\bmop\b|spin\s*mop/i, noun: "ไม้ถูพื้น", problem: "พื้นบ้านมีคราบ ต้องถูพื้นแล้ว", problemShow: thinking,
    say: "ถูพื้นให้ดูเลย", show: "mopping the floor with the product", say2: "ปั่นผ้าในถัง แล้วถูต่อได้เลย", show2: "spinning the mop in its bucket, then mopping on", room: "LIVING" },
  { re: /ไม้กวาด|broom|ที่โกยผง|dustpan/i, noun: "ไม้กวาด", problem: "พื้นบ้านมีฝุ่นเต็มเลย ต้องกวาดแล้ว", problemShow: thinking,
    say: "กวาดพื้นให้ดูเลย", show: "sweeping the floor with the product", say2: "กวาดต่อตรงมุมห้องอีกนิด", show2: "sweeping a corner of the floor with the product", room: "LIVING" },
  { re: /ถังขยะ|trash|garbage|bin\b/i, noun: "ถังขยะ", problem: "ขยะในห้องวางไม่เป็นที่เลย", problemShow: thinking,
    say: "ทิ้งขยะให้ดูเลย", show: "opening the product's lid and dropping a crumpled paper in", say2: "ปิดฝา แล้วห้องดูเรียบร้อยขึ้นเลย", show2: "closing the product's lid and smiling" },
  { re: /น้ำยาล้างห้องน้ำ|ล้างห้องน้ำ|น้ำยาทำความสะอาด|น้ำยาเช็ด|cleaner/i, noun: "", problem: "ห้องน้ำมีคราบ ถึงเวลาทำความสะอาดแล้ว", problemShow: thinking,
    say: "ฉีดลงพื้นกระเบื้องให้ดูเลย", show: "squeezing the product onto the bathroom tiles", say2: "ขัดเบา ๆ แล้วล้างน้ำออกเลย", show2: "scrubbing the tiles with a brush, then rinsing with water", room: "BATHROOM", pack: true },
  { re: /ผลิตภัณฑ์ซักผ้า|น้ำยาซักผ้า|ผงซักฟอก|ปรับผ้านุ่ม|detergent/i, noun: "", problem: "ผ้าที่ต้องซักกองเต็มตะกร้าเลย", problemShow: `${thinking}, holding a full laundry basket`,
    say: "เทใส่ฝาแล้วเทลงเครื่องให้ดูเลย", show: "pouring the product into its cap and then into a washing machine, the bottle held with its front facing the camera", say2: "ใส่ผ้า แล้วกดซักได้เลย", show2: "putting clothes into the washing machine and pressing its button, the bottle beside it with its front facing the camera", pack: true },
  { re: /เตารีด|\biron\b/i, noun: "เตารีด", problem: "พรุ่งนี้มีงาน เสื้อยังยับอยู่เลย", problemShow: `${thinking}, holding up a wrinkled shirt`,
    say: "รีดเสื้อให้ดูเลย", show: "ironing a shirt on an ironing board with the product", say2: "รีดไล่ไปทั้งตัวเสื้อ ดูให้ชัด ๆ", show2: "ironing slowly along the whole shirt with the product" },
  { re: /เครื่องซักผ้า|washing\s*machine|เครื่องอบผ้า/i, noun: "", problem: "ผ้าที่ต้องซักกองเต็มตะกร้าเลย", problemShow: `${thinking}, holding a full laundry basket`,
    say: "ใส่ผ้าลงไป แล้วกดเริ่มได้เลย", show: "loading clothes into the product and pressing its button", say2: "รอได้เลย นั่งพักก่อน", show2: "closing the product's door as it runs" },
  { re: /ราวตากผ้า|ไม้แขวน|hanger|drying\s*rack/i, noun: "", problem: "ซักผ้าเสร็จ ไม่มีที่ตากเลย", problemShow: `${thinking}, holding a basket of washed clothes`,
    say: "ตากผ้าให้ดูเลย", show: "hanging washed clothes on the product", say2: "แขวนต่ออีกตัว เรียบร้อย", show2: "hanging one more shirt on the product" },
  { re: /กล่องเก็บของ|กล่องจัดระเบียบ|ที่จัดระเบียบ|organi[sz]er|storage\s*box|กล่องใส่/i, noun: "", problem: "ของบนโต๊ะวางรกเต็มไปหมดเลย", problemShow: thinking,
    say: "จัดของใส่ให้ดูเลย", show: "putting small things into the product", say2: "วางเข้าที่ เรียบร้อยเลย", show2: "putting the filled product in its place on the shelf" },
  // ---- furniture (large)
  { re: /โซฟาเบด|sofa\s*bed/i, noun: "โซฟาเบด", problem: "ห้องไม่ใหญ่ แต่อยากได้ทั้งที่นั่งและที่นอน", problemShow: thinking,
    say: "นั่งลงให้ดูเลย", show: "sitting down on the product and leaning back", say2: "ปรับนอนให้ดูนะ", show2: "folding the product flat into a bed and lying down on it", room: "LIVING" },
  { re: /โซฟา|sofa/i, noun: "โซฟา", problem: "อยากได้มุมนั่งเล่นสบาย ๆ ในห้อง", problemShow: thinking,
    say: "นั่งลงให้ดูเลย", show: "sitting down on the product and leaning back", say2: "นั่งพักสบาย ๆ เลย", show2: "relaxing on the product with a book", room: "LIVING" },
  { re: /ที่นอน|mattress|ฟูก|ท็อปเปอร์|topper/i, noun: "", problem: "ถึงเวลานอนแล้ว", problemShow: `${tired}, yawning`,
    say: "ลองนอนให้ดูเลย", show: "lying down on the product", say2: "นอนพักสบาย ๆ เลย", show2: "resting on the product with eyes half closed and a calm smile", room: "BEDROOM" },
  { re: /หมอน|pillow/i, noun: "หมอน", problem: "ก่อนนอน หาหมอนใบใหม่อยู่พอดี", problemShow: `${tired}, yawning`,
    say: "วางบนเตียง แล้วลองนอนให้ดูเลย", show: "placing the product on the bed and lying down on it", say2: "นอนพักสบาย ๆ เลย", show2: "resting the head on the product with a calm smile", room: "BEDROOM" },
  { re: /เก้าอี้|chair|สตูล|stool/i, noun: "เก้าอี้", problem: "ทำงานทั้งวัน อยากได้ที่นั่งใหม่", problemShow: tired,
    say: "นั่งลงให้ดูเลย", show: "sitting down on the product", say2: "นั่งทำงานต่อได้เลย", show2: "working at a desk sitting on the product" },
  { re: /โต๊ะ|\bdesk\b|\btable\b/i, noun: "โต๊ะ", problem: "อยากได้มุมทำงานในห้องเป็นของตัวเอง", problemShow: thinking,
    say: "วางของบนโต๊ะให้ดูเลย", show: "putting a laptop and a mug on the product", say2: "นั่งทำงานได้เลย", show2: "sitting and working at the product" },
  { re: /ตู้เย็น|fridge|refrigerator/i, noun: "ตู้เย็น", problem: "ของในตู้เย็นใบเก่าเต็มจนล้นเลย", problemShow: thinking,
    say: "เปิดประตู แล้วเก็บของเข้าไปให้ดูเลย", show: "opening the product's door and putting fruit and drinks inside", say2: "ปิดประตู เรียบร้อยเลย", show2: "closing the product's door and smiling", room: "KITCHEN" },
  { re: /ชั้นวาง|shelf|ตู้|cabinet|rack|ชั้นเก็บ/i, noun: "", problem: "ของในห้องวางเกะกะเต็มไปหมดเลย", problemShow: thinking,
    say: "จัดของขึ้นชั้นให้ดูเลย", show: "putting books and boxes onto the product", say2: "เรียบร้อย ห้องดูโล่งขึ้นเลย", show2: "stepping back and looking at the product with a smile" },
  // ---- sport
  { re: /เครื่องสั่น|vibration|แผ่นสั่น/i, noun: "", problem: "อยากขยับร่างกายที่บ้านบ้าง", problemShow: thinking,
    say: "ขึ้นไปยืนให้ดูเลย", show: "stepping onto the product and standing on it", say2: "ยืนต่ออีกนิด สบาย ๆ", show2: "standing on the product holding a light pose" },
  { re: /ลู่วิ่ง|treadmill/i, noun: "ลู่วิ่ง", problem: "อยากออกกำลังกายที่บ้าน", problemShow: thinking,
    say: "ขึ้นเดินให้ดูเลย", show: "walking slowly on the product", say2: "เดินต่ออีกนิด", show2: "walking on the product with a relaxed face" },
  { re: /เชือกกระโดด|jump\s*rope|skipping\s*rope/i, noun: "เชือกกระโดด", problem: "อยากออกกำลังกายที่บ้าน", problemShow: thinking,
    say: "กระโดดเชือกให้ดูเลย", show: "skipping with the product on an open patio", say2: "อีกรอบนึง สบาย ๆ", show2: "skipping a few more times with a smile" },
  { re: /เสื่อโยคะ|yoga|ดัมเบล|dumbbell|ยางยืด|resistance\s*band/i, noun: "", problem: "อยากออกกำลังกายที่บ้าน", problemShow: thinking,
    say: "ใช้ยืดเส้นให้ดูเลย", show: "doing an easy stretch with the product on the floor", say2: "อีกท่านึง สบาย ๆ", show2: "doing another easy stretch with the product" },
  { re: PET_FOOD, noun: "", problem: "น้องหิวแล้ว ร้องเรียกใหญ่เลย", problemShow: `${thinking}, a cat looking up beside her`,
    say: "เทใส่ชามให้น้องเลย", show: "pouring the product into a pet bowl on the floor, the pack held with its front facing the camera", say2: "น้องมากินแล้ว ดูดิ", show2: "watching the cat eat from the bowl, the pack beside it with its front facing the camera", room: "LIVING", pack: true },
  { re: /ทรายแมว|cat\s*litter/i, noun: "", problem: "ถึงเวลาเปลี่ยนทรายให้น้องแล้ว", problemShow: thinking,
    say: "เทใส่กระบะให้ดูเลย", show: "pouring the product into a cat litter box", say2: "เกลี่ยให้เรียบ เรียบร้อย", show2: "smoothing the litter with a scoop" },
  { re: /blind\s*box|กล่องสุ่ม|โมเดล|art\s*toy|ฟิกเกอร์|figure/i, noun: "", problem: "วันหยุดว่าง ๆ อยากได้ของสะสมใหม่", problemShow: thinking,
    say: "แกะกล่องให้ดูเลย", show: "opening the product's box at a desk", say2: "ได้ตัวนี้ วางโชว์ได้เลย", show2: "placing the figure from the product on a shelf and smiling" },
  { re: /ปืนฉีดน้ำ|water\s*gun/i, noun: "", problem: "อากาศร้อน ๆ แบบนี้ อยากเล่นน้ำ", problemShow: `${tired}, fanning herself`,
    say: "เติมน้ำให้ดูเลย", show: "filling the product with water from a garden tap", say2: "แล้วออกไปเล่นได้เลย", show2: "spraying water from the product into the air in a garden, laughing" },
  { re: /ของเล่น|toy|ตุ๊กตา|doll|lego|บล็อก/i, noun: "", problem: "วันหยุดอยู่บ้าน อยากได้อะไรเล่นเพลิน ๆ", problemShow: thinking,
    say: "เล่นให้ดูเลย", show: "playing with the product on a table", say2: "ดูใกล้ ๆ อีกที", show2: "holding the product close to the camera" },
  { re: /ปากกา|\bpen\b|ดินสอ|pencil|สมุด|notebook/i, noun: "", problem: "มีงานต้องจดเยอะเลยวันนี้", problemShow: thinking,
    say: "เขียนให้ดูเลย", show: "writing in a notebook with the product", say2: "เขียนต่ออีกนิด", show2: "writing a few more words, the camera close", room: "OFFICE", pack: true },
  { re: /ร่ม|umbrella/i, noun: "ร่ม", problem: "ฝนทำท่าจะตกแล้ว", problemShow: `${thinking}, looking up at grey clouds`,
    say: "กางร่มให้ดูเลย", show: "opening the product outdoors", say2: "เดินต่อได้เลย", show2: "walking a few steps under the open product" },
  { re: /หุ้มเบาะ|ผ้าคลุมเบาะ|เบาะรถ|seat\s*cover/i, noun: "", problem: "เบาะรถใช้มานาน อยากเปลี่ยนลุคใหม่", problemShow: `${thinking}, sitting in the driver's seat`,
    say: "สวมที่เบาะรถให้ดูเลย", show: "fitting the product over a car seat", say2: "ดึงให้เรียบ แล้วนั่งได้เลย", show2: "smoothing the product on the seat, then sitting down on it" },
  { re: /ในรถ|\bcar\b|รถยนต์|ที่วางมือถือในรถ/i, noun: "", problem: "ขับรถทุกวัน อยากให้ในรถเป็นระเบียบ", problemShow: thinking,
    say: "ติดในรถให้ดูเลย", show: "fitting the product inside a car", say2: "ดูใกล้ ๆ อีกที", show2: "pointing at the product fitted in the car" },
  { re: /สว่าน|drill|ไขควง|screwdriver|ประแจ|wrench|เครื่องมือช่าง/i, noun: "", problem: "ที่บ้านมีงานช่างต้องซ่อมนิดหน่อย", problemShow: thinking,
    say: "ใช้กับไม้ให้ดูเลย", show: "using the product on a piece of wood on a workbench", say2: "อีกจุดนึง เสร็จเลย", show2: "using the product on another spot of the wood" },
  { re: /เครื่องชั่ง|scale/i, noun: "", problem: "อยากชั่งของให้แม่น ๆ", problemShow: thinking,
    say: "วางลงแล้วชั่งให้ดูเลย", show: "placing the product down and using it to weigh something", say2: "ดูตัวเลขชัด ๆ", show2: "pointing at the product's display" },
];

/** The neutral row: no guessed use, only the product shown where it is normally kept. */
export const NEUTRAL_USE: ProductUse = { re: /$^/, noun: "", problem: "ใครกำลังหาของแบบนี้อยู่ ฟังก่อนนะ", problemShow: thinking,
  say: "หยิบมาให้ดูกันชัด ๆ เลย", show: "holding the product where it is normally kept and turning it slowly to show every side",
  say2: "ดูอีกด้านกันนะ", show2: "setting the product down in its place and pointing to it" };

/** The row for a product (title and category), or the neutral row. */
/** Words that name what a product is NOT ("ปราศจากน้ำหอม": a fragrance-free face wash is no perfume). */
const NOT_IT = /ปราศจากน้ำหอม|ไม่มีน้ำหอม|ไม่ผสมน้ำหอม|ไร้น้ำหอม|fragrance[-\s]*free|no\s*fragrance|ไม่มีแอลกอฮอล์|alcohol[-\s]*free/gi;
export function productUse(title: string, category?: string | null, fullTitle?: string): ProductUse {
  const text = thaiText(`${title} ${category ?? ""}`).replace(NOT_IT, " ");
  // The short name first (no shop talk); a name too short to tell falls back to the whole title.
  // A machine or container named after a food ("เครื่องชงกาแฟ") never takes a food's use (poured, stirred, tasted).
  const whole = thaiText(fullTitle ?? title);
  const machine = isMachineOrVessel(whole) || PET_FOOD.test(whole) || HAIR_FOOD.test(whole);
  const eaten = (u: ProductUse) => !!u.pack && (u.room === "KITCHEN" || u.room === "DINING");
  return PRODUCT_USES.find(u => !(machine && eaten(u)) && u.re.test(text)) ?? (fullTitle && fullTitle !== title ? productUse(fullTitle, category) : NEUTRAL_USE);
}

/**
 * 28 Dec (coordinator: "เป็นแผ่นมาส์กหน้า" / "เป็นเสื้อ" are not strengths): when the listing gives no detail, the standout
 * scene says something true that follows from the kind of product or its title alone: its form, or the size the title gives.
 * Never an effect on the body, never a claim the title does not carry.
 */
const amountOf = (title: string, unit: RegExp) => {
  const m = new RegExp(`(?<![A-Za-z0-9-])(\\d+(?:[.,]\\d+)?)\\s*(?:${unit.source})(?![a-z])`, "i").exec(title);
  // "1.5/1.8 ลิตร" lists options: no one size is said.
  if (!m || /\/\s*$/.test(title.slice(0, m.index)) || /\d\s*\/\s*$/.test(title.slice(0, m.index))) return null;
  return Number(m[1].replace(",", ""));
};
export function formPoint(title: string): string | null {
  const t = title;
  const litres = amountOf(t, /ลิตร|l|liter|litre/), ml = amountOf(t, /มล\.?|มิลลิลิตร|ml/), grams = amountOf(t, /กรัม|g/), kg = amountOf(t, /กก\.?|กิโลกรัม|kg/), mah = amountOf(t, /mah/);
  if (/มาส์กหน้า|แผ่นมาส์ก|sheet\s*mask|hydrogel|ไฮโดรเจล|มาร์กหน้า/i.test(t)) return "เป็นแผ่นแยกซอง หยิบติดกระเป๋าไปได้สะดวก";
  if (/mask\s*stick|มาส์กสติ๊ก/i.test(t)) return "เป็นแบบแท่ง เปิดฝาแล้วทาได้เลย";
  if (/ลิป|lip/i.test(t)) return "แท่งเล็ก ใส่กระเป๋าพกไปได้";
  if (/น้ำหอม(?!รถ|ในรถ)|perfume|parfum/i.test(t) && ml !== null && ml <= 35) return `ขวดเล็ก ${ml} มล. ใส่กระเป๋าพกไปได้`;
  if (/โปโล|polo/i.test(t)) return "ทรงคอปก ใส่คู่กับกางเกงยีนส์หรือกางเกงขายาวก็ได้";
  if (/เดรส|dress/i.test(t)) return "ชุดเดียวจบ ใส่ไปเที่ยวหรือไปคาเฟ่ก็ได้";
  if (/ชุดเซ็ท|ชุดเซ็ต|set\s*\d*\s*ชิ้น|2\s*ชิ้น/i.test(t) && /เสื้อ|กางเกง/.test(t)) return "มาเป็นเซ็ต ใส่ทั้งชุดได้เลย ไม่ต้องหาชิ้นอื่นมาจับคู่";
  if (/เสื้อ|shirt/i.test(t)) return "ใส่คู่กับกางเกงยีนส์ตัวโปรดได้เลย";
  if (/กางเกง|pants|jeans/i.test(t)) return "ใส่คู่กับเสื้อยืดตัวโปรดได้เลย";
  if (/power\s*bank|พาวเวอร์แบงค์|แบตสำรอง/i.test(t) && mah) return `ความจุ ${mah} mAh พกติดกระเป๋าไว้ได้`;
  if (/หม้อทอด|air\s*fryer|หม้อ|เตาอบ|oven/i.test(t) && litres !== null && litres >= 4) return `ขนาด ${litres} ลิตร ทำเมนูกินกันทั้งครอบครัวได้`;
  if (/หม้อหุงข้าว|rice\s*cooker/i.test(t) && litres !== null && litres >= 1) return `ขนาด ${litres} ลิตร หุงกินกันได้หลายคน`;
  if (/หม้อหุงข้าว|rice\s*cooker/i.test(t) && /\d\s*\/\s*\d/.test(t)) return "มีให้เลือกหลายขนาด เลือกตามจำนวนคนในบ้านได้";
  if (/ขวดน้ำ|กระบอกน้ำ|แก้วเก็บ|tumbler|bottle/i.test(t) && ml !== null) return `ขนาด ${ml} มล. มีน้ำติดตัวไปได้ทั้งวัน`;
  if (/อาหารแมว|อาหารหมา|อาหารสุนัข|cat\s*food|dog\s*food/i.test(t) && kg !== null && kg >= 2) return `ถุงใหญ่ ${kg} กก. ไม่ต้องซื้อบ่อย`;
  if (/น้ำพริก|ซอส|sauce|เครื่องปรุง/i.test(t) && grams !== null && grams >= 200) return `ขนาด ${grams} กรัม กินได้หลายมื้อเลย`;
  if (/นาฬิกา|watch/i.test(t) && !/ปลุก|ตั้งโต๊ะ|หัวเตียง/.test(t)) return "ใส่ได้เข้ากับหลายชุด";
  if (/กระเป๋า(?!เดินทาง|สตางค์)|backpack|\bbag\b|tote/i.test(t)) return "พกไปไหนก็ได้ ใส่ของจำเป็นได้";
  return null;
}
