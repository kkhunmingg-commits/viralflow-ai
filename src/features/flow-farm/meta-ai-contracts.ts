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
export interface MetaLogin { state: "READY" | "FAILED"; note: string | null; checkedAt: string }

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
