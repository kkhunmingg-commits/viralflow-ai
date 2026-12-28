import { flowClipStatusLabels, flowErrorLabel, type FlowClipStatus } from "@/features/flow-farm/contracts";
import { ClipVideo } from "@/components/clip-video";
import { canRecut, type ProductClipView } from "@/features/product-links/service";
import { SOCIAL_LABEL, SOCIAL_PLATFORMS } from "@/features/social-publish/config";
import { postErrorLabel } from "@/features/social-publish/publishers";
import { PLATFORM_LABEL } from "@/features/product-links/link";
import { lookupErrorLabel } from "@/features/product-links/browser-lookup";
import { ClipPhoneActions } from "../post/clip-phone-actions";
import { deleteProductClipAction, markProductClipPostedAction, remakeProductClipAction, retryProductShotAction, reviewProductClipAction } from "./actions";
import { parkedShot } from "@/features/product-links/retry";
import { isReelsClip } from "@/features/product-links/script";
import { MAX_SHOT_ATTEMPTS } from "@/features/product-links/service";

/** The product clip cards, shared by the Shopee/Lazada tab and the Affiliate ออโต้ page. */
export const STATUS_TH: Record<ProductClipView["status"], string> = {
  PRODUCING: "กำลังสร้างช็อตใน Flow", ASSEMBLING: "กำลังตัดต่อ", REVIEW: "รอตรวจ", APPROVED: "อนุมัติแล้ว (โพสต์เอง)", PUBLISHING: "กำลังโพสต์",
  PUBLISHED: "โพสต์แล้ว", REJECTED: "ไม่ผ่าน", FAILED: "ไม่สำเร็จ",
};
/** Where a card's buttons go back to (the Shopee/Lazada tab by default). */
type Back = "/product-clips" | "/product-clips/affiliate";
const BackField = ({ back }: { back?: Back }) => back ? <input type="hidden" name="back" value={back} /> : null;
/** 9 Dec: where the finished file is kept (the computer's clip library on D:, the cloud copy until it is posted). */
export function KeptAt({ job }: { job: ProductClipView }) {
  if (!job.final) return null;
  return <p className="pl-kept">{job.final.localPath ? <>💾 เก็บในคอมแล้ว: <code>{job.final.localPath}</code></> : "⏳ รอเครื่องสร้างคลิปในคอมเก็บลงคลัง D: (เปิดคอมไว้)"}
    {!job.final.cloud && " · ลบไฟล์บนคลาวด์แล้ว (ไม่กินพื้นที่ฟรี)"}</p>;
}
export const bangkokTime = (iso: string) => new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

const nameOf = (job: ProductClipView) => job.script.shortName ?? job.title;

function Script({ job }: { job: ProductClipView }) {
  if (!job.script.shots) return null;
  return <details className="pl-script"><summary>สคริปต์ {job.script.shots.length} ช็อต · ฉาก “{job.script.setTh}”{job.script.formatTh ? ` · สไตล์ “${job.script.formatTh}”` : ""}</summary>
    {job.script.hookText && <p className="manual-muted">ตัวหนังสือเปิดคลิป: “{job.script.hookText}”</p>}
    <ol>{job.script.shots.map(s => <li key={s.position}><strong>{s.roleTh}</strong> “{s.narration}”</li>)}</ol>
    {job.script.dropped.length > 0 && <p className="manual-muted">ตัดออก: {job.script.dropped.map(d => `“${d.text}” (${d.reason})`).join(" · ")}</p>}
    {job.script.compliance.issues.length > 0 && <p className="manual-warning">ตรวจกฎ: {job.script.compliance.issues.join(" · ")}</p>}
    <textarea className="library-caption" readOnly rows={5} defaultValue={job.script.caption} aria-label="แคปชัน" />
    <p className="manual-muted">คอมเมนต์แรก: {job.script.comment}</p>
  </details>;
}

