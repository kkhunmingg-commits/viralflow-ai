import Link from "next/link";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ClipStudioTabs } from "@/components/clip-studio-tabs";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { affiliateRanking, MAX_PER_RUN, needsClip, type RankedProduct } from "@/features/affiliate/auto";
import { listProductClips, tickProductClips, type ProductClipView } from "@/features/product-links/service";
import { lengthsFor, scenesFor, SHOT_SECONDS } from "@/features/product-links/script";
import { socialReadiness } from "@/features/social-publish/config";
import { fmtCount } from "@/features/tiktok-shop/items";
import { ClipEngineChoice } from "../../post/clip-engine";
import { bangkokTime, DoneCard, ReviewCard, WorkingCard } from "../clip-cards";
import { StartButton } from "./start-button";
import { startAffiliateAction } from "./actions";
import "../../post/post.css";
import "../../post/flow-studio.css";
import "../product-clips.css";

export const metadata = { title: "Affiliate ออโต้ · Viral Flow AI" };
export const dynamic = "force-dynamic";

/** The owner's showcase in LIVE Manager: every product there pays the owner a commission (read by the extension). */
const SHOWCASE_URL = "https://shop.tiktok.com/streamer/showcase/product/list?region=th";
const CLIP_STATUS: Record<string, string> = { PRODUCING: "กำลังทำคลิป", ASSEMBLING: "กำลังตัดต่อ", REVIEW: "คลิปรอตรวจ", APPROVED: "คลิปพร้อมโพสต์", PUBLISHING: "กำลังโพสต์",
  PUBLISHED: "โพสต์แล้ว", REJECTED: "คลิปไม่ผ่าน (ทำใหม่ได้)", FAILED: "ทำคลิปไม่สำเร็จ (ทำใหม่ได้)" };

