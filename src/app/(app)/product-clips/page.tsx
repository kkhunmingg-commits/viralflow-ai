import Link from "next/link";
import { headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { StudioBar, StudioEmpty, StudioHeader, StudioMessage, StudioPage, StudioSection, StudioSteps } from "@/components/studio";
import { listProductClips, tickProductClips, type ProductClipView } from "@/features/product-links/service";
import { SOCIAL_LABEL, socialReadiness } from "@/features/social-publish/config";
import { ProductLinkForm } from "./link-form";
import { CaptureButton } from "./capture-button";
import { ExtensionPostingStatus } from "./extension-status";
import { bookmarkletHref } from "@/features/product-links/capture";
import "../post/post.css";
import "../post/flow-studio.css";

/** The Chrome Web Store listing of the ViralFlow extension, once it is published (one-click install). */
const STORE_URL = process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL?.startsWith("https://chromewebstore.google.com/") ? process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL : null;
import "./product-clips.css";
import { DoneCard, ReviewCard, WorkingCard } from "./clip-cards";

export const metadata = { title: "คลิปสินค้าจากลิงก์ · Viral Flow AI" };
export const dynamic = "force-dynamic";
// Opening the tab may cut a finished clip (ffmpeg) in the background.
// 4 Dec: maxDuration comes from the project default (300 s); a per-route value splits the build into more functions than Vercel Hobby allows (12).

async function loadPage(client: Awaited<ReturnType<typeof createClient>>, owner: string) {
  return listProductClips(client, owner).then(list => ({ list, available: true })).catch(() => ({ list: [] as ProductClipView[], available: false }));
}

export default async function ProductClipsPage({ searchParams }: { searchParams: Promise<{ msg?: string; account?: string }> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect("/login?next=/product-clips");
  const owner = data.user.id, { msg, account } = await searchParams;
  // Each visit also moves the queue on (the worker's poll does the same every minute).
  after(() => tickProductClips(createAdminClient(), owner).catch(() => {}));
  const accountsResult = await client.from("tiktok_accounts").select("id,display_name,is_mock").eq("owner_id", owner).is("hidden_at", null).order("created_at", { ascending: true });
  const accounts = ((accountsResult.data ?? []) as Array<{ id: string; display_name: string; is_mock: boolean | null }>)
    .filter(a => process.env.NODE_ENV !== "production" || !a.is_mock).map(a => ({ id: a.id, name: a.display_name }));
  const initialAccount = z.uuid().safeParse(account).success && accounts.some(a => a.id === account) ? account! : accounts[0]?.id ?? "";
  const { list, available } = await loadPage(client, owner);
  const readiness = socialReadiness(owner);
  const host = (await headers()).get("host") ?? "";
  const capture = bookmarkletHref(/^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `${/^(localhost|127\.)/.test(host) ? "http" : "https"}://${host}` : "");
  const review = list.filter(j => j.status === "REVIEW"), working = list.filter(j => ["PRODUCING", "ASSEMBLING", "PUBLISHING"].includes(j.status)),
    finished = list.filter(j => ["APPROVED", "PUBLISHED", "FAILED", "REJECTED"].includes(j.status));

  return <StudioPage>
    <StudioHeader kicker="Viral Flow AI · Shopee · Lazada · Reels · Shorts" title="คลิปสินค้าจากลิงก์">
      วางลิงก์สินค้า ระบบดึงรูปและข้อมูล เขียนสคริปต์ที่พูดเฉพาะสิ่งที่หน้าร้านบอก ไม่อ้างเกินจริง ทำคลิปให้เอง แล้วรอคุณกดผ่านก่อนโพสต์</StudioHeader>
    <StudioBar owner={owner} back="/product-clips" />
    <StudioSteps steps={[
      { href: "#pl-new", title: "วางลิงก์สินค้า", hint: "Shopee · Lazada" },
      { href: "#pl-working", title: "ระบบทำคลิป", value: working.length, unit: "กำลังทำ", on: working.length > 0 },
      { href: "#pl-review", title: "ตรวจคลิป", value: review.length, unit: "รอตรวจ", on: review.length > 0 },
      { href: "#pl-done", title: "โพสต์", value: finished.filter(j => j.status === "APPROVED").length, unit: "พร้อมโพสต์", hint: "ลิงก์สินค้าในแคปชัน" },
    ]} />
    <StudioMessage msg={msg} />
    {!available && <p className="manual-warning">ฐานข้อมูลยังไม่มีตาราง product_link_clips: รันไฟล์ supabase/migrations/20261108160000_product_link_clips.sql ใน Supabase SQL Editor ก่อน แล้วหน้านี้จะใช้ได้</p>}

    <StudioSection id="pl-new" step={1} title="ทำคลิปจากลิงก์สินค้า" kicker="วางลิงก์ + เลือกความยาว">
      {accounts.length ? <ProductLinkForm accounts={accounts} initialAccount={initialAccount} />
        : <p className="manual-warning">ต้องมีบัญชี TikTok ที่ผูกบัญชี Google Flow ไว้ก่อน (ใช้คิวเดียวกับคลิปโปรโมท) <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
      <details className="pl-manual pl-extension" open={working.some(j => j.script.lookup?.state === "LOGIN" || /NO_EXTENSION/.test(j.script.lookup?.note ?? ""))}>
        <summary>ตัวเชื่อม Shopee/Lazada (ฟรี · ติดตั้งครั้งเดียว) · เลือกแบบใดแบบหนึ่ง</summary>
        {STORE_URL && <p><a className="manual-primary" href={STORE_URL} target="_blank" rel="noreferrer">ติดตั้งส่วนขยาย ViralFlow (กดครั้งเดียว)</a> แล้วกด “เพิ่มไปยัง Chrome”</p>}
        <h3 className="pl-extension-title">แบบที่ 1 · ปุ่มบุ๊กมาร์ก (ง่ายสุด ไม่ต้องติดตั้ง)</h3>
        <CaptureButton href={capture} />
        <h3 className="pl-extension-title">แบบที่ 2 · ส่วนขยาย Chrome (อัตโนมัติ วางลิงก์อย่างเดียว + โพสต์ออโต้)</h3>
        <p className="manual-muted">ง่ายสุด: ส่วนขยายมาพร้อม <Link href="/post">ตัวติดตั้งเครื่องสร้างคลิป (Windows)</Link> ตัวเดียวกับที่ผูกบัญชี Google Flow ติดตั้งครั้งเดียวได้ทั้งหมด และอัปเดตเอง · หรือจะติดตั้งเฉพาะส่วนขยายเองตามขั้นตอนนี้</p>
        <p><a className="manual-secondary" href="/downloads/viralflow-chrome-extension.zip" download>⬇ ดาวน์โหลดส่วนขยาย ViralFlow</a></p>
        <ol>
          <li>คลิกขวาไฟล์ที่โหลดมา → <strong>แตกไฟล์ทั้งหมด (Extract All)</strong> จะได้โฟลเดอร์ <code>ViralFlow-extension</code></li>
          <li>พิมพ์ <code>chrome://extensions</code> ในช่องที่อยู่ของ Chrome แล้วเปิดสวิตช์ <strong>โหมดนักพัฒนาซอฟต์แวร์</strong> มุมขวาบน</li>
          <li>กด <strong>โหลดส่วนขยายที่แยกไว้</strong> แล้วเลือกโฟลเดอร์ <code>ViralFlow-extension</code> · เสร็จ ต่อไปวางลิงก์ที่นี่อย่างเดียว ระบบเปิดหน้าสินค้า อ่านข้อมูล แล้วปิดแท็บเอง</li>
        </ol>
        <p className="manual-muted">ใช้ Chrome ที่ล็อกอิน ViralFlow ไว้ ไม่ต้องจับคู่อะไรเพิ่ม · ติดตั้งแบบที่ 2 แล้ว หน้าสินค้าจะมีปุ่ม ⚡ ส่งเข้า ViralFlow มุมขวาล่างให้ด้วย ไม่ต้องใช้บุ๊กมาร์ก</p>
      </details>
    </StudioSection>







    <StudioSection id="pl-working" step={2} title={`กำลังทำ (${working.length})`} kicker="ระบบทำเองเบื้องหลัง">
      {working.length ? <div className="pl-cards">{working.map(job => <WorkingCard key={job.id} job={job} />)}</div>
        : <StudioEmpty icon="🎬">ยังไม่มีคลิปที่กำลังทำ วางลิงก์ในขั้นที่ 1 แล้วความคืบหน้าจะมาโชว์ตรงนี้</StudioEmpty>}
    </StudioSection>

    <StudioSection id="pl-review" step={3} title={`คลิปรอตรวจ (${review.length})`} kicker="ไม่มีอะไรโพสต์จนกว่าจะกดผ่าน">
      {review.length ? <div className="pl-cards">{review.map(job => <ReviewCard key={job.id} job={job} ready={readiness.ready} />)}</div>
        : <StudioEmpty icon="🗂️">คลิปที่ตัดต่อเสร็จจะมารอตรวจตรงนี้</StudioEmpty>}
    </StudioSection>

    <StudioSection id="pl-done" step={4} title="โพสต์ / ประวัติ" kicker="พร้อมโพสต์ · โพสต์แล้ว">
      {finished.length ? <div className="pl-cards">{finished.map(job => <DoneCard key={job.id} job={job} />)}</div>
        : <StudioEmpty icon="🚀">คลิปที่กดผ่านแล้วจะมาอยู่ตรงนี้ พร้อมปุ่มแชร์และดาวน์โหลด</StudioEmpty>}
    </StudioSection>

    <details className="manual-panel" id="pl-autopost"><summary>ตั้งค่าโพสต์ออโต้ Facebook · Instagram · YouTube<small>ฟรี ผ่านส่วนขยาย ViralFlow ใน Chrome ทำครั้งเดียว</small></summary>
      <ExtensionPostingStatus />
      <ol className="pl-setup-steps">
        <li>ติดตั้งส่วนขยาย ViralFlow ใน Chrome: มากับ <Link href="/post">ตัวติดตั้งเครื่องสร้างคลิป</Link> อยู่แล้ว (ติดตั้งครั้งเดียว อัปเดตเอง) หรือดาวน์โหลดแยกในหัวข้อ “ตัวเชื่อม Shopee/Lazada” ด้านบน</li>
        <li>ใน Chrome เดียวกัน ล็อกอิน <a href="https://www.facebook.com/" target="_blank" rel="noreferrer">Facebook</a>, <a href="https://www.instagram.com/" target="_blank" rel="noreferrer">Instagram</a> และ <a href="https://studio.youtube.com/" target="_blank" rel="noreferrer">YouTube</a> ไว้ (ล็อกอินครั้งเดียว)</li>
        <li>กด “ผ่าน · โพสต์” ที่คลิป ส่วนขยายจะเปิดแท็บของแต่ละแพลตฟอร์ม อัปโหลด ใส่แคปชัน + ลิงก์สินค้า แล้วกดโพสต์ให้เอง ทีละแพลตฟอร์ม (เปิด Chrome ทิ้งไว้ กด STOP บนจอเพื่อหยุดได้)</li>
      </ol>
      <p className="manual-muted">Facebook: โพสต์ลงโปรไฟล์ที่ใช้อยู่ ถ้าอยากลงเพจ ให้สลับเป็นเพจใน Facebook ก่อน · ลิงก์สินค้าอยู่ท้ายแคปชัน (Instagram กดลิงก์ในแคปชันไม่ได้ คนต้องคัดลอกไปเปิด) · TikTok และ Shopee Video ต้องแชร์จากมือถือ เพราะ Shopee ให้ครีเอเตอร์/Affiliate ลงวิดีโอและเพิ่มสินค้าได้ในแอปเท่านั้น (บนเว็บมีเฉพาะ Seller Centre ของร้านตัวเอง)</p>
      {readiness.ready.length > 0 && <p className="manual-muted">โพสต์ผ่านคีย์ของระบบ (ไม่ต้องใช้ Chrome): {readiness.ready.map(p => SOCIAL_LABEL[p]).join(", ")}</p>}
    </details>
  </StudioPage>;
}

