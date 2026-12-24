import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { ClipVideo } from "@/components/clip-video";
import { StudioSection } from "@/components/studio";
import { lookLabel, MAX_CUSTOM_PRESENTERS, MAX_SAMPLE_ATTEMPTS } from "@/features/custom-presenters/plan";
import { listCustomPresenters, type PresenterView } from "@/features/custom-presenters/service";
import { randomNickname } from "@/features/channel-girl/plan";
import { PresenterForm } from "./presenter-form";
import { confirmPresenterAction, deletePresenterAction, rejectSampleAction, remakeSampleAction } from "./presenter-actions";
import "./girl.css";

export interface BuilderAccount { id: string; label: string }

/** Reads outside render (the clock and the random name included). */
async function loadBuilder(owner: string) {
  const presenters = await listCustomPresenters(createAdminClient(), owner).catch(() => [] as PresenterView[]);
  return { presenters: presenters.toReversed(), nickname: randomNickname() };
}

function PresenterCard({ p, accounts, current }: { p: PresenterView; accounts: BuilderAccount[]; current: string | null }) {
  const using = accounts.filter(a => p.accounts.includes(a.id));
  const remake = p.attempts < MAX_SAMPLE_ATTEMPTS;
  return <article className={`pb-card ${p.status.toLowerCase()}`}>
    <div className="pb-card-video">
      {p.status === "PASSED" && p.clipId ? <ClipVideo clipId={p.clipId} label={`คลิปตัวอย่าง ${p.name}`} />
        : <div className="girl-face-empty">{p.status === "MAKING" ? "กำลังทำคลิปตัวอย่าง… (รีเฟรชเพื่อดู)" : "ไม่มีคลิปตัวอย่าง"}</div>}
    </div>
    <div className="pb-card-body">
      <h3>{p.name}</h3>
      <p className="girl-note">{lookLabel(p.look)}</p>
      <p className={`pb-badge ${p.status.toLowerCase()}`}>{p.status === "MAKING" ? `⏳ กำลังทำ (ครั้งที่ ${p.attempts})`
        : p.status === "PASSED" ? (p.confirmed ? "✓ ยืนยันแล้ว" : "✓ ผ่านการตรวจอัตโนมัติ · กด ▶ ดูแล้วยืนยัน") : `✕ ไม่ผ่าน${p.note ? `: ${p.note}` : ""}`}</p>
      {using.length ? <p className="girl-note">ใช้กับ: {using.map(a => a.label).join(", ")}</p> : null}

      {p.status === "PASSED" && <form action={confirmPresenterAction} className="pb-confirm">
        <input type="hidden" name="id" value={p.id} />
        <span className="pb-confirm-title">{p.confirmed ? "ใช้กับบัญชีไหนเพิ่ม" : "ผ่าน ใช้คนนี้กับบัญชี"}</span>
        {accounts.map(a => <label key={a.id} className="girl-check"><input type="checkbox" name="accounts" value={a.id}
          defaultChecked={p.accounts.includes(a.id) || (!p.confirmed && a.id === current)} /> {a.label}</label>)}
        <button type="submit" className="girl-button">✓ ยืนยัน ส่งคนนี้เข้าบัญชีที่เลือก</button>
      </form>}

      <div className="pb-actions">
        {p.status === "PASSED" && !p.confirmed && <form action={rejectSampleAction}><input type="hidden" name="id" value={p.id} />
          <button type="submit" className="girl-button secondary">✕ ไม่ผ่าน</button></form>}
        {p.status !== "MAKING" && remake && <form action={remakeSampleAction}><input type="hidden" name="id" value={p.id} />
          <button type="submit" className="girl-button secondary">ทำคลิปตัวอย่างใหม่ ({p.attempts}/{MAX_SAMPLE_ATTEMPTS})</button></form>}
        {p.status !== "MAKING" && <form action={deletePresenterAction}><input type="hidden" name="id" value={p.id} />
          <button type="submit" className="pb-delete">ลบคนนี้</button></form>}
      </div>
    </div>
  </article>;
}

/**
 * 24 Dec (Lucky): the presenter builder on the AI-girl page. 1 pick the look → 2 the sample clip is made by the chosen
 * clip maker and checked → 3 the owner confirms her for TikTok accounts → 4 the product-clip page uses her by itself.
 */
export async function PresenterBuilder({ owner, accounts, current }: { owner: string; accounts: BuilderAccount[]; current: string | null }) {
  const { presenters, nickname } = await loadBuilder(owner);
  const making = presenters.filter(p => p.status === "MAKING").length;
  const disabled = !accounts.length ? "ต้องเชื่อมบัญชี TikTok อย่างน้อย 1 บัญชีก่อน (ใช้เลือกว่าจะส่งพรีเซนเตอร์ไปบัญชีไหน)"
    : presenters.length >= MAX_CUSTOM_PRESENTERS ? `มีพรีเซนเตอร์ครบ ${MAX_CUSTOM_PRESENTERS} คนแล้ว ลบคนที่ไม่ใช้ก่อน`
    : making >= 2 ? "กำลังทำคลิปตัวอย่างอยู่ 2 คน รอให้เสร็จก่อนแล้วค่อยสร้างคนใหม่" : null;
  return <>
    <StudioSection id="presenter" step={1} kicker="เลือกลุค" title="สร้างพรีเซนเตอร์ของคุณเอง">
      <PresenterForm defaultName={nickname} disabled={disabled} />
    </StudioSection>
    <StudioSection id="presenters" step={2} kicker="คลิปตัวอย่าง · ตรวจ · เลือกบัญชี" title={`พรีเซนเตอร์ที่สร้างไว้ (${presenters.length}/${MAX_CUSTOM_PRESENTERS})`}>
      <p className="girl-note">ระบบตรวจคลิปตัวอย่างอัตโนมัติ (ทำเสร็จ แนวตั้ง 9:16 ยาวพอ) แล้วให้คุณกด ▶ ดูเอง ถ้าผ่านให้ติ๊กบัญชีแล้วกดยืนยัน
        คนนี้จะขึ้นให้เลือกในหน้าทำคลิปสินค้า และคลิปสินค้าใหม่ของบัญชีนั้นจะใช้คนนี้อัตโนมัติ · สถานะอัปเดตตอนเปิดหรือรีเฟรชหน้านี้ ไม่มีการเช็กวนเบื้องหลัง</p>
      {presenters.length ? <div className="pb-list">{presenters.map(p => <PresenterCard key={p.id} p={p} accounts={accounts} current={current} />)}</div>
        : <p className="girl-note">ยังไม่มีพรีเซนเตอร์ เลือกลุคด้านบนแล้วกดสร้าง</p>}
    </StudioSection>
    <StudioSection id="presenter-use" step={3} kicker="ออโต้" title="ทำคลิปสินค้ากับพรีเซนเตอร์">
      <p className="girl-note">เมื่อยืนยันแล้ว ในแท็บ Affiliate ออโต้ ช่อง “ตัวละครในคลิป” ของบัญชีนั้นจะเป็นคนนี้ให้เอง (เปลี่ยนกลับได้ที่นั่น) แล้วระบบทำคลิปสินค้าด้วยคำบรรยายหน้าเดียวกับคลิปตัวอย่างทุกช็อต</p>
      <Link className="girl-button" href="/product-clips/affiliate" prefetch={false}>ไปหน้าทำคลิปสินค้า (Affiliate ออโต้) →</Link>
    </StudioSection>
  </>;
}
