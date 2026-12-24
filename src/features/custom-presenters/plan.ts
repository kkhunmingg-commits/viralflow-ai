/**
 * 24 Dec (Lucky): "สร้างพรีเซนเตอร์" on the AI-girl clip page. The owner picks a type (Thai, Thai-Chinese, half
 * Western, half Indian, Korean, Japanese, sharp-featured), hair colour, skin tone and age; the page writes the
 * presenter's fixed description and one short sample clip of her talking to the camera, made by the clip maker the
 * owner picked (Meta AI, Google Flow or both). When the sample is made and passes the checks, the owner picks the
 * TikTok accounts that use her, and every product clip of those accounts describes her with the very same words
 * (each take is made from text, so the same words keep the same person).
 *
 * Pure: options, the description, the sample prompt and the sample verdict. No database, no server work: the state
 * is one small JSON file per owner, refreshed only when the owner opens the page (no polling, no cron).
 */

export const PRESENTER_TYPES = [
  { id: "THAI", label: "สาวไทย", en: "Thai woman", face: "soft oval face, warm almond eyes, gentle smile" },
  { id: "THAI_CHINESE", label: "สาวหมวย (ไทยจีน)", en: "Thai-Chinese woman", face: "small V-line face, monolid eyes with a soft crease, porcelain look, delicate nose" },
  { id: "HALF_WESTERN", label: "ลูกครึ่งไทย-ฝรั่ง", en: "half-Thai half-European woman", face: "defined cheekbones, large light-brown eyes, high nose bridge, full lips" },
  { id: "HALF_INDIAN", label: "ลูกครึ่งไทย-อินเดีย", en: "half-Thai half-Indian woman", face: "big dark doe eyes with thick lashes, thick arched brows, straight nose, full lips" },
  { id: "KOREAN", label: "สาวเกาหลี", en: "Korean woman", face: "small face, glass skin look, straight soft brows, aegyo-sal under the eyes" },
  { id: "JAPANESE", label: "สาวญี่ปุ่น", en: "Japanese woman", face: "round cute face, bright round eyes, soft blush, natural makeup" },
  { id: "SHARP", label: "สาวคมเข้ม", en: "Thai woman with striking sharp features", face: "sharp jawline, deep-set fierce eyes, thick dark brows, bold lips" },
] as const;
export const HAIR_COLORS = [
  { id: "BLACK", label: "ดำ", en: "jet-black" },
  { id: "DARK_BROWN", label: "น้ำตาลเข้ม", en: "dark brown" },
  { id: "CHESTNUT", label: "น้ำตาลช็อกโกแลต", en: "chestnut brown" },
  { id: "HONEY", label: "น้ำตาลอ่อน / น้ำผึ้ง", en: "honey-brown" },
  { id: "ASH", label: "เทาหม่น (Ash)", en: "ash-brown" },
  { id: "BLONDE", label: "บลอนด์", en: "golden blonde" },
  { id: "RED", label: "แดงไวน์", en: "wine-red" },
  { id: "PINK", label: "ชมพูพาสเทล", en: "pastel pink" },
] as const;
export const HAIR_STYLES = [
  { id: "LONG_STRAIGHT", label: "ยาวตรง", en: "long straight hair" },
  { id: "LONG_WAVY", label: "ยาวลอน", en: "long wavy hair" },
  { id: "SHOULDER", label: "ประบ่า หน้าม้าซีทรู", en: "shoulder-length hair with see-through bangs" },
  { id: "BOB", label: "บ็อบสั้น", en: "a chin-length bob" },
  { id: "PONYTAIL", label: "หางม้าสูง", en: "hair in a high ponytail" },
] as const;
export const SKIN_TONES = [
  { id: "FAIR", label: "ขาวอมชมพู", en: "fair porcelain skin" },
  { id: "LIGHT", label: "ขาวเหลือง", en: "light warm-ivory skin" },
  { id: "WHEAT", label: "ผิวสองสี", en: "light wheat-tan skin" },
  { id: "TAN", label: "ผิวแทน", en: "golden tan skin" },
  { id: "DEEP", label: "ผิวเข้ม", en: "deep bronze-brown skin" },
] as const;
export const AGES = [20, 22, 24, 26, 28, 30, 35] as const;
/** One outfit is fixed per presenter (the same clothes in every take), picked from her id so it never changes by itself. */
const OUTFITS = ["a cream ribbed knit top", "a pale blue linen shirt", "a white blouse", "a black fitted long-sleeve top", "a soft pink cardigan over a white top",
  "a beige oversized shirt", "a lilac puff-sleeve top"] as const;

