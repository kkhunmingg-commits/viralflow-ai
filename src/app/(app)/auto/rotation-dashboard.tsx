import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { readRotation } from "@/features/affiliate/rotation";
import { siteCertWarning } from "@/lib/site-cert";
import { planRunning, type RotationMark } from "@/features/affiliate/rotation-plan";

type Row = { id: string; status: string; tiktok_account_id: string; title: string; published_at: string | null; created_at: string; rotation: RotationMark | null };
const STATE: Record<string, string> = { PRODUCING: "กำลังทำคลิป", ASSEMBLING: "กำลังตัดต่อ", REVIEW: "รอตรวจ", APPROVED: "รอโพสต์", PUBLISHING: "กำลังโพสต์",
  PUBLISHED: "โพสต์แล้ว", FAILED: "ไม่สำเร็จ", REJECTED: "ไม่ผ่าน" };
const time = (iso: string) => new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/**
 * 20 Dec (Lucky: "ในหน้าหลักแสดงการทำงานแดชบอร์ดของแต่ละบัญชีด้วย"): one card per TikTok account on the home page: today's
 * affiliate clips (made, waiting, posted, failed), what it is doing now and its place in the multi-account auto-post.
 * Supabase Free egress: one small query (a few columns of today's clips) and the tiny plan file; no polling of its own.
 */
export async function RotationDashboard({ client, owner, accounts, dayStart }: {
  client: SupabaseClient; owner: string; accounts: Array<{ id: string; display_name: string; username?: string | null }>; dayStart: string;
}) {
  if (!accounts.length) return null;
  const [plan, result, certificate] = await Promise.all([
    readRotation(createAdminClient(), owner).catch(() => null),
    client.from("product_link_clips").select("id,status,tiktok_account_id,title,published_at,created_at,rotation:script->rotation")
      .eq("owner_id", owner).or(`created_at.gte.${dayStart},published_at.gte.${dayStart}`).order("created_at", { ascending: false }).limit(150),
    siteCertWarning().catch(() => null),
  ]);
  const rows = (result.data ?? []) as unknown as Row[];
  const running = planRunning(plan) ? plan : null;
  const posted = (r: Row) => r.status === "PUBLISHED" && !!r.published_at && r.published_at >= dayStart;
  return <section className="operator-surface rot-dash" aria-label="แดชบอร์ดแต่ละบัญชี">
    <div className="operator-card-head"><h2>แดชบอร์ดแต่ละบัญชี (วันนี้)</h2><Link href="/product-clips/affiliate" prefetch={false}>Affiliate ออโต้ →</Link></div>
    <p className="operator-empty-copy">{running
      ? `🔁 โพสต์ออโต้กำลังทำงาน · รอบ ${Math.min(running.roundsStarted, running.rounds)}/${running.rounds} · ทุก ${running.gapHours} ชม.${running.roundsStarted < running.rounds ? ` · รอบถัดไป ${time(running.nextRoundAt)} น.` : " · กำลังโพสต์คลิปสุดท้าย"}`
      : plan?.finishedAt ? `โพสต์ออโต้รอบล่าสุดเสร็จแล้ว ${time(plan.finishedAt)} น.` : "ยังไม่ได้เปิดโพสต์ออโต้วนหลายบัญชี"}</p>
    {certificate && <p className="rot-dash-warn" role="alert">{certificate}</p>}
    {running?.note && <p className="rot-dash-warn">{running.note}</p>}
    <div className="rot-dash-grid">{accounts.map(account => {
      const mine = rows.filter(r => r.tiktok_account_id === account.id);
      const order = running ? running.accounts.indexOf(account.id) : -1;
      const now = mine.find(r => ["PRODUCING", "ASSEMBLING", "REVIEW", "APPROVED", "PUBLISHING"].includes(r.status));
      const last = mine.filter(posted).sort((a, b) => b.published_at!.localeCompare(a.published_at!))[0];
      const failed = mine.filter(r => r.status === "FAILED" || !!r.rotation?.error).length;
      const counts = [["โพสต์แล้ว", mine.filter(posted).length], ["กำลังทำ", mine.filter(r => ["PRODUCING", "ASSEMBLING"].includes(r.status)).length],
        ["รอโพสต์", mine.filter(r => ["REVIEW", "APPROVED", "PUBLISHING"].includes(r.status)).length], ["ไม่สำเร็จ", failed]] as const;
      return <article key={account.id} className={order >= 0 ? "rot-dash-card on" : "rot-dash-card"}>
        <header><strong>{account.username ? `@${account.username}` : account.display_name}</strong>
          <span className="rot-dash-chip">{order >= 0 ? `ลำดับที่ ${order + 1} ในโพสต์ออโต้` : "ไม่ได้อยู่ในโพสต์ออโต้"}</span></header>
        <dl>{counts.map(([label, n]) => <div key={label} className={label === "ไม่สำเร็จ" && n ? "bad" : undefined}><dt>{label}</dt><dd>{n}</dd></div>)}</dl>
        <p className="rot-dash-now">{now ? <>ตอนนี้: <b>{STATE[now.status] ?? now.status}</b> · {now.title.slice(0, 40)}</> : "ตอนนี้: ว่าง"}</p>
        <p className="rot-dash-last">{last ? `โพสต์ล่าสุด ${time(last.published_at!)} น. · ${last.title.slice(0, 30)}` : "วันนี้ยังไม่มีโพสต์"}</p>
      </article>;
    })}</div>
  </section>;
}
