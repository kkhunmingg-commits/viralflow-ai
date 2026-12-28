import Link from "next/link";
import type { ReactNode } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { CLIP_ENGINES, DEFAULT_CLIP_ENGINE, type ClipEngine } from "@/features/flow-farm/meta-ai-contracts";
import { flowErrorLabel } from "@/features/flow-farm/contracts";
import { flowLogins, listFlowAccounts, workerLastSeen } from "@/features/flow-farm/service";
import { clipEngineAction } from "@/app/(app)/post/clip-engine-actions";
import { ClipStudioTabs } from "./clip-studio-tabs";

/**
 * 9 Dec (Lucky: every clip page organised the same way, professional and consistent).
 * Each clip page is: tabs → header → status bar (computer, clip maker, credits) → numbered steps → the steps' sections.
 */
export type StudioBack = "/post" | "/product-clips" | "/drama" | "/ai-live" | "/product-clips/affiliate";

export function StudioPage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`manual-page studio${className ? ` ${className}` : ""}`}><ClipStudioTabs />{children}</div>;
}

export function StudioHeader({ kicker, title, children, aside }: { kicker: string; title: ReactNode; children?: ReactNode; aside?: ReactNode }) {
  return <header className="studio-hero">
    <div className="studio-hero-copy"><p className="studio-kicker">{kicker}</p><h1>{title}</h1>{children && <p>{children}</p>}</div>
    {aside && <div className="studio-hero-aside">{aside}</div>}
  </header>;
}

export interface StudioStep { href: string; title: string; value?: number | string; unit?: string; hint?: string; on?: boolean }
export function StudioSteps({ steps, label = "ขั้นตอน" }: { steps: StudioStep[]; label?: string }) {
  return <nav className="studio-steps" aria-label={label} style={{ ["--n" as string]: steps.length }}>
    {steps.map((s, i) => <a key={s.href} href={s.href} className={s.on ? "studio-step on" : "studio-step"}>
      <span className="studio-step-n">{i + 1}</span>
      <span className="studio-step-body"><span className="studio-step-title">{s.title}</span>
        {s.value !== undefined && <span className="studio-step-value"><b>{s.value}</b> {s.unit}</span>}
        {s.hint && <span className="studio-step-hint">{s.hint}</span>}</span>
    </a>)}
  </nav>;
}

export function StudioSection({ id, step, kicker, title, note, children, className }: {
  id: string; step?: number; kicker?: string; title: ReactNode; note?: ReactNode; children: ReactNode; className?: string;
}) {
  return <section className={`studio-section${className ? ` ${className}` : ""}`} id={id} aria-labelledby={`${id}-title`}>
    <header className="studio-section-head">
      {step !== undefined && <span className="studio-section-n" aria-hidden="true">{step}</span>}
      <div><p className="studio-kicker">{step !== undefined ? `ขั้นที่ ${step}` : ""}{step !== undefined && kicker ? " · " : ""}{kicker}</p><h2 id={`${id}-title`}>{title}</h2></div>
      {note && <div className="studio-section-note">{note}</div>}
    </header>
    {children}
  </section>;
}

export function StudioMessage({ msg }: { msg?: string }) {
  return msg ? <p className="studio-toast" role="status">{msg.slice(0, 500)}</p> : null;
}

export function StudioEmpty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="studio-empty"><span aria-hidden="true">{icon}</span><p>{children}</p></div>;
}

const ENGINE: Record<ClipEngine, { name: string; note: string }> = {
  GOOGLE: { name: "Google Flow", note: "ซีนละ 8 วิ · ใช้คอม" },
  META: { name: "Meta AI", note: "ซีนละ 10 วิ · ใช้ Chrome" },
  BOTH: { name: "ใช้ทั้งคู่", note: "เร็วขึ้น" },
};
const bangkokTime = (iso: string) => new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** The same status bar on every clip page: is the computer working, which tool makes clips, how many free shots are left today. */
async function loadBar(owner: string) {
  const client = await createClient(), admin = createAdminClient();
  const [{ engine, metaLogin }, lastSeen, google] = await Promise.all([
    clipEngine(admin, owner).catch(() => ({ engine: DEFAULT_CLIP_ENGINE as ClipEngine, metaLogin: null })),
    workerLastSeen(client, owner).catch(() => null),
    flowLogins(admin, owner).then(logins => listFlowAccounts(client, owner, new Date(), logins)).catch(() => []),
  ]);
  const active = google.filter(g => g.active);
  return { engine, metaLogin, lastSeen, active, online: lastSeen !== null && Date.now() - Date.parse(lastSeen) < 3 * 60_000,
    shots: active.reduce((sum, g) => sum + g.remainingEstimate, 0), signedIn: active.filter(g => g.loginState === "READY").length };
}

