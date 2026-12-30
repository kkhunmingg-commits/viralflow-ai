import type { ProductClipView } from "@/features/product-links/service";
import { isSlowSocial } from "@/features/affiliate/rotation-plan";
import { ClipVideo } from "@/components/clip-video";
import { PLATFORM_LABEL } from "@/features/product-links/link";
import { SOCIAL_LABEL, SOCIAL_PLATFORMS } from "@/features/social-publish/config";
import { postErrorLabel } from "@/features/social-publish/publishers";
import { ClipPhoneActions } from "../../post/clip-phone-actions";
import { deleteProductClipAction, markProductClipPostedAction, postTikTokAction, remakeProductClipAction, reviewProductClipAction, scheduleClipsAction, unscheduleClipAction } from "../actions";
import { bangkokTime, STATUS_TH } from "../clip-cards";
import { shopeeQuery } from "@/features/product-links/shopee-match";
import { ShopeeMatchBox } from "./shopee-match-box";
import { localClipUrl } from "@/features/affiliate/local-clip";
import { sendClipToPhonesAction } from "../../phones/actions";
import { AffClipFold } from "./clip-fold";

/** 16 Dec: in phone mode, the accounts on the plugged-in phones ("tiktok:lunarissie" → "TikTok · lunarissie"). */
export type PhoneTargetOption = { value: string; label: string };

/**
 * 9 Dec (Lucky: "the product part is still off — make it beautiful, professional, every menu there"): one clip card for
 * the Affiliate page. Video on the left, everything else on the right in a fixed order: title + status, facts, where
 * the file is kept, the scenes, then one action bar for the clip's stage (review / post / history).
 */
const BACK = "/product-clips/affiliate";
const TONE: Record<string, string> = { REVIEW: "review", APPROVED: "ready", PUBLISHED: "done", PUBLISHING: "work", REJECTED: "muted", FAILED: "muted" };
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
/** 30 Dec (Lucky: customers see this page): cancel notes are written for the team, so customers get a neutral line. */
export const shownError = (error: string) => /^\s*(ยกเลิก|cancel)/i.test(error) ? "ยกเลิกแล้ว ไม่ได้โพสต์คลิปนี้" : error;

