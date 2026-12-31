import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RecheckButton } from "@/components/recheck-button";
import { PairPhone } from "@/components/pair-phone";
import { PageHeading } from "@/components/page-heading";
import { createClient } from "@/lib/supabase/server";
import { PHONE_PLATFORMS, phoneJobStatusLabels, phonePlatformLabels } from "@/features/phone-usb/contracts";
import { listPhoneJobs, listPhones, phoneTargets } from "@/features/phone-usb/service";
import { cancelPhoneJobAction, phoneUseAction, postOnceAction, recheckClipAction, practiceLookAction, practicePhoneAction, queuePhoneJobAction, removePhoneAction, removePracticeAction, savePhoneAction, setPhoneAppLiveAction } from "./actions";
import { createAdminClient } from "@/lib/supabase/admin";
import { pairedPhones } from "@/features/phone-usb/phone-auth";
import { readPhoneUses, type PhoneUses } from "@/features/phone-usb/phone-use";
import { MAX_PRACTICE_WAITING, practiceList, sameTwice } from "@/features/phone-usb/phone-practice";
import { PhoneUseCards } from "./phone-use-cards";
import "../post/post.css";
import "./phones.css";

export const metadata: Metadata = { title: "มือถือ (USB)" };

const bangkok = (iso: string) => new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const APP_LABELS: Record<string, string> = { tiktok: "TikTok", facebook: "Facebook", shopee: "Shopee", youtube: "YouTube", instagram: "Instagram", meta_ai: "Meta AI" };

/** A clip the phone's own check called another product is never offered for a real post. */
const mayPostOnce = (job: Awaited<ReturnType<typeof practiceList>>[number]) => job.kind === "metaClip" && job.kept && sameTwice(job);
const CHECK_WORD: Record<string, string> = { SAME: "ตรวจแล้วสินค้าตรง", UNSURE: "ตรวจแล้วไม่แน่ใจ", DIFFERENT: "ตรวจแล้วสินค้าไม่ตรง" };
type ListedJob = Awaited<ReturnType<typeof practiceList>>[number];
type ListedClip = Extract<ListedJob, { kind: "metaClip" }>;
/** 30 Dec: two clips of one product carry the same name: newest first, each with its time and check result. */
/** Clips a plan of the phone made can be checked again too; practice posts and the one real post keep to the others. */
const checkable = (jobs: ListedJob[] | undefined) => (jobs ?? []).filter((job): job is ListedClip => job.kind === "metaClip" && job.recheck).sort((a, b) => b.created_at.localeCompare(a.created_at));
const newestClips = (jobs: ListedJob[] | undefined) => (jobs ?? []).filter((job): job is ListedClip => job.kind === "metaClip" && job.kept).sort((a, b) => b.created_at.localeCompare(a.created_at));
const clipLine = (job: ListedClip) => `${bangkok(job.created_at)} · ${CHECK_WORD[job.word ?? ""] ?? "ยังไม่ได้ตรวจ"}${job.before.length ? ` (ตรวจ ${job.before.length + 1} ครั้ง)` : ""} · ${job.title}`;
type PracticeLists = Map<string, Awaited<ReturnType<typeof practiceList>>>;
const PRACTICE_STATUS: Record<string, string> = { QUEUED: "รอทำ", RUNNING: "กำลังทำ", DONE: "ทำคลิปแล้ว รอตรวจ", CHECKED: "ตรวจแล้ว", DRY_RUN_OK: "ซ้อมผ่าน", POSTED: "จบแล้ว", FAILED: "ไม่สำเร็จ", CANCELLED: "ยกเลิก" };

/**
 * Phone mode (14 Dec, Lucky): Android phones plugged into the owner's PC over USB post the library's clips from the
 * phone's own apps. Every web account sees only its own phones; each phone can hold several accounts per platform.
 * Posting is practice only for now: the phone fills the post in up to the Post button and backs out.
 */
