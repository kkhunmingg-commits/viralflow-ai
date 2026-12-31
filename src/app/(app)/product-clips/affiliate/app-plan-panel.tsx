import Link from "next/link";
import { appPlanRunning, SLOW_MS, type AppPhone, type AppPlan, type AppPlanItem, type AppPlanPost } from "@/features/phone-usb/app-plan";
import { phonePlatformLabels } from "@/features/phone-usb/contracts";
import { handle, ROTATION_MAX_GAP_HOURS, ROTATION_MAX_ROUNDS, ROTATION_MIN_GAP_HOURS } from "@/features/affiliate/rotation-plan";
import { bangkokTime } from "../clip-cards";
import { PlanNeed } from "./plan-need";
import { startAppPlanAction, stopAppPlanAction } from "./actions";

const STATE: Record<AppPlanItem["state"], string> = { MAKE: "รอทำคลิป", MAKING: "มือถือกำลังทำคลิปและตรวจ", READY: "คลิปผ่านแล้ว รอเวลาโพสต์", POSTING: "กำลังโพสต์", DONE: "เสร็จ", STOPPED: "ข้ามที่นี้" };
/** How an ended (or stopped) plan went: clips whose TikTok post came through, of all it was to make. */
export function planResult(plan: AppPlan) {
  const good = plan.items.filter(i => i.posts.some(p => p.platform === "tiktok" && p.status === "OK")).length, all = plan.accounts.length * plan.rounds;
  return { good, all, text: `${plan.stoppedAt ? "หยุดแล้ว" : "เสร็จแล้ว"} ${good}/${all}${plan.live ? "" : " (ซ้อม)"}` };
}
const thaiDay = (at: string) => new Date(at).toLocaleDateString("th-TH", { day: "numeric", month: "long", timeZone: "Asia/Bangkok" });
/** Where a clip the computer makes stands. */
const itemState = (i: AppPlanItem) => i.state === "MAKING" && i.pc ? i.pc.stage === "CHECK" ? "คอมกำลังตรวจว่าตรงสินค้า" : i.job ? "มือถือกำลังรับคลิปและตรวจ" : i.pc.stage === "MAKE" ? "คอมกำลังทำคลิป" : "กำลังส่งคลิปจากคอมไปมือถือ" : STATE[i.state];
const postState = (p: AppPlanPost, live: boolean) => p.status === "OK" ? (live ? "โพสต์แล้ว" : "ซ้อมผ่าน") : p.status === "OPEN" ? "ส่งให้มือถือแล้ว" : p.status === "WAITING" ? "รอคิว" : p.status === "SKIPPED" ? "ข้าม" : p.status === "UNSURE" ? "ไม่แน่ใจว่าขึ้นหรือยัง เช็กในแอป (ไม่ส่งซ้ำ)" : "ไม่ได้โพสต์";
/** The phone calls every 5 minutes; the list notes it at most every 20. */
const SILENT_MS = 35 * 60_000;

