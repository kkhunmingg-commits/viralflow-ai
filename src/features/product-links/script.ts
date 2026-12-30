import { isMachineOrVessel, thaiText } from "@/features/creative/made-for";
import { categoryPlaybook, type AdFormat, type CategoryFamily } from "@/features/creative/category-insight";
import { shoppingMoment, trendFormatsFor, type TrendFormat } from "@/features/creative/trend-playbook";
import type { ShopeeMatch } from "./shopee-match";
import { claimIssues } from "@/features/creative/claims";
import { ACTIONS, SETS, type HandAction, type SetStyle } from "@/features/creative/flow-native";
import { checkProductTruth } from "@/features/compliance/compliance";
import { PLATFORM_LABEL, type ProductPlatform } from "./link";
import { formPoint, productUse } from "./reels-uses";
import { ROOMS, roomFor, roomPose, roomSpot, roomSpots, type Room, type RoomId } from "./scene-match";

/**
 * The script writer for clips made from a pasted Shopee / Lazada link. It is deliberately plain: it only repeats
 * what the product page says (the facts the owner kept), never adds results, rankings, prices or urgency, and sends
 * people to the link for price and details. A longer clip is several 8-second Flow takes cut together: every take
 * shares one set, light and pair of hands (continuity), while the framing, the hand action and the listing photo
 * used as reference change from take to take, so the product is seen from different sides.
 */
export const PRODUCT_SCRIPT_VERSION = "product-link-script-v5";
/**
 * 9 Dec (Lucky): Google Flow makes 8-second takes (1–5 takes: 8–40 s); Meta AI makes 10-second takes (1–6 takes: 10–60 s).
 * A clip's length is its takes × the take length of the maker it was planned for.
 */
export const SHOT_SECONDS = { GOOGLE: 8, META: 10 } as const;
export type ShotSeconds = typeof SHOT_SECONDS[keyof typeof SHOT_SECONDS];
export const MAX_SCENES: Record<ShotSeconds, number> = { 8: 5, 10: 6 };
export const GOOGLE_LENGTHS = [8, 16, 24, 32, 40] as const;
export const META_LENGTHS = [10, 20, 30, 40, 50, 60] as const;
export const CLIP_LENGTHS = [8, 10, 16, 20, 24, 30, 32, 40, 50, 60] as const;
export type ClipLength = typeof CLIP_LENGTHS[number];
/** The lengths a maker can make, longest last. */
export const lengthsFor = (shotSeconds: ShotSeconds): readonly ClipLength[] => shotSeconds === 10 ? META_LENGTHS : GOOGLE_LENGTHS;
/** How many takes a clip of this length has; a length that is not a whole number of takes falls back to 8-second takes. */
export function scenesFor(lengthSeconds: number, shotSeconds: ShotSeconds = 8) {
  const seconds = lengthSeconds % shotSeconds === 0 ? shotSeconds : 8;
  return Math.max(1, Math.min(MAX_SCENES[seconds as ShotSeconds] ?? 5, Math.round(lengthSeconds / seconds)));
}
/** The 60 s Meta AI clip is six Reels sections filmed in seven takes (trying the product takes two). */
export const isReelsClip = (lengthSeconds: number, shotSeconds: ShotSeconds) => shotSeconds === 10 && lengthSeconds === 60;
/** What the length menus say after "N วิ". */
export const scenesLabel = (lengthSeconds: number, shotSeconds: ShotSeconds) =>
  isReelsClip(lengthSeconds, shotSeconds) ? "6 ช่วง (7 ช็อต)" : `${scenesFor(lengthSeconds, shotSeconds)} ซีน`;
export type ShotRole = "HERO" | "HOOK" | "DETAIL" | "IN_USE" | "OVERVIEW" | "CLOSE" | "PRESENTER" | "LIFESTYLE" | "PRESENTER_CLOSE";

export interface ProductShot {
  position: number; role: ShotRole; roleTh: string; action: HandAction; camera: string;
  /** What the Thai voice says in this take; also burned in as the subtitle (Reels autoplay muted). */
  narration: string;
  /** Which of the chosen listing photos Flow gets as the reference image for this take. */
  imageIndex: number;
  prompt: string;
}
export interface DroppedFact { text: string; reason: string }
export interface ProductClipScript {
  version: string; lengthSeconds: ClipLength;
  /** Seconds per take: 8 (Google Flow) or 10 (Meta AI). Older scripts have none: 8. */
  shotSeconds?: ShotSeconds;
  /** 28 Dec: where every take but the last is cut (the 60 s clip: 9.5 s); unset: the usual cut. */
  cutAt?: number;
  family: CategoryFamily; setId: string; setTh: string;
  shortName: string; facts: string[]; dropped: DroppedFact[]; shots: ProductShot[];
  /** Caption for Facebook / Instagram / YouTube description (product link included). */
  caption: string; hashtags: string[];
  /** The first comment posted under the clip: the product link. */
  comment: string;
  youtubeTitle: string;
  compliance: { status: "PASS" | "REVIEW" | "REJECT"; issues: string[] };
  disclosure: string;
  /** The short-video format the clip is built around (trend playbook), its big on-screen opening line, and the shopping moment. */
  format?: AdFormat; formatTh?: string; hookText?: string; moment?: string | null;
  /** The presenter used (index into PRESENTERS), when the clip has one. */
  presenterIndex?: number | null;
  /** 24 Dec (Lucky): the words of a presenter the owner made on the AI-girl page, when the clip uses her (presenterIndex is then null). */
  presenterText?: string | null;
  /** 10 Dec: the same product found in Shopee Affiliate with a commission (TikTok Shop clips): its link goes on Facebook / Instagram / YouTube. */
  shopee?: ShopeeMatch;
  /** 17 Dec (Lucky): a furniture product and the size its listing gives (null: none found, the clip is not made). */
  furniture?: { size: string | null };
  /** 16 Dec (Lucky): an approved clip set to post later, by itself; on the computer (TikTok + ticked socials) or the phone. */
  schedule?: PostSchedule;
  /** 20 Dec (Lucky): made by the multi-account auto-post (features/affiliate/rotation.ts): posted with no review, in order. */
  rotation?: { plan: string; round: number; slot: number; handedAt?: string; error?: string };
  /** 20 Dec (Lucky: Vercel's free CPU): the owner's computer cuts the clip; Vercel only when the computer did not. */
  pc?: { readyAt: string; claimedAt?: string; failed?: string };
}
export interface PostSchedule { at: string; device: "PC" | "PHONE"; socials: string[]; phoneTargets: string[] }
export interface ScriptInput {
  platform: ProductPlatform; link: string; title: string; facts: string[]; imageCount: number; lengthSeconds: ClipLength;
  /** Seconds per take of the clip maker (8 = Google Flow, 10 = Meta AI); default 8. */
  shotSeconds?: ShotSeconds;
  /** Picks among equally good sets/hooks, so two clips of one product do not look the same. */
  variant?: number;
  /** For the seasonal / payday shopping moment (Bangkok date). */
  now?: Date;
  /** 10 Dec (Lucky): the account's own recurring presenter (index into PRESENTERS); unset = a different person per product. */
  presenterIndex?: number | null;
  /** 24 Dec (Lucky): the account's own made presenter (her fixed words); wins over presenterIndex. */
  presenterText?: string | null;
  /** Picks the scene (a desk/workspace or a room that suits the product); random per clip, so clips of one product differ. */
  sceneSeed?: number;
  /** The marketplace's own category when known (TikTok Shop: "เฟอร์นิเจอร์"). */
  category?: string | null;
  /** 28 Dec (Lucky): the product's real price now (TikTok Shop showcase), said in the 60-second clip's promotion scene. */
  offer?: Offer | null;
}
export interface Offer { price?: number | null; originalPrice?: number | null }

const ROLE_TH: Record<ShotRole, string> = { HERO: "โชว์สินค้า", HOOK: "เปิดเรื่อง", DETAIL: "ซูมรายละเอียด", IN_USE: "มุมใช้งาน", OVERVIEW: "มุมกว้างอีกด้าน", CLOSE: "ปิดท้าย + ลิงก์",
  PRESENTER: "คนจริงพูดเปิด", LIFESTYLE: "ใช้จริงในชีวิตประจำวัน", PRESENTER_CLOSE: "คนจริงปิดท้าย + ลิงก์" };
/**
 * One 8-second Flow take per role; each added take shows the product from a new side.
 * 17 Nov (Lucky, after a competitor's clips): a real-looking presenter opens and closes, and the takes in between
 * change shot size every cut (selfie medium close-up -> hands macro -> person using it on the sofa/bed -> wide), so the
 * cut feels like an edited advert instead of one table seen five times. Supplements stay hands only (a person
 * holding a supplement and talking reads as a testimonial).
 */
/** Keyed by the number of takes (1–6). 9 Dec (Lucky): every take has its own topic (hook, detail, daily use, use, other side, close). */
export const ROLES: Record<number, ShotRole[]> = {
  1: ["PRESENTER"], 2: ["PRESENTER", "DETAIL"], 3: ["PRESENTER", "DETAIL", "LIFESTYLE"], 4: ["PRESENTER", "DETAIL", "LIFESTYLE", "PRESENTER_CLOSE"],
  5: ["PRESENTER", "DETAIL", "LIFESTYLE", "IN_USE", "PRESENTER_CLOSE"],
  6: ["PRESENTER", "DETAIL", "LIFESTYLE", "IN_USE", "OVERVIEW", "PRESENTER_CLOSE"],
};
/** The hands-only plan (supplements, or a variant without a person). */
export const HANDS_ROLES: Record<number, ShotRole[]> = {
  1: ["HERO"], 2: ["HOOK", "CLOSE"], 3: ["HOOK", "DETAIL", "CLOSE"], 4: ["HOOK", "DETAIL", "IN_USE", "CLOSE"], 5: ["HOOK", "DETAIL", "IN_USE", "OVERVIEW", "CLOSE"],
  6: ["HOOK", "HERO", "DETAIL", "IN_USE", "OVERVIEW", "CLOSE"],
};
const PERSON_ROLES: ShotRole[] = ["PRESENTER", "LIFESTYLE", "PRESENTER_CLOSE"];

/**
 * 28 Dec (Lucky: "ปรับสคริป 60 วิให้เป็นเทรนแบบที่ reel ชอบ แบ่งเป็น 6 ช่วง ต้องมี แนะนำสินค้า ทดลองสินค้า บอกโปร ปิดการขาย
 * ... หรือจะเพิ่มจุดไหนเป็น 20 วิ ก็ได้"): the 60-second clip is six clear sections, each with one job, in the order Reels
 * sales clips use: a hook, the product introduced, the product tried, its standout point, the promotion, the close.
 * The trying section is two takes (about 17 s): its first take starts the use, the second finishes it.
 * The 49 s sample (clip d35b0f08): each take loses 0.75 s at the start and was cut at 9 s, while speech ran to 9.6 s.
 * The 60 s takes are now cut at 9.5 s (REELS_CUT_AT), and their speech runs from about 1 s to 8.6 s, inside the cut:
 * 6 × (9.5 − 0.75 − 0.25 dissolve) + (10 − 0.75) ≈ 60 s.
 */
export type ReelsBeat = "PROBLEM" | "INTRO" | "TRY" | "TRY_MORE" | "HIGHLIGHT" | "PROMO" | "CLOSE";
export const REELS_BEATS: ReelsBeat[] = ["PROBLEM", "INTRO", "TRY", "TRY_MORE", "HIGHLIGHT", "PROMO", "CLOSE"];
export const REELS_BEAT_TH: Record<ReelsBeat, string> = { PROBLEM: "1. ปัญหาที่เจอ (เปิดเรื่อง)", INTRO: "2. แนะนำสินค้า", TRY: "3. ทดลองใช้สินค้า (1/2)",
  TRY_MORE: "3. ทดลองใช้สินค้า (2/2)", HIGHLIGHT: "4. จุดเด่นที่เห็นชัด", PROMO: "5. บอกโปร / ราคา", CLOSE: "6. ปิดการขาย" };
/** The camera set-up of each take: the presenter opens, a hands shot introduces, the presenter uses it (two takes), a macro shows the detail, the presenter tells the price and closes. */
export const REELS_ROLES: ShotRole[] = ["PRESENTER", "HERO", "LIFESTYLE", "LIFESTYLE", "DETAIL", "PRESENTER", "PRESENTER_CLOSE"];
export const REELS_HANDS_ROLES: ShotRole[] = ["HOOK", "HERO", "IN_USE", "IN_USE", "DETAIL", "OVERVIEW", "CLOSE"];
/** Where every 60 s take but the last is cut (seconds of its 10), and the spoken time that fits from about 1 s to 8.6 s. */
export const REELS_CUT_AT = 9.5;
export const REELS_SPEECH = { min: 7.0, max: 7.5 };
/** Which listing facts each section says (index into the kept facts), so no later section's fact is spent early. */
const BEAT_FACTS: Partial<Record<ReelsBeat, number[]>> = { INTRO: [0], TRY: [1], HIGHLIGHT: [2, 3], TRY_MORE: [4] };
const fmtBaht = (n: number) => String(Math.round(n));
/**
 * The promotion scene says only the product's real price data: a real discount (original above the current price, 5 % to
 * 70 %: bigger "discounts" are fake listings) or the current price. With no price data it sends people to the basket
 * for the price. Never an invented discount, ranking, gift or deadline; the price may change, so it says so.
 */
export function offerLine(offer: Offer | null | undefined) {
  const price = offer?.price && offer.price > 0 ? offer.price : null, before = offer?.originalPrice ?? null;
  const off = price && before && before > price ? Math.round((1 - price / before) * 100) : 0;
  // 28 Dec (coordinator): the list price is the shop's own; nobody knows it was ever sold at it, so never "ลดจาก" / "เคยขาย".
  // The price is rounded up, so the clip never says less than the real price.
  if (price && off >= 5 && off <= 70) return `ราคาหน้าร้าน ${fmtBaht(before!)} บาท ตอนนี้เหลือ ${fmtBaht(Math.ceil(price))} บาท`;
  if (price) return `ราคาตอนนี้อยู่ที่ ${fmtBaht(Math.ceil(price))} บาท`;
  return "";
}
const PROMO_NOTE = "ราคาเปลี่ยนได้นะ เช็กอีกทีก่อนกด";
const PROMO_NONE = "ส่วนราคากับโปรล่าสุด กดเข้าไปดูได้เลยนะ";
/** From the problem to the product, in the opening's own words. */
const PROBLEM_TURNS = ["มาดูตัวนี้กัน", "เลยอยากให้ดูตัวนี้", "ตัวนี้เลย"];
/** The opening line: the problem, a turn and the name, with a shorter turn (or none) when a long problem would talk past the take. */
export function problemOpening(problem: string, name: string, seed: number) {
  const first = pick(PROBLEM_TURNS, seed);
  const turns = [first, ...[...PROBLEM_TURNS].sort((a, b) => a.length - b.length).filter(t => t !== first), ""];
  for (const t of turns) {
    // "ใครเป็นแบบนี้บ้าง" follows the problem, never the name.
    for (const ask of ["ใครเป็นแบบนี้บ้าง", ""]) {
      const line = [problem, ask, t, name].filter(Boolean).join(" ");
      if (speechSeconds(line) <= REELS_SPEECH.max && chars(line) <= 90) return line;
    }
  }
  return `${problem} ${name}`;
}
const TRY_LEADS = ["มาลองใช้ให้ดูกันเลย", "ลองหยิบมาใช้ให้ดูนะ", "มาดูตอนใช้กันนะ"];
const INTRO_LEADS = ["มาแนะนำให้รู้จัก", "ตัวนี้เลยนะ", "ขอแนะนำ"];
const HIGHLIGHT_LEADS = ["ที่ชอบสุดคือ", "จุดเด่นเลยคือ", "ที่แอบชอบคือ"];
/**
 * Easy lines that suit each section, used before the general ones, so every section stays on its own job: no claims,
 * no urgency, nothing about looks ("น่ารัก") that does not fit every product, and only one "ดู…" line per section.
 * 28 Dec (coordinator): the presenter is AI, so the trying takes say how it is used, never long use or personal results.
 */
export const BEAT_FILLERS: Record<ReelsBeat, string[]> = {
  // 28 Dec (dry run: three stacked fillers in a take): one short line at most; the rest of the take is the action, no talk.
  PROBLEM: ["ดูให้จบก่อนนะ"],
  INTRO: ["ขอโชว์ให้ดูใกล้ ๆ นะ"],
  TRY: ["ดูตามกันได้เลยนะ"],
  TRY_MORE: ["ดูต่ออีกนิดนะ จะได้เห็นชัด ๆ"],
  HIGHLIGHT: ["ซูมให้เห็นชัด ๆ เลยนะ"],
  PROMO: ["ใครรอจังหวะอยู่ ลองดูราคานี้ก่อน"],
  CLOSE: ["ใครชอบแนวนี้ เก็บไว้ก่อนเลย"],
};
/**
 * 28 Dec (dry run: "…จิบได้เลย รุ่น CM1480B W สีดำ ขาว Automatic Coffee Machine"): what is left of a title (a model
 * code, the colour and size options, English words) is no sentence; the 60 s scenes never say it.
 */
export const speakableFact = (fact: string) => /[\u0E00-\u0E7F]{2,}/.test(fact) && !/รุ่น|ไซส์|หลายสี|สี(?:ดำ|ขาว|ชมพู|เบจ|น้ำ|แดง|เขียว|เทา|ครีม|ม่วง|ส้ม|เหลือง|ทอง|เงิน|ฟ้า)/.test(fact)
  && !/[A-Z]{2,}-?\d{2,}/.test(fact) && (fact.match(/(?<![A-Za-z0-9])[A-Za-z]{3,}(?![A-Za-z0-9])/g) ?? []).filter(w => !/^(?:mah|usb|led|watt|inch)$/i.test(w)).length < 2;
/** A name cut off inside a word ("กระเป๋าจัดระเบียบเครื่องส") loses that word; a brand left alone takes the product's noun. */
export function wholeName(said: string, title: string) {
  const whole = new Set(naturalAmounts(cleanTitle(title)).replace(/[^\p{L}\p{M}\p{N}\s.+-]/gu, " ").split(/\s+/));
  const words = said.split(" "), last = words[words.length - 1];
  if (whole.has(last) || ![...whole].some(w => w.startsWith(last))) return said;
  const kept = words.slice(0, -1), noun = productNoun(title);
  if (kept.length < 2 && noun && !kept.includes(noun)) kept.push(noun);
  return kept.join(" ") || said;
}
/** The general lines a 60 s section may add after its own: opinions only, true of any product, none about looks or use. */
export const REELS_FILLERS = ["ตัวนี้น่าสนใจมากอะ", "ใครชอบแนวนี้ต้องดูเลยนะ", "บอกต่อแบบเพื่อนบอกเพื่อนเลย", "ใครยังไม่รู้จัก ลองดูไว้นะ", "คือดีจนต้องมาเล่า", "เห็นแล้วต้องมาบอกต่อเลย"];
/** The room a known use belongs in (a drink is made in the kitchen), and whether the product is a pack held in one hand (reels-uses.ts). */
export const useRoom = (title: string, full?: string) => productUse(title, null, full).room ?? null;
export const handheldPack = (title: string) => !!productUse(title).pack;
/** The trying takes' spoken use (Thai): first and second step. */
export const tryUse = (title: string) => productUse(title).say;
export const tryUseMore = (title: string) => productUse(title).say2;
/** What the presenter is filmed doing in each trying take (English, for Meta AI). */
export const tryUseShown = (title: string, second = false) => second ? productUse(title).show2 : productUse(title).show;
/**
 * 28 Dec (coordinator: scene 4 named nothing): when the listing gives no third feature, the standout scene says
 * something true from the title: what the product is and its pack size ("เป็นผงโกโก้ ขนาด 250 กรัม"), then the kind's point.
 */