export function ReviewCard({ job, ready, back }: { job: ProductClipView; ready: string[]; back?: Back }) {
  return <article className="library-clip pl-card">
    {job.final_clip_id && <ClipVideo clipId={job.final_clip_id} label={job.title} />}
    <div className="library-clip-body">
      <h3>{nameOf(job)}</h3>
      <p className="library-meta">{PLATFORM_LABEL[job.platform]} · {job.length_seconds} วิ · <a href={job.link} target="_blank" rel="noreferrer noopener">เปิดหน้าสินค้า</a></p>
      <p className="manual-muted">ตรวจ: สินค้าในคลิปหน้าตาตรงกับของจริง ตัวหนังสือ/โลโก้ไม่เพี้ยน และเสียงพูดไม่เกินจากหน้าร้าน</p>
      <KeptAt job={job} />
      <Script job={job} />
      <form action={reviewProductClipAction} className="pl-review">
        <input type="hidden" name="id" value={job.id} /><BackField back={back} />
        {job.platform === "TIKTOK"
          ? <p className="manual-muted">สินค้า TikTok Shop: กดผ่านแล้ว คลิปจะอยู่ในประวัติด้านล่าง เปิดในมือถือ กดแชร์ไปแอป TikTok แล้วปักตะกร้าสินค้าตัวนี้ในแอป (TikTok ไม่ให้ระบบภายนอกแนบตะกร้า)</p>
          : <fieldset><legend>โพสต์อัตโนมัติไปที่</legend>{SOCIAL_PLATFORMS.map(p => <label key={p} className="manual-check">
          <input type="checkbox" name="target" value={p} defaultChecked />
          {SOCIAL_LABEL[p]}{ready.includes(p) ? "" : " (ผ่าน Chrome)"}</label>)}</fieldset>}
        <div className="library-inline">
          <button className="manual-primary" name="decision" value="APPROVE" type="submit">{job.platform === "TIKTOK" ? "ผ่าน" : "ผ่าน · โพสต์"}</button>
          <button className="manual-secondary" name="decision" value="REJECT" type="submit" title="ลบคลิปนี้ทิ้ง ไม่สร้างใหม่">ไม่ผ่าน · ลบทิ้ง</button>
        </div>
      </form>
    </div>
  </article>;
}

function LookupLine({ job }: { job: ProductClipView }) {
  const lookup = job.script.lookup!;
  const text = lookup.state === "LOGIN" ? lookupErrorLabel("LOGIN_REQUIRED")
    : lookup.state === "CLAIMED" ? "เครื่องสร้างคลิปกำลังเปิดหน้าสินค้า ดึงชื่อ รูป และรายละเอียด…"
    : "รอเครื่องสร้างคลิปในคอมเปิดหน้าสินค้า (เปิดคอมที่ติดตั้งไว้ไว้)";
  return <p className={lookup.state === "LOGIN" ? "manual-warning" : "manual-muted"}>{text} <a href={job.link} target="_blank" rel="noreferrer noopener">{lookup.state === "LOGIN" ? "เปิดหน้าสินค้า ↗" : "ลิงก์"}</a></p>;
}

export function WorkingCard({ job, back }: { job: ProductClipView; back?: Back }) {
  const lookup = job.script.lookup;
  return <article className="pl-row">
    <div><strong>{nameOf(job)}</strong> · {job.length_seconds} วิ · {lookup ? "กำลังดึงข้อมูลสินค้า" : STATUS_TH[job.status]}
      {lookup && <LookupLine job={job} />}
      {job.status === "PRODUCING" && !lookup && <ol className="pl-shots">{job.script.shots.map((shot, i) => {
        const state = job.shots[i];
        const label = state ? flowClipStatusLabels[state.status as FlowClipStatus] ?? state.status : "รอคิว";
        return <li key={i}>{shot.roleTh}: {label}{state?.error && state.status !== "READY" ? ` · ${flowErrorLabel(state.error)}` : ""}{(job.shot_attempts[i] ?? 1) > 1 ? ` (ครั้งที่ ${job.shot_attempts[i]})` : ""}</li>;
      })}</ol>}
      {job.status === "PUBLISHING" && <ul className="pl-shots">{job.posts.map(p => <li key={p.platform}>{SOCIAL_LABEL[p.platform]}: {p.status === "DONE" ? "✓ โพสต์แล้ว" : p.status === "FAILED" ? `✗ ${postErrorLabel(p.error)}`
        : p.via === "BROWSER" ? (p.status === "PENDING" ? "รอ Chrome ที่มีส่วนขยาย ViralFlow (เปิด Chrome ทิ้งไว้)" : "Chrome กำลังโพสต์…") : "กำลังส่ง…"}</li>)}</ul>}
      {job.error && lookup?.state !== "LOGIN" && <p className="manual-warning">{job.error}</p>}
    </div>
    {job.status === "PRODUCING" && parkedShot(isReelsClip(job.length_seconds, job.script.shotSeconds ?? 8), job.shots.map(s => s?.status), job.shot_attempts, MAX_SHOT_ATTEMPTS) !== null &&
      <form action={retryProductShotAction}><input type="hidden" name="id" value={job.id} /><BackField back={back} /><button className="library-link" type="submit">ลองช็อตที่ขาดอีกครั้ง</button></form>}
    {job.status === "PRODUCING" && <form action={deleteProductClipAction}><input type="hidden" name="id" value={job.id} /><BackField back={back} /><button className="library-link danger" type="submit">ยกเลิก</button></form>}
  </article>;
}

