import { z } from "zod";

/** Which tool makes the queued clips: Google Flow on the PC worker, Meta AI through the Chrome extension, or both. */
export const CLIP_ENGINES = ["META", "GOOGLE", "BOTH"] as const;
/** 10 Dec (Lucky): Meta AI is the main clip maker for everyone who has not picked one. */
export const DEFAULT_CLIP_ENGINE = "META" as const;
export type ClipEngine = (typeof CLIP_ENGINES)[number];
export const clipEngineLabels: Record<ClipEngine, string> = {
  GOOGLE: "Google Flow อย่างเดียว (เครื่องสร้างคลิปในคอม)",
  META: "Meta AI อย่างเดียว (ส่วนขยาย Chrome · ไม่จำกัดเมื่อสมัครสมาชิก)",
  BOTH: "ใช้ทั้งสองอย่างพร้อมกัน (เร็วขึ้น)",
};
export interface MetaLogin { state: "READY" | "FAILED"; note: string | null; checkedAt: string; until?: string; streak?: number }

/** 16 Dec: a pause lasts one hour, unless it says when it ends (`until`). */
export const META_RETRY_MS = 60 * 60_000;
export const META_SHORT_RETRY_MS = 5 * 60_000;
export const metaPauseEnds = (login: MetaLogin | null | undefined) =>
  login?.state === "FAILED" ? (login.until ? Date.parse(login.until) : Date.parse(login.checkedAt) + META_RETRY_MS) : null;

/**
 * 28 Dec (one "can't create video" answer stopped an account that had made 6 takes minutes before for an hour): the
 * first such answer from an account that made a video lately waits 5 minutes; the second in a row, or an account with
 * no recent video, waits the full hour. A finished video ends the row (clearMetaPause).
 */
export function noVideoPause(previous: MetaLogin | null | undefined, madeLately: boolean, now = new Date()) {
  const inARow = previous?.state === "FAILED" && /^META_NO_VIDEO/.test(previous.note ?? "") && now.getTime() - Date.parse(previous.checkedAt) < 3 * 60 * 60_000;
  const streak = (inARow ? previous.streak ?? 1 : 0) + 1;
  const short = streak === 1 && madeLately;
  return { streak, short, until: new Date(now.getTime() + (short ? META_SHORT_RETRY_MS : META_RETRY_MS)).toISOString() };
}

const TH_MONTHS = ["ม.ค", "ก.พ", "มี.ค", "เม.ย", "พ.ค", "มิ.ย", "ก.ค", "ส.ค", "ก.ย", "ต.ค", "พ.ย", "ธ.ค"];
const TH_LONG = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const EN_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const BANGKOK_MS = 7 * 60 * 60_000;
/** Midnight in Bangkok at the start of the given day (month 0-11), this year or, when that has passed, the next. */
function bangkokDay(day: number, month: number, now: Date) {
  const year = new Date(now.getTime() + BANGKOK_MS).getUTCFullYear();
  for (const y of [year, year + 1]) {
    const at = Date.UTC(y, month, day) - BANGKOK_MS;
    if (at > now.getTime() - 24 * 60 * 60_000) return new Date(Math.max(at, now.getTime() + META_SHORT_RETRY_MS));
  }
  return null;
}
/**
 * 30 Dec (the phone: "โควต้าสร้างสื่อหมด" until 2 Jan): when Meta's quota line says until when ("จนถึง 2 ม.ค.",
 * "until January 2", "in 5 hours", "tomorrow"), the time it ends; null when it gives none.
 */