export function titlePoint(title: string) {
  const form = formPoint(title);
  if (form) return form;
  const use = productUse(title);
  const noun = use.noun || productNoun(title);
  const found = /(?<![A-Za-z0-9.-])(\d+(?:\.\d+)?)\s*(กรัม|กิโลกรัม|มล\.?|มิลลิลิตร|ลิตร|ml|g|kg|l)(?![a-z])/i.exec(title);
  // "1.5/1.8 ลิตร" lists options: no one size is said.
  const amount = found && !/\/\s*$/.test(title.slice(0, found.index)) ? found : null;
  const unit = amount ? ({ g: "กรัม", kg: "กิโลกรัม", ml: "มล.", l: "ลิตร" } as Record<string, string>)[amount[2].toLowerCase()] ?? amount[2] : "";
  return [noun ? `เป็น${noun}` : "", amount ? `ขนาด ${amount[1]} ${unit}` : "", use.point ?? ""].filter(Boolean).join(" ");
}
/** Result words from a listing that skin care, supplements and health goods never say (whitening, fewer wrinkles, treats...). */
export const RESULT_CLAIM = /ไวท์เทนนิ่ง|whiten|bright|ขาวใส|หน้าใส|ผิวใส|ใสขึ้น|กระจ่าง|ออร่า|aura|ริ้วรอย|wrinkle|สดใส|รักษา|สิว|acne|ฝ้า|จุดด่างดำ|ชุ่มชื้น|moistur|อ่อนเยาว์|ต่อต้าน|anti|ยกกระชับ|กระชับ|lifting|เนียน|ฟื้นฟู|repair|healing|ผิวดี|glow|ลดเลือน|ผลัดเซลล์|ภูมิคุ้มกัน|ลดน้ำหนัก|ผอม|detox|ดีท็อกซ์/i;
/** General fillers that say the presenter has used it for a while or got results: never said in the 60-second scenes (AI presenter). */
export const PERSONAL_USE = /ใช้ทุกวัน|ใช้ไป|ใช้บ่อย|ชีวิตง่ายขึ้น|ติดใจ|ชอบจริง|ไม่คิดว่าจะชอบ/;
/** The 60-second clip's opening: the trend's casual hook unless it claims personal use ("ติดใจ"), then the next casual one. */
export function reelsHook(spoken: string, name: string, seed: number) {
  if (spoken && !PERSONAL_USE.test(spoken)) return spoken;
  const ok = CASUAL_HOOKS.filter(h => !PERSONAL_USE.test(h));
  return pick(ok, seed).replace("{n}", name);
}
/** The first words of each take of the 60-second clip; fillLine then fits each to its speaking time. */
export function reelsLine(beat: ReelsBeat, name: string, facts: string[], seed: number, hook: string, offer: string, use = "", point = "", use2 = "") {
  const f = (i: number) => facts[i];
  switch (beat) {
    // 28 Dec (Lucky's example ad): the opening is the everyday problem, then the product's name.
    case "PROBLEM": return fitParts([hook], 90);
    case "INTRO": return fitParts([pick(INTRO_LEADS, seed), name, f(0)], 70);
    // A concrete use: what this kind of product is for, then the listing's next fact.
    case "TRY": return fitParts([pick(TRY_LEADS, seed >> 1), use, f(1)], 70);
    case "TRY_MORE": return fitParts([use2 || "มาดูอีกมุมตอนใช้กันนะ", f(4)], 70);
    case "HIGHLIGHT": return f(2) ? fitParts([pick(HIGHLIGHT_LEADS, seed >> 2), f(2), f(3)], 70) : point ? fitParts([pick(HIGHLIGHT_LEADS, seed >> 2), point], 80) : "ซูมให้ดูใกล้ ๆ ทีละจุดเลยนะ";
    case "PROMO": return offer ? `${offer} ${PROMO_NOTE}` : PROMO_NONE;
    case "CLOSE": return CTA_LONG;
  }
}

export { PRESENTERS, PRESENTER_LABELS, presenterIndexOk } from "./presenters";
import { PRESENTERS, presenterIndexOk } from "./presenters";

/**
 * 10 Dec (Lucky: "ฉากหลังสุ่มเป็นโต๊ะทำงาน หรือฉากที่เข้ากับสินค้า"): real places only, never a studio paper or podium
 * backdrop (the pink podium set looked fake). Every clip gets a work desk or a room that suits the product, picked at
 * random per clip; every take of one clip keeps that same place.
 */
const WORKSPACES: SetStyle[] = [
  { id: "home-office", nameTh: "โต๊ะทำงานที่บ้าน", set: "a tidy home-office desk by a window, a laptop and a small desk lamp softly out of focus behind", props: "a ceramic mug, a small potted plant, a closed notebook",
    lighting: "soft natural window daylight from the side with a warm fill", palette: "warm wood, white and soft green", hands: "natural hands with short clean nails", mood: "real, calm, everyday" },
  { id: "creator-desk", nameTh: "โต๊ะครีเอเตอร์", set: "a content creator's desk in a cosy bedroom studio, shelves with books and plants out of focus behind", props: "a desk mat, a small speaker, a warm table lamp",
    lighting: "soft key light from the front with a warm practical lamp glow in the background", palette: "warm beige, wood and muted teal", hands: "natural hands with short clean nails", mood: "friendly, personal, like a TikTok review" },
  { id: "office-desk", nameTh: "โต๊ะออฟฟิศ", set: "a bright modern office desk with a monitor and colleagues' desks far out of focus behind", props: "a keyboard edge, a water bottle, a few sticky notes",
    lighting: "bright even office daylight from large windows", palette: "white, light grey and wood with a touch of green", hands: "natural hands with short clean nails", mood: "clean, practical, everyday" },
  { id: "condo-living", nameTh: "ห้องนั่งเล่นคอนโด", set: "a bright modern condo living room, a sofa and a big window with city view softly out of focus behind", props: "a coffee table with a small plant and a magazine",
    lighting: "soft afternoon daylight from the window", palette: "warm white, light wood and soft grey", hands: "natural hands with short clean nails", mood: "relaxed, homey" },
];
const STUDIO_SETS = new Set(["studio-paper", "pastel-podium", "color-backdrop"]);
/**
 * 21 Dec (Lucky): a work desk only suits products used at a desk; home, beauty, food, baby and pet products that no
 * place rule (scene-match.ts) knows stay in their own family's sets instead of landing in an office.
 */
const DESK_FAMILIES: CategoryFamily[] = ["GADGET", "WATCH_ACCESSORY", "GENERAL"];
export function sceneFor(family: CategoryFamily, seed: number, room?: Room | null) {
  if (room) return roomSpot(room, seed);
  const own = (SETS[family] ?? SETS.GENERAL).filter(s => !STUDIO_SETS.has(s.id));
  return pick(DESK_FAMILIES.includes(family) || !own.length ? [...own, ...WORKSPACES] : own, seed);
}

/**
 * 10 Dec (Lucky: "ทุกซีนไม่จำเป็นต้องฉากเดียวกัน ตัดไปฉากทดลองสินค้า หรือพรีเซนต์คนละจุดได้ แต่ไม่หลุดห่างกันไปไกล"): the
 * takes of one clip may move to other spots, but only within the same place (the same home, office or street), so the
 * clip still reads as one shoot. Shot 1 is the main spot; the other takes move round the spots of that place.
 */
type Zone = "HOME" | "OFFICE" | "OUT";
const ZONE: Record<string, Zone> = { "office-desk": "OFFICE", "dark-desk-neon": "OFFICE", "cafe-work": "OUT", "concrete-street": "OUT", "street-concrete": "OUT", "picnic-blanket": "OUT" };
const zoneOf = (id: string): Zone => ZONE[id] ?? "HOME";
const EXTRA_SPOTS: SetStyle[] = [
  { id: "office-lounge", nameTh: "มุมพักออฟฟิศ", set: "a bright office lounge corner with a low sofa and a big window, desks far out of focus behind", props: "a small side table with a plant and a coffee cup",
    lighting: "bright even office daylight from large windows", palette: "white, light grey and wood with a touch of green", hands: "natural hands with short clean nails", mood: "clean, practical, everyday" },
  { id: "office-pantry", nameTh: "แพนทรีออฟฟิศ", set: "a clean office pantry counter with a coffee machine softly out of focus", props: "a glass of water, a paper cup",
    lighting: "bright even office daylight", palette: "white, light wood and soft grey", hands: "natural hands with short clean nails", mood: "casual, everyday" },
  { id: "cafe-window", nameTh: "ที่นั่งริมกระจกคาเฟ่", set: "a window seat in a bright city cafe, street softly out of focus outside", props: "an iced drink and a small plate",
    lighting: "bright soft daylight through the glass", palette: "warm wood, cream and green", hands: "natural hands with short clean nails", mood: "relaxed, everyday" },
];
const ALL_SPOTS = [...Object.values(SETS).flat(), ...WORKSPACES, ...EXTRA_SPOTS].filter((s): s is SetStyle => !!s && !STUDIO_SETS.has(s.id));
/** The spot of each take: the main spot first, then other spots of the same place, those that suit the product first. */
export function spotsFor(main: SetStyle, family: CategoryFamily, total: number, seed: number, room?: Room | null) {
  if (room) return roomSpots(room, main, total, seed);
  const zone = zoneOf(main.id), own = new Set((SETS[family] ?? SETS.GENERAL).map(s => s.id));
  const same = ALL_SPOTS.filter((s, i, all) => s.id !== main.id && zoneOf(s.id) === zone && all.findIndex(x => x.id === s.id) === i);
  const fit = [...same.filter(s => own.has(s.id)), ...same.filter(s => !own.has(s.id))];
  const start = fit.length ? seed % Math.max(1, fit.length) : 0;
  const others = [...fit.slice(start), ...fit.slice(0, start)];
  return Array.from({ length: total }, (_, i) => i === 0 || !others.length ? main : others[(i - 1) % others.length]);
}
/** Where and how the person uses the product: real home life, a different pose each clip (sofa, bed, window seat, desk). */
const LIFESTYLE_POSES = [
  "sitting cross-legged on a soft beige sofa with a cushion on the lap, using the product naturally and glancing at it with a small satisfied smile",
  "lying on the stomach across a made bed with white linen, propped up on the elbows, holding and using the product, feet relaxed in the air",
  "sitting on a cushioned window seat with knees drawn up, daylight on the face, turning the product in the hands and using it",
  "leaning back against the headboard of a bed with a pillow behind the back, legs under a light blanket, using the product calmly",
  "sitting at a small desk by the window, turning sideways on the chair toward the camera, using the product as part of the routine",
  "standing in the kitchen leaning a hip against the counter, using the product in an easy, unposed way",
];

/** 21 Dec (Lucky): the lifestyle take happens in the clip's own place, never a bed or sofa when the clip is at the office or out. */
const OFFICE_POSES = [
  "sitting at the office desk, turning sideways on the chair toward the camera, using the product as part of the work day",
  "standing by the office desk with a coffee cup, using the product naturally between tasks",
];
const OUT_POSES = [
  "sitting at the table by the window, using the product with a relaxed smile",
  "standing in the same spot outdoors, turning toward the camera and using the product naturally",
];

/** Per-role framing and how each take starts and ends, so the cut from one take to the next reads as one movement. */
const ROLE_SHOT: Record<ShotRole, { action: HandAction; camera: string; framing: string; start: string; end: string; timing: string }> = {
  HERO: { action: "LIFT_AND_PRESENT", camera: "slow, smooth push-in with very slight natural handheld drift",
    framing: "medium close-up, the product is the hero in the middle third of the frame",
    start: "the product rests on the set and a hand is already reaching for it", end: "the product is held steady facing the camera, fully visible and sharp",
    timing: "the hand is moving within the first half second; the product is lifted and facing the camera by second 3; hold it steady and sharp from second 3 to second 8" },
  HOOK: { action: "LIFT_AND_PRESENT", camera: "slow, smooth push-in with very slight natural handheld drift",
    framing: "medium close-up opening shot, product in the middle third of the frame",
    start: "the product rests on the set and a hand is already reaching for it", end: "the product is held facing the camera, close to the lens",
    timing: "the hand is moving within the first half second; the product is lifted toward the camera by second 3 and held steady to the end" },
  DETAIL: { action: "POINT_TO_DETAIL", camera: "locked-off macro shot with a gentle rack focus onto the detail",
    framing: "macro close-up on the product's most distinctive detail exactly as it appears in the reference image",
    start: "the product is already held in the hand close to the camera (continuing from the previous shot)", end: "the hand keeps the product still with the detail in sharp focus",
    timing: "hands already moving in the first frame; the finger reaches the detail by second 2 and traces slowly across it without pressing; the camera keeps a slow drift so the frame is never frozen" },
  IN_USE: { action: "TURN_TO_LIGHT", camera: "slow lateral slide at table height from a three-quarter angle",
    framing: "three-quarter angle from a lower camera height, showing the product's shape and size against the hands",
    start: "the product is held in both hands in the same set", end: "the product faces the camera again, steady",
    timing: "the turn is already starting in the first frame; a slow quarter turn until second 5, then a gentle settle facing the camera while the camera keeps sliding" },
  OVERVIEW: { action: "LIFT_AND_PRESENT", camera: "slow arc around the product from a high three-quarter angle",
    framing: "wider shot from a higher angle showing the whole product and its other side on the same set",
    start: "the product is held a little above the set, turned to show the side not seen yet", end: "the product is held steady, whole shape visible",
    timing: "the camera arc and a slight lift happen between second 1 and second 5; hold steady to the end" },
  PRESENTER: { action: "LIFT_AND_PRESENT", camera: "handheld phone-selfie feel at eye level, a slow gentle push-in, tiny natural sway, never shaky",
    framing: "vertical medium close-up of the presenter from the chest up, face in the upper third, the product held up beside the cheek in the lower third, both sharp",
    start: "the presenter is already mid-gesture, bringing the product up beside the face while starting to talk", end: "the presenter holds the product toward the lens and smiles, still moving slightly",
    timing: "talking and moving from the very first frame; the product is beside the face by second 1; small natural head and hand movements the whole time, never a frozen pose; the line is finished by second 6" },
  LIFESTYLE: { action: "TURN_TO_LIGHT", camera: "slow lateral dolly at seated eye level, like a lifestyle advert, softly following the person",
    framing: "medium-wide shot showing the whole upper body and the room around the person, the product clearly visible in the hands",
    start: "the person is already in the pose and moving, product in hand", end: "the person looks up from the product toward the camera with a relaxed smile",
    timing: "continuous gentle movement from the first frame to the last; no frozen moment" },
  PRESENTER_CLOSE: { action: "LIFT_AND_PRESENT", camera: "slow pull-back from a close-up to a medium shot, smooth and steady",
    framing: "medium shot of the presenter holding the product at chest height facing the camera, a little empty space at the bottom of the frame for the end caption",
    start: "the presenter is close to the lens holding the product", end: "the presenter gives a small nod and smile with the product still facing the camera; the last second is calm",
    timing: "talking from the first frame, line finished by second 6, then a calm smile to the end" },
  CLOSE: { action: "PLACE_ON_SURFACE", camera: "slow pull-back that settles into a locked-off hero frame",
    framing: "clean hero shot, the product a little above the centre of the set with empty space below it for the end caption",
    start: "the hand is holding the product just above the set", end: "the product sits centred on the set, hands gone, frame perfectly still",
    timing: "the product is placed down by second 3 and the hand leaves by second 4; the last 3 seconds are perfectly still" },
};

const NEGATIVE = [
  "any change to the product's shape, colours, logo, model name or printed text versus the reference image",
  "changing, animating or flickering digits or screen content", "extra buttons, extra text, extra logos or a different product",
  "gloves or covered hands", "testimonials, captions, subtitles, watermarks, price tags or any on-screen text",
  "the product performing a function, result or before/after effect not shown in the reference", "cuts or scene changes inside the take",
  "objects morphing, duplicating, or appearing and vanishing on their own",
  // 10 Nov: a take began on the shop's banner (text, swatches, white card) and faded into the set.
  "starting from, or fading in from, the reference photo, a banner, a collage, a white product card or any printed text",
  // 26 Dec: bedding came out as a box with the shop's banner printed on it.
  "a box, package or printed card showing the product's photo, or a second colour of the product",
  // 10 Nov (KAGE cushion "พร้อมสปาตูล่า"): Flow turned the bundled spatula into a spoon waved through every take.
  "nail polish, painted or long nails, rings, tattoos, or hands that look different from the other takes",
  "spoons, spatulas, cutlery, brushes, applicators, cables or any other accessory or tool next to the product",
];
/** A bundled extra ("ตลับจริงพร้อมสปาตูล่า", "แถมฟรี…"): never the subject of a take or a spoken line. */
const ACCESSORY = /(^|\s)(มา)?(พร้อม|แถม|ฟรี|free\b|with\b)|สปาตูล่า|spatula|ช้อน|spoon|พัฟ|puff|แปรง|brush|applicator/i;
/** The product itself, without the shop's second half of the title or the bundled extras. */
/** 27 Dec (a suitcase's script called it "อันดับ 1"): sales words a listing puts before the product's name. */
const SALES_LEAD = /^(?:[\s\-–:!,.]*(?:ขายดี(?:ที่สุด)?|อันดับ\s*(?:1|หนึ่ง)|no\.?\s*1|#1|best\s*seller|top\s*\d*|hot(?:\s*sale)?|new(?:\s*arrival)?|ของแท้(?:\s*100\s*%?)?|แท้\s*100\s*%?|พร้อมส่ง(?:ในไทย|จากไทย|ทันที)?|มีของพร้อมส่ง|ของอยู่ไทย|สต็อกไทย|ส่งจากไทย|ในไทย|ส่งฟรี|ส่งไว|ส่งด่วน|ส่งเร็ว|ลดราคา|ราคาถูก|ราคาส่ง|โปร(?:โมชั่น|\s*พิเศษ)?|flash\s*sale|sale|มาใหม่|(?:รุ่น)?ใหม่ล่าสุด|ล่าสุด|รุ่นใหม่|ยอดฮิต|ฮิต|สินค้าขายดี|แนะนำ|\d+\s*%))+[\s\-–:!,.]*/i;
const stripSalesLead = (text: string) => text.replace(SALES_LEAD, " ").trim();
/** A part of the title that holds nothing but sales words. */
export const salesOnly = (text: string) => !stripSalesLead(cleanTitle(text)).replace(/[^\p{L}\p{N}]+/gu, "");

export function mainProductTitle(title: string) {
  const parts = title.split(/[|｜]/);
  const first = stripSalesLead(parts.find(part => !salesOnly(part)) ?? title);
  const words = stripSalesLead(cleanTitle(first)).split(" "), cut = words.findIndex(w => ACCESSORY.test(` ${w}`));
  return (cut > 1 ? words.slice(0, cut) : words).join(" ").trim() || cleanTitle(title);
}

/** Words a seller page uses that this clip must never repeat (unverifiable, exaggerated, or sales pressure). */
const EXAGGERATION = /ที่สุด|อันดับ\s*1|no\.?\s*1|ขายดี|ยอดขาย|แท้\s*100|ของแท้|เหนือกว่า|ปัง|เวอร์|มหัศจรรย์|ทันใจ|ทันที|ถาวร|การันตี|guarantee|best|#1|100\s*%|ไม่ผิดหวัง|ทุกคนต้องมี|จำนวนจำกัด|ด่วน|หมดแล้วหมดเลย/i;
/** A name the presenter would say that is a sales claim, not the product. */
export const salesClaimName = (name: string) => EXAGGERATION.test(name);
const PRICE = /฿|บาท|ราคา|ลด\s*\d|ส่วนลด|โปร|sale|flash|ฟรี|แถม|cod|ปลายทาง/i;
const EFFECT = /ขาว|ใส|ลดสิว|สิว|ฝ้า|กระ|ริ้วรอย|ตีนกา|กระชับ|หน้าเด็ก|ผอม|ลดน้ำหนัก|เผาผลาญ|ลดไขมัน|ลดพุง|บำรุง|รักษา|บรรเทา|แก้ปวด|ภูมิคุ้มกัน|ป้องกัน|ฆ่าเชื้อ\s*99|เชื้อโรค|ฟื้นฟู|ชะลอวัย|ผมร่วง|ผมดก|อาการ|โรค/i;
const EFFECT_FAMILIES: CategoryFamily[] = ["BEAUTY", "HEALTH_SUPPLEMENT", "FOOD_SNACK", "BABY_TOY", "PET"];

const chars = (text: string) => [...text.normalize("NFC")].length;
/** Cuts at the last space before `max` characters, or hard at `max` when the text has no spaces (Thai). */
export function shorten(text: string, max: number) {
  const value = text.replace(/\s+/g, " ").trim();
  if (chars(value) <= max) return value;
  const head = [...value].slice(0, max).join("");
  const space = head.lastIndexOf(" ");
  return (space > max * 0.5 ? head.slice(0, space) : head).replace(/[\s,;:–-]+$/, "");
}

const BRACKET_PROMO = /^(hot|live|new|sale|flash|official|promo|promotion|hit|best|top|ready|free|mall|bcd|cod|pre-?order|stock|in stock|lazmall|shopee|tiktok|ของแท้)$/i;
/** A bracket that holds only a brand ("LYO", "ONKE", "Tpartner"): Latin letters, one or two words, not a promo word. */
export function bracketBrand(inner: string) {
  const t = inner.replace(/[✨!！]+/g, "").trim();
  return /^[A-Za-z][A-Za-z&'.-]{1,19}(?: [A-Za-z][A-Za-z&'.-]{1,19})?$/.test(t) && !BRACKET_PROMO.test(t);
}

/** A speakable product name from a keyword-stuffed marketplace title: no brackets, emoji, shipping words or SKU noise. */
export function cleanTitle(title: string) {
  return title.normalize("NFC")
    .replace(/\bcode\s*\d+\b|มอก\.?\s*[\d-]*|รับประกัน\s*\d*\s*(?:ปี|เดือน)?/gi, " ") // 27 Dec: "CODE 1" left a stray "E" once "cod" was cut
    // 28 Dec (LYO's caption opened with "ml." and tagged #ml, its name being "[LYO] …"): a brand in brackets stays, a
    // promo tag ("[HOT]", "[Live]", "[พร้อมส่ง]", "[BCD!]", "[แบตอึด 365 วัน]") goes.
    .replace(/[【\[(（{《]([^】\])）}》]*)[】\])）}》]/g, (_, inner: string) => bracketBrand(inner) ? ` ${inner.trim()} ` : " ")
    .replace(/\p{Extended_Pictographic}|[\u{FE0F}\u{200D}]/gu, " ")
    .replace(/พร้อมส่ง|ส่งไว|ส่งฟรี|ของแท้|แท้\s*100%?|ราคาถูก|ถูกที่สุด|ขายดี|มีประกัน|ประกันศูนย์|ใหม่ล่าสุด|hot\s*sale|best\s*seller|flash\s*sale|cod/gi, " ")
    .replace(/[|｜/\\]+/g, " ").replace(/\s+/g, " ").trim() || title.trim();
}
export function shortProductName(title: string) {
  const parts = title.split(/[|｜]/);
  const text = stripSalesLead(cleanTitle(stripSalesLead(parts.find(part => !salesOnly(part)) ?? title))).replace(/^รุ่น\s+/, "") || cleanTitle(title);
  const short = shorten(text, 34);
  // 27 Dec (Cupicute JMF-ET 9932 was said without its model): a cut that drops the model keeps the brand and model instead.
  const words = text.split(" "), code = words.findIndex(w => /\d/.test(w) && /[A-Za-z]/.test(w) && w.length <= 10 || /^\d{3,5}$/.test(w));
  if (code > 0 && !short.split(" ").includes(words[code])) {
    const latin = words.map((w, i) => ({ w, i })).filter(({ w, i }) => i <= code + 1 && /^[A-Za-z0-9][A-Za-z0-9.+-]*$/.test(w) && w.length <= 12 && !NOT_BRAND.test(w)).map(x => x.w);
    for (const kept of [shorten([words[0], ...latin.filter(w => w !== words[0])].join(" "), 34), shorten(latin.join(" "), 34)])
      if (kept.split(" ").includes(words[code])) return kept;
  }
  return short || "สินค้านี้";
}

