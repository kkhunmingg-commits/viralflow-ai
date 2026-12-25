import Link from "next/link";
import { postErrorLabel } from "@/features/social-publish/publishers";
import { handle, ROTATION_MAX_GAP_HOURS, ROTATION_MAX_ROUNDS, ROTATION_MIN_GAP_HOURS, planRunning, type RotationClip, type RotationPlan } from "@/features/affiliate/rotation-plan";
import { bangkokTime } from "../clip-cards";
import { startRotationAction, stopRotationAction } from "./actions";
import type { PhoneTargetOption } from "./clip-card";
import { PresenterPick } from "./presenter-pick";
import { PRESENTER_LABELS, presenterChoiceFor } from "@/features/product-links/presenters";
import { NO_MADE, type MadePresenters } from "@/features/custom-presenters/plan";

const CAP_LABEL: Record<string, string> = { FACEBOOK: "Facebook Reels", INSTAGRAM: "Instagram Reels", YOUTUBE: "YouTube Shorts", SHOPEE: "Shopee Video" };
const CLIP_STATE: Record<string, string> = { PRODUCING: "กำลังทำคลิป", ASSEMBLING: "กำลังตัดต่อ", REVIEW: "เสร็จ · กำลังส่งโพสต์", APPROVED: "รอโพสต์",
  PUBLISHING: "กำลังโพสต์", PUBLISHED: "โพสต์แล้ว", FAILED: "ทำคลิปไม่สำเร็จ", REJECTED: "ลบแล้ว" };

/**
 * 20 Dec (Lucky): "โพสต์ออโต้วนหลายบัญชี". Tick the TikTok accounts (they post in this order), how many rounds and how
 * many hours apart. Each round: one clip per account, each of a different product, posted with no review.
 */
