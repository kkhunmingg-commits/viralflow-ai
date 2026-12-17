import Link from "next/link";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { StudioBar, StudioHeader, StudioPage, StudioSteps } from "@/components/studio";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { DEFAULT_CLIP_ENGINE, type ClipEngine } from "@/features/flow-farm/meta-ai-contracts";
import { affiliateBoard, MAX_PER_RUN, needsClip, REST_DAYS, type RankedProduct, type RestingProduct } from "@/features/affiliate/auto";
import { CLOUD_LIMIT_BYTES, CLOUD_LOCAL_BYTES, CLOUD_STOP_BYTES, storageUsedBytes } from "@/features/affiliate/library";
import { listProductClips, tickProductClips, type ProductClipView } from "@/features/product-links/service";
import { lengthsFor, scenesFor, SHOT_SECONDS } from "@/features/product-links/script";
import { socialReadiness } from "@/features/social-publish/config";
import { discountPct } from "@/features/tiktok-shop/best-picks";
import { fmtCount } from "@/features/tiktok-shop/items";
import { bangkokTime, STATUS_TH } from "../clip-cards";
import { ShopeeMatchBox } from "./shopee-match-box";
import { shopeeQuery } from "@/features/product-links/shopee-match";
import { AffiliateClipCard, BatchSchedule, type PhoneTargetOption } from "./clip-card";
import { deleteProductClipAction } from "../actions";
import { StartButton } from "./start-button";
import { AccountPresenterFields } from "./account-presenter";
import { accountPresenters } from "@/features/product-links/presenter-choice";
import { RefreshButton } from "./refresh-button";
import { LinkTools } from "./link-tools";
import { setWorkDeviceAction, startAffiliateAction } from "./actions";
import { listPhones, phoneHelp, phoneTargets, readPhoneStatus } from "@/features/phone-usb/service";
import { phonePlatformLabels } from "@/features/phone-usb/contracts";
import { ManualPick, type PickFilter } from "./manual-pick";
import { TIKTOK_PULL_URLS } from "@/features/tiktok-shop/categories";
import { PhonePostPanel } from "./phone-post-panel";
import "../../post/post.css";
import "../../post/flow-studio.css";
import "../product-clips.css";
import "./affiliate.css";

export const metadata = { title: "Affiliate ออโต้ · Viral Flow AI" };
export const dynamic = "force-dynamic";

/** The owner's showcase in LIVE Manager: every product there pays the owner a commission (read by the extension). */
const SHOWCASE_URL = "https://shop.tiktok.com/streamer/showcase/product/list?region=th";
const BACK = "/product-clips/affiliate" as const;
const CLIP_CHIP: Record<string, { text: string; tone: string }> = {
  PRODUCING: { text: "กำลังทำคลิป", tone: "work" }, ASSEMBLING: { text: "กำลังตัดต่อ", tone: "work" }, REVIEW: { text: "รอตรวจ", tone: "review" },
  APPROVED: { text: "พร้อมโพสต์", tone: "ready" }, PUBLISHING: { text: "กำลังโพสต์", tone: "work" }, PUBLISHED: { text: "โพสต์แล้ว", tone: "done" },
  REJECTED: { text: "ไม่ผ่าน · ทำใหม่ได้", tone: "muted" }, FAILED: { text: "ไม่สำเร็จ · ทำใหม่ได้", tone: "muted" },
};
const baht = (n: number | null | undefined) => n == null ? "–" : `฿${n.toLocaleString("th-TH", { maximumFractionDigits: 0 })}`;
const mb = (bytes: number) => Math.round(bytes / 1_000_000).toLocaleString("th-TH");