/** Keeps only plain, checkable product facts; everything else is dropped with the reason shown to the owner. */
export function screenFacts(facts: string[], family: CategoryFamily) {
  const kept: string[] = [], dropped: DroppedFact[] = [], seen = new Set<string>();
  for (const raw of facts) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    if (EXAGGERATION.test(text) || checkProductTruth(text, []).status !== "PASS") { dropped.push({ text, reason: "เกินจริงหรือพิสูจน์ไม่ได้" }); continue; }
    if (ACCESSORY.test(text)) { dropped.push({ text, reason: "ของแถม/อุปกรณ์เสริม ไม่ใช่ตัวสินค้า" }); continue; }
    if (PRICE.test(text)) { dropped.push({ text, reason: "ราคา/โปรเปลี่ยนได้ ให้คนดูที่ลิงก์" }); continue; }
    if (EFFECT_FAMILIES.includes(family) && EFFECT.test(text)) { dropped.push({ text, reason: "อ้างผลลัพธ์/สรรพคุณ ต้องมีเอกสารรับรอง" }); continue; }
    kept.push(shorten(text, 48));
    if (kept.length >= 5) break;
  }
  return { kept, dropped };
}

function pick<T>(items: readonly T[], seed: number) { return items[((seed % items.length) + items.length) % items.length]; }
function hash(text: string) { let h = 0; for (const c of text) h = (h * 31 + c.codePointAt(0)!) | 0; return Math.abs(h); }