export function AffiliateClipCard({ job, ready, price, phone, phoneLive, thumb }: { job: ProductClipView; ready: string[]; price?: number | null; phone?: PhoneTargetOption[]; phoneLive?: boolean; thumb?: string | null }) {
  const name = job.script.shortName ?? job.title;
  const shots = job.script.shots ?? [];
  const cloud = job.final?.cloud !== false && !!job.final_clip_id;
  const tiktok = job.platform === "TIKTOK";
  const summary = <>
    {thumb ? <img className="aff-clip-thumb" src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="aff-clip-thumb" aria-hidden="true">🛍️</span>}
    <span className="aff-clip-sum-text"><b>{name}</b><span className={`aff-chip ${TONE[job.status] ?? "work"}`}>{STATUS_TH[job.status]}</span></span>
  </>;
  return <AffClipFold summary={summary}>
    <div className="aff-clip-media">
      {cloud ? <ClipVideo clipId={job.final_clip_id ?? ""} label={name} />
        // 14 Dec: kept only on the computer that made it: plays from there (on that computer).
        : job.final?.localPath && job.final_clip_id ? <>
          <video controls playsInline preload="none" src={`${localClipUrl(job.final_clip_id)}`} data-local-clip={job.final_clip_id} aria-label={name}
            title="เล่นจากคอมที่เก็บคลิป (เปิดหน้านี้บนคอมเครื่องนั้น)" />
          {/* A phone cannot reach the PC's own player, so it gets a line instead of a broken video. */}
          <p className="aff-clip-on-pc"><span aria-hidden="true">💻</span> คลิปเก็บอยู่ในคอม เปิดดูได้ที่คอมเครื่องที่ทำคลิป</p></>
        : <div className="aff-clip-gone"><span aria-hidden="true">💾</span><p>{job.final_clip_id ? "ลบไฟล์แล้ว" : "ยังไม่มีคลิป"}</p></div>}
    </div>
    <div className="aff-clip-body">
      <header className="aff-clip-head">
        <h3 title={job.title}>{name}</h3>
        <span className={`aff-chip ${TONE[job.status] ?? "work"}`}>{STATUS_TH[job.status]}</span>
      </header>
      <ul className="aff-facts">
        <li>{PLATFORM_LABEL[job.platform]}</li>
        <li>{job.length_seconds} วิ · {shots.length} ซีน</li>
        {job.ready_at && <li>เสร็จ {bangkokTime(job.ready_at)}</li>}
        <li><a href={job.link} target="_blank" rel="noreferrer noopener">เปิดหน้าสินค้า ↗</a></li>
      </ul>

      <p className="aff-kept">{job.final?.localPath
        ? <><span className="aff-dot ok" aria-hidden="true" />เก็บในคอมแล้ว · <span title={job.final.localPath}>{fileName(job.final.localPath)}</span></>
        : !cloud && job.final_clip_id ? <><span className="aff-dot" aria-hidden="true" />ลบไฟล์แล้ว (โพสต์แล้วหรือกดลบ)</>
        : !job.final_clip_id ? <><span className="aff-dot" aria-hidden="true" />ยังไม่มีไฟล์คลิป</>
        : <><span className="aff-dot" aria-hidden="true" />รอเครื่องในคอมเก็บลง D: (เปิดคอมไว้)</>}</p>

      {shots.length > 0 && <ol className="aff-scenes-list">{shots.map(s => <li key={s.position}>
        <span className="aff-scene-n">{s.position + 1}</span><span><b>{s.roleTh}</b> “{s.narration}”</span></li>)}</ol>}

      {job.posts.length > 0 && <ul className="aff-facts">{job.posts.map(p => <li key={p.platform}>{SOCIAL_LABEL[p.platform]}: {p.status === "DONE"
        ? (p.url ? <a href={p.url} target="_blank" rel="noreferrer noopener">✓ ดูโพสต์</a> : "✓ โพสต์แล้ว") : p.status === "FAILED" ? `✗ ${postErrorLabel(p.error)}` : "กำลังโพสต์…"}</li>)}</ul>}
      {job.error && <p className="aff-warn">{shownError(job.error)}</p>}

      <details className="aff-caption">
        <summary>แคปชันและแฮชแท็ก</summary>
        <textarea readOnly rows={6} defaultValue={job.script.caption} aria-label="แคปชัน" />
        {job.script.compliance?.issues.length > 0 && <p className="aff-warn">ตรวจกฎ: {job.script.compliance.issues.join(" · ")}</p>}
      </details>

      {job.status === "REVIEW" && <form action={reviewProductClipAction} className="aff-actions">
        <input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
        <p className="aff-hint">ดูให้แน่ใจว่าสินค้าในคลิปตรงกับของจริง ตัวหนังสือ/โลโก้ไม่เพี้ยน และเสียงพูดไม่เกินจากหน้าร้าน</p>
        {!tiktok && <fieldset className="aff-targets"><legend>โพสต์ออโต้ไปที่</legend>{SOCIAL_PLATFORMS.map(p => <label key={p} className="aff-toggle">
          <input type="checkbox" name="target" value={p} defaultChecked /><span>{SOCIAL_LABEL[p]}{ready.includes(p) ? "" : " · Chrome"}</span></label>)}</fieldset>}
        <div className="aff-buttons">
          <button className="aff-btn primary" name="decision" value="APPROVE" type="submit">✓ ผ่าน{tiktok ? "" : " · โพสต์"}</button>
          <button className="aff-btn ghost danger" name="decision" value="REJECT" type="submit">✗ ไม่ผ่าน · ลบทิ้ง</button>
        </div>
      </form>}

      {job.status === "APPROVED" && job.script.schedule && <form action={unscheduleClipAction} className="aff-scheduled">
        <input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
        <span>⏰ ตั้งเวลาโพสต์เอง {bangkokTime(job.script.schedule.at)} น. · {job.script.schedule.device === "PHONE" ? "ผ่านมือถือ" : "ผ่านคอม (TikTok" + (job.script.schedule.socials.length ? " + " + job.script.schedule.socials.map(s => SOCIAL_LABEL[s as keyof typeof SOCIAL_LABEL] ?? s).join(" · ") : "") + ")"}</span>
        <button className="aff-link danger" type="submit">ยกเลิกเวลา</button></form>}
      {job.status === "APPROVED" && <div className="aff-actions">
        <p className="aff-hint">เปิดหน้านี้ในมือถือ กด “แชร์” แล้วเลือกแอป TikTok (แคปชันคัดลอกให้แล้ว) จากนั้นปักตะกร้าสินค้าตัวเดียวกัน · Shopee Video: บันทึกวิดีโอแล้วอัปในแอป Shopee</p>
        {cloud && job.final_clip_id && <ClipPhoneActions clipId={job.final_clip_id} caption={job.script.caption} />}
        {tiktok && <ShopeeMatchBox jobId={job.id} query={shopeeQuery(job.title)} title={job.title} price={price ?? null} match={job.script.shopee ?? null} />}
        {phone && job.final_clip_id && <form action={sendClipToPhonesAction} className="aff-postall">
          <input type="hidden" name="clipId" value={job.final_clip_id} /><input type="hidden" name="caption" value={job.script.caption ?? ""} />
          <input type="hidden" name="back" value="/product-clips/affiliate#aff-post" />
          {phone.length ? <fieldset className="aff-targets"><legend>โพสต์ผ่านมือถือไปที่</legend>{phone.map(t => <label key={t.value} className="aff-toggle">
            <input type="checkbox" name="target" value={t.value} defaultChecked={!isSlowSocial(t.value)} /><span>{t.label}</span></label>)}</fieldset>
            : <p className="aff-warn">ยังไม่มีมือถือเชื่อมต่อ หรือยังไม่ได้ใส่ชื่อบัญชีในมือถือ</p>}
          <button className="aff-btn primary" type="submit" disabled={!phone.length}>📱 โพสต์ผ่านมือถือ{phoneLive ? " (โพสต์จริง)" : " (ซ้อม)"}</button>
          {!job.script.schedule && <LaterFields jobId={job.id} device="PHONE" disabled={!phone.length} />}</form>}
        {!phone && tiktok && cloud && job.external_id && <form action={postTikTokAction} className="aff-postall"><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
          {<fieldset className="aff-targets"><legend>{job.script.shopee ? "โพสต์ต่อด้วยลิงก์ค่าคอม Shopee ไปที่" : "โพสต์ต่อไปที่ (ยังไม่มีลิงก์ Shopee: โพสต์คลิปกับแคปชัน)"}</legend>{SOCIAL_PLATFORMS.map(p => <label key={p} className="aff-toggle">
            <input type="checkbox" name="target" value={p} /><span>{SOCIAL_LABEL[p]}{ready.includes(p) ? "" : " · Chrome"}</span></label>)}</fieldset>}
          <button className="aff-btn primary" type="submit">▶ โพสต์เลย: TikTok + ปักตะกร้าออโต้ · และทุกแพลตฟอร์มที่ติ๊ก</button>
          {!job.script.schedule && <LaterFields jobId={job.id} device="PC" />}</form>}
        <div className="aff-buttons">
          <form action={markProductClipPostedAction}><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
            <button className="aff-btn ghost" type="submit" title="ปุ่มนี้ไม่ได้โพสต์ให้ แค่บันทึกว่าคุณโพสต์เองไปแล้ว">✓ โพสต์เองไปแล้ว (แค่บันทึก ไม่ได้โพสต์ให้)</button></form>
          {cloud ? <a className="aff-btn ghost" href={`/api/library/${job.final_clip_id}/video?download=1`}>⬇ ดาวน์โหลด MP4</a>
            : job.final?.localPath && job.final_clip_id ? <a className="aff-btn ghost" href={`${localClipUrl(job.final_clip_id)}?download=1`}>⬇ ดาวน์โหลด MP4</a> : null}
          <Remake job={job} />
          <Delete job={job} />
        </div>
      </div>}

      {["PUBLISHED", "REJECTED", "FAILED"].includes(job.status) && <div className="aff-actions"><div className="aff-buttons">
        {job.published_at && <span className="aff-hint">โพสต์เมื่อ {bangkokTime(job.published_at)}</span>}
        <Remake job={job} />
        <Delete job={job} />
      </div></div>}
    </div>
  </AffClipFold>;
}

