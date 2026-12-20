import { SOCIAL_LABEL, SOCIAL_PLATFORMS } from "@/features/social-publish/config";
import { postErrorLabel } from "@/features/social-publish/publishers";
import { ROTATION_MAX_GAP_HOURS, ROTATION_MAX_ROUNDS, ROTATION_MIN_GAP_HOURS, planRunning, type RotationClip, type RotationPlan } from "@/features/affiliate/rotation-plan";
import { bangkokTime } from "../clip-cards";
import { startRotationAction, stopRotationAction } from "./actions";
import type { PhoneTargetOption } from "./clip-card";
import { PresenterPick } from "./presenter-pick";
import { PRESENTER_LABELS } from "@/features/product-links/presenters";

const CAP_PLATFORMS = ["FACEBOOK", "INSTAGRAM", "YOUTUBE", "SHOPEE"] as const;
const CAP_LABEL: Record<string, string> = { FACEBOOK: "Facebook Reels", INSTAGRAM: "Instagram Reels", YOUTUBE: "YouTube Shorts", SHOPEE: "Shopee Video" };
const CLIP_STATE: Record<string, string> = { PRODUCING: "กำลังทำคลิป", ASSEMBLING: "กำลังตัดต่อ", REVIEW: "เสร็จ · กำลังส่งโพสต์", APPROVED: "รอโพสต์",
  PUBLISHING: "กำลังโพสต์", PUBLISHED: "โพสต์แล้ว", FAILED: "ทำคลิปไม่สำเร็จ", REJECTED: "ลบแล้ว" };

/**
 * 20 Dec (Lucky): "โพสต์ออโต้วนหลายบัญชี". Tick the TikTok accounts (they post in this order), how many rounds and how
 * many hours apart. Each round: one clip per account, each of a different product, posted with no review.
 */
