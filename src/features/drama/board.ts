import { flowErrorLabel } from "@/features/flow-farm/contracts";

/**
 * 11 Dec (Lucky: the shooting page as detailed as a real production board). Everything here is read from what the
 * system already records: each Flow / Meta AI clip made for a shot is one take, the server's own check of a take is
 * the QC list, and the log is built from those records' times. Nothing is guessed.
 */

export interface TakeClip {
  id: string; title: string; status: string; error: string | null; flow_account_id: string | null; required_flow_account_id: string | null;
  duration_seconds: number | null; created_at: string; ready_at: string | null; updated_at: string;
}
export interface BoardShot { id: string; position: number; status: string; flow_clip_id: string | null; error: string | null; retry_after: string | null;
  duration_seconds: number | null; subtitle: string }

export type TakeVerdict = "PASS" | "QC_FAIL" | "MAKER_FAIL" | "MAKING" | "QUEUED" | "CHECKING" | "NOT_SENT" | "DROPPED";
export interface Take extends TakeClip { position: number; number: number; repair: boolean; verdict: TakeVerdict; reason: string | null; maker: "META" | "GOOGLE" | null }

/** Shot number of a drama take, from the title the engine gives it ("ละคร … EP.3 ช็อต 2/5 (ซ่อม)"). */
export function takePosition(title: string) {
  const match = /ช็อต (\d+)\/\d+( \(ซ่อม\))?$/.exec(title);
  return match ? { position: Number(match[1]), repair: Boolean(match[2]) } : null;
}

const QC_FAIL_PREFIX = "ตรวจไม่ผ่าน: ";
export function takeVerdict(clip: TakeClip, shot: BoardShot | undefined): { verdict: TakeVerdict; reason: string | null } {
  if (shot && shot.flow_clip_id === clip.id && shot.status === "DONE") return { verdict: "PASS", reason: null };
  if (clip.status === "GENERATING") return { verdict: "MAKING", reason: null };
  if (clip.status === "QUEUED") return { verdict: "QUEUED", reason: null };
  if (clip.error?.startsWith(QC_FAIL_PREFIX)) return { verdict: "QC_FAIL", reason: clip.error.slice(QC_FAIL_PREFIX.length) };
  if (clip.status === "FAILED") return { verdict: "MAKER_FAIL", reason: flowErrorLabel(clip.error) ?? clip.error ?? "สร้างไม่สำเร็จ" };
  if (clip.status === "SKIPPED_NO_CREDIT") return { verdict: "NOT_SENT", reason: "ยังไม่ได้เริ่มสร้าง ย้ายไปเครื่อง/บัญชีอื่น" };
  if (clip.status === "DISCARDED") return { verdict: "DROPPED", reason: clip.error ?? "เลิกใช้ (สั่งทำใหม่)" };
  return { verdict: "CHECKING", reason: null };
}

/** Which maker made (or is making) a take: Google Flow names its account, Meta AI leaves it empty. */
export function takeMaker(clip: TakeClip): "META" | "GOOGLE" | null {
  if (clip.flow_account_id) return "GOOGLE";
  if (clip.status === "QUEUED" || clip.status === "SKIPPED_NO_CREDIT") return clip.required_flow_account_id ? "GOOGLE" : null;
  return clip.required_flow_account_id ? "GOOGLE" : "META";
}

/** Every take of an episode, grouped by shot, oldest first, numbered TK1, TK2… per shot. */
export function episodeTakes(clips: TakeClip[], shots: BoardShot[]) {
  const byShot = new Map<number, Take[]>();
  for (const clip of clips.toSorted((a, b) => a.created_at.localeCompare(b.created_at))) {
    const at = takePosition(clip.title);
    if (!at) continue;
    const shot = shots.find(s => s.position === at.position);
    const list = byShot.get(at.position) ?? [];
    list.push({ ...clip, position: at.position, repair: at.repair, number: list.length + 1, ...takeVerdict(clip, shot), maker: takeMaker(clip) });
    byShot.set(at.position, list);
  }
  return byShot;
}

/** The server's check of a take (media.ts checkShot), as a list: what passed, what failed, what was not reached. */
export const QC_CHECKS = [
  { label: "ไฟล์วิดีโอเปิดได้", fail: /ไฟล์วิดีโอเสีย|เปิดไฟล์วิดีโอไม่ได้|ไม่พบไฟล์วิดีโอ/ },
  { label: "มีภาพ", fail: /ไม่มีภาพ/ },
  { label: "ยาวพอ (4 วิขึ้นไป)", fail: /สั้นเกินไป/ },
  { label: "ไม่จอดำ", fail: /จอดำ/ },
  { label: "ภาพไม่ค้าง", fail: /ภาพค้าง/ },
] as const;
export type QcState = "PASS" | "FAIL" | "SKIP" | "WAIT";
export function qcOf(take: Pick<Take, "verdict" | "reason">): QcState[] {
  if (take.verdict === "PASS") return QC_CHECKS.map(() => "PASS");
  if (take.verdict === "QC_FAIL") {
    const failed = QC_CHECKS.findIndex(check => check.fail.test(take.reason ?? ""));
    return QC_CHECKS.map((_, i) => failed < 0 ? "SKIP" : i < failed ? "PASS" : i === failed ? "FAIL" : "SKIP");
  }
  return QC_CHECKS.map(() => take.verdict === "MAKING" || take.verdict === "QUEUED" || take.verdict === "CHECKING" ? "WAIT" : "SKIP");
}

