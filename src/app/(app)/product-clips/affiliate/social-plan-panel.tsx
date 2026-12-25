import Link from "next/link";
import { SOCIAL_LABEL, SOCIAL_PLATFORMS } from "@/features/social-publish/config";
import { SOCIAL_PLAN_MAX_CAP, SOCIAL_PLAN_MAX_GAP_HOURS, SOCIAL_PLAN_MIN_GAP_HOURS, slowSocialNext, socialPlanRunning, type SocialPlan } from "@/features/affiliate/rotation-plan";
import { bangkokTime } from "../clip-cards";
import { startSocialPlanAction, stopSocialPlanAction, updateSocialPlanAction } from "./actions";
import type { PhoneTargetOption } from "./clip-card";

const PHONE_LABEL: Record<string, string> = { facebook: "Facebook Reels", instagram: "Instagram Reels", youtube: "YouTube Shorts" };
const labelOf = (target: string) => {
  const [platform, ...rest] = target.split(":");
  return rest.length ? `${PHONE_LABEL[platform] ?? platform} · ${rest.join(":")}` : SOCIAL_LABEL[target as keyof typeof SOCIAL_LABEL] ?? target;
};

/**
 * 25 Dec (Lucky: "fb ig reel tube ให้แยกการทำงานออกมาให้กดลงแยก ... วันละ 5-10 พอ ... ตั้งเวลา 3 ชั่วโมง 1 คลิป"): its own
 * box and start button, under the main TikTok + Shopee auto-post. It takes its clips from the main auto-post.
 */
export function SocialPlanPanel({ viaPhone, phoneSocials, view, mainRunning }: {
  viaPhone: boolean; phoneSocials?: PhoneTargetOption[]; mainRunning: boolean;
  view: { plan: SocialPlan; sent: Array<{ at: string; socials: string[] }> } | null;
}) {
  const running = view && socialPlanRunning(view.plan) ? view.plan : null;
  const fields = (gap: number, cap: number) => <div className="aff-auto-row">
    <label className="aff-select"><span className="aff-label">ลง 1 คลิปทุก (ชั่วโมง)</span>
      <input name="gapHours" type="number" inputMode="decimal" min={SOCIAL_PLAN_MIN_GAP_HOURS} max={SOCIAL_PLAN_MAX_GAP_HOURS} step={0.5} defaultValue={gap} required aria-label="ลง 1 คลิปทุกกี่ชั่วโมง" /></label>
    <label className="aff-select"><span className="aff-label">ต่อวันไม่เกิน (คลิปต่อช่องทาง)</span>
      <input name="dailyCap" type="number" inputMode="numeric" min={1} max={SOCIAL_PLAN_MAX_CAP} step={1} defaultValue={cap} required aria-label="ต่อวันไม่เกินกี่คลิป" /></label>
  </div>;
  const options = viaPhone ? (phoneSocials ?? []).filter(t => /^(facebook|instagram|youtube):/.test(t.value)).map(t => ({ value: t.value, label: t.label }))
    : SOCIAL_PLATFORMS.map(p => ({ value: p, label: SOCIAL_LABEL[p] }));
  return <section className={running ? "aff-auto on" : "aff-auto"} aria-labelledby="aff-social-title">
    <header className="aff-auto-head">
      <div>
        <p className="aff-kicker">แยกจากโพสต์ออโต้หลัก · ลงน้อยกว่า</p>
        <h2 id="aff-social-title">📣 โพสต์ Facebook · Instagram · YouTube</h2>
        <p className="aff-muted">ช่องทางเหล่านี้ลงเยอะไม่ได้ ระบบหยิบคลิปจากโพสต์ออโต้หลักมาลงตามเวลาที่ตั้ง และโพสต์หลัง TikTok กับ Shopee เสมอ</p>
      </div>
      <span className={running ? "aff-auto-state on" : "aff-auto-state"}>{running ? "● กำลังทำงาน" : "○ ยังไม่เริ่ม"}</span>
    </header>
    {running ? <div className="aff-auto-run">
      <div className="aff-auto-stats">
        <div><b>{running.gapHours}</b><span>ชั่วโมงต่อ 1 คลิป</span></div>
        <div><b>{running.dailyCap}</b><span>คลิปต่อวัน (ต่อช่องทาง)</span></div>
      </div>
      <ol className="aff-auto-order">{slowSocialNext(running, view!.sent).map(n => <li key={n.target}><b>{labelOf(n.target)}</b>
        <span>วันนี้ {n.today}/{running.dailyCap} · {n.full ? "ครบแล้ว ต่อพรุ่งนี้" : `คลิปถัดไปหลัง ${bangkokTime(n.next)} น.`}</span></li>)}</ol>
      <form action={updateSocialPlanAction} className="aff-auto-box"><p className="aff-label">ปรับเวลาได้เลย ไม่ต้องหยุดก่อน</p>
        {fields(running.gapHours, running.dailyCap)}
        <button className="aff-btn" type="submit">บันทึก</button></form>
      {!mainRunning && <p className="aff-warn">โพสต์ออโต้หลัก (TikTok + Shopee) หยุดอยู่ ส่วนนี้จะรอคลิปใหม่จากโพสต์ออโต้หลัก กด ▶ เริ่มโพสต์ออโต้ ด้านบนก่อน</p>}
      <form action={stopSocialPlanAction}><button className="aff-btn ghost danger" type="submit">■ หยุดโพสต์ FB · IG · YouTube</button></form>
    </div> : options.length ? <form action={startSocialPlanAction} className="aff-auto-form">
      <fieldset className="aff-auto-box"><legend><i>1</i> เลือกช่องทาง</legend>
        <div className="aff-auto-socials">{options.map(t => <label key={t.value} className="aff-toggle"><input type="checkbox" name="target" value={t.value} defaultChecked /><span>{t.label}</span></label>)}</div>
      </fieldset>
      <fieldset className="aff-auto-box"><legend><i>2</i> ความถี่</legend>
        {fields(3, 8)}
        <p className="aff-muted">ตั้งชั่วโมงเองได้ · แนะนำวันละ 5–10 คลิป เช่น ทุก 3 ชั่วโมง = วันละ 8 คลิป</p>
      </fieldset>
      <div className="aff-auto-go">
        <button className="aff-auto-start" type="submit">▶ เริ่มโพสต์ FB · IG · YouTube</button>
        <p className="aff-muted">ต้องเปิดโพสต์ออโต้หลักไว้ด้วย ระบบใช้คลิปจากรอบนั้น{mainRunning ? "" : " (ตอนนี้ยังหยุดอยู่)"}</p>
      </div>
    </form> : <p className="aff-muted">ยังไม่มีบัญชี Facebook / Instagram / YouTube ในมือถือ เพิ่มได้ที่ <Link href="/phones">หน้ามือถือ</Link></p>}
  </section>;
}
