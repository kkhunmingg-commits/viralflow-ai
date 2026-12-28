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

/** Each profile's extension sends its own random id (x-viralflow-browser); what it last did is kept under it. */
export interface BrowserSeen { seenAt: string; madeAt?: string; fails: number }
export type Browsers = Record<string, BrowserSeen>;
export const browserId = (value: string | null | undefined) => /^[0-9a-f-]{36}$/i.test(value ?? "") ? value!.toLowerCase() : null;
/** It asks for work at least every 20 minutes, busy or not. */
export const BROWSER_SEEN_MS = 25 * 60_000;
const works = (b: BrowserSeen | undefined) => !!b?.madeAt && b.fails < 2;
/** A working copy always gets work; any other only while no working one has been around. One copy alone: always. */
export const mayClaim = (all: Browsers, id: string, now = new Date()) =>
  works(all[id]) || !Object.entries(all).some(([other, b]) => other !== id && works(b) && now.getTime() - Date.parse(b.seenAt) < BROWSER_SEEN_MS);
/** Records a look for work, a made video or a failed take; the eight copies seen last are kept. */
export function noteBrowserEvent(all: Browsers, id: string, event: "seen" | "made" | "failed", now = new Date()): Browsers {
  const before = all[id] ?? { seenAt: now.toISOString(), fails: 0 };
  const next = { ...before, seenAt: now.toISOString(), ...(event === "made" ? { madeAt: now.toISOString(), fails: 0 } : event === "failed" ? { fails: before.fails + 1 } : {}) };
  return Object.fromEntries(Object.entries({ ...all, [id]: next }).sort((a, b) => b[1].seenAt.localeCompare(a[1].seenAt)).slice(0, 8));
}