export function RotationPanel({ accounts, lengths, viaPhone, phoneSocials, phoneTikTok, view, presenters, blocker, made = NO_MADE }: {
  accounts: Array<{ id: string; label: string }>; presenters: Record<string, number | null>; made?: MadePresenters; lengths: Array<{ value: number; label: string }>; viaPhone: boolean;
  phoneSocials?: PhoneTargetOption[]; phoneTikTok?: string[]; view: { plan: RotationPlan; clips: RotationClip[] } | null; blocker?: string | null;
}) {
  const running = view && planRunning(view.plan) ? view.plan : null;
  // 21 Dec (Lucky: only 1 of 3 accounts posted): with the phone, an account that is not in the phone's TikTok list (หน้ามือถือ)
  // cannot be posted to: say so beside it and leave it unticked.
  const onPhone = (label: string) => !viaPhone || !phoneTikTok || phoneTikTok.includes(handle(label));
  const name = (id: string) => accounts.find(a => a.id === id)?.label ?? "บัญชีที่ถูกซ่อน";
  const presenterOf = (id: string) => {
    const own = made.list.find(p => p.id === made.saved[id]);
    if (own) return `สร้างเอง: ${own.name}`;
    const i = presenterChoiceFor(presenters, id); return i === null ? "สุ่ม" : PRESENTER_LABELS[i] ?? "สุ่ม";
  };
  const capField = (p: string, value: number) => <label className="aff-auto-cap"><span>ต่อวันไม่เกิน</span>
    <input name={`cap:${p}`} type="number" inputMode="numeric" min={0} max={1000} step={1} defaultValue={value} aria-label={`${CAP_LABEL[p]} ต่อวันไม่เกินกี่คลิป`} /><span>คลิป</span></label>;
  // 25 Dec (Lucky): the main auto-post is TikTok + Shopee; Facebook / Instagram / YouTube are set in SocialPlanPanel.
  const shopeeTargets = (phoneSocials ?? []).filter(t => t.value.startsWith("shopee:"));
  return <section className={running ? "aff-auto on" : "aff-auto"} aria-labelledby="aff-rotation-title">
    <header className="aff-auto-head">
      <div>
        <p className="aff-kicker">โพสต์ออโต้ · ไม่ต้องกดผ่าน</p>
        <h2 id="aff-rotation-title">🔁 โพสต์ออโต้หลัก: TikTok + Shopee</h2>
        <p className="aff-muted">ตั้งครั้งเดียว ระบบอ่านสินค้า ทำคลิป และโพสต์ TikTok ทุกบัญชี แล้วลง Shopee ต่อให้เองทุกรอบ บัญชีละ 1 สินค้า ไม่ซ้ำกัน</p>
      </div>
      <span className={running ? "aff-auto-state on" : "aff-auto-state"}>{running ? "● กำลังทำงาน" : "○ ยังไม่เริ่ม"}</span>
    </header>
    {blocker && <p className="aff-warn">{blocker}</p>}
    {running ? <div className="aff-auto-run">
      <div className="aff-auto-stats">
        <div><b>{running.roundsStarted}/{running.rounds}</b><span>รอบที่เริ่มแล้ว</span></div>
        <div><b>{running.accounts.length}</b><span>บัญชี</span></div>
        <div><b>{running.gapHours}</b><span>ชั่วโมงต่อรอบ</span></div>
        <div><b>{running.roundsStarted < running.rounds ? `${bangkokTime(running.nextRoundAt)} น.` : "รอบสุดท้าย"}</b><span>รอบถัดไป</span></div>
      </div>
      <ol className="aff-auto-order">{running.accounts.map(id => <li key={id}><b>{name(id)}</b><span>{presenterOf(id)}</span></li>)}</ol>
      <p className="aff-muted">{viaPhone ? "โพสต์ผ่านมือถือ (เสียบมือถือและเปิดคอมไว้)" : "โพสต์ผ่าน Chrome (เปิดคอมและ Chrome ไว้)"}
        {running.socialCaps && running.socials.length > 0 ? ` · ส่งต่อ ${[...new Set(running.socials.map(x => x.split(":")[0].toUpperCase()))].map(p => `${CAP_LABEL[p] ?? p} ≤ ${running.socialCaps![p] ?? 0}/วัน`).join(" · ")}` : ""}</p>
      {running.note && <p className="aff-warn">{running.note}</p>}
      <form action={stopRotationAction}><button className="aff-btn ghost danger" type="submit">■ หยุดโพสต์ออโต้</button></form>
    </div> : accounts.length ? <form action={startRotationAction} className="aff-auto-form">
      <fieldset className="aff-auto-box"><legend><i>1</i> บัญชีและพรีเซนเตอร์</legend>
        <p className="aff-muted">ติ๊กบัญชีที่จะใช้ โพสต์ไล่ตามลำดับนี้ · เลือกพรีเซนเตอร์แล้วจำทันที</p>
        {accounts.map((a, i) => <div key={a.id} className="aff-rot-account"><label className="aff-toggle"><input type="checkbox" name="account" value={a.id} defaultChecked={onPhone(a.label)} /><span>{i + 1}. {a.label}</span></label>
          <PresenterPick accountId={a.id} saved={presenterChoiceFor(presenters, a.id)} made={made} />
          {!onPhone(a.label) && <span className="aff-warn">ยังไม่มีในมือถือ: ล็อกอินบัญชีนี้ในแอป TikTok ของมือถือ แล้วเพิ่มชื่อในช่อง TikTok ที่ <Link href="/phones">หน้ามือถือ</Link> ก่อน</span>}</div>)}</fieldset>
      <fieldset className="aff-auto-box"><legend><i>2</i> จำนวนและเวลา</legend>
        <div className="aff-auto-row">
          <label className="aff-select"><span className="aff-label">จำนวนรอบ (คลิปต่อบัญชี)</span>
            <input name="rounds" type="number" inputMode="numeric" min={1} max={ROTATION_MAX_ROUNDS} step={1} defaultValue={10} required aria-label="จำนวนรอบ" /></label>
          <label className="aff-select"><span className="aff-label">เว้นแต่ละรอบ (ชั่วโมง)</span>
            <input name="gapHours" type="number" inputMode="decimal" min={ROTATION_MIN_GAP_HOURS} max={ROTATION_MAX_GAP_HOURS} step={0.25} defaultValue={1} required aria-label="เว้นแต่ละรอบกี่ชั่วโมง" /></label>
          <label className="aff-select"><span className="aff-label">ความยาวคลิป</span><select name="lengthSeconds" defaultValue={String(lengths[0]?.value ?? 0)}>
            {lengths.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}</select></label>
        </div>
        <p className="aff-muted">รวม = จำนวนบัญชี × จำนวนรอบ เช่น 3 บัญชี × 7 รอบ = 21 คลิป · TikTok แนะนำบัญชีละ 10–20 คลิปต่อวัน (เว้นรอบละ 1–2 ชั่วโมง)</p></fieldset>
      <fieldset className="aff-auto-box"><legend><i>3</i> Shopee Video (ทุกคลิป)</legend>
        <p className="aff-muted">ทุกคลิปที่ลง TikTok ลง Shopee ต่อด้วย จนครบจำนวนต่อวัน · ใส่ 0 = ไม่ส่ง · Facebook / Instagram / YouTube ตั้งแยกในกล่องถัดไป</p>
        {viaPhone ? (shopeeTargets.length ? <>
          <div className="aff-auto-socials">{shopeeTargets.map(t => <label key={t.value} className="aff-toggle"><input type="checkbox" name="social" value={t.value} defaultChecked /><span>{t.label}</span></label>)}</div>
          <div className="aff-auto-social"><span>{CAP_LABEL.SHOPEE}</span>{capField("SHOPEE", 70)}</div>
        </> : <p className="aff-muted">ยังไม่มีบัญชี Shopee ในมือถือ เพิ่มได้ที่ <Link href="/phones">หน้ามือถือ</Link> · ตอนนี้ลงแค่ TikTok</p>)
          : <p className="aff-muted">Shopee Video ลงออโต้ได้ในโหมดมือถือ ตอนนี้ทำงานด้วยคอม จึงลงแค่ TikTok</p>}
      </fieldset>
      <div className="aff-auto-go">
        <button className="aff-auto-start" type="submit" disabled={!!blocker}>▶ เริ่มโพสต์ออโต้</button>
        <p className="aff-muted">ก่อนแต่ละรอบระบบอ่านสินค้าล่าสุดจากโชว์เคส แล้วโพสต์บัญชี 1 → 2 → 3 เอง
          {viaPhone ? " · ทุกบัญชีต้องล็อกอินไว้ในแอป TikTok ของมือถือ" : " · ทุกบัญชีต้องเพิ่มไว้ใน TikTok ของ Chrome นี้ ระบบสลับบัญชีเอง ถ้าสลับไม่ได้จะไม่โพสต์ผิดบัญชี"}</p>
      </div>
    </form> : <p className="aff-warn">ต้องมีบัญชี TikTok ในระบบก่อน <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
    {view && view.clips.length > 0 && <details className="aff-more" open={!!running}><summary>คลิปของโพสต์ออโต้ ({view.clips.length})</summary>
      <ul className="aff-resting">{view.clips.map(c => <li key={c.id}>
        <span>รอบ {c.rotation.round + 1} · {name(c.tiktok_account_id)} · {c.title.slice(0, 50)}</span>
        <small>{tiktokFailed(c) ? `✗ TikTok: ${postErrorLabel(tiktokFailed(c)!)} (โพสต์เองได้ในขั้นที่ 5)` : c.rotation.error ? `✗ ${postErrorLabel(c.rotation.error)}` : c.error && ["FAILED", "APPROVED"].includes(c.status) ? `${CLIP_STATE[c.status]} · ${c.error.slice(0, 80)}` : CLIP_STATE[c.status] ?? c.status}{c.published_at ? ` ${bangkokTime(c.published_at)}` : ""}</small></li>)}</ul></details>}
  </section>;
}

const tiktokFailed = (c: RotationClip) => c.status === "APPROVED" ? c.posts?.find(p => p.platform === "TIKTOK" && p.status === "FAILED")?.error ?? null : null;