export type PresenterType = typeof PRESENTER_TYPES[number]["id"];
export type HairColor = typeof HAIR_COLORS[number]["id"];
export type HairStyle = typeof HAIR_STYLES[number]["id"];
export type SkinTone = typeof SKIN_TONES[number]["id"];
export interface PresenterLook { type: PresenterType; hair: HairColor; style: HairStyle; skin: SkinTone; age: number }

export const MAX_CUSTOM_PRESENTERS = 12;
/** Retries the owner can press for one presenter's sample before making a new presenter is the better move. */
export const MAX_SAMPLE_ATTEMPTS = 4;
/** The extension's short Meta prompt copies the PERSON line up to the first ";", and product prompts keep it under this size. */
export const DESCRIPTION_MAX = 230;

const byId = <T extends { id: string }>(list: readonly T[], id: string) => list.find(item => item.id === id) ?? list[0];
function hashOf(text: string) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * The words that are the presenter, the same in the sample and in every product take. No ";" and nothing the
 * extension or the recast step could cut in two.
 */
export function describePresenter(look: PresenterLook, seed: string) {
  const type = byId(PRESENTER_TYPES, look.type), hair = byId(HAIR_COLORS, look.hair), style = byId(HAIR_STYLES, look.style), skin = byId(SKIN_TONES, look.skin);
  const age = AGES.includes(look.age as typeof AGES[number]) ? look.age : 24;
  const outfit = OUTFITS[hashOf(seed) % OUTFITS.length];
  const hairWords = style.id === "PONYTAIL" ? `${hair.en} hair in a high ponytail` : style.id === "BOB" ? `a ${hair.en} chin-length bob` : `${hair.en} ${style.en}`;
  const text = `a beautiful ${type.en} aged ${age}, ${type.face}, ${skin.en}, ${hairWords}, light makeup, wearing ${outfit}`;
  return text.replace(/[;"“”]/g, ",").replace(/\s+/g, " ").slice(0, DESCRIPTION_MAX);
}

/** What the owner reads for a look (Thai). */
export function lookLabel(look: PresenterLook) {
  return [byId(PRESENTER_TYPES, look.type).label, `ผม${byId(HAIR_COLORS, look.hair).label} ${byId(HAIR_STYLES, look.style).label}`,
    byId(SKIN_TONES, look.skin).label, `อายุ ~${look.age}`].join(" · ");
}

const SAMPLE_LINES = ["สวัสดีค่ะ วันนี้มีของดีมาแนะนำ ตามมาดูกันเลยค่ะ", "หวัดดีค่ะทุกคน ของชิ้นนี้บอกเลยว่าต้องมี เดี๋ยวพาไปดูค่ะ",
  "ทุกคนคะ เจอของน่าใช้มาก ขอเล่าให้ฟังหน่อยนะคะ"] as const;
/**
 * The sample: one take of her talking to the camera, in the same words the product takes use (PERSON line first, a
 * Thai line, a 9:16 phone look). Short, so Meta AI gets all of it. `attempt` rewords it a little on a retry.
 */
export function samplePrompt(description: string, attempt = 0) {
  const line = SAMPLE_LINES[attempt % SAMPLE_LINES.length];
  const place = ["in a bright, tidy bedroom with soft daylight", "in a cosy cafe corner with warm light", "in a clean modern living room, soft window light"][attempt % 3];
  return [
    `PERSON: ${description}. A real, good-looking person filmed on a phone, natural skin texture, genuine expressions.`,
    `Photoreal vertical 9:16 video, 8 seconds, one continuous take: a medium close-up selfie-style shot of her ${place}, talking straight into the lens with eye contact, a friendly smile and small natural hand gestures, the camera gently moving.`,
    `SPEECH, THAI ONLY: she speaks Thai (ภาษาไทย), lip-synced, natural warm female voice with a native Bangkok Thai accent, casual like a young Thai TikToker. She says exactly this Thai line and nothing else: "${line}". No music.`,
    "Her whole face stays clearly visible and in sharp focus the whole time. One person only, the same face, hair and clothes from the first to the last frame.",
    "AVOID: text, captions, watermark, a second person, a face that changes, distorted hands, holding any product.",
  ].join("\n");
}

export type SampleStatus = "MAKING" | "PASSED" | "FAILED";
export interface CustomPresenter {
  id: string; name: string; look: PresenterLook; description: string;
  /** The current sample take (flow_clips row of kind PRESENTER_CLIP). */
  clipId: string | null; attempts: number; status: SampleStatus;
  /** Why the last sample did not pass, in Thai. */
  note: string | null;
  /** True once the owner looked at the passed sample and confirmed her (then she is offered on the product-clip page). */
  confirmed: boolean;
  createdAt: string; updatedAt: string;
}
export interface CustomPresenterFile { version: 1; presenters: CustomPresenter[] }
export const emptyFile = (): CustomPresenterFile => ({ version: 1, presenters: [] });

type ClipView = { status: string; error: string | null; storage_path: string | null; width: number | null; height: number | null; duration_seconds: number | string | null };
/**
 * The sample's verdict from its clip row alone (no download, no ffmpeg on the server): the clip maker finished it, the
 * upload was checked as an MP4 when it came in, and here it must be vertical 9:16 and long enough to show her talking.
 */
export function sampleVerdict(clip: ClipView | null | undefined): { status: SampleStatus; note: string | null } {
  if (!clip) return { status: "FAILED", note: "ไม่พบคลิปตัวอย่าง กดสร้างใหม่" };
  if (["QUEUED", "GENERATING"].includes(clip.status)) return { status: "MAKING", note: null };
  if (["READY", "SCHEDULED"].includes(clip.status) && clip.storage_path) {
    const seconds = Number(clip.duration_seconds ?? 0);
    if (clip.width && clip.height && Math.abs(clip.width / clip.height - 9 / 16) > .03) return { status: "FAILED", note: "คลิปไม่ใช่แนวตั้ง 9:16" };
    if (seconds > 0 && seconds < 4) return { status: "FAILED", note: `คลิปสั้นไป (${seconds.toFixed(1)} วิ)` };
    return { status: "PASSED", note: null };
  }
  return { status: "FAILED", note: sampleFailureLabel(clip.error) };
}

export function sampleFailureLabel(reason: string | null) {
  const text = reason ?? "";
  if (/POLICY|FLOW_REPORTED_FAILURE|FLOW_UNUSUAL_ACTIVITY/i.test(text)) return "ตัวสร้างคลิปไม่ยอมทำลุคนี้ กดสร้างใหม่ (ระบบเปลี่ยนคำให้) หรือลองลุคอื่น";
  if (/NO_CREDIT|SKIPPED/i.test(text)) return "เครดิตวันนี้หมด รอเครดิตวันใหม่แล้วกดสร้างใหม่";
  if (/NOT_PORTRAIT/i.test(text)) return "คลิปไม่ใช่แนวตั้ง 9:16";
  return text ? `สร้างไม่สำเร็จ (${text.slice(0, 80)})` : "สร้างไม่สำเร็จ กดสร้างใหม่";
}

/** "C:<id>": a custom presenter in the account choice, next to the built-in presenters' numbers. */
export const CUSTOM_PREFIX = "C:";
export const customChoice = (id: string) => `${CUSTOM_PREFIX}${id}`;
export const customIdOf = (value: string) => value.startsWith(CUSTOM_PREFIX) && /^[0-9a-f-]{36}$/i.test(value.slice(2)) ? value.slice(2) : null;

/** What the product-clip page needs to offer made presenters: the confirmed ones, and which account uses which. */
export interface MadePresenters { list: Array<{ id: string; name: string }>; saved: Record<string, string> }
export const NO_MADE: MadePresenters = { list: [], saved: {} };
/** The account's value in a presenter select: "C:<id>" for a made presenter it uses, else the built-in choice. */
export function presenterValueFor(made: MadePresenters, accountId: string, builtIn: number | null) {
  const own = made.saved[accountId];
  if (own && made.list.some(p => p.id === own)) return customChoice(own);
  return builtIn === null ? "RANDOM" : String(builtIn);
}