export function RotationPanel({ accounts, lengths, viaPhone, phoneSocials, view, presenters }: {
  accounts: Array<{ id: string; label: string }>; presenters: Record<string, number>; lengths: Array<{ value: number; label: string }>; viaPhone: boolean;
  phoneSocials?: PhoneTargetOption[]; view: { plan: RotationPlan; clips: RotationClip[] } | null;
}) {
  const running = view && planRunning(view.plan) ? view.plan : null;
  const name = (id: string) => accounts.find(a => a.id === id)?.label ?? "บัญชีที่ถูกซ่อน";
  return <section className="aff-start-card aff-rotation" aria-labelledby="aff-rotation-title">
    <div className="aff-start-main">
      <h3 id="aff-rotation-title" className="aff-label">🔁 โพสต์ออโต้วนหลายบัญชี TikTok (ไม่ต้องกดผ่าน)</h3>
      {running ? <>
        <p className="aff-muted">กำลังทำงาน · {running.accounts.length} บัญชี × {running.rounds} รอบ ทุก {running.gapHours} ชั่วโมง ·
          เริ่มแล้ว {running.roundsStarted}/{running.rounds} รอบ{running.roundsStarted < running.rounds ? ` · รอบถัดไป ${bangkokTime(running.nextRoundAt)} น.` : " · กำลังโพสต์คลิปสุดท้าย"}</p>
        <p className="aff-muted">ลำดับ: {running.accounts.map((id, i) => `${i + 1}. ${name(id)} (${id in presenters ? PRESENTER_LABELS[presenters[id]] ?? "สุ่ม" : "สุ่ม"})`).join(" → ")} · {viaPhone ? "โพสต์ผ่านมือถือ (เสียบมือถือและเปิดคอมไว้)" : "โพสต์ผ่าน Chrome (เปิดคอมและ Chrome ไว้)"}</p>
        {running.socialCaps && running.socials.length > 0 && <p className="aff-muted">ส่งต่อ: {[...new Set(running.socials.map(x => x.split(":")[0].toUpperCase()))].map(p => `${CAP_LABEL[p] ?? p} ไม่เกิน ${running.socialCaps![p] ?? 0} คลิป/วัน`).join(" · ")} · ชั่วโมงละไม่เกิน 1 คลิป</p>}
        {running.note && <p className="aff-warn">{running.note}</p>}
        <form action={stopRotationAction}><button className="aff-btn ghost danger" type="submit">■ หยุดโพสต์ออโต้</button></form>
      </> : accounts.length ? <form action={startRotationAction} className="aff-settings">
        <fieldset className="aff-targets"><legend>บัญชีที่ใช้ (ติ๊กกี่บัญชีก็ได้ โพสต์ไล่ตามลำดับนี้) และตัวละครของแต่ละบัญชี (เลือกแล้วจำทันที)</legend>
          {accounts.map((a, i) => <div key={a.id} className="aff-rot-account"><label className="aff-toggle"><input type="checkbox" name="account" value={a.id} defaultChecked /><span>{i + 1}. {a.label}</span></label>
            <PresenterPick accountId={a.id} saved={a.id in presenters ? presenters[a.id] : null} /></div>)}</fieldset>
        <label className="aff-select"><span className="aff-label">จำนวนรอบ (= คลิปต่อบัญชี)</span>
          <input name="rounds" type="number" inputMode="numeric" min={1} max={ROTATION_MAX_ROUNDS} step={1} defaultValue={10} required aria-label="จำนวนรอบ" /></label>
        <label className="aff-select"><span className="aff-label">เว้นแต่ละรอบ (ชั่วโมง)</span>
          <input name="gapHours" type="number" inputMode="decimal" min={ROTATION_MIN_GAP_HOURS} max={ROTATION_MAX_GAP_HOURS} step={0.25} defaultValue={1} required aria-label="เว้นแต่ละรอบกี่ชั่วโมง" /></label>
        <label className="aff-select"><span className="aff-label">ความยาวคลิป</span><select name="lengthSeconds" defaultValue={String(lengths[0]?.value ?? 0)}>
          {lengths.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}</select></label>
        {viaPhone ? (phoneSocials?.length ? <fieldset className="aff-targets"><legend>โพสต์ต่อ (บัญชีเดียวเดิม) ผ่านมือถือ</legend>{phoneSocials.map(t => <label key={t.value} className="aff-toggle">
            <input type="checkbox" name="social" value={t.value} defaultChecked /><span>{t.label}</span></label>)}</fieldset> : null)
          : <fieldset className="aff-targets"><legend>โพสต์ต่อ (บัญชีเดียวเดิม)</legend>{SOCIAL_PLATFORMS.map(p => <label key={p} className="aff-toggle">
            <input type="checkbox" name="social" value={p} defaultChecked /><span>{SOCIAL_LABEL[p]}</span></label>)}</fieldset>}
        <fieldset className="aff-targets"><legend>จำกัดการส่งต่อ: ต่อวันไม่เกินกี่คลิป (รวมทุกบัญชี · ไม่เกินชั่วโมงละ 1 คลิป · ที่เกินลงแค่ TikTok)</legend>
          {CAP_PLATFORMS.filter(p => viaPhone ? phoneSocials?.some(t => t.value.split(":")[0].toUpperCase() === p) : p !== "SHOPEE").map(p => <label key={p} className="aff-select aff-cap">
            <span className="aff-label">{CAP_LABEL[p]}</span>
            <input name={`cap:${p}`} type="number" inputMode="numeric" min={0} max={1000} step={1} defaultValue={10} aria-label={`${CAP_LABEL[p]} ต่อวันไม่เกินกี่คลิป`} /></label>)}</fieldset>
        <p className="aff-muted">ก่อนเริ่มแต่ละรอบ ระบบอ่านสินค้าล่าสุดจากโชว์เคสใหม่ (เปิด Chrome ไว้) · ทุกรอบทำคลิปบัญชีละ 1 สินค้า (ไม่ซ้ำกัน) แล้วโพสต์เองทันทีไม่ต้องกดผ่าน: บัญชี 1 → 2 → 3 ครบแล้วรอรอบถัดไป · รวม = จำนวนบัญชี × จำนวนรอบ (เช่น 3 บัญชี × 7 รอบ = 21 คลิป)
          {viaPhone ? " · ทุกบัญชีต้องล็อกอินไว้ในแอป TikTok ของมือถือ" : " · ทุกบัญชีต้องเพิ่มไว้ใน TikTok ของ Chrome นี้ (สลับบัญชีได้) ระบบสลับให้เอง ถ้าสลับไม่ได้จะไม่โพสต์ผิดบัญชี"}</p>
        <button className="aff-btn primary" type="submit">▶ เริ่มโพสต์ออโต้</button>
      </form> : <p className="aff-warn">ต้องมีบัญชี TikTok ในระบบก่อน</p>}
    </div>
    {view && view.clips.length > 0 && <details className="aff-more" open={!!running}><summary>คลิปของโพสต์ออโต้ ({view.clips.length})</summary>
      <ul className="aff-resting">{view.clips.map(c => <li key={c.id}>
        <span>รอบ {c.rotation.round + 1} · {name(c.tiktok_account_id)} · {c.title.slice(0, 50)}</span>
        <small>{tiktokFailed(c) ? `✗ TikTok: ${postErrorLabel(tiktokFailed(c)!)} (โพสต์เองได้ในขั้นที่ 5)` : c.rotation.error ? `✗ ${postErrorLabel(c.rotation.error)}` : c.error && ["FAILED", "APPROVED"].includes(c.status) ? `${CLIP_STATE[c.status]} · ${c.error.slice(0, 80)}` : CLIP_STATE[c.status] ?? c.status}{c.published_at ? ` ${bangkokTime(c.published_at)}` : ""}</small></li>)}</ul></details>}
  </section>;
}

const tiktokFailed = (c: RotationClip) => c.status === "APPROVED" ? c.posts?.find(p => p.platform === "TIKTOK" && p.status === "FAILED")?.error ?? null : null;