export async function StudioBar({ owner, back }: { owner: string; back: StudioBack }) {
  const { engine, metaLogin, lastSeen, active, online, shots, signedIn } = await loadBar(owner);
  return <div className="studio-bar">
    <div className={online ? "studio-bar-item ok" : "studio-bar-item warn"}>
      <span className="studio-dot" aria-hidden="true" />
      <div><span className="studio-bar-label">เครื่องสร้างคลิป (คอม)</span>
        <strong>{online ? "ออนไลน์ ทำงานเบื้องหลัง" : lastSeen ? `ออฟไลน์ · เห็นล่าสุด ${bangkokTime(lastSeen)}` : "ยังไม่ได้ติดตั้ง"}</strong>
        {!online && <Link href="/post#setup" className="studio-bar-link">{lastSeen ? "เปิดคอมเครื่องที่ติดตั้งไว้" : "ติดตั้งครั้งเดียว →"}</Link>}</div>
    </div>
    <div className="studio-bar-item engine">
      <span className="studio-bar-label">ทำคลิปด้วย</span>
      <form action={clipEngineAction} className="studio-pills">
        <input type="hidden" name="back" value={back} />
        {CLIP_ENGINES.map(value => <button key={value} type="submit" name="engine" value={value} aria-pressed={value === engine}
          className={value === engine ? "studio-pill on" : "studio-pill"} title={ENGINE[value].note}><b>{ENGINE[value].name}</b><small>{ENGINE[value].note}</small></button>)}
      </form>
      {engine !== "GOOGLE" && metaLogin?.state === "FAILED" && <form action={clipEngineAction} className="studio-bar-warn">
        <input type="hidden" name="back" value={back} />
        <span>Meta AI หยุดไว้: {flowErrorLabel(metaLogin.note) ?? "ล็อกอินไม่สำเร็จ"} · ระบบพักไว้แล้วจะลองใหม่เอง หรือกดลองใหม่ได้เลย</span>
        <button className="studio-link" type="submit" name="retry" value="1">{/^META_LOGIN/.test(metaLogin.note ?? "") ? "ล็อกอิน meta.ai แล้ว ลองใหม่" : "ลองใหม่เลย"}</button></form>}
    </div>
    {engine === "META" ? <div className={metaLogin?.state === "FAILED" ? "studio-bar-item warn" : "studio-bar-item ok"}>
      <span className="studio-dot" aria-hidden="true" />
      <div><span className="studio-bar-label">Meta AI</span>
        <strong>{metaLogin?.state === "FAILED" ? /^META_LOGIN/.test(metaLogin.note ?? "") ? "หยุดไว้ ล็อกอิน meta.ai แล้วกดลองใหม่" : "พักไว้ชั่วคราว" : "ไม่ใช้เครดิต · ทำผ่าน Chrome"}</strong></div>
    </div> : <div className={active.length === 0 ? "studio-bar-item warn" : shots > 0 ? "studio-bar-item ok" : "studio-bar-item"}>
      <span className="studio-dot" aria-hidden="true" />
      <div><span className="studio-bar-label">เครดิต Google Flow วันนี้</span>
        <strong>{active.length === 0 ? "ยังไม่ได้ผูกบัญชี Google" : shots > 0 ? `เหลือ ~${shots} ซีน` : "หมดแล้ว รีเซ็ตพรุ่งนี้"}</strong>
        <Link href="/post#google" className="studio-bar-link">{active.length ? `${signedIn}/${active.length} บัญชีพร้อม · จัดการ` : "ผูกบัญชี →"}</Link></div>
    </div>}
  </div>;
}