/** Comment and share prompts: they lift reach on every platform and never promise price, stock or results. */
const plain = (text: string) => text.replace(/\p{Extended_Pictographic}|[\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim();

/**
 * The format the clip is built around, from the trend playbook: the category's strongest formats first, rotated by
 * variant so a remake looks different. Its hook lines are filled from the name and the kept facts only and dropped
 * if they hit the exaggeration list or the category's forbidden claims.
 */
export function pickTrend(title: string, family: CategoryFamily, name: string, facts: string[], seed: number) {
  const playbook = categoryPlaybook("", title);
  const ok = (text: string) => !EXAGGERATION.test(text) && !playbook.forbiddenClaims.some(re => re.test(text));
  const fact = family === "HEALTH_SUPPLEMENT" ? undefined : facts.find(f => /\d/.test(f)) ?? facts[0];
  const fill = (t: string) => t.includes("{fact}") && !fact ? null : t.replaceAll("{product}", name).replaceAll("{fact}", fact ?? "");
  const formats = trendFormatsFor(playbook).slice(0, 5);
  const format = pick(formats, seed);
  // 12 Dec (Lucky): the spoken opening is the casual teen line, not the format's written hook ("ซูมให้ดูทีละจุด").
  const spokenHooks = CASUAL_HOOKS.map(h => h.replace("{n}", name)).filter(ok);
  const captionHooks = format.captionHooks.map(fill).filter((h): h is string => !!h && ok(h));
  // Rotated by product and remake (seed), so the next clip of the same product opens differently.
  const spoken = spokenHooks.length ? shorten(pick(spokenHooks, seed), 64) : "";
  const captionHook = captionHooks.length ? pick(captionHooks, seed >> 5) : `${name} ✨`;
  // The big words on screen for the first seconds: Reels and Shorts start muted. Thai has no spaces to cut at, so a
  // line that does not fit whole is never cut: the next one that fits is used.
  const fits = (t: string) => !!t && chars(t) <= 30;
  const hookText = [plain(captionHook), ...captionHooks.map(plain), plain(spoken), name].find(fits) ?? shorten(name, 30);
  return { format, spoken, captionHook, hookText };
}

/**
 * 12 Dec (Lucky: "พูดให้เป็นธรรมชาติ แนววัยรุ่นสมัยใหม่"): the spoken opening sounds like a young Thai TikToker telling a
 * friend about a find, short and lively, the brand and model at its end (a large product's size follows it). Rotated
 * per product and remake so clips in a row do not open alike. No "ปัง"/"เวอร์" (the exaggeration list).
 */
export const CASUAL_HOOKS = ["ไม่ไหวแล้ว ตัวนี้คือ {n}", "ใครยังไม่มีต้องดูนะ {n}", "แบบ เจอของดีมาอะ {n}", "บอกเลยว่าติดใจ {n}",
  "เดี๋ยวนะ ตัวนี้ดีย์ {n}", "คือแบบ ต้องมาบอกต่อ {n}", "ใครหาอยู่ดูก่อนเลย {n}", "โอ้โห ตัวนี้คือ {n}"];
const HOOKS = CASUAL_HOOKS;
const CTA_SHORT = "พิกัดอยู่ในเม้นเลย";
const CTA_LONG = "ใครเล็งอยู่ ไปส่องพิกัดในเม้นได้เลย";
/** TikTok Shop clips: the product is in the orange basket of the post (attached in the TikTok app), not a link in the comments. */
// 12 Dec (Lucky: close the sale at the end, relaxed, said like a teen): an easy invitation, not a hard push, rotated.
const TIKTOK_LONG = ["ใครสนใจจิ้มตะกร้าด้านล่างเลยน้า", "ใครอยากได้ ไปจิ้มตะกร้าด้านล่างได้เลยน้า", "ใครเล็งอยู่ จิ้มตะกร้าด้านล่างเลยนะ"];
const TIKTOK_SHORT = ["จิ้มตะกร้าด้านล่างเลยน้า", "ไปจิ้มตะกร้าด้านล่างได้เลยนะ", "ใครสนใจ อยู่ในตะกร้าด้านล่างเลยน้า"];
export const ctaFor = (platform: ProductPlatform, narration: string, seed = 0) =>
  platform === "TIKTOK" ? narration.replace(CTA_LONG, pick(TIKTOK_LONG, seed)).replace(CTA_SHORT, pick(TIKTOK_SHORT, seed)) : narration;

/** The Thai line spoken in each take, from the product name and the kept facts only. */
/** Joins whole phrases while they fit (a Thai line is never cut in the middle of a word); the first always stays. */
function fitParts(parts: Array<string | undefined>, max: number) {
  let out = "";
  for (const part of parts) {
    const p = part?.trim();
    if (!p) continue;
    if (!out) { out = p; continue; }
    if (chars(`${out} ${p}`) <= max) out = `${out} ${p}`;
  }
  return chars(out) <= max ? out : shorten(out, max);
}
/** Little spoken links so the facts of a long clip sound like one person talking, not a list. */
const LINKS = ["แบบ", "แล้วก็คือ", "ที่แอบชอบคือ", "บอกเลยว่า", "แถมยัง", "อีกอย่างนะ"];

/**
 * The Thai line spoken in each take, from the product name and the kept facts only.
 * 10 Dec (Lucky: the script must suit one clip or several joined): a one-take clip is a complete mini review (hook, one
 * fact, where to buy); a longer clip opens with the hook, gives one fact per middle take joined like speech, and closes
 * on where to buy. Meta AI takes are 10 s, so their lines may be a little longer than Flow's 8 s takes.
 */
export function narrationFor(role: ShotRole, name: string, facts: string[], seed: number, family: CategoryFamily, total = 1, trendHook?: string, slot?: number, take: ShotSeconds = 8) {
  // Supplements: the name and the link only. A spoken benefit is a health claim on every platform.
  const usable = family === "HEALTH_SUPPLEMENT" ? [] : facts;
  const long = take === 10, mid = long ? 60 : 50;
  // 9 Dec (Lucky: a different topic in every scene): the takes between the opening and the close each get the next fact.
  if (slot !== undefined && MIDDLE_ROLES.includes(role) && total > 2) {
    const fact = usable[slot];
    if (fact) return fitParts([role === "HERO" ? name : LINKS[slot % LINKS.length], fact], mid);
    return shorten(FALLBACK[role] ?? "มุมนี้ก็สวยอะ ดูดิ", mid);
  }
  const hook = trendHook || pick(HOOKS, seed).replace("{n}", name);
  switch (role) {
    case "PRESENTER": if (total > 1) return shorten(hook, long ? 80 : 64);
    // falls through: a one-take clip carries the hook, a fact and where to buy, like a short review.
    case "HERO": return `${fitParts([total === 1 ? hook : name, usable[0], long ? usable[1] : undefined], (long ? 95 : 70) - chars(CTA_SHORT) - 1)} ${CTA_SHORT}`;
    case "HOOK": return shorten(hook, 64);
    case "DETAIL": return shorten(usable[0] ?? "ดูตรงนี้ดิ งานละเอียดมากอะ", 50);
    case "IN_USE": return shorten(usable[1] ?? usable[0] ?? "มุมนี้คือเห็นทรงชัดเลยอะ", 50);
    case "LIFESTYLE": return shorten(usable[1] ?? usable[0] ?? "ใช้ทุกวันจริง ๆ นะ ง่ายมากอะ", 50);
    case "OVERVIEW": return shorten(usable[2] ?? "อีกมุมนึง สวยไปอีกแบบอะ", 50);
    // In a 16-second clip the closing take is the only one left to carry a fact; in 32 seconds the facts came earlier.
    case "PRESENTER_CLOSE":
    case "CLOSE": return total === 2 && usable[0] ? `${fitParts([usable[0]], (long ? 80 : 70) - chars(CTA_SHORT) - 1)} ${CTA_SHORT}` : CTA_LONG;
  }
}

/**
 * 12 Dec (Lucky: "พูดสั้นไป ทำให้ไปขำท้ายคลิป"): a line too short for its take leaves seconds of silence that Meta AI
 * fills with laughing. Lucky's own good clips talk from the first second to about 9.7 s of 10. Each line is fitted to
 * its take by the estimated speaking time below (speechSeconds), with the next facts not yet spoken, then easy-going
 * filler, and always keeps its ending (the call to the basket) last.
 */
// 12 Dec (Lucky: natural, like a young Thai TikToker): short, lively lines told to a friend, a little excited or
// surprised; no ad phrases, no claims. Lines with ถือ/หยิบ/ใกล้ตัว are left out for large products.
// 27 Dec (coordinator): no line nobody can back up ("ตัวจริงสวยกว่าในรูป", "ใครเห็นก็ถาม", "ดีกว่าที่คิด").
export const FILLERS = ["ส่วนตัวคือชอบมากอะ", "ดูทรงชัด ๆ ตรงนี้นะ", "บอกเลยว่าคุ้มอยู่นะ", "แอบชอบตรงนี้สุด ๆ", "ใช้ทุกวันเลยตอนนี้อะ",
  "ลองดูรายละเอียดกันนะ", "ตอนแรกไม่คิดว่าจะชอบขนาดนี้", "ดูใกล้ ๆ ให้เห็นกันเลย", "คือดีย์อะ ไม่รู้จะพูดไง", "ดูงานตรงนี้กันนะ",
  "ถือแล้วกำลังดี ไม่เทอะทะเลย", "เก็บไว้ใกล้ตัว หยิบง่ายดีอะ", "ดูดิ ตรงนี้แหละที่ชอบ", "ใครยังไม่รู้จัก ลองดูไว้นะ", "ตัวนี้คือดีเลยอะ",
  "แบบใช้ไปยิ่งชอบอะ", "หน้าตาจริงก็ตามนี้เลยนะ", "เห็นแล้วต้องมาบอกต่อเลย", "ชอบความเรียบ ๆ ของมันอะ", "แอบเป็นของที่ใช้บ่อยมาก",
  "ใครสายนี้ต้องชอบแน่ ๆ", "เดี๋ยวให้ดูอีกมุมนะ", "เห็นแล้วแบบ อยากได้เลยอะ", "บอกต่อแบบเพื่อนบอกเพื่อนเลย", "คือดีจนต้องมาเล่า",
  "มีแล้วชีวิตง่ายขึ้นเยอะ", "ไม่ได้อวยนะ ชอบจริง", "มุมนี้ก็น่ารักอะ ดูดิ", "แอบติดใจแล้วอะ บอกเลย", "ใครชอบแนวนี้ ต้องดูเลยนะ"];
/** Short easy words for the last fraction of a second, so a line can land inside its window. */
const TOPUPS = ["ดีย์มาก", "จริง ๆ นะ", "อะ", "นะ"];

/**
 * 12 Dec (Lucky: "คำนวณให้พอดีกับ 10 วิ"): about how long a relaxed presenter takes to say a line. Measured on Lucky's
 * three good Meta AI clips: 36-50 syllables in 9.0-9.7 s of speech, about 4.6 syllables a second, with a few short
 * pauses. Thai syllables are counted from the base letters (consonants, leading vowels, ะ า ำ; tone marks and vowels
 * written above or below are part of the same syllable), about 2.35 base letters to a syllable; ๆ repeats a word; an
 * English word counts its vowel groups; a number is read in Thai (about 1.5 syllables a digit).
 */
export const SYLLABLES_PER_SECOND = 4.6;
export function speechSyllables(text: string) {
  let syllables = 0;
  for (const word of text.normalize("NFC").split(/\s+/).filter(Boolean)) {
    const thai = (word.match(/[ก-ะาำเ-ๆ]/g) ?? []).filter(c => c !== "ๆ").length;
    syllables += thai / 2.35 + (word.match(/ๆ/g)?.length ?? 0) * 1.5;
    for (const latin of word.match(/[a-z]+/gi) ?? []) syllables += Math.max(1, latin.toLowerCase().replace(/e$/, "").match(/[aeiouy]+/g)?.length ?? 1);
    for (const digits of word.match(/\d+/g) ?? []) syllables += digits.length * 1.5;
  }
  return syllables;
}
export const speechSeconds = (text: string) =>
  speechSyllables(text) / SYLLABLES_PER_SECOND + Math.max(0, text.trim().split(/\s+(?!ๆ)/).length - 1) * 0.06;
/** The brand and model as spoken: whole words from the start of the short name while they fit about 2.4 s. */
/** "5 แผ่น/กล่อง" is said "กล่องละ 5 แผ่น" (28 Dec dry run: "5 แผ่น กล่อง"). */
export const naturalAmounts = (text: string) =>
  text.replace(/(\d+)\s*(แผ่น|ชิ้น|ซอง|ขวด|เม็ด|แคปซูล|ก้อน|หลอด|คู่)\s*(?:\/|ต่อ|\s)\s*(กล่อง|แพ็ค|แพ็ก|ห่อ|ถุง|ชุด|กระปุก)/g, "$3ละ $1 $2");
/** A name never ends on a joining word ("Worshi Angel The"). */
const NAME_END_STOP = /^(?:the|a|an|of|and|for|with|by|in|&|\+|-|รุ่น|สูตร|สำหรับ|แบบ|ขนาด|และ|กับ|ที่|ของ|เพื่อ)$/i;
export function speakableName(name: string, seconds = 2.4, reels = false) {
  const words = (reels ? naturalAmounts(name) : name).replace(/[^\p{L}\p{M}\p{N}\s.+-]/gu, " ").split(/\s+/).filter(Boolean);
  let out = words[0] ?? name;
  while (speechSeconds(out) > seconds && [...out].length > 4) out = [...out].slice(0, -1).join("");
  for (const w of words.slice(1)) { if (speechSeconds(`${out} ${w}`) > seconds) break; out = `${out} ${w}`; }
  if (!reels) return out.trim() || name;
  // 60 s clip only (the 10-30 s clips stay as they are).
  let parts = out.trim().split(" ");
  while (parts.length > 1 && NAME_END_STOP.test(parts[parts.length - 1])) parts = parts.slice(0, -1);
  // An amount cut in half ("5 แผ่น" without its "กล่องละ") is dropped whole.
  if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) parts = parts.slice(0, -1);
  return parts.join(" ") || name;
}
/** A 10 s Meta AI take talks for 9.0-9.5 s (Lucky's clips end speech at 9.2-9.8 s); Google Flow's 8 s takes finish by second 6. */
export const lineTarget = (take: ShotSeconds) => take === 10 ? { min: 9.0, max: 9.5 } : { min: 5.3, max: 6.0 };
/**
 * Fits a line to its take: too long, the phrases after the protected start (the brand and model) are dropped from the
 * end; too short, the extras (unspoken facts, then easy-going lines, then short top-ups) are added. The ending (the
 * relaxed call to the basket) always stays last.
 */
export function fillLine(line: string, take: ShotSeconds, extras: string[], ending = "", keep = "", target?: { min: number; max: number }, topups: string[] = TOPUPS) {
  const { min, max } = target ?? lineTarget(take);
  const tail = ending && line.endsWith(ending) ? ending : "";
  let body = (tail ? line.slice(0, -tail.length) : line).trim();
  const head = keep && body.startsWith(keep) ? keep : "";
  // 12 Dec (Lucky): no phrase is said twice in one take, also not one that is already part of the product name.
  const split = (text: string) => text.trim().split(/\s+(?!ๆ)/).filter(Boolean);
  const said = new Set(split(head));
  let parts = split(body.slice(head.length)).filter(p => !said.has(p) && (said.add(p), true));
  const join = (p: string[]) => [head, ...p, tail].filter(Boolean).join(" ");
  // A long name, its size and the close may fill the take alone: then the protected start and the close are all it says.
  while (parts.length > (head ? 0 : 1) && speechSeconds(join(parts)) > max) parts = parts.slice(0, -1);
  body = join(parts);
  const spoken = () => new Set([...split(head), ...parts, ...split(tail)]);
  // 28 Dec (dry run: "ทำตามนี้ได้เลยนะ อะ นะ"): the 60 s scenes pass no top-ups; a short line is a pause, never stacked particles.
  for (const extra of [...extras, ...topups]) {
    if (speechSeconds(body) >= min) break;
    // A short top-up ("นะ") may already sit inside a word; only the same whole phrase twice is skipped.
    if (!extra || split(extra).some(p => spoken().has(p)) || (!topups.includes(extra) && body.includes(extra))) continue;
    const next = [head, ...parts, extra, tail].filter(Boolean).join(" ");
    if (speechSeconds(next) <= max) { parts = [...parts, ...split(extra)]; body = next; }
  }
  return body.trim();
}

const MIDDLE_ROLES: ShotRole[] = ["HERO", "DETAIL", "IN_USE", "LIFESTYLE", "OVERVIEW"];
const FALLBACK: Partial<Record<ShotRole, string>> = { HERO: "ตัวจริงหน้าตาแบบนี้เลยอะ", DETAIL: "ดูตรงนี้ดิ งานละเอียดมากอะ", IN_USE: "มุมนี้คือเห็นทรงชัดเลยอะ",
  LIFESTYLE: "ใช้ทุกวันจริง ๆ นะ ง่ายมากอะ", OVERVIEW: "อีกมุมนึง สวยไปอีกแบบอะ" };

/**
 * 23 Dec (Lucky: "ปรับฉากให้สอดคล้องกับสินค้า แล้วให้ฉากไม่รก ให้สินค้าเด่นๆ"): the place already comes from the product
 * (21 Dec rooms); now it is also kept bare. One small prop at most, set to the side and out of focus, lots of empty
 * space and a blurred background, so the product is the only thing the eye goes to.
 */
const oneProp = (props: string) => props.split(/,\s*/)[0];
const CLEAN_SET = "clean, minimal and uncluttered, with plenty of empty space and nothing in front of or crowding the product; the background softly blurred, so the product is the clear hero of every frame";

/** 24 Dec: a made presenter older than 25 keeps her own age; the built-in presenters stay 20 to 25. */
export const ageWords = (presenter?: string) => {
  const age = Number(/\baged (\d{2})\b/.exec(presenter ?? "")?.[1] ?? 0);
  return age > 25 ? `person aged about ${age}` : "young person aged 20 to 25 (never older)";
};
export function shotPrompt(input: { title: string; style: SetStyle; role: ShotRole; position: number; total: number; narration: string; trend?: TrendFormat; setTouch?: string;
  presenter?: string; pose?: string; nextRole?: ShotRole; shotSeconds?: ShotSeconds; category?: string | null; exactSize?: Dimensions | null; details?: string[]; size?: ProductSize; still?: boolean; reels?: boolean; beauty?: boolean; problem?: string; boxed?: boolean }) {
  const take = input.shotSeconds ?? 8, speechEnd = take - 2, cutAt = take - 1;
  if (take === 10) return metaShotPrompt(input);
  const shot = ROLE_SHOT[input.role], s = input.style, first = input.position === 0, last = input.position === input.total - 1;
  const person = PERSON_ROLES.includes(input.role) && input.presenter;
  return [
    `Use the attached reference image as the exact product (${input.title}). The reference may be a shop banner: take only the product from it and ignore its background, badges, colour swatches and any words printed around the product. Show only this product itself: leave out anything else in the reference photo (spatula, spoon, brush, puff, box, cable or other bundled extra). The video never shows the reference photo itself: the very first frame is already the real set in motion. Photoreal vertical 9:16 video, ${take} seconds, one continuous take.`,
    productLookLine(input.title),
    sizeLine(productSize(input.title, input.category), !!person, input.title, input.exactSize),
    ...(input.details?.length ? [productDetailsLine(input.details)] : []),
    // The first second decides whether people keep watching: open on the format's scroll-stopping beat, already in motion.
    ...(first && input.trend && !person ? [`OPENING (first second, made to stop the scroll on Reels/Shorts/TikTok): ${input.trend.opening}. Never start on a still frame.`] : []),
    ...(first && person ? ["OPENING (first second, made to stop the scroll): the presenter is already talking straight into the lens with eye contact and lively expression, product coming up beside the face. Never start on a still frame."] : []),
    ...(last && input.total > 1 ? ["LOOP: the final frame mirrors the composition of the advert's first frame, so the clip loops seamlessly when it replays."] : []),
    ...(input.total > 1 ? [`ADVERT EDIT: this is shot ${input.position + 1} of ${input.total} of one fast, smoothly edited product advert. Each shot is a clearly different camera set-up (shot size and angle change at every cut: selfie medium close-up, macro of the hands, lifestyle wide), while ${input.presenter ? "the presenter, " : ""}the same hands and the light stay the same; the spot may change to another corner of the same place, so the cuts feel like one shoot of one person. Motion carries across the cut: START: ${shot.start}. END: ${shot.end}${input.nextRole && !last ? `, still in gentle motion so the cut to the next shot flows` : ""}. Speech is finished by second ${speechEnd}, because the edit cuts each shot at about second ${cutAt}.`] : []),
    ...(person ? [`PRESENTER (identical in every shot): ${input.presenter}. A real, good-looking ${ageWords(input.presenter)} filmed on a phone: attractive face, natural skin texture, real expressions, relaxed and genuine like a friend recommending something, not stiff posing.`] : []),
    `SET: ${s.set}; at most one small prop, kept to the side and out of focus: ${oneProp(s.props)}${input.setTouch ? `; ${input.setTouch}` : ""}. Styled like a premium product advert: ${CLEAN_SET}.`,
    `SHOT: ${shot.framing}${input.role === "LIFESTYLE" ? "; a tidy, uncluttered corner of the same place, real and clean" : ""}.`,
    `ACTION: ${input.role === "LIFESTYLE" && input.pose ? `the presenter is ${input.pose}` : person ? `${ACTIONS[shot.action].en.replace(/^a hand|^two hands|^one hand/i, "the presenter's hand")}` : ACTIONS[shot.action].en}.${person ? "" : ` Hands: ${s.hands}.`}`,
    `CONTINUITY: the same pair of hands in every take — natural skin, short clean bare nails, no nail polish, no rings or jewellery. There is exactly one product, the same single object from the moment it is in frame to the last frame; it never appears, multiplies or changes on its own. The set and props stay fixed for the whole take.${person ? " The presenter's face, hair and clothes never change." : ""}`,
    `CAMERA: ${first && input.trend && !person ? input.trend.camera : shot.camera}. Shallow depth of field, product always in sharp focus. The camera is never perfectly static: a slow, smooth, motivated move the whole take.`,
    `TIMING: ${take === 8 ? shot.timing : shot.timing.replace("to second 8", `to second ${take}`).replace("by second 6", `by second ${speechEnd}`)}.`,
    `LIGHT & COLOUR: ${s.lighting}; palette ${s.palette}; mood ${s.mood}. The same light and colour grade as every other shot of this advert.`,
    "PRODUCT FIDELITY: keep the product identical to the reference — same shape, proportions, colours, logo and every printed word; any display shows exactly the same characters as the reference and stays perfectly still.",
    person && input.role !== "LIFESTYLE"
      ? `AUDIO: the presenter speaks Thai (ภาษาไทย) to camera, lip-synced, in a warm, natural, upbeat ${/\bman\b/.test(input.presenter ?? "") ? "male" : "female"} voice with native central Thai pronunciation, like a young Thai TikToker telling a friend about a find, casual Gen-Z Thai, not an announcer. The presenter says exactly this Thai line, word for word, in Thai: "${input.narration}" — no English or any other language, no other words; soft room ambience, no music.`
      : `AUDIO: one warm, natural, upbeat ${/\bman\b/.test(input.presenter ?? "") ? "male" : "female"} voice-over speaking Thai (ภาษาไทย) with native central Thai pronunciation, like a young Thai TikToker telling a friend about a find, casual Gen-Z Thai, not an announcer${person ? "; the presenter's mouth stays closed (this is a voice-over)" : ""}. The voice says exactly this Thai line, word for word, in Thai: "${input.narration}" — no English or any other language, no other words; soft room ambience and crisp, satisfying handling sounds${first && input.trend ? `; ${input.trend.audio}` : ""}, no music.`,
    `AVOID: ${[...NEGATIVE, ...(person ? ["a different person, a second person, a face that changes between shots, distorted hands or fingers", "the presenter showing a result, a before/after or touching the face to show an effect"] : ["faces or people"])].join("; ")}.`,
  ].join("\n");
}

/** 17 Dec (Lucky): furniture shows the real product's own details from the listing (Thai, as the seller wrote them). */
const productDetailsLine = (details: string[]) =>
  `PRODUCT DETAILS (from the real listing; show them truthfully, invent nothing else): ${details.map(d => d.replace(/\s+/g, " ").trim()).join(" · ")}.`;

/**
 * Meta AI's composer takes about 2,000 characters (the extension cuts there). 26 Dec: the extension puts up to about
 * 280 characters in front (how to start, and in an account's own chat that only the presenter comes from earlier
 * messages), so the prompt stays under 1,720 and its last lines are no longer cut off.
 */
export const META_PROMPT_MAX = 1720;

/**
 * 26 Dec (Lucky: "ยังมีสินค้าที่เจนออกมาไม่ตรงปกหลายชิ้น"): the only photo is the TikTok Shop cover, usually a banner with
 * text, badges, a model, extras and several colours side by side. Meta AI then mixed colours (a black case for a white
 * one), drew a generic look-alike (a classic hair dryer for a slim stick dryer) or held up a box with the banner printed
 * on it. This line names the one product to show, in one colour (the colour in the name when it gives exactly one),
 * and is never cut.
 */
const COLOURS: Array<[RegExp, string]> = [
  [/\bwhite\b|สี\s*ขาว/i, "white"], [/\bblack\b|สี\s*ดำ/i, "black"], [/\bpink\b|สี\s*ชมพู/i, "pink"], [/\bpurple\b|\bviolet\b|สี\s*ม่วง/i, "purple"],
  [/\bgr[ae]y\b|สี\s*เทา/i, "grey"], [/\bsilver\b|สี\s*เงิน/i, "silver"], [/\bgold(en)?\b|สี\s*ทอง/i, "gold"], [/\brose\s*gold\b|โรสโกลด์/i, "rose gold"],
  [/\bred\b|สี\s*แดง/i, "red"], [/\bnavy\b|สี\s*กรมท่า/i, "navy blue"], [/\bblue\b|สี\s*น้ำเงิน|สี\s*ฟ้า/i, "blue"], [/\bgreen\b|สี\s*เขียว/i, "green"],
  [/\byellow\b|สี\s*เหลือง/i, "yellow"], [/\borange\b|สี\s*ส้ม/i, "orange"], [/\bbeige\b|สี\s*เบจ/i, "beige"], [/\bbrown\b|สี\s*น้ำตาล/i, "brown"],
];
export function productColour(title: string) {
  const text = mainProductTitle(title.normalize("NFC"));
  const hits = COLOURS.filter(([re]) => re.test(text)).map(([, name]) => name);
  const found = hits.filter(h => !(hits.includes("rose gold") && (h === "gold" || h === "pink")) && !(hits.includes("navy blue") && h === "blue"));
  return found.length === 1 ? found[0] : null;
}
export function productLookLine(title: string) {
  const colour = productColour(title);
  return `PRODUCT: show that exact product (ตรงปก) from the attached photo${colour ? `, in its ${colour} colour` : ""}: the same shape, parts, colours, logo, buttons, printed text and proportions, never a generic look-alike, and exactly that look in every second of the clip: its colour, grille or surface and logo never change. The photo may be a banner, a model, extras, a grid or several colours: show only the main product, one colour shown, copied exactly from its largest picture; never add text or a logo not on it, never the banner, a box or a printed card.`;
}
/**
 * 10 Dec (Lucky: "คลิปพูดเป็นภาษาอังกฤษ"): the Flow prompt is over 4,000 characters and the extension sends Meta AI only
 * the first 2,000, so the Thai line and the "speak Thai" rule at the end were cut off and Meta AI made the presenter
 * talk English. Meta AI gets its own short prompt with the spoken Thai line near the top, well under the limit.
 */
/**
 * 12 Dec (Lucky: "ดูสินค้าขนาดจริง"): a standing vibration plate was held in two hands like a small tray, which is not the
 * real product. Large things (TV, screens, furniture, beds, exercise machines, floor appliances, big luggage) stand where
 * they belong at real size and the presenter points at them; small things are held; anything else rests on the table
 * beside the presenter and may be lifted briefly. Read from the product name; when unsure, the middle (table) size.
 */
export type ProductSize = "SMALL" | "MEDIUM" | "LARGE";
const LARGE_ITEM = /ทีวี|โทรทัศน์|\btv\b|smart\s*tv|มอนิเตอร์|monitor|ตู้เย็น|เครื่องซักผ้า|เครื่องอบผ้า|โซฟา|sofa|เตียง|ที่นอน|mattress|ฟูก|โต๊ะ|\bdesk\b|เก้าอี้|chair|ตู้|ชั้นวาง|shelf|ลู่วิ่ง|treadmill|จักรยาน|bicycle|\bbike\b|เครื่องสั่น|vibration|เครื่องออกกำลัง|แอร์|เครื่องปรับอากาศ|พัดลมตั้งพื้น|พัดลมไอเย็น|เครื่องฟอกอากาศ|air\s*purifier|หุ่นยนต์|robot|กระเป๋าเดินทาง|luggage|suitcase|carry\s*on|เครื่องชั่งน้ำหนัก|body\s*scale|รถเข็น|stroller|ราวตากผ้า|บันได|ladder|\b(3[2-9]|[4-9]\d)\s*(นิ้ว|inch|")/i;
const SMALL_ITEM = /ลิป|\blip(?:s|stick|\s*balm|\s*gloss|\s*tint|\s*oil|\s*liner)?\b|หวี|\bcomb\b|แปรง|\b(?:tooth)?brush(?:es)?\b|หูฟัง|earbud|earphone|power\s*bank|พาวเวอร์แบงค์|ครีม|cream|เซรั่ม|serum|คุชชั่น|cushion|มาสคาร่า|mascara|น้ำหอม|perfume|นาฬิกา|\b(?:smart\s*)?watch(?:es)?\b|smartwatch|แหวน|\bring\b|สร้อย|ต่างหู|เคสโทรศัพท์|phone\s*case|สายชาร์จ|\bcables?\b|ปากกา|\bpen\b|ไฟฉาย|พวงกุญแจ|แว่น|\bglasses\b|สบู่|\bsoap\b|ขวด|\bbottles?\b|มือถือ|smartphone|เมาส์|\bmouse\b|จอยเกม|\bgamepad\b|ไมค์ติดปก|ไมค์หนีบ|lavalier/i;
/**
 * 30 Dec (Cheerlux C10NE Pro projector, held up beside the cheek like a palm camera): words that only say what the
 * product connects to, plays or comes with ("เชื่อมต่อมือถือ", "Netflix Youtube Watch", "แถมสาย HDMI cable") never make
 * it a small, hand-held thing.
 */
const SIZE_ASIDE = /(?:(?:เชื่อม\s*)?ต่อ(?:\s*กับ|เข้ากับ)?|ใช้ได้ทั้ง|ติดตาม(?:ผ่าน)?|ผ่าน|แชร์หน้าจอ|หน้าจอ|และ)\s*(?:มือถือ|โทรศัพท์|smartphone)|(?:แถม|ฟรี|\bfree\b|สำหรับ|ใช้กับ|เข้ากับ|รองรับ|\bsupports?\b|\bfor\b|\bwith\b)\s*\S+|\b(?:netflix|youtube|disney\+?|prime\s*video|apps?)\b[\s\w,/&+]*?\bwatch\b|\bwatch\s+(?:movies?|films?|netflix|youtube|tv|videos?)\b/gi;
/** A projector is a table unit: it stands on a table or its stand and is never held up in one hand, nor stood on the floor like a TV. */
const TABLE_UNIT = /โปรเจคเตอร์|โปรเจกเตอร์|โปรเจ็คเตอร์|โปรเจ็กเตอร์|projector/i;
/**
 * 26 Dec (Lucky: "ไม่ตรงปก"): bed sheets, blankets and bedding sets came out as a box held up beside the face, with the
 * listing banner printed on it. Bedding is shown the way it is sold: spread on a whole bed.
 */
const BEDDING = /ผ้าปู|ผ้าห่ม|ผ้านวม|ชุดเครื่องนอน|เครื่องนอน|ปลอกหมอน|ปลอกผ้านวม|ผ้าคลุมเตียง|ผ้ารองกันเปื้อน|กันไรฝุ่น|ห่มอุ่น|ผ้าแพร|tencel|เทนเซล|bed\s*sheet|bedding|duvet|comforter|blanket/i;
export const isBedding = (title: string) => BEDDING.test(title.normalize("NFC"));
const SOUNDBAR = /ซาวด์บาร์|ซาวด์บา|soundbar|sound\s*bar/i;
export const productSize = (title: string, category?: string | null): ProductSize =>
  TABLE_UNIT.test(title) && !isFurniture(title, category) ? "MEDIUM"
    : isBedding(title) || LARGE_ITEM.test(title) || SOUNDBAR.test(title) ? "LARGE"
    : SMALL_ITEM.test(title.normalize("NFC").replace(SIZE_ASIDE, " ")) ? "SMALL" : isFurniture(title, category) ? "LARGE" : "MEDIUM";
/**
 * 12 Dec (Lucky: TikTok rules, furniture and other large products say their rough size so the clip is not misleading).
 * Only a number the product name or its facts really give: W×D(×H) with a unit, inch sizes (a list of sizes is said as
 * a range), feet, metres. A number for something it holds ("ใส่แล็ปท็อป 14 นิ้ว") is not its size. No number: the
 * line sends people to the product details instead of guessing.
 */
const UNIT_TH: Record<string, string> = { "ซม": "เซนติเมตร", "cm": "เซนติเมตร", "เซน": "เซนติเมตร", "เซนติเมตร": "เซนติเมตร", "ม": "เมตร", "m": "เมตร", "เมตร": "เมตร" };
export function sizeToSay(title: string, facts: string[] = []) {
  const text = [title, ...facts].join(" ").normalize("NFC");
  const dims = text.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)(?:\s*[x×*]\s*(\d+(?:\.\d+)?))?\s*(เซนติเมตร|ซม|cm|เซน|เมตร|ม(?=\.)|m(?![a-z]))/i);
  if (dims) return `ขนาดประมาณ ${[dims[1], dims[2], dims[3]].filter(Boolean).join(" คูณ ")} ${UNIT_TH[dims[4].toLowerCase()] ?? dims[4]}`;
  const list = text.match(/(\d+(?:\/\d+)+)\s*(?:นิ้ว|inch)/i);
  if (list) { const n = list[1].split("/"); return `มีขนาด ${n[0]} ถึง ${n[n.length - 1]} นิ้ว`; }
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(?:นิ้ว|inch|")/gi)) {
    if (/ใส่|laptop|แล็ปท็อป|แล็ปท้อป|โน้ตบุ๊ก|notebook/i.test(text.slice(Math.max(0, m.index! - 14), m.index))) continue;
    return `ขนาด ${m[1]} นิ้ว`;
  }
  const feet = text.match(/(\d+(?:\.\d+)?)\s*ฟุต/);
  if (feet) return `ขนาด ${feet[1]} ฟุต`;
  const metres = text.match(/(\d+(?:\.\d+)?)\s*(?:เมตร|ม\.(?!\S*ม))/);
  if (metres) return `ขนาดประมาณ ${metres[1]} เมตร`;
  return "ขนาดดูในรายละเอียดสินค้าได้เลย";
}

/**
 * 17 Dec (Lucky: furniture clips were flagged as violations): a furniture product (sofa, bed, mattress, table, chair,
 * cabinet, shelf…) says its real width × length × height, clearly, from the listing's own numbers: spoken in the first
 * take, written in the caption, and given to the video maker so the picture keeps those proportions. A furniture
 * product whose listing gives no size is not made into a clip (createProductClip refuses it) instead of guessing.
 */