/** Minutes from a take entering the queue to its file arriving, over the takes that arrived. */
export function averageTakeMs(takes: Take[]) {
  const times = takes.filter(t => t.ready_at).map(t => Date.parse(t.ready_at as string) - Date.parse(t.created_at)).filter(ms => ms > 0 && ms < 6 * 3600_000);
  return times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
}

export interface LogEntry { at: string; text: string; tags: Array<{ text: string; tone?: "warn" | "ok" | "bad" }> }
const makerName = (maker: Take["maker"], label: (id: string | null) => string | null, take: TakeClip) =>
  maker === "META" ? "Meta AI" : maker === "GOOGLE" ? `Google Flow${label(take.flow_account_id ?? take.required_flow_account_id) ? ` · ${label(take.flow_account_id ?? take.required_flow_account_id)}` : ""}` : "รอเครื่องที่ว่าง";

/** The director's log: what happened on this episode, newest first, from the episode's, shots' and takes' own records. */
export function directorLog(input: {
  episode: { number: number; take: number; title: string; created_at: string; ready_at: string | null; reviewed_at: string | null; review: string; error: string | null; updated_at: string; status: string };
  takes: Take[]; shots: BoardShot[]; label: (id: string | null) => string | null;
}): LogEntry[] {
  const { episode, takes, shots, label } = input, log: LogEntry[] = [];
  log.push({ at: episode.created_at, text: `เริ่มถ่ายตอนที่ ${episode.number}${episode.take > 1 ? ` เวอร์ชัน ${episode.take}` : ""}: ${episode.title}`, tags: [{ text: `${shots.length} ช็อต` }] });
  for (const take of takes) {
    const who = makerName(take.maker, label, take), name = `ช็อต ${take.position} เทค ${take.number}`;
    log.push({ at: take.created_at, text: `ส่ง${name}เข้าคิว${take.repair ? " (ถ่ายซ่อม)" : ""}`, tags: [{ text: who }] });
    const end = take.ready_at ?? take.updated_at;
    if (take.verdict === "PASS") log.push({ at: end, text: `${name} ผ่านการตรวจ${take.duration_seconds ? ` · ยาว ${Number(take.duration_seconds).toFixed(1)} วิ` : ""} ใช้ในตอนนี้`, tags: [{ text: "ตรวจ 5 ข้อ", tone: "ok" }] });
    else if (take.verdict === "QC_FAIL") log.push({ at: end, text: `${name} ไม่ผ่าน: ${take.reason} · ทิ้งไฟล์และถ่ายซ่อมให้เอง`, tags: [{ text: "ถ่ายซ่อม", tone: "warn" }] });
    else if (take.verdict === "MAKER_FAIL") log.push({ at: end, text: `${name} สร้างไม่สำเร็จ: ${take.reason}`, tags: [{ text: who, tone: "bad" }] });
    else if (take.verdict === "NOT_SENT") log.push({ at: end, text: `${name} ยังไม่ได้เริ่มสร้าง ย้ายไปเครื่องอื่นให้เอง ไม่เสียเครดิต`, tags: [{ text: "ย้ายเครื่อง", tone: "warn" }] });
  }
  for (const shot of shots) if (shot.status === "PLANNED" && shot.error && shot.retry_after)
    log.push({ at: new Date(Math.min(Date.now(), Date.parse(shot.retry_after))).toISOString(), text: `ช็อต ${shot.position} รอ: ${shot.error === "NO_CREDIT" ? "เครดิต Flow หมด" : shot.error}`, tags: [{ text: "รอ", tone: "warn" }] });
  if (episode.status === "FAILED" && episode.error) log.push({ at: episode.updated_at, text: `หยุดรอคุณ: ${episode.error}`, tags: [{ text: "ต้องตรวจ", tone: "bad" }] });
  if (episode.ready_at) log.push({ at: episode.ready_at, text: `ตัดต่อตอนที่ ${episode.number} เสร็จ ใส่ซับไทยและชื่อตอนแล้ว`, tags: [{ text: "รอคุณตรวจ" }] });
  if (episode.reviewed_at && episode.review !== "PENDING") log.push({ at: episode.reviewed_at, text: episode.review === "APPROVED" ? "คุณกด “ผ่าน” ตอนนี้แล้ว" : "คุณกด “ไม่ผ่าน” ให้ถ่ายเวอร์ชันใหม่",
    tags: [{ text: episode.review === "APPROVED" ? "ผ่าน" : "ไม่ผ่าน", tone: episode.review === "APPROVED" ? "ok" : "warn" }] });
  return log.toSorted((a, b) => b.at.localeCompare(a.at));
}

/** m:ss */
export const clock = (seconds: number) => { const s = Math.max(0, Math.round(seconds)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
