import Link from "next/link";
import { headers } from "next/headers";
import { SOCIAL_LABEL, socialReadiness } from "@/features/social-publish/config";
import { bookmarkletHref } from "@/features/product-links/capture";
import type { ProductClipView } from "@/features/product-links/service";
import { ProductLinkForm } from "../link-form";
import { CaptureButton } from "../capture-button";
import { ExtensionPostingStatus } from "../extension-status";

/** The Chrome Web Store listing of the ViralFlow extension, once it is published (one-click install). */
const STORE_URL = process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL?.startsWith("https://chromewebstore.google.com/") ? process.env.NEXT_PUBLIC_CHROME_EXTENSION_URL : null;

/**
 * 10 Dec (Lucky: one page for product clips): what the old “คลิปสินค้า” page had that Affiliate ออโต้ did not —
 * a clip from a pasted Shopee/Lazada link, and the one-time setup for automatic posting. Both folded.
 */
export async function LinkTools({ accounts, initialAccount, working }: {
  accounts: Array<{ id: string; name: string }>; initialAccount: string; working: ProductClipView[];
}) {
  const host = (await headers()).get("host") ?? "";
  const capture = bookmarkletHref(/^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `${/^(localhost|127\.)/.test(host) ? "http" : "https"}://${host}` : "");
  const needsHelp = working.some(j => j.script.lookup?.state === "LOGIN" || /NO_EXTENSION/.test(j.script.lookup?.note ?? ""));
  return <>
    <details className="aff-section aff-fold" id="pl-new" open={needsHelp}>
      <summary><span className="aff-kicker">Shopee · Lazada</span> ทำคลิปจากลิงก์สินค้า</summary>
      {accounts.length ? <ProductLinkForm accounts={accounts} initialAccount={initialAccount} />
        : <p className="manual-warning">ต้องมีบัญชี TikTok ที่ผูกบัญชี Google Flow ไว้ก่อน (ใช้คิวเดียวกับคลิปโปรโมท) <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
      <details className="pl-manual pl-extension" open={needsHelp}>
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
    </details>
  </>;
}

/** 19 Dec: the one-time setup for automatic posting lives in step 1 (setup), apart from the link clip tool. */
export function AutoPostSetup({ owner }: { owner: string }) {
  const readiness = socialReadiness(owner);
  return <>
    <details className="aff-section aff-fold" id="pl-autopost">
      <summary><span className="aff-kicker">ตั้งค่าครั้งเดียว</span> โพสต์ออโต้ Facebook · Instagram · YouTube</summary>
      <ExtensionPostingStatus />
      <ol className="pl-setup-steps">
        <li>ติดตั้งส่วนขยาย ViralFlow ใน Chrome: มากับ <Link href="/post">ตัวติดตั้งเครื่องสร้างคลิป</Link> อยู่แล้ว (ติดตั้งครั้งเดียว อัปเดตเอง) หรือดาวน์โหลดแยกในหัวข้อ “ตัวเชื่อม Shopee/Lazada” ในขั้นที่ 2 (สินค้า)</li>
        <li>ใน Chrome เดียวกัน ล็อกอิน <a href="https://www.facebook.com/" target="_blank" rel="noreferrer">Facebook</a>, <a href="https://www.instagram.com/" target="_blank" rel="noreferrer">Instagram</a> และ <a href="https://studio.youtube.com/" target="_blank" rel="noreferrer">YouTube</a> ไว้ (ล็อกอินครั้งเดียว)</li>
        <li>กด “ผ่าน · โพสต์” ที่คลิป ส่วนขยายจะเปิดแท็บของแต่ละแพลตฟอร์ม อัปโหลด ใส่แคปชัน + ลิงก์สินค้า แล้วกดโพสต์ให้เอง ทีละแพลตฟอร์ม (เปิด Chrome ทิ้งไว้ กด STOP บนจอเพื่อหยุดได้)</li>
      </ol>
      <p className="manual-muted">Facebook: โพสต์ลงโปรไฟล์ที่ใช้อยู่ ถ้าอยากลงเพจ ให้สลับเป็นเพจใน Facebook ก่อน · ลิงก์สินค้าอยู่ท้ายแคปชัน (Instagram กดลิงก์ในแคปชันไม่ได้ คนต้องคัดลอกไปเปิด) · TikTok และ Shopee Video ต้องแชร์จากมือถือ เพราะ Shopee ให้ครีเอเตอร์/Affiliate ลงวิดีโอและเพิ่มสินค้าได้ในแอปเท่านั้น (บนเว็บมีเฉพาะ Seller Centre ของร้านตัวเอง)</p>
      {readiness.ready.length > 0 && <p className="manual-muted">โพสต์ผ่านคีย์ของระบบ (ไม่ต้องใช้ Chrome): {readiness.ready.map(p => SOCIAL_LABEL[p]).join(", ")}</p>}
    </details>
  </>;
}