const FURNITURE = /โซฟา|sofa|couch|เตียง|\bbed\b|ที่นอน|mattress|ฟูก|topper|ท็อปเปอร์|โต๊ะ|\bdesk\b|\btable\b|เก้าอี้|chair|สตูล|\bstool\b|ม้านั่ง|\bbench\b|ตู้(?!เย็น|อบ|กดน้ำ|ปลา|ไมโคร|แช่|เซฟ)|wardrobe|cabinet|ชั้นวาง|\bshel(?:f|ves)\b|ชั้นหนังสือ|bookcase|bean\s*bag|บีนแบ[็ค]|เฟอร์นิเจอร์|furniture|ราวแขวน(?:ผ้า)?|dresser|เปลเด็ก|\bcrib\b/i;
const NOT_FURNITURE = /ผ้าปู|ปลอก|ผ้าห่ม|ผ้านวม|ผ้าคลุม|bed\s*sheet|ตั้งโต๊ะ|เบาะรอง|โคมไฟ|lamp|พัดลม|เกมส์?กระดาน|table\s*tennis|ปิงปอง|ตุ๊กตา|ของเล่น|โมเดล|จิ๋ว|miniature/i;
export const isFurniture = (title: string, category?: string | null) =>
  /เฟอร์นิเจอร์|furniture/i.test(category ?? "") || (FURNITURE.test(title.normalize("NFC")) && !NOT_FURNITURE.test(title.normalize("NFC")));

type SizeLabel = "กว้าง" | "ยาว" | "ลึก" | "สูง";
export interface Dimensions { parts: Array<{ label: SizeLabel | null; value: string }>; unit: "ซม." | "ม." | "มม." }
const DIM_NUM = String.raw`(\d+(?:\.\d+)?)`;
const DIM_UNIT = String.raw`(เซนติเมตร|ซม\.?|cm|เซน|มม\.?|mm|เมตร|ม\.|m)(?![a-zA-Z]|[ก-ฮ])`;
const toUnit = (u: string | undefined): Dimensions["unit"] | null => !u ? null : /มม|mm/i.test(u) ? "มม." : /^(เมตร|ม\.|m)$/i.test(u) ? "ม." : "ซม.";
const LABELS: Array<[SizeLabel, string]> = [["กว้าง", String.raw`กว้าง|(?<![A-Za-z])(?:W|Width)(?![A-Za-z])`], ["ยาว", String.raw`ยาว|(?<![A-Za-z])(?:L|Length)(?![A-Za-z])`],
  ["ลึก", String.raw`ลึก|(?<![A-Za-z])(?:D|Depth)(?![A-Za-z])`], ["สูง", String.raw`สูง|หนา|(?<![A-Za-z])(?:H|Height|Thickness)(?![A-Za-z])`]];
const HEADER_TOKEN: Record<string, SizeLabel> = { "กว้าง": "กว้าง", "ก": "กว้าง", "w": "กว้าง", "ยาว": "ยาว", "ย": "ยาว", "l": "ยาว", "ลึก": "ลึก", "ล": "ลึก", "d": "ลึก", "สูง": "สูง", "ส": "สูง", "h": "สูง" };
const plausible = (values: number[]) => values.every(v => v >= 1 && v <= 400) && values.some(v => v >= 30);

/** Width, length (or depth) and height as the listing writes them, or null when it gives no clear size. Never guessed. */
export function furnitureDimensions(text: string): Dimensions | null {
  const lines = text.normalize("NFC").split(/\n+/).map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    // "กว้าง 100 ยาว 200 สูง 70 ซม." / "W100 x D60 x H75 cm"
    const found: Dimensions["parts"] = [];
    let unit: Dimensions["unit"] | null = null;
    for (const [label, re] of LABELS) {
      const m = new RegExp(String.raw`(?:${re})\s*[:：=]?\s*(?:ประมาณ\s*)?${DIM_NUM}\s*(?:${DIM_UNIT})?`, "i").exec(line);
      if (!m || found.some(p => p.label === label)) continue;
      if (label === "ลึก" && found.some(p => p.label === "ยาว")) continue;
      found.push({ label, value: m[1] }); unit ??= toUnit(m[2]);
    }
    if (found.length >= 2) {
      unit ??= toUnit(new RegExp(DIM_UNIT, "i").exec(line)?.[1]);
      if (!unit && plausible(found.map(p => Number(p.value)))) unit = "ซม.";
      if (unit) {
        const order: SizeLabel[] = ["กว้าง", "ยาว", "ลึก", "สูง"];
        return { parts: found.sort((a, b) => order.indexOf(a.label!) - order.indexOf(b.label!)), unit };
      }
    }
    // "200x100x70 ซม." with an optional header "(ยาว x กว้าง x สูง)" / "กxยxส" / "WxDxH" on the same line.
    const dims = new RegExp(String.raw`${DIM_NUM}\s*[x×*]\s*${DIM_NUM}(?:\s*[x×*]\s*${DIM_NUM})?\s*(?:${DIM_UNIT})?`, "i").exec(line);
    if (dims) {
      const values = [dims[1], dims[2], dims[3]].filter((v): v is string => !!v);
      const u = toUnit(dims[4]) ?? toUnit(new RegExp(DIM_UNIT, "i").exec(line.slice(dims.index))?.[1]) ?? (values.length === 3 && plausible(values.map(Number)) && /ขนาด|size/i.test(line) ? "ซม." : null);
      if (!u) continue;
      const header = /(กว้าง|ยาว|ลึก|สูง|ก|ย|ล|ส|W|L|D|H)\s*[x×*]\s*(กว้าง|ยาว|ลึก|สูง|ก|ย|ล|ส|W|L|D|H)(?:\s*[x×*]\s*(กว้าง|ยาว|ลึก|สูง|ก|ย|ล|ส|W|L|D|H))?(?![0-9])/i.exec(line.replace(dims[0], " "));
      const labels = header ? [header[1], header[2], header[3]].filter(Boolean).map(t => HEADER_TOKEN[t!.toLowerCase()]) : [];
      const named = labels.length === values.length && new Set(labels).size === labels.length;
      return { parts: values.map((value, i) => ({ label: named ? labels[i] : null, value })), unit: u };
    }
  }
  return null;
}
const UNIT_SAID: Record<Dimensions["unit"], string> = { "ซม.": "เซนติเมตร", "ม.": "เมตร", "มม.": "มิลลิเมตร" };
const LABEL_EN: Record<SizeLabel, string> = { "กว้าง": "width", "ยาว": "length", "ลึก": "depth", "สูง": "height" };
/** Spoken: "ขนาด กว้าง 100 ยาว 200 สูง 70 เซนติเมตร" (unlabelled numbers keep the listing's order: "200 คูณ 100 คูณ 70"). */
export const dimensionsSaid = (d: Dimensions) => d.parts.every(p => p.label)
  ? `ขนาด ${d.parts.map(p => `${p.label} ${p.value}`).join(" ")} ${UNIT_SAID[d.unit]}` : `ขนาด ${d.parts.map(p => p.value).join(" คูณ ")} ${UNIT_SAID[d.unit]}`;
/** Written: "ขนาด กว้าง 100 × ยาว 200 × สูง 70 ซม." (the caption line and the fact kept with the clip). */
export const dimensionsWritten = (d: Dimensions) => `ขนาด ${d.parts.map(p => p.label ? `${p.label} ${p.value}` : p.value).join(" × ")} ${d.unit}`;
/** For the video maker: "width 100 cm × length 200 cm × height 70 cm". */
export function dimensionsEnglish(d: Dimensions) {
  const unit = d.unit === "ม." ? "m" : d.unit === "มม." ? "mm" : "cm";
  return d.parts.every(p => p.label) ? d.parts.map(p => `${LABEL_EN[p.label!]} ${p.value} ${unit}`).join(" × ") : `${d.parts.map(p => p.value).join(" × ")} ${unit}`;
}
const toCm = (d: Dimensions, v: string) => Number(v) * (d.unit === "ม." ? 100 : d.unit === "มม." ? 0.1 : 1);

/** The first line after the opening, so a long prompt never loses it. The short Meta AI prompt reads its first word. */
/**
 * 30 Dec (Cheerlux C10NE Pro projector): a table-sized product's own measurements from the listing, for the SIZE line
 * only (never spoken, never a fact). A line about the picture, the screen or the resolution ("ฉายภาพ 120 นิ้ว",
 * "1920x1080") is not the product's size; nothing over 150 cm counts.
 */
const NOT_BODY = /ความละเอียด|resolution|pixel|\bpx\b|\d{3,4}\s*[x×*]\s*\d{3,4}\s*p\b|ฉาย|จอภาพ|หน้าจอ|ขนาดภาพ|\bscreen\b|\bimage\b|\bthrow\b|ระยะ|กล่อง|แพ็คเกจ|package|\bbox\b/i;
export function bodySize(facts: string[]): Dimensions | null {
  for (const line of facts.join("\n").normalize("NFC").split(/\n+/)) {
    if (NOT_BODY.test(line)) continue;
    const d = furnitureDimensions(line);
    if (d && d.parts.length >= 2 && d.parts.every(p => toCm(d, p.value) > 0 && toCm(d, p.value) <= 150)) return d;
  }
  return null;
}
export function sizeLine(size: ProductSize, person: boolean, title = "", exact?: Dimensions | null) {
  // 17 Dec (Lucky): furniture with its listed width × length × height keeps exactly those proportions.
  const scale = size === "LARGE" ? ` ${exact ? `Real size from the listing: ${dimensionsEnglish(exact)} (${bodyScale(Math.max(...exact.parts.map(p => toCm(exact, p.value))))}); keep exactly these proportions.` : scaleFor(title)}` : "";
  // 27 Dec (Acer OSK221: a soundbar came out as a short portable speaker held in one hand): a soundbar is a long, low
  // bar that lies under a TV.
  if (SOUNDBAR.test(title)) return `SIZE: LONG. The product is a long, slim, low soundbar ${exact ? `of the listing's real size, ${dimensionsEnglish(exact)}` : "with the same length and proportions as in the listing photo"}, exactly the bar shape of the listing photo, lying flat on a TV cabinet right under a TV${person ? "; the presenter stands beside it, does not hold or lift it, only points at it and touches it" : "; nobody holds or lifts it"}. Never a short or round portable speaker, never held in a hand.`;
  if (size === "LARGE" && isBedding(title)) return `SIZE: LARGE. The product is shown at real-life scale${person ? " next to the presenter" : ""}, spread neatly over a whole full-size bed exactly as in the listing photo; ${person ? "the presenter does not hold or lift it, only points at it and touches it" : "nobody holds or lifts it"}.${scale} True real-world size, never folded up, never in a box, bag or package, never held up to the camera.`;
  if (size === "LARGE") return `SIZE: LARGE. The product is shown at real-life scale${person ? " next to the presenter" : ""}, standing where it belongs (on the floor or its stand); ${person ? "the presenter does not hold or lift it, only points at it and touches it" : "nobody holds or lifts it"}.${scale} True real-world size, never miniature, never shrunk to fit her hands or a tabletop; a floor item stands on the floor, never on a table.`;
  if (size === "SMALL") return `SIZE: SMALL. A small item at its true real-life size, held in ${person ? "the presenter's hand" : "one hand"}.`;
  // 27 Dec (Acer: a product of no known size came out held up in one hand): it stays where it is used, never held up.
  return `SIZE: MEDIUM. Shown at its true real-life size${exact ? ` (real size from the listing: ${dimensionsEnglish(exact)})` : ""} and in the exact shape and proportions of the listing photo; it rests where it is used${person ? ", beside the presenter, who touches it" : ", a hand touches it"}, never held up to the camera. True real-world size, never miniature, never shrunk.`;
}

/**
 * 12 Dec (Lucky: still smaller than the real thing): the size said against the presenter's body (she is about 160 cm),
 * from real numbers in the name when there are any (W×D×H, screen or suitcase inches, feet, metres), otherwise from what
 * that kind of product usually is. Never a number the product does not give.
 */
const bodyScale = (cm: number) => cm >= 165 ? "longer than she is tall" : cm >= 120 ? "almost as long as she is tall" : cm >= 80 ? "reaching about her waist if stood on end" : cm >= 45 ? "wider than her shoulders" : "about the length of her forearm";
export function scaleFor(title: string) {
  const text = title.normalize("NFC");
  const body = bodyScale;
  const dims = text.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)(?:\s*[x×*]\s*(\d+(?:\.\d+)?))?\s*(ซม|cm|เซน|เมตร|m(?![a-z]))/i);
  if (dims) {
    const toCm = (v: string) => Number(v) * (/เมตร|^m$/i.test(dims[4]) ? 100 : 1);
    const widest = Math.max(...[dims[1], dims[2], dims[3]].filter(Boolean).map(v => toCm(v!)));
    return `Its real size is ${[dims[1], dims[2], dims[3]].filter(Boolean).join(" x ")} ${/เมตร|^m$/i.test(dims[4]) ? "m" : "cm"}: ${body(widest)}.`;
  }
  const inch = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:นิ้ว|inch|")/gi)].filter(m => !/ใส่|laptop|แล็ปท็อป|แล็ปท้อป|โน้ตบุ๊ก|notebook/i.test(text.slice(Math.max(0, m.index! - 14), m.index))).map(m => Number(m[1]));
  const list = text.match(/(\d+(?:\/\d+)+)\s*(?:นิ้ว|inch)/i);
  // 28 Dec 22:45 (c9a65bfd): a TV stand, wall mount or remote is not the screen it holds.
  if (/ทีวี|โทรทัศน์|\btv\b|จอ|monitor|มอนิเตอร์/i.test(text) && inch.length && !/^(?:ขา|ชั้น|ตู้|โต๊ะ|รีโม|แท่น|เคส|ฟิล์ม|กระจก|ฝา|สาย)/.test(productNoun(text))) {
    const wide = Math.round(Math.max(...inch) * 2.54 * 0.87 / 5) * 5;
    return `The ${Math.max(...inch)}-inch screen is about ${wide} cm wide, ${wide >= 90 ? "far wider than her shoulders" : "wider than her shoulders"}.`;
  }
  if (/กระเป๋าเดินทาง|luggage|suitcase|carry\s*on/i.test(text)) {
    const n = list ? Number(list[1].split("/")[0]) : inch[0];
    if (n) return `A ${n}-inch suitcase is about ${Math.round(n * 2.54)} cm tall, ${n >= 26 ? "reaching her hip" : n >= 22 ? "reaching her mid-thigh" : "reaching her knee"}, standing on its wheels on the floor.`;
    return "A wheeled suitcase standing on the floor, reaching about her thigh.";
  }
  if (isBedding(text)) return "Bedding covering a whole bed about 2 m long, longer than she is tall; she sits on the edge of the bed and smooths the fabric with her hand.";
  if (/เครื่องสั่น|vibration|แผ่นสั่น/i.test(text)) return "A floor platform about 70 cm long and only ankle-high; she can stand on it with both feet, it is never a small tray.";
  if (/โซฟา|sofa/i.test(text)) return "About 180-200 cm long, longer than she is tall, the seat at her knee height.";
  if (/เตียง|ที่นอน|mattress|ฟูก/i.test(text)) return "About 2 m long, longer than she is tall, lying flat on the floor or a bed frame.";
  if (/ลู่วิ่ง|treadmill/i.test(text)) return "About 1.5 m long, its handrails at her waist.";
  if (/จักรยาน|bicycle|\bbike\b/i.test(text)) return "Its handlebars at her waist height.";
  if (/ตู้เย็น/i.test(text)) return "About as tall as her shoulders or taller.";
  if (/เครื่องซักผ้า|เครื่องอบผ้า/i.test(text)) return "About waist-high.";
  if (/เครื่องชั่ง|body\s*scale/i.test(text)) return "A flat floor scale about 30 cm across; she can stand on it.";
  if (/พัดลม|เครื่องฟอกอากาศ|air\s*purifier/i.test(text)) return "Standing on the floor, about waist-high.";
  if (/เก้าอี้|chair/i.test(text)) return "Its seat at her knee height.";
  if (/โต๊ะ|\bdesk\b/i.test(text)) return "Its top at her waist height.";
  if (/ตู้|ชั้นวาง|shelf/i.test(text)) return "Taller than her waist.";
  return "Its true size against her body, as it really is.";
}

/** 28 Dec (60 s clip): framings for a medium product that stays where it is used (never held up, never in the hands). */
const STILL_FRAMING: Partial<Record<ShotRole, string>> = {
  PRESENTER: "vertical medium shot of the presenter beside the product, the presenter's face in the upper third and the product resting on the surface in the lower third, both sharp",
  PRESENTER_CLOSE: "medium shot of the presenter beside the product, which rests on the surface facing the camera, a little empty space at the bottom of the frame for the end caption",
  LIFESTYLE: "medium-wide shot showing the whole upper body and the room around the person, the product clearly visible beside the person where it is used",
};
/**
 * 30 Dec (Cheerlux C10NE Pro, job ff96c771): the phone makes its clip from a take's prompt saved when the library clip
 * was made, so a size read wrongly then is carried along. Only the size facts are brought up to date: the SIZE line,
 * and for a product that now rests where it is used, the framings that held it up. Nothing else in the prompt changes.
 */