export default async function AffiliatePage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect("/login?next=/product-clips/affiliate");
  const owner = data.user.id, { msg } = await searchParams;
  const admin = createAdminClient();
  after(() => tickProductClips(admin, owner).catch(() => {}));
  const [ranking, clips, engineState, accountsResult, lastPullResult] = await Promise.all([
    affiliateRanking(admin, owner).catch(() => [] as RankedProduct[]),
    listProductClips(client, owner).catch(() => [] as ProductClipView[]),
    clipEngine(admin, owner).catch(() => ({ engine: "GOOGLE" as const })),
    client.from("tiktok_accounts").select("id,display_name,username,is_mock").eq("owner_id", owner).is("hidden_at", null).order("created_at", { ascending: true }),
    client.from("tiktok_shop_products").select("showcase_seen_at").eq("owner_id", owner).eq("in_showcase", true).order("showcase_seen_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
  ]);
  const accounts = ((accountsResult.data ?? []) as Array<{ id: string; display_name: string; username: string | null; is_mock: boolean | null }>)
    .filter(a => process.env.NODE_ENV !== "production" || !a.is_mock);
  const lastPull = (lastPullResult.data as { showcase_seen_at: string | null } | null)?.showcase_seen_at ?? null;
  const shotSeconds = engineState.engine === "META" ? SHOT_SECONDS.META : SHOT_SECONDS.GOOGLE;
  const lengths = lengthsFor(shotSeconds);
  const waiting = ranking.filter(needsClip).length;
  const working = clips.filter(j => ["PRODUCING", "ASSEMBLING", "PUBLISHING"].includes(j.status));
  const review = clips.filter(j => j.status === "REVIEW");
  const ready = clips.filter(j => j.status === "APPROVED");
  const posted = clips.filter(j => ["PUBLISHED", "FAILED", "REJECTED"].includes(j.status)).slice(0, 12);
  const readiness = socialReadiness(owner);

  return <div className="manual-page">
    <ClipStudioTabs />
    <header className="manual-hero"><div><p className="manual-eyebrow">Viral Flow AI · TikTok Shop · Shopee · Reels · Shorts</p><h1>Affiliate ออโต้</h1>
      <p>กด “เริ่ม” ปุ่มเดียว ระบบอ่านสินค้าในโชว์เคสที่ได้ค่าคอม จัดอันดับตัวที่น่าขายได้ค่าคอมมากที่สุด แล้วทำคลิปไล่จากอันดับ 1 ลงไป แต่ละซีนพูดคนละหัวข้อ เสร็จแล้วคลิปมาพักในคลัง รอคุณเลือกโพสต์</p></div></header>
    <ol className="manual-steps" aria-label="ขั้นตอน"><li><span>1</span>หาสินค้าขายดี + ค่าคอม</li><li><span>2</span>ทำคลิปไล่อันดับ</li><li><span>3</span>พักในคลังคลิป</li><li><span>4</span>เลือกคลิปโพสต์</li></ol>
    {msg && <p className="library-message" role="status">{msg.slice(0, 500)}</p>}

    <section className="manual-panel aff-start-panel" aria-labelledby="aff-start">
      <div className="manual-section-head"><div><p className="manual-eyebrow">ขั้นที่ 1–2 · กดครั้งเดียว</p><h2 id="aff-start">เริ่มหาสินค้าและทำคลิป</h2></div>
        {lastPull && <span className="manual-private">อ่านโชว์เคสล่าสุด {bangkokTime(lastPull)}</span>}</div>
      {/* The extension's TikTok script reads the showcase when this hidden button is pressed (same as the TikTok tab). */}
      <div id="vf-tt" data-urls="[]" hidden />
      <button id="vf-tt-showcase" type="button" data-url={SHOWCASE_URL} disabled hidden>showcase</button>
      <p id="vf-tt-status" className="library-message" role="status" hidden />
      {accounts.length ? <form id="aff-form" action={startAffiliateAction} className="library-start">
        <label className="manual-filter">บัญชี TikTok<select name="tiktokAccountId" defaultValue={accounts[0].id}>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.username ? `@${a.username}` : a.display_name}</option>)}</select></label>
        <label className="manual-filter">ความยาวคลิป<select name="lengthSeconds" defaultValue={String(lengths[lengths.length - 1])}>
          {lengths.map(l => <option key={l} value={l}>{l} วิ ({scenesFor(l, shotSeconds)} ซีน)</option>)}</select></label>
        <label className="manual-filter">ทำครั้งละ<select name="count" defaultValue="3">
          {Array.from({ length: MAX_PER_RUN }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} คลิป</option>)}</select></label>
        <StartButton formId="aff-form" lastPull={lastPull} />
      </form> : <p className="manual-warning">ต้องมีบัญชี TikTok ในระบบก่อน <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
      <p className="manual-muted">{shotSeconds === 10 ? "Meta AI: ซีนละ 10 วิ ต่อได้สูงสุด 6 ซีน (1 นาที)" : "Google Flow: ซีนละ 8 วิ ต่อได้สูงสุด 5 ซีน (40 วิ)"} · ซีนแรกดึงคนดู ซีนกลางพูดจุดเด่นคนละข้อ ซีนสุดท้ายชวนกดตะกร้า
        · กดเริ่มใน Chrome ที่มีส่วนขยาย ViralFlow และล็อกอิน TikTok ไว้ ระบบจะอ่านโชว์เคสใหม่ให้ก่อนถ้าข้อมูลเก่ากว่า 6 ชั่วโมง</p>
      <ClipEngineChoice owner={owner} back="/product-clips/affiliate" />
    </section>

    <section className="manual-panel" aria-labelledby="aff-rank">
      <div className="manual-section-head"><div><p className="manual-eyebrow">ขั้นที่ 1 · ได้ค่าคอมทุกตัว · เรียงจากน่าขายที่สุด</p>
        <h2 id="aff-rank">อันดับสินค้า ({ranking.length}) · ยังไม่มีคลิป {waiting} ตัว</h2></div></div>
      {ranking.length ? <ol className="pl-cards aff-rank">{ranking.map(r => <li key={r.product.id} className="pl-row">
        <div className="tt-product">
          <strong className="aff-rank-no">#{r.rank}</strong>
          {r.product.image_url && <img src={r.product.image_url} alt="" width={56} height={56} loading="lazy" referrerPolicy="no-referrer" />}
          <div><strong>{r.product.title}</strong>
            <p className="library-meta">{r.reason}{r.product.sold_count ? ` · ขายแล้ว ${fmtCount(r.product.sold_count)}` : ""}
              {" · "}{r.clipStatus ? CLIP_STATUS[r.clipStatus] ?? r.clipStatus : "ยังไม่มีคลิป"}
              {" · "}<a href={r.product.product_url} target="_blank" rel="noreferrer noopener">ดูสินค้า ↗</a></p></div>
        </div>
      </li>)}</ol> : <p className="manual-muted">ยังไม่มีสินค้าที่ได้ค่าคอม กด “เริ่ม” ด้านบน (ใน Chrome ที่มีส่วนขยาย ViralFlow) ระบบจะอ่านโชว์เคสของคุณให้</p>}
    </section>

    {working.length > 0 && <section className="manual-panel" aria-labelledby="aff-working">
      <div className="manual-section-head"><div><p className="manual-eyebrow">ขั้นที่ 2</p><h2 id="aff-working">กำลังทำคลิป ({working.length})</h2></div></div>
      <div className="pl-cards">{working.map(job => <WorkingCard key={job.id} job={job} />)}</div>
    </section>}

    <section className="manual-panel" aria-labelledby="aff-library">
      <div className="manual-section-head"><div><p className="manual-eyebrow">ขั้นที่ 3 · คลังคลิป · ไม่มีอะไรโพสต์จนกว่าจะกดผ่าน</p><h2 id="aff-library">คลิปรอตรวจ ({review.length})</h2></div></div>
      {review.length ? <div className="pl-cards">{review.map(job => <ReviewCard key={job.id} job={job} ready={readiness.ready} />)}</div>
        : <p className="manual-muted">คลิปที่ตัดต่อเสร็จจะมารอตรงนี้</p>}
    </section>

    <section className="manual-panel" aria-labelledby="aff-post">
      <div className="manual-section-head"><div><p className="manual-eyebrow">ขั้นที่ 4 · TikTok ปักตะกร้า → Shopee Video → Reels → YouTube Shorts</p><h2 id="aff-post">พร้อมโพสต์ ({ready.length})</h2></div></div>
      {ready.length ? <div className="pl-cards">{ready.map(job => <DoneCard key={job.id} job={job} />)}</div>
        : <p className="manual-muted">คลิปที่กดผ่านแล้วจะมาอยู่ตรงนี้ เปิดหน้านี้ในมือถือ กดแชร์ไปแอป TikTok แล้วปักตะกร้าสินค้าตัวเดียวกัน</p>}
    </section>

    {posted.length > 0 && <section className="manual-panel" aria-labelledby="aff-done">
      <div className="manual-section-head"><div><p className="manual-eyebrow">ประวัติ</p><h2 id="aff-done">โพสต์แล้ว / ไม่ผ่าน</h2></div></div>
      <div className="pl-cards">{posted.map(job => <DoneCard key={job.id} job={job} />)}</div>
    </section>}
  </div>;
}