export function DoneCard({ job, back }: { job: ProductClipView; back?: Back }) {
  const caption = job.script.caption;
  return <article className="pl-row">
    <div><strong>{nameOf(job)}</strong> · {job.length_seconds} วิ · {STATUS_TH[job.status]}{job.published_at ? ` · ${bangkokTime(job.published_at)}` : ""}
      {job.posts.length > 0 && <ul className="pl-shots">{job.posts.map(p => <li key={p.platform}>{SOCIAL_LABEL[p.platform]}: {p.status === "DONE"
        ? <>{p.url ? <a href={p.url} target="_blank" rel="noreferrer noopener">✓ ดูโพสต์</a> : "✓ โพสต์แล้ว"}{p.via === "BROWSER" ? " · ลิงก์สินค้าอยู่ในแคปชัน" : p.commented ? " · คอมเมนต์ลิงก์แล้ว" : ` · ${postErrorLabel(p.error) ?? "ยังไม่ได้คอมเมนต์ลิงก์"}`}</>
        : `✗ ${postErrorLabel(p.error)}`}</li>)}</ul>}
      {job.error && <p className="manual-warning">{job.error}</p>}
      <KeptAt job={job} />
      {job.final_clip_id && job.final?.cloud !== false && (job.status === "APPROVED" || job.status === "PUBLISHED") && <div className="pl-tiktok"><p className="manual-muted">TikTok / Shopee Video: เปิดหน้านี้ในมือถือ กดแชร์ แล้วเลือกแอป TikTok หรือ Shopee (ไม่มีให้เลือก กด “บันทึกวิดีโอ” แล้วอัปในแอป Shopee) แคปชันคัดลอกให้แล้ว วางได้เลย แล้วปักตะกร้า/เพิ่มสินค้าในแอป</p>
        <ClipPhoneActions clipId={job.final_clip_id} caption={caption} />
        <a className="manual-secondary" href={`/api/library/${job.final_clip_id}/video?download=1`}>ดาวน์โหลด MP4</a></div>}
    </div>
    <div className="library-inline">
      {job.status === "APPROVED" && <form action={markProductClipPostedAction}><input type="hidden" name="id" value={job.id} /><BackField back={back} />
        <button className="manual-primary" type="submit" title="ปุ่มนี้ไม่ได้โพสต์ให้ แค่บันทึกว่าคุณโพสต์เองไปแล้ว ระบบจะลบไฟล์บนคลาวด์ (คลิปยังอยู่ใน D:)">✓ โพสต์เองไปแล้ว (แค่บันทึก ไม่ได้โพสต์ให้)</button></form>}
      <form action={remakeProductClipAction}><input type="hidden" name="id" value={job.id} /><BackField back={back} /><button className="manual-secondary" type="submit">{canRecut(job) ? "ตัดต่อใหม่ (ไม่เสียเครดิต)" : job.image_paths.length ? "ทำใหม่ (ฉากใหม่)" : "ลองดึงข้อมูลใหม่"}</button></form>
      <form action={deleteProductClipAction}><input type="hidden" name="id" value={job.id} /><BackField back={back} /><button className="library-link danger" type="submit">ลบ</button></form>
    </div>
  </article>;
}