export default async function PhonesPage({ searchParams }: { searchParams: Promise<{ msg?: string; app?: string }> }) {
  const client = await createClient();
  const { data } = await client.auth.getUser();
  if (!data.user) redirect("/login?next=/phones");
  const owner = data.user.id;
  const { msg, app } = await searchParams;
  const [phones, jobs, clips, uses] = await Promise.all([
    listPhones(client, owner).catch(() => []),
    listPhoneJobs(client, owner).catch(() => []),
    client.from("flow_clips").select("id,title,caption,hashtags,ready_at").eq("owner_id", owner).in("status", ["READY", "SCHEDULED"])
      .order("ready_at", { ascending: false }).limit(40).then(result => (result.data ?? []) as { id: string; title: string; caption: string | null; hashtags: string[] | null; ready_at: string | null }[]),
    readPhoneUses(createAdminClient(), owner).catch((): PhoneUses => ({})),
  ]);
  const anyPlugged = phones.some(phone => phone.connected && !phone.serial.startsWith("app-")), shown = [...phones].sort((a, b) => Number(b.connected) - Number(a.connected));
  const targets = phoneTargets(phones);
  const clipTitle = new Map(clips.map(clip => [clip.id, clip.title]));

  // 30 Dec: practice jobs of phones with our app; on the PC the file is remembered, so an unchanged list costs no call.
  const practice = app !== "1" ? new Map() as PracticeLists : new Map(await Promise.all(phones.filter(phone => phone.serial.startsWith("app-"))
    .map(async phone => [phone.id, await practiceList(createAdminClient(), { owner, serial: phone.serial }).catch(() => [])] as const))) as PracticeLists;

  for (const list of practice.values()) for (const job of list) if (job.kind === "metaClip") clipTitle.set(job.id, job.title);
  const appPhones = app === "1" && phones.some(phone => phone.serial.startsWith("app-"));
  const paired = appPhones ? await pairedPhones(createAdminClient(), owner).catch(() => null) : null;
  const up = jobs.filter(job => ["tiktok", "shopee"].includes(job.platform) && job.status === "POSTED" && job.live);

  return <div className="phones-page">
    <PageHeading eyebrow="โหมดมือถือ" title="มือถือ Android ต่อ USB"
      description="เสียบมือถือเข้าคอมที่ลงโปรแกรม ClipMaker ไว้ ระบบจะเห็นมือถือเองภายในประมาณ 10 นาที ใส่ชื่อบัญชีที่ล็อกอินไว้ในแต่ละแอป แล้วส่งคลิปจากคลังไปให้มือถือโพสต์ (ตอนนี้เป็นโหมดซ้อม: กรอกโพสต์ถึงปุ่มโพสต์แล้วถอยออก ยังไม่โพสต์จริง)" />
    {msg && <p className="manual-result phones-msg" role="status">{msg}</p>}

    <section className="manual-panel" aria-labelledby="phones-list-title">
      <p className="manual-eyebrow">ขั้นที่ 1 · มือถือของคุณ</p>
      <h2 id="phones-list-title">มือถือ ({phones.length})</h2>
      <PhoneUseCards uses={uses} names={Object.fromEntries(phones.map(p => [p.serial, p.label || [p.brand, p.model].filter(Boolean).join(" ")]))} />
      {!anyPlugged && <RecheckButton className="manual-secondary" />}
      {/* 30 Dec: shown to everyone once the app is ready to hand out; until then only at /phones?app=1 */}
      {app === "1" && <PairPhone />}
      {phones.length === 0 ? <div className="manual-empty"><h3>ยังไม่เห็นมือถือ</h3>
        <p>เปิด USB debugging ในมือถือ เสียบสายเข้าคอมที่ลงโปรแกรม ClipMaker แล้วกด “อนุญาต” บนมือถือ จากนั้นรีเฟรชหน้านี้ แล้วกด “ใช้เครื่องนี้” 1 ครั้ง</p></div>
        : <div className="phones-grid">{shown.map(phone => <article key={phone.id} className="phones-card">
          <header><h3>{phone.label || [phone.brand, phone.model].filter(Boolean).join(" ") || phone.serial}</h3>
            <span className={phone.connected ? "phones-on" : "phones-off"}>{phone.connected ? phone.serial.startsWith("app-") ? "● ใช้แอปอยู่" : "● เสียบอยู่" : anyPlugged ? "เครื่องสำรอง (ไม่ได้เสียบ)" : "ไม่ได้เสียบ"}</span></header>
          <p className="manual-muted">{phone.serial} · เห็นล่าสุด {bangkok(phone.last_seen_at)}</p>
          <p className="phones-apps">{Object.entries(phone.apps ?? {}).filter(([, has]) => has).map(([app]) => APP_LABELS[app] ?? app).join(" · ") || "ยังไม่รู้ว่ามีแอปอะไร"}</p>
          <form action={savePhoneAction} className="manual-fields phones-form">
            <input type="hidden" name="id" value={phone.id} />
            <label>ชื่อเรียกมือถือ<input name="label" defaultValue={phone.label ?? ""} maxLength={60} placeholder="เช่น มือถือร้าน 1" /></label>
            {PHONE_PLATFORMS.map(platform => <label key={platform}>บัญชี {phonePlatformLabels[platform]} ในเครื่องนี้ (คั่นด้วยจุลภาค)
              <input name={platform} defaultValue={(phone.accounts?.[platform] ?? []).join(", ")} placeholder={platform === "tiktok" ? "เช่น shopA, shopB (ไม่ต้องใส่ @)" : "ชื่อที่แสดงในแอป"} /></label>)}
            <button className="manual-secondary" type="submit">บันทึกมือถือ</button>
          </form>
          {app === "1" && phone.serial.startsWith("app-") && clips.length > 0 && <form action={practicePhoneAction} className="manual-fields phones-form"><input type="hidden" name="app" value="1" />
            <input type="hidden" name="id" value={phone.id} />
            <label>คลิปสำหรับซ้อม<select name="clipId" required>{newestClips(practice.get(phone.id)).map(job => <option key={job.id} value={`phone:${job.id}`}>{clipLine(job)}</option>)}{clips.map(clip => <option key={clip.id} value={clip.id}>{clip.title}</option>)}</select></label>
            <label>แอปที่ซ้อมโพสต์<select name="platform" defaultValue="tiktok">{PHONE_PLATFORMS.map(p => <option key={p} value={p}>{phonePlatformLabels[p]}{p === "shopee" ? " (คลิปที่ยืนยันสินค้าแล้ว)" : ""}</option>)}</select></label>
            <label>บัญชีของแอปนั้นที่ล็อกอินในเครื่องนี้<input name="account" required maxLength={60} /></label>
            <button className="manual-secondary" type="submit">ส่งงานซ้อม 1 งาน (ไม่โพสต์จริง)</button>
          </form>}
          {app === "1" && phone.serial.startsWith("app-") && clips.length > 0 && <form action={practicePhoneAction} className="manual-fields phones-form"><input type="hidden" name="app" value="1" />
            <input type="hidden" name="id" value={phone.id} /><input type="hidden" name="kind" value="metaClip" />
            <label>ทำคลิปใหม่จากรูปสินค้าของคลิปนี้<select name="clipId" required>{clips.map(clip => <option key={clip.id} value={clip.id}>{clip.title}</option>)}</select></label>
            <button className="manual-secondary" type="submit">ซ้อมทำคลิป Meta AI 1 คลิป (ไม่โพสต์)</button>
          </form>}
          {app === "1" && phone.serial.startsWith("app-") && up.length > 0 && <form action={practiceLookAction} className="manual-fields phones-form"><input type="hidden" name="app" value="1" />
            <input type="hidden" name="id" value={phone.id} />
            <label>ซ้อมหาโพสต์ที่ลงแล้ว<select name="postId" required>{up.map(job => <option key={job.id} value={job.id}>{phonePlatformLabels[job.platform]} · {job.account} · {clipTitle.get(job.clip_id) ?? "คลิป"} · {bangkok(job.finished_at ?? job.created_at)}</option>)}</select></label>
            <button className="manual-secondary" type="submit">ซ้อมหาโพสต์ (แค่ดู)</button>
            <button className="manual-secondary" type="submit" name="menuOnly" value="1">ซ้อมเปิดเมนูโพสต์ TikTok (ไม่ลบ)</button>
          </form>}
          {app === "1" && paired?.[phone.serial] && <form action={setPhoneAppLiveAction} className="manual-fields phones-form"><input type="hidden" name="app" value="1" />
            <input type="hidden" name="id" value={phone.id} /><input type="hidden" name="live" value={paired[phone.serial].live ? "0" : "1"} />
            <p><strong>โพสต์จริงจากแอป: {paired[phone.serial].live ? "เปิดอยู่" : "ปิดอยู่"}</strong> แอปโพสต์เฉพาะคลิปที่ตรวจสินค้าผ่านแล้ว คลิปอื่นคอมโพสต์ให้เหมือนเดิม ใส่ชื่อบัญชีของเครื่องนี้ในช่องด้านบนด้วย</p>
            {!paired[phone.serial].live && <label><input type="checkbox" name="sure" value="1" required /> ให้แอปในเครื่องนี้โพสต์จริง</label>}
            <button className={paired[phone.serial].live ? "manual-primary" : "manual-secondary"} type="submit">{paired[phone.serial].live ? "ปิดโพสต์จริงเดี๋ยวนี้" : "เปิดโพสต์จริง"}</button>
          </form>}
          {checkable(practice.get(phone.id)).length > 0 && <form action={recheckClipAction} className="manual-fields phones-form"><input type="hidden" name="app" value="1" />
            <input type="hidden" name="id" value={phone.id} />
            <label>ตรวจสินค้าซ้ำ (ใช้คลิปเดิมในมือถือ)<select name="clipJob" required>{checkable(practice.get(phone.id)).map(job => <option key={job.id} value={job.id}>{clipLine(job)}</option>)}</select></label>
            <button className="manual-secondary" type="submit">ตรวจซ้ำ 1 คลิป (ไม่ทำคลิปใหม่)</button>
          </form>}
          {(practice.get(phone.id) ?? []).some(mayPostOnce) && <form action={postOnceAction} className="manual-fields phones-form"><input type="hidden" name="app" value="1" />
            <input type="hidden" name="id" value={phone.id} />
            <h4>โพสต์จริงลง TikTok 1 คลิป</h4>
            <p className="manual-muted">ใช้เมื่อพร้อมลงจริงเท่านั้น กดแล้วมือถือจะโพสต์คลิปที่เลือกแค่คลิปเดียว ไม่แตะงานอื่น เปิดดูคลิปในมือถือก่อน เปิดแอป ViralFlow ค้างไว้ และอย่าใช้มือถือระหว่างทำ ผลจะขึ้นในรายการงานด้านล่างของหน้านี้ เปลี่ยนใจให้กดยกเลิกตรงนั้นก่อนมือถือเริ่ม คลิปที่ตรวจแล้วสินค้าไม่ตรงจะไม่มีให้เลือก</p>
            <label>1. เลือกคลิปที่มือถือทำไว้<select name="clipJob" required>{newestClips(practice.get(phone.id)).filter(mayPostOnce).map(job => <option key={job.id} value={job.id}>{clipLine(job)}</option>)}</select></label>
            <label>2. บัญชี TikTok ที่จะลง (ล็อกอินไว้ในมือถือแล้ว)<input name="account" required maxLength={60} list={`tiktok-${phone.id}`} autoComplete="off" placeholder="ชื่อบัญชี ไม่ต้องใส่ @" /></label>
            <datalist id={`tiktok-${phone.id}`}>{[...new Set(jobs.filter(job => job.platform === "tiktok").map(job => job.account))].map(account => <option key={account} value={account} />)}</datalist>
            <label><input type="checkbox" name="sure" value="1" required /> 3. ดูคลิปแล้ว สินค้าตรง ให้โพสต์จริงได้</label>
            <button className="manual-primary" type="submit">4. โพสต์จริง 1 คลิป</button>
          </form>}
          {(practice.get(phone.id)?.length ?? 0) > 0 && <div><h4>งานซ้อม (รอได้ {MAX_PRACTICE_WAITING} งาน ทำทีละงานตามลำดับ)</h4>
            <ul className="phones-jobs">{practice.get(phone.id)!.map(job => <li key={job.id}>
              <div><strong>{job.kind === "metaClip" ? "ทำคลิป Meta AI" : job.kind === "metaCheck" ? "ตรวจสินค้าซ้ำ" : `${job.look === "menu" ? "ซ้อมเปิดเมนู · " : job.look ? "ซ้อมหาโพสต์ · " : ""}${phonePlatformLabels[job.platform]} · ${job.account}`}</strong> · {job.kind !== "post" ? job.title : clipTitle.get(job.clip_id) ?? "คลิป"}
                <small>{bangkok(job.created_at)}{job.kind === "metaClip" && job.word ? ` · ผลตรวจ: ${CHECK_WORD[job.word] ?? job.word}${job.before.length ? ` (ก่อนหน้า: ${job.before.map(word => CHECK_WORD[word] ?? word).join(", ")})` : ""}${job.why ? ` · ${job.why}` : ""}` : ""}{job.note ? ` · ${job.note}` : ""}</small></div>
              <span className="phones-status">{PRACTICE_STATUS[job.status] ?? job.status}</span>
              {job.status === "QUEUED" && <form action={removePracticeAction}><input type="hidden" name="app" value="1" /><input type="hidden" name="id" value={phone.id} /><input type="hidden" name="jobId" value={job.id} /><button className="library-link" type="submit">เอาออก</button></form>}
            </li>)}</ul></div>}
          {!phone.serial.startsWith("app-") && uses[phone.serial]?.use !== false && <form action={phoneUseAction}><input type="hidden" name="serial" value={phone.serial} /><button className="library-link" type="submit" name="use" value="0">ไม่ต้องยุ่งกับเครื่องนี้</button></form>}
          <form action={removePhoneAction}><input type="hidden" name="id" value={phone.id} /><button className="library-link danger" type="submit">เอาออกจากรายการ</button></form>
        </article>)}</div>}
    </section>

    <section className="manual-panel" aria-labelledby="phones-send-title">
      <p className="manual-eyebrow">ขั้นที่ 2 · ส่งคลิปไปมือถือ</p>
      <h2 id="phones-send-title">ส่งคลิปจากคลังไปโพสต์ด้วยมือถือ (ซ้อม)</h2>
      {targets.length === 0 ? <p className="manual-muted">ใส่ชื่อบัญชีในการ์ดมือถือด้านบนก่อน</p>
        : clips.length === 0 ? <p className="manual-muted">ยังไม่มีคลิปพร้อมโพสต์ในคลัง</p>
        : <form action={queuePhoneJobAction} className="manual-fields phones-send">
          <label>คลิป<select name="clipId" required>{clips.map(clip => <option key={clip.id} value={clip.id}>{clip.title}{clip.ready_at ? ` · ${bangkok(clip.ready_at)}` : ""}</option>)}</select></label>
          <label>โพสต์ด้วยบัญชี<select name="target" required>{targets.map(target => <option key={target.value} value={target.value}>
            {phonePlatformLabels[target.platform]} · {target.account} ({target.phone})</option>)}</select></label>
          <label>คำบรรยาย (เว้นว่าง = ใช้คำบรรยายของคลิป)<textarea name="caption" rows={3} maxLength={2200} /></label>
          <button className="manual-primary" type="submit">ส่งไปมือถือ (ซ้อม ไม่โพสต์จริง)</button>
          <p className="manual-muted">มือถือทำงานช้าแบบคน เว้นจังหวะเอง และไม่ทำงานช่วงเที่ยงคืนถึง 8 โมงเช้า</p>
        </form>}
    </section>

    <section className="manual-panel" aria-labelledby="phones-jobs-title">
      <p className="manual-eyebrow">ขั้นที่ 3 · ผลงาน</p>
      <h2 id="phones-jobs-title">งานล่าสุดของมือถือ</h2>
      {jobs.length === 0 ? <p className="manual-muted">ยังไม่มีงาน</p>
        : <ul className="phones-jobs">{jobs.map(job => <li key={job.id}>
          <div><strong>{phonePlatformLabels[job.platform]} · {job.account}</strong> · {clipTitle.get(job.clip_id) ?? "คลิป"}
            <small>{bangkok(job.created_at)}{job.note ? ` · ${job.note}` : ""}</small></div>
          <span className={`phones-status phones-${job.status.toLowerCase()}`}>{phoneJobStatusLabels[job.status]}</span>
          {job.status === "QUEUED" && <form action={cancelPhoneJobAction}><input type="hidden" name="id" value={job.id} /><button className="library-link" type="submit">ยกเลิก</button></form>}
        </li>)}</ul>}
    </section>
  </div>;
}