export function currentSize(prompt: string, title: string, category?: string | null) {
  const size = productSize(title, category);
  const lines = prompt.split("\n"), at = lines.findIndex(l => /^SIZE: (SMALL|MEDIUM|LARGE)\./.test(l));
  if (at < 0 || lines[at].startsWith(`SIZE: ${size}.`) || SOUNDBAR.test(title)) return prompt;
  const was = lines[at];
  lines[at] = sizeLine(size, lines.some(l => l.startsWith("PERSON:")), title);
  // The saved prompt was already cut to fit Meta AI: a longer size line takes its short form.
  if (prompt.length - was.length + lines[at].length > META_PROMPT_MAX && size === "MEDIUM") lines[at] = "SIZE: MEDIUM. True real-life size and the listing photo's exact shape; it rests where it is used, never held up to the camera.";
  let text = lines.join("\n");
  const bare = (f: string) => f.replace(/, both sharp$/, "");
  if (size === "MEDIUM") for (const [role, still] of Object.entries(STILL_FRAMING)) text = text.split(bare(ROLE_SHOT[role as ShotRole].framing)).join(bare(still!));
  return text;
}
export function metaShotPrompt(input: { title: string; style: SetStyle; role: ShotRole; position: number; total: number; narration: string; presenter?: string; pose?: string; nextRole?: ShotRole;
  category?: string | null; exactSize?: Dimensions | null; details?: string[]; size?: ProductSize; still?: boolean; reels?: boolean; beauty?: boolean; problem?: string; boxed?: boolean }) {
  const shot = ROLE_SHOT[input.role], s = input.style, first = input.position === 0, last = input.position === input.total - 1;
  const person = PERSON_ROLES.includes(input.role) && input.presenter;
  const talking = person && input.role !== "LIFESTYLE";
  const voice = /\bman\b/.test(input.presenter ?? "") ? "male" : "female";
  const size = input.size ?? productSize(input.title, input.category);
  // 28 Dec (60 s clip): a medium product is never held up (SIZE), so its SHOT keeps it resting where it is used too.
  const still = input.still && size === "MEDIUM";
  // 28 Dec (sample d35b0f08: speech ran to 9.6 s, past the 9 s cut, and its first 0.75 s is trimmed): the 60 s takes talk from about 1 s to 8.6 s.
  const pace = input.reels ? " Start talking at about second 1 and finish by about second 8.6, then a calm closed-mouth smile to the end: no laughing." : "";
  // 28 Dec (sample: another person's hands and a pink sleeve in the hands-only takes): the hands are the presenter's own.
  const clothes = /wearing [^;.]+/.exec(input.presenter ?? "")?.[0];
  const parts = [
    `Real-looking vertical 9:16 video, 10 seconds, one continuous take, filmed on a phone like a genuine TikTok product review of ${shorten(input.title, 80)}.`,
    productLookLine(input.title),
    talking
      ? `SPEECH, THAI ONLY: the presenter talks to the camera in Thai (ภาษาไทย), lip-synced, natural ${voice} voice with a native Bangkok Thai accent, lively and casual like a young Thai TikToker talking to a friend. The presenter says exactly this Thai line and nothing else: "${input.narration}". Never English or any other language.${pace || " Speak at a relaxed, steady pace from the first second to about second 9.5, filling the whole clip: no long pause, no silence and no laughing at the end."} No music.`
      : `VOICE-OVER, THAI ONLY: a natural ${voice} Thai voice (ภาษาไทย, native Bangkok accent) says exactly this Thai line and nothing else: "${input.narration}". Never English or any other language.${person ? " The person's mouth stays closed." : ""}${input.reels ? pace.replace("Start talking", "The voice starts").replace("and finish by", "and finishes by").replace(", then a calm closed-mouth smile to the end: no laughing", ": no laughing") : " The voice talks at a relaxed, steady pace from the first second to about second 9.5: no long pause, no silence and no laughing at the end."} Soft room sound, no music.`,
    input.problem ? `SIZE: the product is not used yet: it rests at its true size, small and out of focus at the side of the frame.` : sizeLine(size, !!person, input.title, input.exactSize),
    ...(input.details?.length ? [productDetailsLine(input.details)] : []),
    ...(person ? [`PERSON: ${input.presenter}; a real, good-looking ${ageWords(input.presenter)} with an attractive face, natural skin and genuine expressions, not stiff posing.`] : []),
    `PLACE: ${s.set}; only one small prop to the side: ${oneProp(s.props)}. ${s.lighting}; ${s.palette}. A real, tidy place, not a studio backdrop: ${CLEAN_SET}.${size === "LARGE" ? " Open floor space where the product stands at its real size." : ""}`,
    // 28 Dec (sample: four different kitchens and a beauty live-stream room): one fixed place, never a presenter photo's room.
    ...(input.reels ? [`ONE PLACE: every shot of this advert is in this exact same place, the same surfaces, wall and light; never another room, a shop or a live-stream room, never the background of a presenter photo earlier in this chat.`] : []),
    ...(input.reels && !person && input.presenter ? [`HANDS: the presenter's own hands and sleeves, face out of frame${clothes ? `, ${clothes}` : ", in the presenter's clothes"}; never another person's hands or clothes.`] : []),
    // 28 Dec (sample: "KAKA CACAO" drawn large at the top in two takes): the printed words keep the photo's layout.
    // 28 Dec: skin care and make-up never show a before/after.
    ...(input.beauty ? ["SKIN: the face and skin look exactly the same in every shot: no before/after change, no glow or blemish appearing or disappearing."] : []),
    ...(input.reels ? ["PRINT: the product's printed words keep exactly the photo's layout and sizes (which word is biggest and where); never re-letter it or enlarge the brand name."] : []),
    // 28 Dec (Lucky's example ad, step 1): the presenter tells the problem, the product not in use yet.
    input.problem
      ? `SHOT: vertical medium close-up of the presenter from the chest up, face in the upper third; the presenter is ${input.problem}, talking to the camera; the product is not held. Camera: handheld phone-selfie feel at eye level, a slow gentle push-in. Moving from the first frame.`
      : size === "LARGE"
      ? `SHOT: ${person ? "vertical medium-wide shot, the presenter and the whole product in frame at true scale; the presenter stands or sits beside it, gestures and points toward it while talking to the camera" : "the product standing in its place at full real size, nobody lifting it"}. Camera: a slow, smooth glide past the product at eye level. Moving from the first frame${first ? "; the very first second grabs attention" : ""}.`
      : `SHOT: ${still ? STILL_FRAMING[input.role] ?? shot.framing : input.still && input.role === "LIFESTYLE" ? shot.framing.replace(" in the hands", "") : shot.framing}. ${input.role === "LIFESTYLE" && input.pose ? `The presenter is ${input.pose}.` : still ? `The product rests on the surface where it is used; ${person ? "the presenter's hand" : "a hand"} touches it and points to it${person ? " while talking" : ""}, never lifting it up to the camera.${person ? "" : " Hands only, no face: natural hands, short clean nails."}` : person ? ACTIONS[shot.action].en.replace(/^a hand|^two hands|^one hand/i, "The presenter's hand") + "." : `${ACTIONS[shot.action].en}. Hands only, no face: natural hands, short clean nails.`} Camera: ${shot.camera}. Moving from the first frame${first ? "; the very first second grabs attention" : ""}.`,
    ...(input.total > 1 ? [`Part ${input.position + 1} of ${input.total} of one advert: the same person and clothes, another spot in the same place (not far away)${last ? "; end on a calm smile with the product facing the camera" : ""}.`] : []),
    "AVOID: captions, subtitles or any on-screen text, watermarks, price tags, a second product or person, changes to the product, a box or package, extra accessories, distorted hands.",
  ];
  // Long product titles, set notes or size lines: the least important parts give way first, one at a time, never the
  // spoken line, the size or the shot (12 Dec: the shot line was cut off).
  const cuts: Array<(p: string) => string> = [
    p => p.startsWith("ONE PLACE: ") ? "ONE PLACE: every shot in this exact same place; never another room or a presenter photo's background." : p,
    p => p.startsWith("PRINT: ") ? "PRINT: printed words keep the photo's exact layout and sizes; never re-lettered." : p,
    // The words themselves carry the casual tone; its description gives way first.
    p => p.startsWith("SPEECH") ? p.replace(" like a young Thai TikToker talking to a friend", "") : p,
    p => p.startsWith("AVOID: ") ? "" : p,
    p => p.startsWith("PRODUCT DETAILS") ? p.replace(/: (.*)\.$/, (_, list: string) => `: ${list.split(" · ").slice(0, 2).join(" · ")}.`) : p,
    p => p.startsWith("PLACE: ") ? `PLACE: ${s.set}; a real, tidy place, clean and uncluttered, background blurred, the product the clear hero.${size === "LARGE" ? " Open floor space where the product stands at its real size." : ""}` : p,
    p => p.startsWith("PERSON: ") ? p.replace(/; a real, good-looking [^.]*\./, ".") : p,
    p => p.startsWith("PLACE: ") ? `PLACE: ${s.set.split(",")[0]}; tidy, uncluttered.` : p,
    p => p.startsWith("Real-looking") ? p.replace(shorten(input.title, 80), shorten(input.title, 36)) : p,
    // 27 Dec (BAGSMART: a beauty shelf in take 1, a pet-shop shelf in take 2): the takes keep one person and one place.
    p => p.startsWith("Part ") ? p.replace(": the same person and clothes, another spot in the same place (not far away)", ": same person, clothes and place") : p,
    p => p.startsWith("Part ") && !last ? p.replace(/^Part \d+ of \d+ of one advert: /, "").replace(/^same/, "Same") : p,
    p => p.startsWith("PRODUCT DETAILS") ? "" : p,
    p => p.startsWith("SHOT: ") ? p.replace("; the very first second grabs attention", "") : p,
    // 26 Dec: the product line grew (one colour, never the banner); the pacing words give way before the shot is cut.
    p => /^(SPEECH|VOICE-OVER)/.test(p) ? p.replace(/ (Speak|The voice talks) at a relaxed, steady pace from the first second to about second 9\.5[^.]*\./, " Talk steadily to about second 9.5: no silence and no laughing at the end.") : p,
    p => p.startsWith("PRODUCT: ") ? p.replace(", buttons, printed text and proportions", " and printed text") : p,
    p => p.startsWith("PRODUCT: ") ? p.replace(/: the same shape[^]*$/, ", never a generic look-alike: the photo's exact shape, proportions, colours and logo, unchanged all clip, no added text; only the main product in one colour, never the banner, a box or a printed card.") : p,
    p => p.startsWith("Real-looking") ? "Real-looking vertical 9:16 phone video, 10 seconds, one continuous take, like a genuine TikTok product review." : p,
    p => p.startsWith("SPEECH") ? p.replace(/ voice with a native Bangkok Thai accent, lively and casual\./, " voice, native Bangkok accent.") : p,
    p => p.startsWith("SHOT: ") ? p.replace("Camera: a slow, smooth glide past the product at eye level.", "Camera: a slow glide at eye level.").replace(/, both sharp\./, ".") : p,
    p => p.startsWith("PRODUCT: ") ? p.replace(/ from the attached photo[^]*$/, " from the photo: the main product only, one colour, its exact shape, colours and logo all clip, no added text, never the banner or a box.") : p,
    // 28 Dec (60 s clip): its own lines give way last, before anything is cut off at the end.
    p => p.startsWith("HANDS: ") ? "HANDS: only the presenter's own hands and sleeves." : p,
    p => p.startsWith("ONE PLACE: ") ? "ONE PLACE: this exact same place in every shot." : p,
    p => p.startsWith("PRINT: ") ? "" : p,
  ];
  // 28 Dec (dry run: the photo shows the box, the prompt said "never a box"): a pack's box or sachet is the product when pictured.
  const boxed = (p: string) => !input.boxed ? p : p.replace("never the banner, a box or a printed card.", "never the banner or a printed card; its box or sachet as in the photo is the product.")
    .replace("never the banner or a box.", "never the banner; its box or sachet as in the photo is the product.").replace(", a box or package,", ",");
  let kept = parts.map(boxed), text = kept.join("\n");
  for (const cut of cuts) {
    if (text.length <= META_PROMPT_MAX) break;
    kept = kept.map(cut).map(boxed).filter(Boolean);
    text = kept.join("\n");
  }
  return text.length > META_PROMPT_MAX ? text.slice(0, META_PROMPT_MAX) : text;
}

/**
 * 13 Dec (Lucky's example, "เตาอบไฟฟ้า Seagull 60 ลิตร"): the post text is only the product, its details, an ad line and
 * tags that fit the product. Line 1 = Thai product type + brand + model/size, line 2 = who it suits + the main fact,
 * line 3 = one or two more facts + what they give, line 4 = 4-6 tags (#brand #type + use tags). Nothing else: no hook,
 * no "comment below", no basket line, no store tags. Facts come from the listing only (already screened), never invented.
 */
interface ProductKind { re: RegExp; type: string; who: string; benefit: string; tags: string[] }
const KINDS: ProductKind[] = [
  { re: /เตาอบ|oven/i, type: "เตาอบไฟฟ้า", who: "สายอบขนมหรือทำอาหารต้องจัด", benefit: "ใช้งานง่าย ตอบโจทย์เมนูอบย่าง", tags: ["#เตาอบไฟฟ้า", "#เตาอบขนม", "#เครื่องครัว", "#เบเกอรี่โฮมเมด"] },
  { re: /หม้อทอด|air\s*fryer/i, type: "หม้อทอดไร้น้ำมัน", who: "สายทำอาหารง่าย ๆ ที่บ้านต้องมี", benefit: "ทำเมนูทอดได้สะดวกในครัว", tags: ["#หม้อทอดไร้น้ำมัน", "#เครื่องครัว", "#เมนูง่ายๆ", "#ทำอาหารที่บ้าน"] },
  // 27 Dec: a straightener, coffee and an air conditioner were captioned "สินค้า" / "ของกิน" without saying what they are.
  { re: /หนีบผม|ที่หนีบ|straighten/i, type: "เครื่องหนีบผม", who: "สาว ๆ ที่อยากทำผมตรงเองที่บ้าน", benefit: "จัดทรงผมได้เองทุกวัน", tags: ["#เครื่องหนีบผม", "#ที่หนีบผม", "#ทำผมเอง", "#จัดแต่งทรงผม"] },
  { re: /กาแฟ|coffee/i, type: "กาแฟ", who: "สายกาแฟต้องลอง", benefit: "ชงดื่มได้ทุกวัน", tags: ["#กาแฟ", "#คอกาแฟ", "#กาแฟสำเร็จรูป", "#ของกิน"] },
  { re: /แอร์(?!ไลน์)|เครื่องปรับอากาศ|air\s*condition/i, type: "แอร์", who: "คนขี้ร้อนต้องมีไว้ในห้อง", benefit: "เย็นสบายได้ทุกวัน", tags: ["#แอร์", "#เครื่องปรับอากาศ", "#เครื่องใช้ไฟฟ้า", "#คลายร้อน"] },
  { re: /ไดร์|ไดร์เป่าผม|หวีไดร์|air\s*styler|hair\s*dryer|ม้วนผม|ยืดผม/i, type: "ไดร์เป่าผม", who: "สาว ๆ ที่อยากทำผมเองที่บ้าน", benefit: "จัดทรงผมได้หลายแบบในเครื่องเดียว", tags: ["#ไดร์เป่าผม", "#หวีไดร์", "#ทำผมเอง", "#จัดแต่งทรงผม"] },
  { re: /น้ำหอม|perfume|parfum|cologne/i, type: "น้ำหอม", who: "คนรักกลิ่นหอมต้องมีติดตัว", benefit: "พกง่าย ฉีดได้ทุกวัน", tags: ["#น้ำหอม", "#กลิ่นหอม", "#น้ำหอมพกพา", "#ของใช้ผู้หญิง"] },
  { re: /กระเป๋าเดินทาง|luggage|suitcase|carry\s*on/i, type: "กระเป๋าเดินทาง", who: "สายเที่ยวต้องมีติดบ้าน", benefit: "จัดของง่าย พร้อมออกเดินทาง", tags: ["#กระเป๋าเดินทาง", "#ของใช้เดินทาง", "#เที่ยว", "#เดินทาง"] },
  { re: /โซฟาเบด|sofa\s*bed/i, type: "โซฟาเบด", who: "คนห้องไม่ใหญ่ที่อยากได้ทั้งที่นั่งและที่นอน", benefit: "ใช้ได้ทั้งนั่งเล่นและนอนพัก", tags: ["#โซฟาเบด", "#เฟอร์นิเจอร์", "#แต่งบ้าน", "#ของแต่งห้อง"] },
  { re: /โซฟา|sofa/i, type: "โซฟา", who: "คนที่อยากได้มุมนั่งเล่นสบาย ๆ", benefit: "เข้ากับห้องนั่งเล่นได้ง่าย", tags: ["#โซฟา", "#เฟอร์นิเจอร์", "#แต่งบ้าน", "#ห้องนั่งเล่น"] },
  { re: /เครื่องสั่น|เครื่องเขย่า|vibration\s*plate/i, type: "เครื่องออกกำลังกายแบบยืน", who: "สายออกกำลังกายที่บ้าน", benefit: "ยืนใช้งานได้ในบ้าน ไม่ต้องออกไปฟิตเนส", tags: ["#เครื่องสั่น", "#ออกกำลังกายที่บ้าน", "#อุปกรณ์ออกกำลังกาย", "#ฟิตเนส"] },
  { re: /เครื่องฟอกอากาศ|air\s*purifier/i, type: "เครื่องฟอกอากาศ", who: "คนที่อยากได้อากาศสะอาดในห้อง", benefit: "เปิดใช้ได้ทุกวันในบ้าน", tags: ["#เครื่องฟอกอากาศ", "#PM25", "#เครื่องใช้ไฟฟ้า", "#ของใช้ในบ้าน"] },
  { re: /พัดลม|\bfan\b/i, type: "พัดลม", who: "คนขี้ร้อนต้องมีไว้ในห้อง", benefit: "เปิดใช้ได้ทุกวัน", tags: ["#พัดลม", "#เครื่องใช้ไฟฟ้า", "#ของใช้ในบ้าน", "#คลายร้อน"] },
  { re: /เครื่องดูดฝุ่น|vacuum/i, type: "เครื่องดูดฝุ่น", who: "สายรักบ้านสะอาด", benefit: "ทำความสะอาดบ้านได้สะดวก", tags: ["#เครื่องดูดฝุ่น", "#ทำความสะอาดบ้าน", "#ของใช้ในบ้าน", "#เครื่องใช้ไฟฟ้า"] },
  { re: /หม้อหุงข้าว|rice\s*cooker/i, type: "หม้อหุงข้าว", who: "ครัวไหนก็ต้องมี", benefit: "หุงข้าวได้สะดวกทุกวัน", tags: ["#หม้อหุงข้าว", "#เครื่องครัว", "#เครื่องใช้ไฟฟ้า", "#ของใช้ในบ้าน"] },
  // 27 Dec: "เครื่องปั่นจักรยาน" (RIFOAM exercise bike) got a blender's caption: a bike is an exercise machine, never a blender.
  { re: /จักรยานออกกำลังกาย|จักรยานฟิตเนส|จักรยานปั่นในบ้าน|เครื่องปั่นจักรยาน|spinning\s*bike|exercise\s*bike|spin\s*bike/i, type: "จักรยานออกกำลังกาย", who: "สายออกกำลังกายที่บ้าน", benefit: "ปั่นได้ทุกวันในบ้าน ไม่ต้องออกไปฟิตเนส", tags: ["#จักรยานออกกำลังกาย", "#ออกกำลังกายที่บ้าน", "#อุปกรณ์ออกกำลังกาย", "#ฟิตเนส"] },
  { re: /เครื่องปั่น(?!จักรยาน)|blender/i, type: "เครื่องปั่น", who: "สายทำน้ำผลไม้และสมูทตี้", benefit: "ปั่นได้หลายเมนูในเครื่องเดียว", tags: ["#เครื่องปั่น", "#เครื่องครัว", "#สมูทตี้", "#ทำอาหารที่บ้าน"] },
  { re: /กระทะ|หม้อ(?!ทอด|หุง)|pan\b|pot\b/i, type: "เครื่องครัว", who: "สายทำอาหารเองที่บ้าน", benefit: "ใช้ทำอาหารได้ทุกวัน", tags: ["#เครื่องครัว", "#ทำอาหารที่บ้าน", "#ของใช้ในครัว", "#ครัวบ้านๆ"] },
  { re: /smart\s*tv|ทีวี|โทรทัศน์|\btv\b/i, type: "สมาร์ททีวี", who: "สายดูหนังดูซีรีส์ที่บ้าน", benefit: "ดูได้ทั้งหนังและซีรีส์บนจอใหญ่", tags: ["#สมาร์ททีวี", "#ทีวี", "#เครื่องใช้ไฟฟ้า", "#ดูหนังที่บ้าน"] },
  { re: /หูฟัง|earbuds?|headphones?/i, type: "หูฟัง", who: "สายฟังเพลงระหว่างวัน", benefit: "พกไปฟังได้ทุกที่", tags: ["#หูฟัง", "#หูฟังไร้สาย", "#แกดเจ็ต", "#ฟังเพลง"] },
  { re: /ลำโพง|speaker/i, type: "ลำโพง", who: "สายฟังเพลงเสียงดี", benefit: "เปิดเพลงได้ทั้งในบ้านและนอกบ้าน", tags: ["#ลำโพง", "#ลำโพงบลูทูธ", "#แกดเจ็ต", "#ฟังเพลง"] },
  { re: /พาวเวอร์แบงค์|power\s*bank|แบตสำรอง/i, type: "แบตสำรอง", who: "คนใช้มือถือทั้งวัน", benefit: "พกติดกระเป๋าไว้ชาร์จระหว่างวัน", tags: ["#พาวเวอร์แบงค์", "#แบตสำรอง", "#แกดเจ็ต", "#ของใช้ไอที"] },
  { re: /นาฬิกา|watch/i, type: "นาฬิกา", who: "คนที่อยากได้นาฬิกาใส่ทุกวัน", benefit: "ใส่ได้หลายลุค", tags: ["#นาฬิกา", "#นาฬิกาข้อมือ", "#แฟชั่น", "#เครื่องประดับ"] },
  // 27 Dec: a bedding set ("ชุดเครื่องนอน … ผ้านวม") is bedding, before a mattress.
  { re: /ชุดเครื่องนอน|ชุดผ้าปู|ผ้าปูที่นอน|ผ้านวม|ปลอกหมอน|bedding|duvet/i, type: "ชุดเครื่องนอน", who: "คนที่อยากได้ห้องนอนน่านอน", benefit: "นอนสบายได้ทุกคืน", tags: ["#ชุดเครื่องนอน", "#ผ้าปูที่นอน", "#ผ้านวม", "#ห้องนอน"] },
  { re: /ที่นอน|mattress/i, type: "ที่นอน", who: "คนที่อยากนอนสบายขึ้น", benefit: "เหมาะกับห้องนอนทุกแบบ", tags: ["#ที่นอน", "#ห้องนอน", "#แต่งบ้าน", "#ของใช้ในบ้าน"] },
  { re: /หมอน|pillow/i, type: "หมอน", who: "คนที่อยากนอนสบาย", benefit: "ใช้ได้ทุกคืน", tags: ["#หมอน", "#ห้องนอน", "#ของใช้ในบ้าน", "#นอนสบาย"] },
  { re: /รองเท้า|shoes?|sneakers?/i, type: "รองเท้า", who: "คนที่อยากได้รองเท้าใส่ทุกวัน", benefit: "ใส่ได้หลายโอกาส", tags: ["#รองเท้า", "#แฟชั่น", "#รองเท้าผ้าใบ", "#แต่งตัว"] },
  { re: /กระเป๋า|bag/i, type: "กระเป๋า", who: "คนที่อยากได้กระเป๋าใช้ทุกวัน", benefit: "ใส่ของจำเป็นได้ครบ", tags: ["#กระเป๋า", "#แฟชั่น", "#กระเป๋าสะพาย", "#แต่งตัว"] },
  { re: /(?<!ตู้)เสื้อ|กางเกง|เดรส|กระโปรง|dress|shirt/i, type: "เสื้อผ้า", who: "คนที่อยากได้ชุดใส่สบาย", benefit: "ใส่ได้หลายโอกาส", tags: ["#เสื้อผ้า", "#แฟชั่น", "#แต่งตัว", "#ชุดใส่สบาย"] },
  { re: /(?<!ค)ลิป|\blip/i, type: "ลิปสติก", who: "สาว ๆ สายแต่งหน้า", benefit: "พกติดกระเป๋าไว้เติมระหว่างวัน", tags: ["#ลิปสติก", "#แต่งหน้า", "#เครื่องสำอาง", "#บิวตี้"] },
  { re: /เซรั่ม|serum|ครีม|cream|โลชั่น|lotion|สกินแคร์|skincare/i, type: "สกินแคร์", who: "สายดูแลตัวเอง", benefit: "ใช้ได้ทุกวันตามขั้นตอนประจำ", tags: ["#สกินแคร์", "#บิวตี้", "#ดูแลตัวเอง", "#ของใช้ผู้หญิง"] },
  { re: /ของเล่น|toy/i, type: "ของเล่น", who: "บ้านที่มีเด็ก ๆ", benefit: "เล่นได้ทั้งในบ้าน", tags: ["#ของเล่น", "#ของเล่นเด็ก", "#แม่และเด็ก", "#ของขวัญ"] },
  { re: /แมว|สุนัข|น้องหมา|ทาสหมา|อาหารหมา|สัตว์เลี้ยง|\bcat\b|\bdog\b|\bpets?\b/i, type: "ของใช้สัตว์เลี้ยง", who: "ทาสหมาทาสแมวต้องมี", benefit: "ใช้กับน้อง ๆ ได้ทุกวัน", tags: ["#สัตว์เลี้ยง", "#ทาสแมว", "#ทาสหมา", "#ของใช้สัตว์เลี้ยง"] },
];
/** English words in titles that are never a brand (they describe the product). */
const NOT_BRAND = /^(super|professional|profesional|usb|usb-c|type-c|led|wifi|wi-fi|bluetooth|wireless|portable|digital|electric|auto|automatic|magnetic|universal|multi|hd|uv|ac|dc|gps|code|new|package|official|store|shop|mall|sale|hot|free|promotion|promo|set|pro|plus|max|mini|series|smart|tv|air|styler|high-speed|high|speed|vibration|plate|front|open|carry|on|in|laptop|tsa|lock|the|and|with|for|ml|cm|mm|kg|w|l|ultra|premium|original|edition|version|type|model|size|color|colour|black|white|pink|blue|g|mg|oz|pcs|mah)\.?$/i;
/** Materials a title names its product by ("โต๊ะสแตนเลส"). */
const MATERIAL = /สแตนเลส|สเตนเลส|อลูมิเนียม|อะลูมิเนียม|ไม้สัก|ไม้ยางพารา|ไม้|เหล็ก|พลาสติก|ไม้ไผ่|หนังแท้|เซรามิก|แก้ว|กระจก/;
const SIZE = /\d+(?:[.,/]\d+)*\s*(?:ลิตร|มล\.?|ml\.?|L\b|นิ้ว|ซม\.?|cm\b|มม\.?|กก\.?|kg\b|กรัม|g\b|วัตต์|W\b|ขวด|ชิ้น|ที่นั่ง)/i;
/** 13 Dec (Lucky: emoji are fine): one that fits the product on the name line, one sparkle on the ad line. */
const KIND_EMOJI: Record<string, string> = {
  "เตาอบไฟฟ้า": "🍰", "หม้อทอดไร้น้ำมัน": "🍗", "ไดร์เป่าผม": "💇‍♀️", "น้ำหอม": "🌸", "กระเป๋าเดินทาง": "🧳", "โซฟาเบด": "🛋️", "โซฟา": "🛋️",
  "เครื่องออกกำลังกายแบบยืน": "💪", "พัดลม": "🌬️", "เครื่องดูดฝุ่น": "🧹", "หม้อหุงข้าว": "🍚", "เครื่องปั่น": "🥤", "จักรยานออกกำลังกาย": "🚴", "เครื่องครัว": "🍳",
  "สมาร์ททีวี": "📺", "หูฟัง": "🎧", "ลำโพง": "🔊", "แบตสำรอง": "🔋", "นาฬิกา": "⌚", "ที่นอน": "🛏️", "หมอน": "🛏️", "รองเท้า": "👟",
  "กระเป๋า": "👜", "เสื้อผ้า": "👗", "ลิปสติก": "💄", "สกินแคร์": "🧴", "ของเล่น": "🧸", "ของใช้สัตว์เลี้ยง": "🐾", "ของกิน": "😋",
  "ชุดเครื่องนอน": "🛏️", "เครื่องฟอกอากาศ": "🌬️", "แอร์": "❄️", "กาแฟ": "☕", "เครื่องหนีบผม": "💇‍♀️",
  "ของใช้เด็ก": "🧸", "บิวตี้": "💄", "แกดเจ็ต": "📱", "แฟชั่น": "👗", "ของใช้ในบ้าน": "🏠",
};
const RESISTS = /(?:กัน|ทนต่อ|ทน|ป้องกัน|ไม่ติด|ไม่เกาะ|ลด)?\s*(?:ไรฝุ่น(?:และ|\s)*)?ขน\s*(?:สัตว์เลี้ยง|แมว|หมา|สุนัข)|pet\s*hair/gi;
/** Leading words of a token that are shop talk or a pack, never the product ("โปรโมชั่นน้ำหอม" → "น้ำหอม"). */
/**
 * 27 Dec (670 real titles: a list of words to skip never ends): the product nouns a caption may open with. The noun is
 * the one of these named first anywhere in the title, glued text included ("JMAX-4PROลำโพงบลูทูธ"); the longest at that
 * place wins ("กระเป๋าเดินทาง" over "กระเป๋า"). Not on the list: the caption opens with the brand and model, no noun.
 */