export function limitEnds(line: string, now = new Date()): Date | null {
  const t = line.normalize("NFC").toLowerCase();
  const hours = /(?:in|ใน(?:อีก)?|อีก)\s*(\d{1,2})\s*(?:hours?|hrs?|ชั่วโมง|ชม)/.exec(t);
  if (hours) return new Date(now.getTime() + Number(hours[1]) * 60 * 60_000);
  const minutes = /(?:in|ใน(?:อีก)?|อีก)\s*(\d{1,3})\s*(?:minutes?|mins?|นาที)/.exec(t);
  if (minutes) return new Date(now.getTime() + Math.max(5, Number(minutes[1])) * 60_000);
  for (let m = 0; m < 12; m++) {
    const th = new RegExp(`(\\d{1,2})\\s*(?:${TH_LONG[m]}|${TH_MONTHS[m].replace(".", "\\.?")}\\.?)`).exec(t);
    const en = new RegExp(`(?:${EN_MONTHS[m]}[a-z]*\\.?\\s+(\\d{1,2})(?!\\d))|(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN_MONTHS[m]}[a-z]*)`).exec(t);
    const day = Number(th?.[1] ?? en?.[1] ?? en?.[2] ?? 0);
    if (day >= 1 && day <= 31) return bangkokDay(day, m, now);
  }
  if (/tomorrow|พรุ่งนี้/.test(t)) {
    const local = new Date(now.getTime() + BANGKOK_MS);
    return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - BANGKOK_MS);
  }
  return null;
}
/** Waits when the quota line gives no end: 30 minutes, then 1, 2, 4 and 8 hours, never longer. */
export const LIMIT_WAITS_MIN = [30, 60, 120, 240, 480];
/**
 * 30 Dec (coordinator): Meta's quota answer pauses clip making on this sign-in until the end it gives, or, with none,
 * for a wait that grows with each such answer in a row (within a day). The take and its product are not blamed.
 */
export function limitPause(previous: MetaLogin | null | undefined, line: string, now = new Date()) {
  const inARow = previous?.state === "FAILED" && /^META_LIMIT/.test(previous.note ?? "") && now.getTime() - Date.parse(previous.checkedAt) < 24 * 60 * 60_000;
  const streak = (inARow ? previous.streak ?? 1 : 0) + 1;
  const ends = limitEnds(line, now);
  const until = ends ?? new Date(now.getTime() + LIMIT_WAITS_MIN[Math.min(streak, LIMIT_WAITS_MIN.length) - 1] * 60_000);
  return { streak, until: until.toISOString(), dated: !!ends };
}

/** What the extension reports about a Meta AI clip (POST /api/social-post/browser with "meta"). */
export const metaReportSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("upload-url"), clipId: z.uuid() }),
  z.object({
    action: z.literal("complete"), clipId: z.uuid(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
    width: z.number().int().min(1).max(10_000), height: z.number().int().min(1).max(10_000), durationSeconds: z.number().min(0).max(600),
  }),
  /** notStarted: Meta AI refused before making anything (signed out, no video access yet): the clip goes back to the queue. */
  z.object({ action: z.literal("fail"), clipId: z.uuid(), reason: z.string().trim().min(1).max(300), notStarted: z.boolean().default(false) }),
  /** 24 Dec (Lucky): a new Meta AI chat for an account starts by showing Meta the account's presenter (her sample clip). */
  z.object({ action: z.literal("presenter-face"), clipId: z.uuid() }),
  z.object({ action: z.literal("login"), state: z.enum(["READY", "FAILED"]), note: z.string().trim().max(200).optional() }),
]);
export type MetaReport = z.infer<typeof metaReportSchema>;

/**
 * 28 Dec (two Chrome profiles on one PC take clips for one login, and only one of them works): the two copies of the
 * extension have their own ids, sent as the Origin of what they report. Only the id is kept.
 */
export const extensionId = (origin: string | null | undefined) => /^chrome-extension:\/\/([a-p]{32})$/.exec(origin ?? "")?.[1] ?? null;
/** The copy that made the last video, and how often others' answers were set aside since. */
export interface MetaMaker { id: string; at: string; handed: number }
export const MAX_HANDED = 6;
/** Another copy made a video in the last 3 hours: this one's "no video" or sign-out is its own, not the login's. */
export const otherBrowserWorks = (maker: MetaMaker | null | undefined, id: string | null, now = new Date()) =>
  !!id && !!maker && maker.id !== id && maker.handed < MAX_HANDED && now.getTime() - Date.parse(maker.at) < 3 * 60 * 60_000;
