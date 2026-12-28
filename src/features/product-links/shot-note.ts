import { flowErrorLabel } from "@/features/flow-farm/contracts";

/** 28 Dec (Lucky waited an hour with 2 of 7 takes missing and no word why): what an unfinished take is waiting for. */
export function shotNote(shot: { status: string; error: string | null; updated_at?: string } | null, attempts: number, max: number, retryWaitMs: number) {
  if (shot?.status === "READY") return null;
  if (shot?.status === "GENERATING") return attempts > 1 ? `กำลังสร้าง (ครั้งที่ ${attempts}/${max})` : "กำลังสร้าง";
  const why = flowErrorLabel(shot?.error?.replace(/^ยังไม่ได้สร้าง: /, ""));
  if (shot?.status === "QUEUED") return why ? `รอคิวลองอีกครั้ง: ${why}` : "รอคิว (ทำทีละช็อต)";
  if (shot?.status === "SKIPPED_NO_CREDIT") return "เครดิตหมด รอเครดิตรอบใหม่";
  if (attempts >= max) return `ไม่สำเร็จครบ ${max} ครั้ง${why ? `: ${why}` : ""}`;
  const at = shot?.updated_at ? new Date(Date.parse(shot.updated_at) + retryWaitMs).toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" }) : null;
  return `ไม่สำเร็จ${why ? `: ${why}` : ""} · ลองครั้งที่ ${attempts + 1}/${max}${at ? ` หลัง ${at} น.` : ""}`;
}