/** What is wrong right now, in the owner's words. Empty: nothing. */
export function planTrouble(plan: AppPlan, phone: AppPhone | undefined, now: number): string[] {
  const out: string[] = [];
  if (!phone) return ["มือถือเครื่องนี้ถูกถอดออกแล้ว แผนไปต่อไม่ได้"];
  const seen = phone.seenAt ? Date.parse(phone.seenAt) : 0;
  if (now - seen > SILENT_MS) out.push(`มือถือเงียบไปตั้งแต่ ${seen ? `${bangkokTime(phone.seenAt!)} น.` : "ก่อนเริ่มแผน"} แผนจึงหยุดรอ: เปิดแอป ViralFlow ในมือถือ ต่อเน็ต และชาร์จไว้ (แบตต่ำกว่า 20% และไม่ได้ชาร์จ แอปจะไม่เริ่มงาน)`);
  else if (!plan.roundsStarted && now - Date.parse(plan.startedAt) > 15 * 60_000) out.push("แผนยังไม่เริ่มเกิน 15 นาทีแล้ว เพราะมือถือยังไม่ได้มาถามงานของแผนนี้: เปิดแอป ViralFlow ในมือถือค้างไว้");
  if (plan.live && !phone.live) out.push("สวิตช์โพสต์จริงของมือถือปิดอยู่ แผนนี้จึงยังไม่โพสต์ เปิดได้ที่หน้ามือถือ");
  const late = plan.items.flatMap(i => i.posts).filter(p => p.status === "OPEN" && now - Date.parse(p.at!) > SLOW_MS);
  if (late.length) out.push(`${late.length} โพสต์ส่งให้มือถือเกิน 30 นาทีแล้วยังไม่มีผล (${late.map(p => phonePlatformLabels[p.platform]).join(", ")})${plan.live ? " · โพสต์จริงพัก 00:00–06:00 น." : ""}`);
  if (plan.quota && Date.parse(plan.quota.until) > now) out.push(`Meta AI ในมือถือนี้หมดโควตาทำคลิป${plan.quota.said ? ` ใช้ได้อีกครั้ง ${thaiDay(plan.quota.until)}` : " จะลองใหม่ในวันพรุ่งนี้"} แผนพักทำคลิปไว้ก่อน สินค้าไม่ได้ผิดอะไร และโพสต์ที่คลิปพร้อมแล้วยังไปต่อ · อยากได้ต่อวันนี้: หยุดแผนนี้ แล้วเริ่มแบบ “คอมทำคลิป มือถือโพสต์”`);
  const stuck = (stage: "MAKE" | "SEND", minutes: number) => plan.items.some(i => i.state === "MAKING" && !i.job && i.pc?.stage === stage && now - Date.parse(i.pc.since) > minutes * 60_000);
  if (stuck("MAKE", 40)) out.push("คอมยังทำคลิปไม่เสร็จเกิน 40 นาทีแล้ว: เปิดคอมที่ใช้บัญชีนี้ เปิด Chrome ที่เข้า ViralFlow และ Meta AI ไว้ และอย่าให้เครื่องหลับ");
  if (stuck("SEND", 20)) out.push("คลิปเสร็จแล้วแต่ยังไม่มาถึงมือถือ: เปิดคอมเครื่องที่ทำคลิปไว้ให้ส่งไฟล์");
  if (plan.items.some(i => i.pc && i.state === "MAKING" && i.job && i.pc.stage === "SEND" && !i.check && now - Date.parse(i.jobAt ?? "") > 20 * 60_000)) out.push("มือถือยังไม่ได้ดึงคลิปจากคอมเกิน 20 นาทีแล้ว: เปิดแอป ViralFlow ในมือถือ และอัปเดตแอปเป็นรุ่นล่าสุด");
  if (plan.items.some(i => !i.pc && i.state === "MAKING" && now - Date.parse(i.jobAt ?? "") > 45 * 60_000)) out.push("มือถือยังทำคลิปไม่เสร็จเกิน 45 นาทีแล้ว");
  return out;
}