const NOUNS = `ผ้าเทนเซล เทนเซล ผ้า_Tencel ผ้า_TENCEL Tencel TENCEL กระเป๋าเดินทาง กระเป๋าเป้ กระเป๋าสะพายข้าง กระเป๋าสะพาย กระเป๋าสตางค์ กระเป๋าจัดระเบียบ กระเป๋าเครื่องสำอาง กระเป๋าถือ กระเป๋าผ้า กระเป๋า รองเท้าวิ่ง รองเท้าผ้าใบ รองเท้าแตะ รองเท้าส้นสูง
รองเท้าบูท รองเท้าแฟชั่น รองเท้ากีฬา รองเท้า นาฬิกาข้อมือ นาฬิกาปลุก นาฬิกาแขวน นาฬิกาตั้งโต๊ะ นาฬิกา สมาร์ทวอทช์ เตาอบไฟฟ้า เตาอบ หม้อทอดไร้น้ำมัน หม้อทอด
หม้อหุงข้าว หม้อไฟฟ้า หม้อ กระทะไฟฟ้า กระทะ เครื่องปั่นน้ำผลไม้ เครื่องปั่น เครื่องชงกาแฟ เครื่องบดกาแฟ กาแฟ แก้วชง แก้วปั่น แก้วน้ำ ขวดน้ำ
กระติกน้ำ ไดร์เป่าผม ไดร์ หวีไฟฟ้า หวีไดร์ แปรงหนีบผม แปรงไดร์ แปรงไฟฟ้า ไดร์เป่าขน เครื่องหนีบผม ที่หนีบผม เครื่องม้วนผม เครื่องโกนหนวด เครื่องกำจัดขน
แปรงสีฟันไฟฟ้า แปรงสีฟัน แปรงแต่งหน้า น้ำหอม เจลน้ำหอม สเปรย์ ลิปสติก ลิปกลอส ลิปทินท์ บลัช คุชชั่น รองพื้น แป้ง มาสคาร่า
อายไลเนอร์ เซรั่ม ครีมกันแดด ครีม โลชั่น สบู่ แชมพู ครีมนวด คอลลาเจน วิตามิน อาหารเสริม วุ้น ขนม เยลลี่
ช็อกโกแลต โซฟาเบด โซฟา บีนแบค เก้าอี้ โต๊ะ ตู้เสื้อผ้า ตู้ ชั้นวาง เตียงพับ เตียง ที่นอน ท็อปเปอร์ ผ้าปูที่นอน
ชุดเครื่องนอน ชุดผ้าปู ผ้านวม ผ้าห่ม หมอน ปลอกหมอน เครื่องฟอกอากาศ เครื่องดูดฝุ่น หุ่นยนต์ดูดฝุ่น พัดลม แอร์เคลื่อนที่ แอร์ เครื่องปรับอากาศ ทีวี
สมาร์ททีวี โปรเจคเตอร์ โปรเจกเตอร์ ลำโพง หูฟัง ไมโครโฟน คีย์บอร์ด เมาส์ พาวเวอร์แบงค์ แบตสำรอง สายชาร์จ หัวชาร์จ ที่ชาร์จ ที่วางโทรศัพท์
ขาตั้งโทรศัพท์ ขาตั้งกล้อง กล้อง เครื่องชั่ง ที่ฉีดชำระ ทิชชู่ ผ้าเช็ดตัว ถังขยะ ไม้ถูพื้น เครื่องซักผ้า ตู้เย็น เครื่องปั่นจักรยาน จักรยานฟิตเนส จักรยานออกกำลังกาย
จักรยานไฟฟ้า จักรยาน ลู่วิ่งไฟฟ้า ลู่วิ่ง เครื่องสั่น เครื่องเขย่า ดัมเบล เสื่อโยคะ เสื้อยืด เสื้อ กางเกง เดรส กระโปรง ชุดชั้นใน
ถุงเท้า หมวก แว่นตา ของเล่น ตุ๊กตา ผ้าปู กันแดด จอมอนิเตอร์ ซาวด์การ์ด เตาแม่เหล็กไฟฟ้า เตาปิ้งย่าง เครื่องตีไข่ น้ำสลัด มัทฉะ
ชาเขียว ชุดชงมัทฉะ ข้าวหอม ชุดบิกินี่ ชุดว่ายน้ำ แปรงพรีเมียม เครื่องพิมพ์ เครื่องปริ้น ปริ้นเตอร์ ปั๊มน้ำ ปั๊มลม ปั๊ม ไมค์ ผ้าแพร
จานหมุนออกกำลังกาย จานหมุน เครื่องม้าโยก ม้าโยก สครับ
ขาตั้งทีวี ขาแขวนทีวี ขาแขวน ขาตั้ง ชั้นวางทีวี ตู้วางทีวี โต๊ะวางทีวี รีโมททีวี รีโมท รีโมต เคส ฟิล์มกันรอย ฟิล์ม กระจกกันรอย ไส้กรอง แผ่นกรอง
กาต้มน้ำไฟฟ้า กาต้มน้ำ แก้วกาแฟ ถุงเก็บฝุ่น หัวแปรง แท่นวาง แท่นชาร์จ ซองใส่ สายคล้อง ฝาครอบ อะไหล่ อะแดปเตอร์ อแดปเตอร์ ตัวแปลง`.split(/\s+/).filter(Boolean).map(n => n.replace(/_/g, " ")).sort((a, b) => b.length - a.length);

/** The words a listing puts before the things its product fits ("ขาตั้งทีวี รองรับ TCL LG", "เคส สำหรับ iPad"). */
const FITS = "รองรับ|เช่น|สำหรับ|สําหรับ|ใช้กับ|ใส่กับ|ใช้ได้กับ|ใช้ได้ทั้ง|เข้ากันได้กับ|compatible\\s*with";
const FITS_BEFORE = new RegExp(`(?:${FITS})[\\s:]*$`, "i");
/** A word that opens a list of fitted things, alone or with the device it names ("รองรับ", "สำหรับทีวี"). */
const FITS_WORD = new RegExp(`^(?:${FITS}|for)(?:ทีวี|จอ|มือถือ|โทรศัพท์|ไอแพด|ไอโฟน|แท็บเล็ต|โน้ตบุ๊ก|รถ(?:ยนต์)?|รุ่น)?:?$`, "i");

/** The product noun named first in the title (see NOUNS), or "". */
export function productNoun(title: string) {
  // 27 Dec (KULTHIRA "… พิเศษหมอน 4 ใบ!!"): a noun right after "พิเศษ", "แถม" or "ฟรี" (not "ส่งฟรี") is a gift, not the
  // product; it is taken only when the name has no other noun ("พิเศษ! กระเป๋าเดินทาง …").
  // 28 Dec 22:45 (c9a65bfd, a wheeled TV stand captioned "สมาร์ททีวี TCL LG 75 นิ้ว"): a noun right after "รองรับ",
  // "เช่น", "สำหรับ" or "ใช้กับ" is the thing the product fits, not the product, on the same terms.
  const gift = (text: string, at: number) => /(?:พิเศษ|แถม|(?<!ส่ง)ฟรี)[!\s]*$/.test(text.slice(Math.max(0, at - 12), at))
    || FITS_BEFORE.test(text.slice(Math.max(0, at - 16), at));
  const first = (text: string) => {
    let best: { noun: string; at: number } | undefined, any: { noun: string; at: number } | undefined;
    for (const noun of NOUNS) {
      for (let at = text.indexOf(noun); at >= 0; at = text.indexOf(noun, at + 1)) {
        if (!any || at < any.at) any = { noun, at };
        if (!gift(text, at)) { if (!best || at < best.at) best = { noun, at }; break; }
      }
    }
    return (best ?? any)?.noun ?? "";
  };
  // The main part first ("… | Tpartner กระเป๋าเดินทาง" when the part before "|" is shop talk: the whole title).
  return first(mainProductTitle(title).normalize("NFC").replace(RESISTS, " ")) || first(title.normalize("NFC").replace(RESISTS, " "));
}

/**
 * 27 Dec: a kind is taken only when the product's own noun is it, and nothing in the name says it is the kind's look-alike
 * (a pet dryer, a phone cooler, a car fragrance, a bedside clock, a hair serum, a topper, a straightening brush).
 */
const LOOK_ALIKE: Array<[string, RegExp]> = [
  ["ไดร์เป่าผม", /สัตว์เลี้ยง|ขนสัตว์|ขนแมว|ขนหมา|\bpet\b/i], ["พัดลม", /มือถือ|โทรศัพท์|\bphone\b|ระบายความร้อน/i],
  ["น้ำหอม", /รถยนต์|ในรถ|\bcar\b|ปรับอากาศ/i], ["นาฬิกา", /ปลุก|ตั้งโต๊ะ|แขวน|หัวเตียง|\bclock\b/i],
  ["สกินแคร์", /ผม|\bhair\b/i], ["ชุดเครื่องนอน", /เสริมใย|ท็อปเปอร์|topper|ไม่มีซิป/i], ["เครื่องหนีบผม", /แปรง|หวี|brush|comb/i],
];
export function kindOf(title: string): ProductKind | undefined {
  const starts = (text: string, re: RegExp) => { const m = new RegExp(re.source, re.flags.replace("g", "")).exec(text); return !!m && m.index === 0; };
  let kind: ProductKind | undefined;
  const noun = productNoun(title);
  if (noun) kind = KINDS.find(k => starts(noun, k.re));
  else {
    // No Thai noun: a kind only from a Latin word after the brand ("Xiaomi Smart TV").
    const text = cleanTitle(mainProductTitle(title)).normalize("NFKC");
    const latin = text.split(/\s+/).slice(1, 8).join(" ");
    if (!/[\u0E00-\u0E7F]/.test(latin.replace(/นิ้ว|ลิตร|ซม\.?/g, ""))) {
      let best: { kind: ProductKind; at: number } | undefined;
      for (const k of KINDS) {
        const m = new RegExp(k.re.source, k.re.flags.replace("g", "")).exec(latin);
        if (m && (m.index === 0 || /\s/.test(latin[m.index - 1])) && (!best || m.index < best.at)) best = { kind: k, at: m.index };
      }
      kind = best?.kind;
    }
  }
  // 28 Dec: "แก้วกาแฟ" is not captioned as coffee.
  if (kind?.type === "กาแฟ" && isMachineOrVessel(title)) return undefined;
  if (kind && LOOK_ALIKE.some(([type, re]) => kind!.type === type && re.test(title))) return undefined;
  return kind;
}

/** Kept for callers: the product's own noun. */
export const titleType = (title: string) => productNoun(title);

/** A caption for a product of no certain kind: its own name, and nothing that says what kind it is. */
const NEUTRAL: Omit<ProductKind, "re"> = { type: "", who: "ของดีน่าใช้ บอกต่อ", benefit: "ดูรายละเอียดและราคาได้เลย", tags: ["#ของดีบอกต่อ", "#ของมันต้องมี", "#ของน่าใช้"] };