function Remake({ job }: { job: ProductClipView }) {
  return <form action={remakeProductClipAction}><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
    <button className="aff-btn ghost" type="submit">↻ ทำคลิปใหม่</button></form>;
}
function Delete({ job }: { job: ProductClipView }) {
  return <form action={deleteProductClipAction}><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
    <button className="aff-btn ghost danger" type="submit">ลบ</button></form>;
}

/*
 * 25 Dec (Lucky: "ตอนนี้ถ้าสั่งโพสจะต้องไปแค่ tiktok กับ shopee"): in every post form above and below, Facebook / Instagram /
 * YouTube start unticked. They have their own plan (social-plan-panel.tsx); ticking one here still posts this clip there.
 */

/**
 * 16 Dec (Lucky): one clip, posted by itself in N hours (the same ticked places as "โพสต์เลย").
 * 18 Dec (Lucky: set 2 h and 3 h, pressed post, it went out at once): the box starts empty, and a number typed in it
 * wins whichever button is pressed (or Enter): the post button then sets the time instead of posting now.
 */
function LaterFields({ jobId, device, disabled }: { jobId: string; device: "PC" | "PHONE"; disabled?: boolean }) {
  return <span className="aff-later">
    <input type="hidden" name="id" value={jobId} /><input type="hidden" name="device" value={device} /><input type="hidden" name="gapHours" value="1" /><input type="hidden" name="one" value="1" />
    <label>หรือโพสต์เองในอีก <input name="startHours" type="number" inputMode="decimal" min={0.5} max={336} step={0.5} placeholder="เช่น 2" aria-label="อีกกี่ชั่วโมง (เว้นว่าง = โพสต์เลย)" /> ชั่วโมง</label>
    <button className="aff-btn ghost" type="submit" formAction={scheduleClipsAction} disabled={disabled}>⏰ ตั้งเวลา</button>
  </span>;
}