export function AppPlanPanel({ phones, plans, accounts, products, now }: { phones: AppPhone[]; plans: Record<string, AppPlan>; accounts: { id: string; label: string }[]; products: { id: string; title: string }[]; now: number }) {
  if (!phones.length && !Object.keys(plans).length) return null;
  return <>{[...new Set([...phones.map(p => p.serial), ...Object.keys(plans).filter(s => appPlanRunning(plans[s]))])].map(serial => {
    const phone = phones.find(p => p.serial === serial), plan = plans[serial], running = appPlanRunning(plan) ? plan : null;
    const name = phone?.model ?? "มือถือ", tiktok = (phone?.accounts.tiktok ?? []).map(handle), mine = accounts.filter(a => tiktok.includes(handle(a.label)));
    const socials = Object.entries(phone?.accounts ?? {}).filter(([p]) => p !== "tiktok").flatMap(([p, names]) => (names ?? []).map(n => ({ value: `${p}:${n}`, label: `${phonePlatformLabels[p as keyof typeof phonePlatformLabels]} · ${n}` })));
    const live = running ? running.live : phone?.live === true, ended = plan && !running ? plan : null, result = ended ? planResult(ended) : null, trouble = running ? planTrouble(running, phone, now) : [];
    return <section key={serial} className={running ? "aff-auto on" : "aff-auto"} aria-label={`แผนของแอปมือถือ ${name}`}>
      <header className="aff-auto-head"><div>
        <p className="aff-kicker">ให้แอปมือถือทำแทนคอม</p>
        <h2>📱 โพสต์ออโต้ด้วยแอปใน {name}</h2>
        <p className="aff-muted">มือถือโพสต์ตามเวลาเอง ไม่ต้องกดทีละโพสต์และไม่ต้องเสียบสาย คลิปทุกตัวต้องผ่านการตรวจว่าตรงสินค้าก่อน · แผนทางคอมด้านบนใช้ได้เหมือนเดิม</p>
      </div><span className={running ? "aff-auto-state on" : "aff-auto-state"}>{running ? "● กำลังทำงาน" : result ? `${result.good === result.all ? "✓" : "■"} ${result.text}` : "○ ยังไม่เริ่ม"}</span></header>
      {ended && <div className="aff-auto-run" role="status"><p><b>แผนล่าสุด: {result!.text}</b> · เริ่ม {bangkokTime(ended.startedAt)} น. · {ended.stoppedAt ? "หยุด" : "จบ"} {bangkokTime(ended.stoppedAt ?? ended.finishedAt!)} น.</p></div>}
      <p className={live ? "aff-warn" : "aff-muted"}><b>{!running && ended ? "แผนต่อไป: " : ""}{live ? "🔴 โพสต์จริง" : "🟡 แผนซ้อม: ทำทุกอย่างจนถึงปุ่มโพสต์แล้วถอยออก ไม่โพสต์จริง"}</b>
        {!running && !live && <> · จะโพสต์จริงต้องเปิดสวิตช์ของเครื่องนี้ที่ <Link href="/phones?app=1">หน้ามือถือ</Link> ก่อนเริ่มแผน</>}</p>
      {trouble.map(t => <p key={t} className="aff-warn" role="alert">⚠️ {t}</p>)}
      {running ? <div className="aff-auto-run">
        <div className="aff-auto-stats">
          <div><b>{running.roundsStarted}/{running.rounds}</b><span>รอบที่เริ่มแล้ว</span></div>
          <div><b>{running.accounts.length}</b><span>บัญชี</span></div>
          <div><b>{running.gapHours}</b><span>ชั่วโมงต่อรอบ</span></div>
          <div><b>{running.roundsStarted < running.rounds ? `${bangkokTime(running.nextRoundAt)} น.` : "รอบสุดท้าย"}</b><span>รอบถัดไป</span></div>
        </div>
        <form action={stopAppPlanAction}><input type="hidden" name="serial" value={serial} /><button className="aff-btn ghost danger" type="submit">■ หยุดแผนนี้</button></form>
      </div> : mine.length ? <form action={startAppPlanAction} className="aff-auto-form"><input type="hidden" name="serial" value={serial} />
        <fieldset className="aff-auto-box"><legend><i>1</i> บัญชี TikTok ในมือถือนี้</legend>{mine.map(a => <label key={a.id} className="aff-toggle"><input type="checkbox" name="account" value={a.id} defaultChecked={plan?.accounts.some(x => x.id === a.id) ?? false} /><span>{a.label}</span></label>)}</fieldset>
        <fieldset className="aff-auto-box"><legend>ใครทำคลิป</legend>
          <label className="aff-toggle"><input type="radio" name="makes" value="computer" defaultChecked={!plan || plan.makes === "computer"} /><span>คอมทำคลิป มือถือโพสต์ (ใช้คลิปเก่าที่ยังไม่เคยลงก่อน)</span></label>
          <label className="aff-toggle"><input type="radio" name="makes" value="phone" defaultChecked={!!plan && plan.makes !== "computer"} /><span>มือถือทำเองทั้งหมด</span></label>
          <p className="aff-muted">คอมทำคลิป: ต้องเปิดคอมที่ใช้บัญชีนี้ และ Chrome ที่เข้า ViralFlow กับ Meta AI ไว้ ไม่ต้องเสียบสายมือถือ</p></fieldset>
        <fieldset className="aff-auto-box"><legend><i>2</i> จำนวนและเวลา</legend><div className="aff-auto-row">
          <label className="aff-select"><span className="aff-label">จำนวนรอบ (คลิปต่อบัญชี)</span><input name="rounds" type="number" inputMode="numeric" min={1} max={ROTATION_MAX_ROUNDS} step={1} defaultValue={plan?.rounds ?? 1} required /></label>
          <label className="aff-select"><span className="aff-label">เว้นแต่ละรอบ (ชั่วโมง)</span><input name="gapHours" type="number" inputMode="decimal" min={ROTATION_MIN_GAP_HOURS} max={ROTATION_MAX_GAP_HOURS} step={0.25} defaultValue={plan?.gapHours ?? (mine.length > 1 ? 2 : 1)} required /></label>
          <label className="aff-select"><span className="aff-label">สินค้าที่ให้ทำก่อน</span><select name="first" defaultValue=""><option value="">ให้ระบบเลือก</option>{products.map(p => <option key={p.id} value={p.id}>{p.title.slice(0, 60)}</option>)}</select></label>
        </div><p className="aff-muted">หลายบัญชีแนะนำเว้น 2 ชั่วโมงขึ้นไป ให้มือถือทำคลิปและโพสต์ทัน · คลิปละ 10 วินาที · คลิปไม่ตรงสินค้าจะทำใหม่ไม่เกิน 2 ครั้ง แล้วเปลี่ยนสินค้า · มือถือเริ่มงานช้ากว่าเวลาที่ตั้งได้ราว 5 นาที · โพสต์จริงพัก 00:00–06:00 น.</p></fieldset>
        {socials.length > 0 && <fieldset className="aff-auto-box"><legend><i>3</i> ลงแอปอื่นด้วยคลิปเดียวกัน</legend>
          <div className="aff-auto-socials">{socials.map(t => <label key={t.value} className="aff-toggle"><input type="checkbox" name="social" value={t.value} defaultChecked={plan?.socials.includes(t.value) ?? false} /><span>{t.label}</span></label>)}</div>
          <div className="aff-auto-row"><label className="aff-select"><span className="aff-label">ต่อวันไม่เกิน (คลิปต่อบัญชี)</span><input name="dailyCap" type="number" inputMode="numeric" min={1} max={70} defaultValue={plan?.dailyCap ?? 10} /></label>
            <label className="aff-select"><span className="aff-label">Facebook · Instagram · YouTube ห่างกัน (ชั่วโมง)</span><input name="socialGapHours" type="number" inputMode="numeric" min={1} max={24} defaultValue={plan?.socialGapHours ?? 3} /></label></div>
          <p className="aff-muted">Shopee ลงเฉพาะสินค้าที่ยืนยันแล้วว่ามีใน Shopee</p></fieldset>}
        <PlanNeed quotaDay={phone?.quotaUntil && Date.parse(phone.quotaUntil) > now ? thaiDay(phone.quotaUntil) : undefined} />
        <div className="aff-auto-go"><button className="aff-auto-start" type="submit">{live ? "▶ เริ่มแผน (โพสต์จริง)" : "▶ เริ่มแผนซ้อม (ไม่โพสต์จริง)"}</button></div>
      </form> : <p className="aff-warn">ยังไม่รู้ว่ามือถือนี้มีบัญชี TikTok ไหน ใส่ชื่อบัญชีที่ <Link href="/phones">หน้ามือถือ</Link></p>}
      {plan && plan.items.length > 0 && <details className="aff-more" open><summary>งานของแผนนี้ ({plan.items.length}){plan.live ? "" : " · ซ้อม"}{plan.stoppedAt ? " · หยุดแล้ว" : plan.finishedAt ? " · จบแล้ว" : ""}</summary>
        <ul className="aff-resting">{plan.items.slice(-40).reverse().map(i => <li key={i.id}>
          <span>รอบ {i.round + 1} · @{handle(i.account)} · {bangkokTime(i.due)} น. · {i.product?.title.slice(0, 50) ?? "ยังไม่ได้เลือกสินค้า"}</span>
          <small>{itemState(i)}{i.clips > 1 ? ` · คลิปที่ ${i.clips}` : ""}{i.note ? ` · ${i.note}` : ""}{i.posts.map(p => ` · ${phonePlatformLabels[p.platform]}: ${postState(p, plan.live)}${p.doneAt && !["OPEN", "WAITING"].includes(p.status) ? ` ${bangkokTime(p.doneAt)} น.` : ""}${p.note && p.status !== "OK" ? ` (${p.note.slice(0, 80)})` : ""}`).join("")}{(i.log ?? []).map(l => ` · ไม่ใช้: ${l}`).join("")}</small>
        </li>)}</ul></details>}
    </section>;
  })}</>;
}