export function productCaption(input: { title: string; facts: string[]; family: CategoryFamily; platform: ProductPlatform; link?: string }) {
  // 27 Dec: "BAGSMART，…", "Tpartner—…": a full-width comma or a dash never sticks to the brand.
  // The main part of the name, unless it is only shop talk ("ขายดีอันดับ 1 | Tpartner กระเป๋าเดินทาง"): then all of it.
  const part = /[|｜]/.test(input.title) && !NOUNS.some(n => mainProductTitle(input.title).includes(n)) ? input.title : mainProductTitle(input.title);
  const main = cleanTitle(part).replace(/[*，、—–]+/g, " ").replace(/\s+/g, " ").trim();
  const known = kindOf(input.title);
  // 27 Dec: no certain kind: the post opens with the product's own noun (or its own name), with neutral lines and tags.
  const own = known ? "" : productNoun(input.title);
  const base: Omit<ProductKind, "re"> = known ?? { ...NEUTRAL, type: own, tags: own ? [`#${own.replace(/\s+/g, "")}`, ...NEUTRAL.tags] : NEUTRAL.tags };
  // 27 Dec: #รองเท้าผ้าใบ only on a sneaker, never on heels, boots or sandals.
  const kind = base.type === "รองเท้า" && !/ผ้าใบ|sneaker/i.test(input.title) ? { ...base, tags: base.tags.filter(t => t !== "#รองเท้าผ้าใบ") } : base;
  const words = main.split(/[\s—–]+/).filter(Boolean);
  const latin = (w: string) => /^[A-Za-z][A-Za-z0-9'&.-]*$/.test(w);
  // 28 Dec 22:45 (c9a65bfd, "… รองรับ TCL LG …" on a TV stand): the brands a product fits are never its own brand; the
  // head says them after "สำหรับ" ("ขาตั้งทีวี สำหรับ TCL LG Samsung").
  const fitted = new Set<number>();
  words.forEach((w, i) => {
    if (!FITS_WORD.test(w)) return;
    // The run opens with a Latin name; its model numbers belong to it ("iPad Air 5 Gen 10").
    for (let j = i + 1; j < words.length && (latin(words[j]) || (j > i + 1 && /^\d[\w.-]*$/.test(words[j]))) && !FITS_WORD.test(words[j]); j++) fitted.add(j);
  });
  const fits = [...fitted].sort((a, b) => a - b).map(i => words[i]).slice(0, 3);
  let at = words.findIndex((w, i) => !fitted.has(i) && latin(w) && w.length >= 3 && !NOT_BRAND.test(w));
  const brandWords: string[] = [];
  if (at >= 0) {
    brandWords.push(words[at]);
    // A two-word brand ("Madame Fin"): the next word is a capitalised plain word that is not a model or type word.
    if (words[at + 1] && /^[A-Z][a-z]+$/.test(words[at + 1]) && !NOT_BRAND.test(words[at + 1])) brandWords.push(words[++at]);
  }
  const brand = brandWords.join(" ");
  // The model: "รุ่น X" anywhere, else the short Latin / number run right after the brand ("Pro II", "5 in 1").
  const named = main.match(/รุ่น\s*([A-Za-z0-9][\w-]*(?:\s+[A-Za-z0-9][\w-]*){0,2})/);
  let model = named ? `รุ่น ${named[1]}` : "";
  if (!model && at >= 0) {
    const run: string[] = [];
    for (const [k, w] of words.slice(at + 1).entries()) {
      if (/[฀-๿]/.test(w) || run.length >= 3 || fitted.has(at + 1 + k)) break;
      if (/^(high-speed|air|styler|front|open|carry|laptop|vibration|plate|smart|tv)$/i.test(w)) break;
      run.push(w);
    }
    model = run.join(" ");
  }
  // The main size, never a laptop or a part ("ใส่ Laptop 14 นิ้ว").
  const size = [...input.title.matchAll(new RegExp(SIZE.source, "gi"))]
    .find(m => !/laptop|โน้ตบุ๊ก|notebook/i.test(input.title.slice(Math.max(0, (m.index ?? 0) - 12), m.index)))?.[0].replace(/\s+/g, " ").trim() ?? "";
  // "Seagull 60 ลิตร": the number after the brand is the size, said once.
  if (model && size.startsWith(model)) model = "";
  let sized = size && !`${model} ${brand}`.includes(size) ? size : "";
  // 27 Dec: no known noun: the brand and model, without a noun (never a guessed word); else the start of its own name.
  // The product's own noun when it is the kind's word made precise ("รองเท้าส้นสูง" for "รองเท้า").
  const noun = productNoun(input.title);
  let type = kind.type && noun.startsWith(kind.type) ? noun : kind.type;
  // 27 Dec ("โต๊ะ 75 ซม." for a stainless kitchen table): a title's material names the product better than one size.
  const material = (input.title.normalize("NFC").match(MATERIAL) ?? [])[0] ?? "";
  if (type && material && !type.includes(material) && [...type].length <= 8) {
    type = `${type}${material}`;
    if (!brand) sized = "";
  }
  // Never only a size or a fragment ("29L", "150 กรัม"): with no noun, a brand is needed, else the start of the name.
  const fitsSaid = fits.length && type ? `สำหรับ ${fits.join(" ")}` : "";
  const head = (type || brand ? [type, brand, model, fitsSaid, sized].filter(Boolean).join(" ") : shorten(main, 40)).replace(/\s+/g, " ").trim()
    .replace(/\s*(?:สำหรับ|สําหรับ|และ|กับ|ที่|เพื่อ)$/, "");
  // Facts that only repeat the name, the brand or a warranty fragment say nothing new.
  // 17 Dec (Lucky): furniture shows its width × length × height on its own line, right under the name.
  const dims = isFurniture(input.title) || input.facts.some(f => /^ขนาด .*×/.test(f)) ? furnitureDimensions([input.title, ...input.facts].join("\n")) : null;
  const facts = input.family === "HEALTH_SUPPLEMENT" ? [] : input.facts
    .filter(f => !dims || !furnitureDimensions(f))
    .map(f => f.replace(/\s+/g, " ").trim())
    // 27 Dec: never a fragment ("2 เท่า!!") or a phrase that stops on a linking word ("… Mini Mic สำหรับ").
    .map(f => f.replace(/[!！]+$/g, "").replace(/\s*(?:สำหรับ|สําหรับ|และ|กับ|ที่|ของ|เพื่อ|for|and|with)\s*$/i, "").trim())
    // 27 Dec (CAMEL CROWN: "ใบไม้ร่วงปี X24B0697606 X14B097607 …"): a run of product codes is not a fact; neither is a season cut short.
    .map(f => f.replace(/(?:\s*\b[A-Za-z]*\d[A-Za-z0-9-]{5,}\b){2,}/g, " ").replace(/\s*(?:ใบไม้ร่วง|ใบไม้ผลิ|ฤดู\S*|ซีซั่น|season)\s*(?:ปี|year)?\s*(?:\d{2,4})?\s*$/i, "").replace(/\s+/g, " ").trim())
    .filter(f => f && !/^\d+(?:\.\d+)?\s*เท่า$/.test(f) && [...f.replace(/[\d\s.,%x×+-]/g, "")].length >= 4)
    .filter(f => f && !(brand && f.includes(brand)) && !(model && /\D{2}/.test(model) && f.includes(model)) && !head.replace(/\s/g, "").includes(f.replace(/\s/g, "")) && !/^\d+\s*ปี\b/.test(f) && !EXAGGERATION.test(f));
  const lead = facts.find(f => /\d/.test(f)) ?? facts[0];
  const rest = facts.filter(f => f !== lead).slice(0, 2);
  const line2 = [kind.who, lead].filter(Boolean).join(" ");
  const line3 = [...rest, kind.benefit].filter(Boolean).join(" ");
  const brandTag = brand ? `#${brand.replace(/[^\p{L}\p{N}]/gu, "")}` : "";
  // 13 Dec (Lucky): exactly 5 tags, #tiktokshop on every post, then the brand and the product's own tags.
  const shopTag = ["#tiktokshop"];
  const tags = [...[...new Set([brandTag, ...kind.tags].filter(t => t.length > 1))].slice(0, 5 - shopTag.length), ...shopTag];
  const lines = [`${head} ${KIND_EMOJI[kind.type] ?? "🔥"}`, ...(dims ? [`📏 ${dimensionsWritten(dims)}`] : []), `${line2} ✨`, line3, tags.join(" ")];
  // Other platforms carry no basket: the product link is the one thing added there.
  if (input.platform !== "TIKTOK" && input.link) lines.push(`ดูสินค้า: ${input.link}`);
  return { caption: lines.filter(Boolean).join("\n").slice(0, 2000), hashtags: tags };
}

export function writeProductClip(given: ScriptInput): ProductClipScript {
  const input = { ...given, title: thaiText(given.title) };
  const family = categoryPlaybook("", input.title).family;
  const seed = hash(input.title) + (input.variant ?? 0);
  // 21 Dec (Lucky): the place comes from what the product is (a washing machine in the bathroom, cookware in the kitchen).
  // 28 Dec (60 s clip): a product whose use is known is filmed where it is used (a drink in the kitchen).
  const reelsLength = input.shotSeconds === 10 && input.lengthSeconds === 60;
  const use = productUse(mainProductTitle(input.title), input.category, input.title);
  const knownRoom = reelsLength ? (use.room ?? null) : null;
  const room = knownRoom ? ROOMS[knownRoom] : roomFor(mainProductTitle(input.title), input.category, input.sceneSeed ?? seed);
  const style = sceneFor(family, input.sceneSeed ?? seed, room);
  // Beauty, supplements, food, baby and pet names often carry an effect claim ("หน้าใส"): it is not spoken.
  const name = EFFECT_FAMILIES.includes(family) || (reelsLength && use.beauty)
    ? shorten(mainProductTitle(input.title).split(" ").filter((w, i, all) => !EFFECT.test(w) && !(reelsLength && (RESULT_CLAIM.test(w) || (/^the$/i.test(w) && RESULT_CLAIM.test(all[i + 1] ?? ""))))).join(" "), 34) || shortProductName(input.title) : shortProductName(mainProductTitle(input.title));
  // 12 Dec (Lucky: every product must fit its 10 s): the spoken name is the brand and model, at most about 2.4 s.
  // 12 Dec (TikTok rules): a body-effect word in the name ("สลายไขมัน") is not spoken, it is a health claim.
  const spokenName = speakableName(name.replace(/สลายไขมัน|ลดไขมัน|ลดน้ำหนัก|ลดพุง|เผาผลาญ(?:ไขมัน)?|กระชับสัดส่วน/g, " ").replace(/\s+/g, " ").trim() || name, 2.4, reelsLength);
  const said = reelsLength ? wholeName(spokenName, mainProductTitle(input.title)) : spokenName;
  const size = productSize(input.title, input.category);
  // 17 Dec (Lucky, flagged furniture clips): furniture says its listed width × length × height, clearly.
  const furniture = isFurniture(input.title, input.category);
  const dims = furniture ? furnitureDimensions([input.title, ...input.facts].join("\n")) : null;
  const sizeFact = dims ? dimensionsWritten(dims) : "";
  // 30 Dec (Cheerlux projector held up like a palm camera): a table-sized product keeps its listed measurements in the picture.
  const shownSize = dims ?? (size === "MEDIUM" ? bodySize(input.facts) : null);
  const spokenSize = dims ? dimensionsSaid(dims) : size === "LARGE" ? sizeToSay(input.title, input.facts) : "";
  const screened = screenFacts(input.facts.filter(f => !dims || !furnitureDimensions(f)), family);
  const dropped = screened.dropped;
  // The size is kept as the first fact, so a remake of the clip finds it again.
  const kept = sizeFact ? [sizeFact, ...screened.kept].slice(0, 5) : screened.kept;
  // 28 Dec (dry run: "เติมความสดใสให้ผิวหน้า"): skin care, supplements and health goods never speak a result from the listing.
  const sayable = kept.filter(f => f !== sizeFact && !(reelsLength && (use.beauty || EFFECT_FAMILIES.includes(family)) && RESULT_CLAIM.test(f))).map(f => reelsLength ? naturalAmounts(f) : f).filter(f => !reelsLength || speakableFact(f));
  // Supplements stay hands only; every other family gets the presenter plan, and one variant in four keeps the
  // hands-only look so a product's remakes do not all look alike.
  // An account with its own presenter (10 Dec, single-presenter channels) always shows that person.
  const ownText = input.presenterText?.replace(/[;"“”]/g, ",").replace(/\s+/g, " ").trim().slice(0, 300) || null;
  const ownPresenter = ownText ? null : presenterIndexOk(input.presenterIndex) ? input.presenterIndex : null;
  const handsOnly = family === "HEALTH_SUPPLEMENT" || (ownPresenter === null && !ownText && (input.variant ?? 0) % 4 === 3);
  const shotSeconds: ShotSeconds = input.shotSeconds === 10 && input.lengthSeconds % 10 === 0 ? 10 : 8;
  const takes = scenesFor(input.lengthSeconds, shotSeconds);
  // 28 Dec (Lucky): the 60-second clip is the six Reels scenes (REELS_BEATS); shorter clips keep their plans.
  const reels = shotSeconds === 10 && takes === 6;
  const roles = reels ? (handsOnly ? REELS_HANDS_ROLES : REELS_ROLES) : (handsOnly ? HANDS_ROLES : ROLES)[takes];
  const offer = reels ? offerLine(input.offer) : "";
  // 28 Dec (coordinator: scene 1 at an office desk, the rest at a walnut desk): the 60 s clip's six scenes are one place.
  const spots = reels ? roles.map(() => style) : spotsFor(style, family, roles.length, hash(`spots${input.sceneSeed ?? seed}`), room);
  // A pack held in one hand (cocoa, coffee) is filmed as a small item; any other medium product stays where it is used.
  const shotSize: ProductSize | undefined = reels && size !== "LARGE" && !!use.pack ? "SMALL" : undefined;
  let slot = 0;
  const presenterIndex = handsOnly || ownText ? null : ownPresenter ?? ((((seed >> 2) % PRESENTERS.length) + PRESENTERS.length) % PRESENTERS.length);
  const presenterText = handsOnly ? null : ownText;
  const presenter = presenterText ?? (presenterIndex === null ? undefined : PRESENTERS[presenterIndex]), pose = room ? roomPose(room, seed >> 4) : pick(zoneOf(style.id) === "OFFICE" ? OFFICE_POSES : zoneOf(style.id) === "OUT" ? OUT_POSES : LIFESTYLE_POSES, seed >> 4);
  const trend = pickTrend(input.title, family, said, sayable, seed);
  const moment = shoppingMoment(input.now ?? new Date());
  const saidAlready = new Set<string>();
  const shots: ProductShot[] = roles.map((role, position) => {
    const middle = roles.length > 2 && MIDDLE_ROLES.includes(role);
    const beat = reels ? REELS_BEATS[position] : null;
    // Supplements never get a fact spoken (a benefit is a health claim): their scenes say the name, the price and the close.
    let line = beat ? reelsLine(beat, said, family === "HEALTH_SUPPLEMENT" ? [] : sayable, seed + position, family === "HEALTH_SUPPLEMENT" ? reelsHook(trend.spoken, said, seed) : problemOpening(use.problem, said, seed), offer, family === "HEALTH_SUPPLEMENT" ? "" : use.say, family === "HEALTH_SUPPLEMENT" ? "" : titlePoint(input.title), family === "HEALTH_SUPPLEMENT" ? "" : use.say2)
      : narrationFor(role, said, sayable, seed, family, roles.length, trend.spoken, middle ? slot++ : undefined, shotSeconds);
    // A large product is never picked up, so its trying scene does not say "หยิบ".
    if (beat === "TRY" && size === "LARGE") line = line.replace("ลองหยิบมาใช้ให้ดูนะ", "มาลองใช้ให้ดูกันเลย");
    // 10 Dec: the last take always says where to buy, also in plans that end on a fact (3 takes).
    if (position === roles.length - 1 && !/พิกัด/.test(line)) line = `${fitParts([line], (shotSeconds === 10 ? 80 : 64) - chars(CTA_SHORT) - 1)} ${CTA_SHORT}`;
    // 12 Dec (Lucky: say the brand and model): the opening take names the product if its line does not already.
    if (position === 0 && !line.includes(said)) line = `ตัวนี้คือ ${said} ${line}`;
    let keep = position === 0 && line.includes(said) ? line.slice(0, line.indexOf(said) + said.length) : "";
    // The price is said whole ("จาก 990 บาท เหลือ 590 บาท": a word said twice is never dropped from it).
    if (beat === "PROMO" && offer) keep = offer;
    // 12 Dec (Lucky, TikTok rules): a large product says its rough size right after its name, never cut for length.
    const sizeNumber = spokenSize.match(/\d[\d.]*/)?.[0];
    if (position === 0 && keep && spokenSize && !line.includes(spokenSize) && (!!dims || !(sizeNumber && said.includes(sizeNumber)))) { line = `${keep} ${spokenSize}${line.slice(keep.length)}`; keep = `${keep} ${spokenSize}`; }
    // The 60 s opening with a long problem drops its turn ("มาดูตัวนี้กัน") so the size still fits before the cut.
    if (reels && position === 0 && keep.includes(spokenSize) && spokenSize && speechSeconds(keep) > REELS_SPEECH.max && family !== "HEALTH_SUPPLEMENT") { keep = problemOpening(use.problem, `${said} ${spokenSize}`, seed); line = keep; }
    const ending = position === roles.length - 1 ? ctaFor(input.platform, line.includes(CTA_LONG) ? CTA_LONG : CTA_SHORT, seed >> 6) : "";
    // Supplements never get their facts spoken (a benefit is a health claim); the easy-going fillers rotate so no take repeats another.
    const facts = family === "HEALTH_SUPPLEMENT" ? [] : sayable;
    // The facts the later middle takes will speak are kept for them, so no take repeats the next one.
    const laterFacts = reels ? REELS_BEATS.slice(position + 1).flatMap(b => BEAT_FACTS[b] ?? []).map(i => sayable[i]).filter(Boolean) : sayable.slice(slot, roles.filter(r => roles.length > 2 && MIDDLE_ROLES.includes(r)).length);
    // A large product is never held, so no line says it is handy ("ถือแล้วกำลังดี").
    // 60 s: one general line at most, only in the introduce and standout scenes.
    const pool = reels ? (beat === "INTRO" || beat === "HIGHLIGHT" ? [REELS_FILLERS[(seed + position) % REELS_FILLERS.length]] : []) : FILLERS;
    const fillers = pool.map((_, i) => pool[(i + position * 3 + seed) % pool.length])
      .filter(f => size !== "LARGE" || !/ถือ|หยิบ|ใกล้ตัว/.test(f)).filter(f => !reels || !PERSONAL_USE.test(f));
    const own = beat ? BEAT_FILLERS[beat].filter(f => size !== "LARGE" || !/ถือ|หยิบ|ใกล้ตัว/.test(f)) : [];
    const narration = fillLine(ctaFor(input.platform, line, seed >> 6), shotSeconds, [...[...(beat === "PROMO" || beat === "CLOSE" ? [] : facts.filter(t => !laterFacts.includes(t))), ...own, ...fillers].filter(t => !saidAlready.has(t)), ...fillers], ending, keep, reels ? REELS_SPEECH : undefined, reels ? [] : TOPUPS);
    for (const t of [...facts, ...pool, ...own]) if (narration.includes(t)) saidAlready.add(t);
    const spot = spots[position];
    const shot = ROLE_SHOT[role];
    // The watch family shows the product worn for the use-angle take; the face is never shown.
    const action: HandAction = role === "IN_USE" && family === "WATCH_ACCESSORY" ? "WRIST_GLANCE" : shot.action;
    return { position, role, roleTh: beat ? REELS_BEAT_TH[beat] : ROLE_TH[role], action, camera: shot.camera, narration,
      // One photo for every take (10 Nov: a different listing photo per take showed a puff, a pink case, a white case).
      imageIndex: 0,
      prompt: shotPrompt({ title: mainProductTitle(input.title).slice(0, 200), style: spot, role, position, total: roles.length, narration, trend: trend.format, setTouch: moment?.setTouch || undefined,
        presenter, pose: (beat === "TRY" || beat === "TRY_MORE") && (beat === "TRY_MORE" ? use.show2 : use.show) ? (beat === "TRY_MORE" ? use.show2 : use.show) : pose, nextRole: roles[position + 1], shotSeconds, category: input.category, exactSize: shownSize, ...(reels ? { size: shotSize, still: true, reels: true, beauty: !!use.beauty, boxed: !!use.pack, ...(beat === "PROBLEM" && family !== "HEALTH_SUPPLEMENT" ? { problem: use.problemShow } : {}) } : {}),
        details: furniture ? sayable.slice(0, 4) : undefined }) };
  });
  const store = PLATFORM_LABEL[input.platform], tiktok = input.platform === "TIKTOK";
  const disclosure = tiktok ? "คลิปนี้สร้างด้วย AI จากภาพสินค้าใน TikTok Shop · ลิงก์ในตะกร้าเป็นลิงก์ affiliate (อาจได้ค่าคอมมิชชั่นเมื่อมีการสั่งซื้อ)"
    : "คลิปนี้สร้างด้วย AI จากภาพสินค้าในหน้าร้าน · มีลิงก์ affiliate (อาจได้ค่าคอมมิชชั่นเมื่อมีการสั่งซื้อ)";
  // 13 Dec (Lucky): the post text is the product, its details, an ad line and its own tags, nothing else.
  const { caption, hashtags } = productCaption({ title: input.title, facts: kept, family, platform: input.platform, link: input.link });
  const comment = tiktok ? "🛒 สินค้าอยู่ในตะกร้าด้านล่างของคลิปนี้" : `🛒 ลิงก์สินค้า (${store}): ${input.link}`;
  const youtubeTitle = shorten(`${trend.hookText} | ${name} #Shorts`, 95);
  const spoken = [...shots.map(s => s.narration), trend.hookText];
  // The price line comes from the shop's own data, so it counts as an approved fact.
  const approved = offer ? [...kept, offer] : kept;
  const truth = checkProductTruth([...spoken, caption].join("\n"), approved);
  const claims = claimIssues(spoken, "GENERATIVE", [input.title, ...approved]);
  const issues = [...truth.issues.map(i => `${i.code}: ${i.message}`), ...claims.map(c => `${c.code}: ${c.text}`)];
  if (furniture && !dims) issues.push("SIZE_MISSING: สินค้าเฟอร์นิเจอร์ต้องบอกขนาด กว้าง × ยาว × สูง แต่ข้อมูลสินค้าไม่มีขนาด");
  // 27 Dec: a presenter who would say a sales claim (อันดับ 1, ดีที่สุด) as the product is never filmed.
  const spokenSuperlative = checkProductTruth(spoken.join("\n"), approved).issues.some(i => i.code === "UNSUPPORTED_SUPERLATIVE");
  const status = truth.status === "REJECT" || spokenSuperlative ? "REJECT" : truth.status === "REVIEW" || claims.length || (furniture && !dims) ? "REVIEW" : "PASS";
  return { version: PRODUCT_SCRIPT_VERSION, lengthSeconds: input.lengthSeconds, shotSeconds, ...(reels ? { cutAt: REELS_CUT_AT } : {}), family, setId: style.id, setTh: style.nameTh, shortName: name, facts: kept, dropped,
    shots, caption, hashtags, comment, youtubeTitle, compliance: { status, issues }, disclosure,
    format: trend.format.format, formatTh: trend.format.nameTh, hookText: trend.hookText, moment: moment?.key ?? null, presenterIndex,
    ...(presenterText ? { presenterText } : {}),
    ...(furniture ? { furniture: { size: sizeFact || null } } : {}) };
}
