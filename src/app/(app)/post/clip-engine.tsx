import { createAdminClient } from "@/lib/supabase/admin";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { CLIP_ENGINES, clipEngineLabels } from "@/features/flow-farm/meta-ai-contracts";
import { flowErrorLabel } from "@/features/flow-farm/contracts";
import { clipEngineAction } from "./clip-engine-actions";

/**
 * 9 Dec (Lucky): which tool makes every queued clip (ads, drama shots, presenter takes, AI-girl clips).
 * Meta AI runs in the owner's own Chrome through the ViralFlow extension; it needs no PC worker and no credits.
 */
export async function ClipEngineChoice({ owner, back }: { owner: string; back: "/post" | "/product-clips" | "/drama" | "/ai-live" | "/product-clips/affiliate" }) {
  const { engine, metaLogin } = await clipEngine(createAdminClient(), owner).catch(() => ({ engine: "GOOGLE" as const, metaLogin: null }));
  const meta = engine !== "GOOGLE";
  return <section className="manual-panel clip-engine" aria-labelledby="clip-engine-title">
    <div className="manual-section-head"><div><p className="manual-eyebrow">ใช้กับทุกโหมด · ภาพยนตร์ · คลิปโฆษณา · คลิปพรีเซนเตอร์</p>
      <h2 id="clip-engine-title">ทำคลิปด้วย</h2></div></div>
    <form action={clipEngineAction} className="clip-engine-options">
      <input type="hidden" name="back" value={back} />
      {CLIP_ENGINES.map(value => <button key={value} type="submit" name="engine" value={value} className={value === engine ? "manual-primary" : "manual-secondary"}
        aria-pressed={value === engine}>{value === engine ? "✓ " : ""}{clipEngineLabels[value]}</button>)}
    </form>
    {meta && <div className={metaLogin?.state === "FAILED" ? "manual-warning" : "manual-muted"}>
      {metaLogin?.state === "FAILED" ? `Meta AI หยุดรับงานไว้: ${flowErrorLabel(metaLogin.note) ?? "ล็อกอินไม่สำเร็จ"} `
        : metaLogin?.state === "READY" ? "✓ Meta AI พร้อม: ส่วนขยายใน Chrome รับคลิปที่เข้าคิวไปทำบน meta.ai เอง (เช็กงานทุก 2 นาที) "
          : "Meta AI: เปิด Chrome ที่ติดตั้งส่วนขยาย ViralFlow และล็อกอิน meta.ai ด้วยบัญชีที่สมัครสมาชิกไว้ ส่วนขยายจะเปิดแท็บ meta.ai ทำคลิปให้เอง "}
      {metaLogin?.state === "FAILED" && <form action={clipEngineAction} className="library-inline"><input type="hidden" name="back" value={back} />
        <button className="library-link" type="submit" name="retry" value="1">ล็อกอินแล้ว ลองใหม่</button></form>}
    </div>}
    {meta && <p className="manual-muted">ต้องใช้ส่วนขยาย ViralFlow เวอร์ชัน 1.8.0 ขึ้นไป (อัปเดตเองเมื่อเครื่องสร้างคลิปอัปเดต หรือดาวน์โหลดใหม่ที่หน้าคลิปสินค้า) · ภาพหน้าสาว AI ยังทำใน Google Flow</p>}
  </section>;
}