export default async function AffiliatePage({ searchParams }: { searchParams: Promise<{ msg?: string } & PickFilter> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${BACK}`);
  const owner = data.user.id, { msg, ...filter } = await searchParams;
  const admin = createAdminClient();
  after(() => tickProductClips(admin, owner).catch(() => {}));
  const [board, clips, engineState, accountsResult, lastPullResult, storage, presenters] = await Promise.all([
    affiliateBoard(admin, owner).catch(() => ({ ranking: [] as RankedProduct[], resting: [] as RestingProduct[] })),
    listProductClips(client, owner).catch(() => [] as ProductClipView[]),
    clipEngine(admin, owner).catch(() => ({ engine: DEFAULT_CLIP_ENGINE as ClipEngine, metaLogin: null, device: "PC" as const, phoneLive: false })),
    client.from("tiktok_accounts").select("id,display_name,username,is_mock").eq("owner_id", owner).is("hidden_at", null).order("created_at", { ascending: true }),
    client.from("tiktok_shop_products").select("showcase_seen_at").eq("owner_id", owner).eq("in_showcase", true).order("showcase_seen_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
    storageUsedBytes(admin).catch(() => null),
    accountPresenters(admin, owner).catch(() => ({} as Record<string, number>)),
  ]);
  // 14 Dec (Lucky): the owner works either on the computer or on an Android phone plugged in over USB (picked at the top).
  const viaPhone = engineState.device === "PHONE";
  // 16 Dec (Lucky): the phone card always says whether a phone is connected, in either mode (one small query per visit).
  const plugged = (await listPhones(client, owner).catch(() => [])).filter(phone => phone.connected);
  const phoneNames = plugged.map(phone => phone.label || [phone.brand, phone.model].filter(Boolean).join(" ") || "มือถือ Android").join(" · ");
  const phoneMissing = viaPhone && plugged.length === 0;
  const phoneOptions: PhoneTargetOption[] | undefined = viaPhone
    ? phoneTargets(plugged).map(t => ({ value: t.value, label: `${phonePlatformLabels[t.platform]} · ${t.account}` })) : undefined;
  // 15 Dec (Lucky: "customers can't open cmd"): the computer says what is wrong, in plain Thai.
  const phoneProblem = phoneMissing ? phoneHelp(await readPhoneStatus(admin, owner)) : null;
  const { ranking, resting } = board;
  const accounts = ((accountsResult.data ?? []) as Array<{ id: string; display_name: string; username: string | null; is_mock: boolean | null }>)
    .filter(a => process.env.NODE_ENV !== "production" || !a.is_mock);
  const lastPull = (lastPullResult.data as { showcase_seen_at: string | null } | null)?.showcase_seen_at ?? null;
  const engine = engineState.engine;
  const shotSeconds = engine === "META" ? SHOT_SECONDS.META : SHOT_SECONDS.GOOGLE;
  const lengths = lengthsFor(shotSeconds);
  const waiting = ranking.filter(needsClip).length;
  const working = clips.filter(j => ["PRODUCING", "ASSEMBLING", "PUBLISHING"].includes(j.status));
  const review = clips.filter(j => j.status === "REVIEW");
  const ready = clips.filter(j => j.status === "APPROVED");
  const history = clips.filter(j => ["PUBLISHED", "FAILED", "REJECTED"].includes(j.status)).slice(0, 12);
  // TikTok's price of each ready clip's product: the Shopee match is checked against it.
  const readyIds = ready.map(j => j.external_id).filter((id): id is string => !!id);
  const priceRows = readyIds.length ? ((await client.from("tiktok_shop_products").select("product_id,price").eq("owner_id", owner).in("product_id", readyIds)).data ?? []) as Array<{ product_id: string; price: number | null }> : [];
  const priceOf = new Map(priceRows.map(r => [r.product_id, r.price === null ? null : Number(r.price)]));
  const savedOnPc = clips.filter(j => j.final?.localPath).length;
  const readiness = socialReadiness(owner);
  const full = storage !== null && storage > CLOUD_STOP_BYTES;
  const top = ranking.slice(0, 12), rest = ranking.slice(12);

  // 16 Dec (Lucky: "the Shopee commission link comes from matching the TikTok product"): every made TikTok clip with no
  // Shopee match yet looks itself up in the background (extension tab, one at a time), not only clips still in review,
  // so the phone's Facebook / Instagram / YouTube posts carry the link.
  const unmatchedRows = ((await admin.from("product_link_clips").select("id,title,external_id").eq("owner_id", owner).eq("platform", "TIKTOK")
    .in("status", ["REVIEW", "APPROVED", "PUBLISHED"]).is("script->shopee", null).order("created_at", { ascending: false }).limit(15)).data ?? []) as Array<{ id: string; title: string; external_id: string | null }>;
  const unmatchedIds = unmatchedRows.map(r => r.external_id).filter((id): id is string => !!id);
  const unmatchedPrice = new Map((unmatchedIds.length ? ((await client.from("tiktok_shop_products").select("product_id,price").eq("owner_id", owner).in("product_id", unmatchedIds)).data ?? []) as Array<{ product_id: string; price: number | null }> : [])
    .map(r => [r.product_id, r.price === null ? null : Number(r.price)]));
  const scheduled = ready.filter(j => j.script.schedule).sort((a, b) => (a.script.schedule?.at ?? "").localeCompare(b.script.schedule?.at ?? ""));
  const toPost = ready.filter(j => !j.script.schedule);

  // 16 Dec (Lucky): the page follows the work, top to bottom: make clips → check → post or schedule → scheduled → posted.
  const steps = [
    { href: "#aff-make", title: "สร้างคลิป", value: working.length, unit: "กำลังทำ", hint: `${waiting} สินค้ายังไม่มีคลิป` },
    { href: "#aff-library", title: "ตรวจคลิป", value: review.length, unit: "รอตรวจ", hint: "กดผ่านทีละคลิป" },
    { href: "#aff-post", title: "โพสต์ / ตั้งเวลา", value: toPost.length, unit: "ผ่านแล้ว", hint: "โพสต์เลย หรือตั้งเวลา" },
    { href: "#aff-scheduled", title: "รอโพสต์ตามเวลา", value: scheduled.length, unit: "ตั้งเวลาไว้", hint: scheduled[0]?.script.schedule ? `คลิปถัดไป ${bangkokTime(scheduled[0].script.schedule.at)}` : "ยังไม่มี" },
    { href: "#aff-history", title: "โพสต์แล้ว", value: history.filter(j => j.status === "PUBLISHED").length, unit: "คลิป", hint: "ล่าสุด 12 คลิป" },
  ];

  return <StudioPage className="aff">
    <StudioHeader kicker="Viral Flow AI · Affiliate" title="Affiliate ออโต้" aside={<>
      <p className="studio-aside-title">พื้นที่เก็บคลิป</p>
      <p><strong>💾 คอม D:</strong> คลังหลัก ไม่จำกัด · {savedOnPc} คลิป</p>
      {storage !== null && <>
        <div className={full ? "aff-meter full" : "aff-meter"} role="meter" aria-valuemin={0} aria-valuemax={CLOUD_LIMIT_BYTES} aria-valuenow={storage}
          aria-label="พื้นที่คลาวด์ฟรีที่ใช้"><span style={{ width: `${Math.min(100, (storage / CLOUD_LIMIT_BYTES) * 100)}%` }} /></div>
        <p className="aff-muted">☁ คลาวด์ฟรี {mb(storage)} / {mb(CLOUD_LIMIT_BYTES)} MB · {full ? "เต็มเกือบหมด หยุดทำคลิปใหม่ไว้ก่อน" : storage >= CLOUD_LOCAL_BYTES ? "เกิน 90% · คลิปใหม่เก็บในคอมแทน" : "ลบเองเมื่อโพสต์แล้ว · เกิน 90% ย้ายไปเก็บในคอม"}</p>
      </>}
    </>}>กด ▶ สร้างคลิปพักไว้กี่คลิปก็ได้ → ตรวจแล้วกดผ่านทีละคลิป → โพสต์เลย หรือตั้งเวลา (คลิปเดียว หรือหลายคลิปเว้นระยะ) ระบบโพสต์ให้เองเมื่อถึงเวลา</StudioHeader>
    <StudioBar owner={owner} back={BACK} />
    {unmatchedRows.length > 0 && <div hidden aria-hidden="true">{unmatchedRows.map(r => <ShopeeMatchBox key={r.id} jobId={r.id} query={shopeeQuery(r.title)} title={r.title} price={r.external_id ? unmatchedPrice.get(r.external_id) ?? null : null} match={null} />)}</div>}
    <StudioSteps steps={steps.map(s => ({ href: s.href, title: s.title, value: s.value, unit: s.unit, hint: s.hint, on: s.value > 0 }))} />

    {msg && <p className="aff-toast" role="status">{msg.slice(0, 500)}</p>}

    <section className="aff-device" aria-labelledby="aff-device-title">
      <h2 id="aff-device-title" className="aff-label">ทำงานและโพสต์ด้วย</h2>
      <div className="aff-device-options">
        <form action={setWorkDeviceAction}><input type="hidden" name="device" value="PC" />
          <button type="submit" className={viaPhone ? "aff-device-option" : "aff-device-option on"} aria-pressed={!viaPhone}>
            <b>💻 คอม</b><span>ทำคลิปด้วย Chrome · โพสต์ TikTok + ปักตะกร้า, Facebook, Instagram, YouTube ผ่าน Chrome (เปิดคอมและ Chrome ไว้)</span></button></form>
        <form action={setWorkDeviceAction}><input type="hidden" name="device" value="PHONE" />
          <button type="submit" className={viaPhone ? "aff-device-option on" : "aff-device-option"} aria-pressed={viaPhone}>
            <b>📱 มือถือ</b><span>ทำคลิปและโพสต์ด้วยมือถือ Android ที่เสียบสาย USB กับคอม · TikTok · Facebook · YouTube</span>
            <em className={plugged.length ? "aff-phone-state ok" : "aff-phone-state"}>{plugged.length ? `● เชื่อมต่อแล้ว · ${phoneNames}` : "○ ยังไม่เชื่อมต่อมือถือ"}</em></button></form>
      </div>
      {viaPhone && (phoneMissing
        ? <p className="aff-warn">ยังไม่เห็นมือถือ · {phoneProblem} <Link href="/phones" prefetch={false}>ตั้งค่ามือถือ →</Link></p>
        : <p className="aff-muted">เสียบอยู่: {phoneNames} · <Link href="/phones" prefetch={false}>ตั้งค่ามือถือและบัญชี →</Link></p>)}
    </section>

    <section className="aff-start-card" id="aff-make" aria-labelledby="aff-start">
      <div className="aff-start-main">
        <p className="aff-kicker">ขั้นที่ 1</p>
        <h2 id="aff-start">สร้างคลิปพักไว้</h2>
        <p className="aff-muted">ระบบเลือกสินค้าที่น่าขายและได้ค่าคอมให้เอง ทำคลิปไล่จากอันดับดีที่สุด คลิปที่เสร็จจะไปรอตรวจในขั้นที่ 2 ยังไม่มีอะไรโพสต์</p>
        {/* The extension's TikTok script reads the showcase when this hidden button is pressed (same as the TikTok tab). */}
        <div id="vf-tt" data-urls={JSON.stringify(TIKTOK_PULL_URLS)} hidden />
        <button id="vf-tt-showcase" type="button" data-url={SHOWCASE_URL} disabled hidden>showcase</button>
        <p id="vf-tt-status" className="aff-toast" role="status" hidden />

        {accounts.length ? <form id="aff-form" action={startAffiliateAction} className="aff-settings">
          <AccountPresenterFields accounts={accounts.map(a => ({ id: a.id, label: a.username ? `@${a.username}` : a.display_name }))} saved={presenters} />
          <label className="aff-select"><span className="aff-label">ความยาวคลิป</span><select name="lengthSeconds" defaultValue={String(lengths[0])}>
            {lengths.map(l => <option key={l} value={l}>{l} วิ · {scenesFor(l, shotSeconds)} ซีน</option>)}</select></label>
          <label className="aff-select"><span className="aff-label">จำนวนคลิป</span><select name="count" defaultValue="1">
            {Array.from({ length: MAX_PER_RUN }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} คลิป</option>)}</select></label>
        </form> : <p className="aff-warn">ต้องมีบัญชี TikTok ในระบบก่อน <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
        <p className="aff-scenes">ซีนแรก <b>ดึงคนดู</b> → ซีนกลาง <b>จุดเด่นคนละข้อ</b> → ซีนสุดท้าย <b>ชวนกดตะกร้า</b></p>
      </div>
      <div className="aff-start-cta">
        {accounts.length > 0 && !full && !phoneMissing ? <StartButton formId="aff-form" lastPull={lastPull} />
          : <button type="button" className="aff-go" disabled>▶<span>เริ่ม</span></button>}
        <p className="aff-muted">{phoneMissing ? "เสียบมือถือ USB ก่อน" : full ? "พื้นที่คลาวด์ฟรีใกล้เต็ม" : waiting ? `ทำต่อจากอันดับที่ยังไม่มีคลิป (${waiting} ตัว)` : "กดเพื่ออ่านสินค้าล่าสุด"}</p>
      </div>
    </section>

    {working.length > 0 && <section className="aff-section" id="aff-working" aria-labelledby="aff-working-title">
      <header className="aff-section-head"><div><p className="aff-kicker">ขั้นที่ 1 · กำลังสร้าง</p><h2 id="aff-working-title">กำลังทำคลิป ({working.length})</h2></div></header>
      <div className="aff-progress-list">{working.map(job => <Progress key={job.id} job={job} />)}</div>
    </section>}

    <details className="aff-section aff-history" id="aff-rank">
      <summary><span className="aff-kicker">ขั้นที่ 1 · ตัวเลือกเพิ่ม</span> สินค้าที่ระบบจะทำ ({ranking.length}) · เลือกสินค้าเอง · ใส่ลิงก์เอง</summary>
      <p className="aff-muted">ของดีก่อน: รีวิว ส่วนลดจริง ยอดขาย สต็อก แล้วค่าคอมยิ่งเยอะยิ่งดี · อัปเดตสินค้าก่อนทำคลิปใหม่ทุกครั้ง · ร้านละ 1 ตัว · ตัวที่คลิปผ่านแล้วพัก {REST_DAYS} วัน</p>
      <RefreshButton lastPull={lastPull ? bangkokTime(lastPull) : null} lastPullAt={lastPull} />
      {ranking.length ? <>
        <ol className="aff-grid">{top.map(r => <ProductCard key={r.product.id} r={r} />)}</ol>
        {rest.length > 0 && <details className="aff-more"><summary>ดูอันดับ {top.length + 1}–{ranking.length}</summary>
          <ol className="aff-grid">{rest.map(r => <ProductCard key={r.product.id} r={r} />)}</ol></details>}
      </> : <Empty icon="🔎" text="ยังไม่มีสินค้าที่ได้ค่าคอม กด “เริ่ม” ใน Chrome ที่มีส่วนขยาย ViralFlow ระบบจะอ่านโชว์เคสของคุณให้" />}
      {resting.length > 0 && <details className="aff-more"><summary>พักอยู่ {resting.length} ตัว (คลิปผ่านแล้ว กลับมาในลิสต์เมื่อครบ {REST_DAYS} วัน)</summary>
        <ul className="aff-resting">{resting.map(r => <li key={r.id}><span>{r.title}</span><small>กลับมา {bangkokTime(r.backAt)}</small></li>)}</ul></details>}
      <LinkTools owner={owner} accounts={accounts.map(a => ({ id: a.id, name: a.display_name }))} initialAccount={accounts[0]?.id ?? ""} working={working} />
      <ManualPick client={client} owner={owner} filter={filter} accounts={accounts} lengths={lengths} />
    </details>

    <section className="aff-section" id="aff-library" aria-labelledby="aff-library-title">
      <header className="aff-section-head"><div><p className="aff-kicker">ขั้นที่ 2 · ไม่มีอะไรโพสต์จนกว่าจะกดผ่าน</p><h2 id="aff-library-title">ตรวจคลิป ({review.length})</h2></div>
        <p className="aff-muted">ดูคลิปแล้วกด “✓ ผ่าน” หรือสั่งทำใหม่ · ทุกคลิปเก็บสำรองไว้ใน <code>D:\ViralFlowAI\clip-library</code></p></header>
      {review.length ? <div className="aff-clip-list">{review.map(job => <AffiliateClipCard key={job.id} job={job} ready={readiness.ready} />)}</div>
        : <Empty icon="🗂️" text="คลิปที่สร้างเสร็จจะมารอตรวจตรงนี้" />}
    </section>

    <section className="aff-section" id="aff-post" aria-labelledby="aff-post-title">
      <header className="aff-section-head"><div><p className="aff-kicker">ขั้นที่ 3</p><h2 id="aff-post-title">โพสต์เลย หรือตั้งเวลา ({toPost.length})</h2></div>
        <p className="aff-muted">แต่ละคลิปเลือก “โพสต์เลย” หรือ “ตั้งเวลา อีกกี่ชั่วโมง” · หลายคลิปพร้อมกันใช้ “ตั้งเวลารวม” เว้นระยะคลิปละกี่ชั่วโมงก็ได้</p></header>
      {viaPhone && <PhonePostPanel client={client} owner={owner} ready={toPost} />}
      <BatchSchedule jobs={toPost} phone={phoneOptions} />
      {toPost.length ? <div className="aff-clip-list">{toPost.map(job => <AffiliateClipCard key={job.id} job={job} ready={readiness.ready} phone={phoneOptions} phoneLive={engineState.phoneLive} price={job.external_id ? priceOf.get(job.external_id) ?? null : null} />)}</div>
        : <Empty icon="🚀" text="คลิปที่กดผ่านแล้วจะมาอยู่ตรงนี้ ให้เลือกโพสต์เลยหรือตั้งเวลา" />}
    </section>

    <section className="aff-section" id="aff-scheduled" aria-labelledby="aff-scheduled-title">
      <header className="aff-section-head"><div><p className="aff-kicker">ขั้นที่ 4 · ระบบโพสต์เองเมื่อถึงเวลา</p><h2 id="aff-scheduled-title">รอโพสต์ตามเวลา ({scheduled.length})</h2></div>
        <p className="aff-muted">{viaPhone ? "เสียบมือถือและเปิดคอมไว้ตอนถึงเวลา" : "เปิดคอมและ Chrome ไว้ตอนถึงเวลา"} · ถ้าคอมปิดอยู่ จะโพสต์ทันทีที่เปิดกลับมา</p></header>
      {scheduled.length ? <div className="aff-clip-list">{scheduled.map(job => <AffiliateClipCard key={job.id} job={job} ready={readiness.ready} phone={phoneOptions} phoneLive={engineState.phoneLive} price={job.external_id ? priceOf.get(job.external_id) ?? null : null} />)}</div>
        : <Empty icon="⏰" text="ยังไม่มีคลิปที่ตั้งเวลาไว้" />}
    </section>

    {history.length > 0 && <details className="aff-section aff-history" id="aff-history">
      <summary><span className="aff-kicker">ขั้นที่ 5</span> โพสต์แล้ว / ไม่ผ่าน ({history.length})</summary>
      <div className="aff-clip-list">{history.map(job => <AffiliateClipCard key={job.id} job={job} ready={readiness.ready} />)}</div>
    </details>}
  </StudioPage>;
}

function ProductCard({ r }: { r: RankedProduct }) {
  const p = r.product, chip = r.clipStatus ? CLIP_CHIP[r.clipStatus] : null, off = discountPct(p);
  const rate = p.price && p.commission ? Math.round((p.commission / p.price) * 100) : null;
  return <li className={r.rank <= 3 ? "aff-product top" : "aff-product"}>
    <div className="aff-product-media">
      {p.image_url ? <img src={p.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span aria-hidden="true">🛍️</span>}
      <span className="aff-rank-badge">#{r.rank}</span>
      {off > 0 && <span className="aff-off">-{off}%</span>}
    </div>
    <div className="aff-product-body">
      <p className="aff-product-title" title={p.title}>{p.title}</p>
      <p className="aff-commission">ค่าคอม <b>{baht(p.commission)}</b>{rate ? <small> ({rate}%)</small> : null}</p>
      <p className="aff-meta">{baht(p.price)}{p.sold_count ? ` · ขายแล้ว ${fmtCount(p.sold_count)}` : ""}{p.rating ? ` · ★ ${p.rating.toFixed(1)}` : ""}</p>
      <div className="aff-product-foot">
        <span className={`aff-chip ${chip?.tone ?? "new"}`}>{chip?.text ?? "ยังไม่มีคลิป"}</span>
        <a href={p.product_url} target="_blank" rel="noreferrer noopener" className="aff-link">ดูสินค้า ↗</a>
      </div>
    </div>
  </li>;
}

function Progress({ job }: { job: ProductClipView }) {
  const total = job.script.shots?.length ?? 0;
  const done = job.shots.filter(s => s?.status === "READY").length;
  const pct = job.status === "ASSEMBLING" ? 95 : job.status === "PUBLISHING" ? 100 : total ? Math.round((done / total) * 90) : 5;
  return <article className="aff-progress">
    <div className="aff-progress-head"><strong>{job.script.shortName ?? job.title}</strong>
      <span className="aff-chip work">{job.script.lookup ? "กำลังดึงข้อมูลสินค้า" : STATUS_TH[job.status]}</span></div>
    <div className="aff-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
    <p className="aff-meta">{job.length_seconds} วิ{total ? ` · ซีนเสร็จ ${done}/${total}` : ""}
      {total > 0 && job.status === "PRODUCING" && <> · {job.script.shots.map((s, i) => <span key={i} className={job.shots[i]?.status === "READY" ? "aff-scene ok" : "aff-scene"}>{s.roleTh}</span>)}</>}</p>
    {job.error && <p className="aff-warn">{job.error}</p>}
    {job.status === "PRODUCING" && <form action={deleteProductClipAction}><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
      <button className="aff-link danger" type="submit">ยกเลิก</button></form>}
  </article>;
}

function Empty({ icon, text }: { icon: string; text: string }) {
  return <div className="aff-empty"><span aria-hidden="true">{icon}</span><p>{text}</p></div>;
}