/**
 * 16 Dec (Lucky): schedule several passed clips at once: the first in N hours, then one every M hours, so the
 * channel is not flooded. Computer: TikTok with the basket + ticked platforms; phone mode: the ticked phone accounts.
 */
export function BatchSchedule({ jobs, phone }: { jobs: ProductClipView[]; phone?: PhoneTargetOption[] }) {
  const open = jobs.filter(job => job.status === "APPROVED" && !job.script.schedule && job.final_clip_id && (phone || (job.platform === "TIKTOK" && job.external_id && job.final?.cloud !== false)));
  if (open.length < 2) return null;
  return <details className="aff-batch">
    <summary>⏰ ตั้งเวลารวมหลายคลิป ({open.length} คลิปที่ผ่านแล้ว ยังไม่ได้ตั้งเวลา)</summary>
    <form action={scheduleClipsAction} className="aff-actions">
      <input type="hidden" name="back" value={BACK} /><input type="hidden" name="device" value={phone ? "PHONE" : "PC"} />
      <fieldset className="aff-targets"><legend>คลิปที่จะตั้งเวลา (เรียงตามนี้)</legend>{open.map(job => <label key={job.id} className="aff-toggle">
        <input type="checkbox" name="id" value={job.id} defaultChecked /><span>{job.script.shortName ?? job.title}</span></label>)}</fieldset>
      {phone ? <fieldset className="aff-targets"><legend>โพสต์ผ่านมือถือไปที่</legend>{phone.map(t => <label key={t.value} className="aff-toggle">
          <input type="checkbox" name="phoneTarget" value={t.value} defaultChecked={!isSlowSocial(t.value)} /><span>{t.label}</span></label>)}</fieldset>
        : <fieldset className="aff-targets"><legend>TikTok + ปักตะกร้า และโพสต์ต่อไปที่</legend>{SOCIAL_PLATFORMS.map(p => <label key={p} className="aff-toggle">
          <input type="checkbox" name="target" value={p} /><span>{SOCIAL_LABEL[p]}</span></label>)}</fieldset>}
      <p className="aff-later">
        <label>คลิปแรกในอีก <input name="startHours" type="number" inputMode="decimal" min={0} max={336} step={0.5} defaultValue={1} aria-label="คลิปแรกในอีกกี่ชั่วโมง" /> ชั่วโมง</label>
        <label>แล้วเว้นคลิปละ <input name="gapHours" type="number" inputMode="decimal" min={0.25} max={72} step={0.25} defaultValue={3} aria-label="เว้นคลิปละกี่ชั่วโมง" /> ชั่วโมง</label>
      </p>
      <button className="aff-btn primary" type="submit">⏰ ตั้งเวลารวม</button>
    </form>
  </details>;
}
