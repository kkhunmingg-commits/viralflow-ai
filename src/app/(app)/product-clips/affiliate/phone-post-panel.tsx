import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProductClipView } from "@/features/product-links/service";
import { phoneJobStatusLabels, phonePlatformLabels } from "@/features/phone-usb/contracts";
import { listPhoneJobs, listPhones, phoneTargets } from "@/features/phone-usb/service";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { createAdminClient } from "@/lib/supabase/admin";
import { cancelPhoneJobAction, queuePhoneJobAction, setPhoneLiveAction } from "../../phones/actions";

const BACK = "/product-clips/affiliate#aff-post";
const when = (iso: string) => new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

/**
 * 14 Dec (Lucky): phone mode is a choice inside Affiliate, not a menu of its own. Posting through a phone needs that
 * phone plugged into the PC over USB; until one is, the send buttons stay off. Practice runs only for now.
 */
export async function PhonePostPanel({ client, owner, ready }: { client: SupabaseClient; owner: string; ready: ProductClipView[] }) {
  const [phones, jobs, live] = await Promise.all([listPhones(client, owner).catch(() => []), listPhoneJobs(client, owner, 10).catch(() => []),
    clipEngine(createAdminClient(), owner).then(e => e.phoneLive, () => false)]);
  const plugged = phones.filter(phone => phone.connected);
  const targets = phoneTargets(plugged);
  const clips = ready.filter(job => job.final_clip_id);
  const names = new Map(clips.map(job => [job.final_clip_id as string, job.script.shortName ?? job.title]));

  return <div className="aff-phone">
    {plugged.length === 0
      ? <p className="aff-warn">ยังไม่มีมือถือเสียบอยู่ เสียบมือถือ Android เข้าคอมที่เปิดโปรแกรม ClipMaker ด้วยสาย USB (เปิด USB debugging แล้วกด “อนุญาต” บนมือถือ) ระบบจะเห็นมือถือภายในประมาณ 10 นาที</p>
      : <p className="aff-muted">เสียบอยู่: {plugged.map(phone => phone.label || phone.model || phone.serial).join(" · ")}</p>}
    <form action={setPhoneLiveAction} className={live ? "aff-scheduled" : "aff-later"}>
      <input type="hidden" name="back" value={BACK} /><input type="hidden" name="live" value={live ? "0" : "1"} />
      <span>{live ? "🔴 โหมดโพสต์จริง: มือถือกดโพสต์จริง (TikTok บัญชีละไม่เกิน 2 คลิป/วัน เว้น 4 ชม. ไม่โพสต์ 00:00–08:00 · FB, YouTube ไม่จำกัด)" : "โหมดซ้อม: มือถือกรอกโพสต์ถึงปุ่มโพสต์แล้วถอยออก ยังไม่โพสต์จริง"}</span>
      <button className={live ? "aff-link" : "aff-btn primary"} type="submit">{live ? "กลับเป็นโหมดซ้อม" : "เปิดโพสต์จริงผ่านมือถือ"}</button>
    </form>
    {plugged.length > 0 && targets.length === 0 && <p className="aff-warn">ยังไม่ได้ใส่ชื่อบัญชีในมือถือ <Link href="/phones">ตั้งค่ามือถือ →</Link></p>}

    {plugged.length > 0 && targets.length > 0 && (clips.length
      ? <ul className="aff-phone-list">{clips.map(job => <li key={job.id}>
          <span className="aff-phone-name">{job.script.shortName ?? job.title}</span>
          <form action={queuePhoneJobAction} className="aff-phone-form">
            <input type="hidden" name="clipId" value={job.final_clip_id as string} />
            <input type="hidden" name="caption" value={job.script.caption ?? ""} />
            <input type="hidden" name="back" value={BACK} />
            <select name="target" aria-label="โพสต์ด้วยบัญชี">{targets.map(t => <option key={t.value} value={t.value}>{phonePlatformLabels[t.platform]} · {t.account}</option>)}</select>
            <button className="aff-btn" type="submit">📱 ส่งไปมือถือ{live ? " (โพสต์จริง)" : " (ซ้อม)"}</button>
          </form>
        </li>)}</ul>
      : <p className="aff-muted">ยังไม่มีคลิปพร้อมโพสต์</p>)}

    {jobs.length > 0 && <details className="aff-more" open={jobs.some(job => job.status === "QUEUED" || job.status === "RUNNING")}>
      <summary>งานของมือถือล่าสุด ({jobs.length})</summary>
      <ul className="aff-phone-jobs">{jobs.map(job => <li key={job.id}>
        <span>{phonePlatformLabels[job.platform]} · {job.account} · {names.get(job.clip_id) ?? "คลิป"} <small>{when(job.created_at)}{job.note ? ` · ${job.note}` : ""}</small></span>
        <b className={`aff-chip ${job.status === "DRY_RUN_OK" || job.status === "POSTED" ? "done" : job.status === "FAILED" ? "muted" : "work"}`}>{phoneJobStatusLabels[job.status]}</b>
        {job.status === "QUEUED" && <form action={cancelPhoneJobAction}><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
          <button className="aff-link danger" type="submit">ยกเลิก</button></form>}
      </li>)}</ul>
    </details>}
    <p className="aff-muted"><Link href="/phones">ตั้งค่ามือถือและบัญชีในแต่ละเครื่อง →</Link></p>
  </div>;
}
