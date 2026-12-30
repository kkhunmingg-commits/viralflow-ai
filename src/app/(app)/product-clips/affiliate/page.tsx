import Link from "next/link";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ReactNode } from "react";
import { StudioBar, StudioHeader, StudioPage } from "@/components/studio";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { DEFAULT_CLIP_ENGINE, type ClipEngine } from "@/features/flow-farm/meta-ai-contracts";
import { affiliateBoard, MAX_PER_RUN, needsClip, REST_DAYS, type RankedProduct, type RestingProduct } from "@/features/affiliate/auto";
import { CLOUD_LIMIT_BYTES, CLOUD_LOCAL_BYTES, CLOUD_STOP_BYTES, storageUsedBytes } from "@/features/affiliate/library";
import { listProductClips, MAX_SHOT_ATTEMPTS, SHOT_RETRY_WAIT_MS, tickProductClips, type ProductClipView } from "@/features/product-links/service";
import { shotNote } from "@/features/product-links/shot-note";
import { parkedShot, retryWait } from "@/features/product-links/retry";
import { clipEngineAction } from "../../post/clip-engine-actions";
import { flowErrorLabel } from "@/features/flow-farm/contracts";
import { metaPauseEnds, type MetaLogin } from "@/features/flow-farm/meta-ai-contracts";
import { isReelsClip, lengthsFor, scenesLabel, SHOT_SECONDS } from "@/features/product-links/script";
import { socialReadiness } from "@/features/social-publish/config";
import { discountPct } from "@/features/tiktok-shop/best-picks";
import { fmtCount } from "@/features/tiktok-shop/items";
import { bangkokTime, STATUS_TH } from "../clip-cards";
import { ShopeeMatchBox } from "./shopee-match-box";
import { shopeeQuery } from "@/features/product-links/shopee-match";
import { AffiliateClipCard, BatchSchedule, type PhoneTargetOption } from "./clip-card";
import { deleteProductClipAction, retryProductShotAction } from "../actions";
import { StartButton } from "./start-button";
import { AccountPresenterFields } from "./account-presenter";
import { accountCustomPresenters, accountPresenters } from "@/features/product-links/presenter-choice";
import { confirmedPresenters } from "@/features/custom-presenters/service";
import { NO_MADE, type MadePresenters } from "@/features/custom-presenters/plan";
import { RefreshButton } from "./refresh-button";
import { AutoPostSetup, LinkTools } from "./link-tools";
import { AffStepFlow, type AffStep } from "./step-tabs";
import { setWorkDeviceAction, startAffiliateAction } from "./actions";
import { RecheckButton } from "@/components/recheck-button";
import { listPhones, phoneHelp, phoneTargets, readPhoneStatus } from "@/features/phone-usb/service";
import { phonePlatformLabels } from "@/features/phone-usb/contracts";
import { ManualPick, type PickFilter } from "./manual-pick";
import { TIKTOK_PULL_URLS } from "@/features/tiktok-shop/categories";
import { PhonePostPanel } from "./phone-post-panel";
import { AppPlanPanel } from "./app-plan-panel";
import { appPhones, readAppPlans } from "@/features/phone-usb/app-plan";
import { RotationPanel } from "./rotation-panel";
import { rotationView, socialPlanView } from "@/features/affiliate/rotation";
import { SocialPlanPanel } from "./social-plan-panel";
import { planRunning } from "@/features/affiliate/rotation-plan";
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

export default async function AffiliatePage({ searchParams }: { searchParams: Promise<{ msg?: string; tone?: string } & PickFilter> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${BACK}`);
  const owner = data.user.id, { msg, tone, ...filter } = await searchParams;
  const admin = createAdminClient();
  after(() => tickProductClips(admin, owner).catch(() => {}));
  // 25 Dec (Vercel Hobby free CPU): the background tab the extension opens before each auto-post round (?autopull=1)
  // only reads the showcase and closes itself; it gets the reader's hooks alone, not the whole page (about 0.5 s of CPU
  // per round saved).
  if ((filter as { autopull?: string }).autopull === "1") return <StudioPage className="aff">
    <div id="vf-tt" data-urls={JSON.stringify(TIKTOK_PULL_URLS)} hidden />
    <button id="vf-tt-showcase" type="button" data-url={SHOWCASE_URL} disabled hidden>showcase</button>
    <p id="vf-tt-status" className="aff-toast" role="status" hidden />
    <RefreshButton lastPull={null} lastPullAt={null} />
  </StudioPage>;
  const [board, clips, engineState, accountsResult, lastPullResult, storage, presenters, rotation, made, socialPlan, appPhoneList, appPlans] = await Promise.all([
    affiliateBoard(admin, owner).catch(() => ({ ranking: [] as RankedProduct[], resting: [] as RestingProduct[] })),
    listProductClips(client, owner).catch(() => [] as ProductClipView[]),
    clipEngine(admin, owner).catch(() => ({ engine: DEFAULT_CLIP_ENGINE as ClipEngine, metaLogin: null, device: "PC" as const, phoneLive: false })),
    client.from("tiktok_accounts").select("id,display_name,username,is_mock").eq("owner_id", owner).is("hidden_at", null).order("created_at", { ascending: true }),
    client.from("tiktok_shop_products").select("showcase_seen_at").eq("owner_id", owner).eq("in_showcase", true).order("showcase_seen_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
    storageUsedBytes(admin).catch(() => null),
    accountPresenters(admin, owner).catch(() => ({} as Record<string, number | null>)),
    rotationView(admin, owner).catch(() => null),
    // 24 Dec (Lucky): presenters made and confirmed on the AI-girl page, offered beside the built-in ones.
    Promise.all([confirmedPresenters(admin, owner), accountCustomPresenters(admin, owner)])
      .then(([list, saved]): MadePresenters => ({ list: list.map(p => ({ id: p.id, name: p.name })), saved: Object.fromEntries(Object.entries(saved).map(([a, c]) => [a, c.id])) }))
      .catch(() => NO_MADE),
    socialPlanView(admin, owner).catch(() => null),
    appPhones(admin, owner).catch(() => []),
    readAppPlans(admin, owner).then(file => file.plans, () => ({})),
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
  // 30 Dec: the shop's own photo (already in the board, from TikTok's image host, not Supabase) on each clip's phone row.
  const thumbOf = new Map(ranking.map(r => [r.product.product_id, r.product.image_url ?? null]));
  const thumb = (job: ProductClipView) => job.external_id ? thumbOf.get(job.external_id) ?? null : null;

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

  // 19 Dec (Lucky: "the page is a mess, menus are hard to find"): one step at a time, in the order the work happens.
  // 1 setup (once) → 2 products → 3 make → 4 check → 5 post / schedule → 6 scheduled + posted.
  const published = history.filter(j => j.status === "PUBLISHED").length;
  const steps: AffStep[] = [
    { key: "setup", title: "ตั้งค่า", hint: phoneMissing ? "รอเชื่อมมือถือ" : viaPhone ? "ทำงานด้วยมือถือ" : "ทำงานด้วยคอม", alert: phoneMissing, count: phoneMissing ? 1 : 0 },
    { key: "products", title: "เลือกสินค้า", hint: `${ranking.length} สินค้า · ${waiting} ยังไม่มีคลิป` },
    { key: "make", title: "สร้างคลิป", hint: working.length ? `กำลังทำ ${working.length} คลิป` : "กด ▶ เริ่ม", count: working.length },
    { key: "check", title: "ตรวจคลิป", hint: review.length ? `รอตรวจ ${review.length} คลิป` : "ยังไม่มีคลิปรอตรวจ", count: review.length, alert: review.length > 0 },
    { key: "post", title: "โพสต์ / ตั้งเวลา", hint: toPost.length ? `ผ่านแล้ว ${toPost.length} คลิป` : "ยังไม่มีคลิปรอโพสต์", count: toPost.length, alert: toPost.length > 0 },
    { key: "track", title: "ติดตามผล", hint: scheduled[0]?.script.schedule ? `คลิปถัดไป ${bangkokTime(scheduled[0].script.schedule.at)}` : `โพสต์แล้ว ${published} คลิป`, count: scheduled.length },
  ];
  // Without an address or a step remembered in this tab, open where the owner has something to do.
  const initial = phoneMissing || accounts.length === 0 ? "setup" : review.length ? "check" : toPost.length ? "post" : "make";
  const accountOptions = accounts.map(a => ({ id: a.id, name: a.display_name }));

  return <StudioPage className="aff">
    <StudioHeader kicker="Viral Flow AI · Affiliate" title="Affiliate ออโต้">ใช้ “โพสต์ออโต้หลายบัญชี” ด้านล่างได้เลย ระบบทำคลิปและโพสต์ให้เองทุกรอบ · ถ้าอยากตรวจคลิปก่อนโพสต์ ใช้ขั้นตอน 1–6 ด้านล่างแทน</StudioHeader>
    {/* Always in the page, whatever step shows: the extension's showcase reader and the background Shopee matching. */}
    <div id="vf-tt" data-urls={JSON.stringify(TIKTOK_PULL_URLS)} hidden />
    <button id="vf-tt-showcase" type="button" data-url={SHOWCASE_URL} disabled hidden>showcase</button>
    {unmatchedRows.length > 0 && <div hidden aria-hidden="true">{unmatchedRows.map(r => <ShopeeMatchBox key={r.id} jobId={r.id} query={shopeeQuery(r.title)} title={r.title} price={r.external_id ? unmatchedPrice.get(r.external_id) ?? null : null} match={null} />)}</div>}

    {msg && <p className={tone === "warn" ? "aff-toast warn" : "aff-toast"} role="status">{msg.slice(0, 500)}</p>}
    <p id="vf-tt-status" className="aff-toast" role="status" hidden />

    {/* 21 Dec (Lucky: "จัดหน้านี้ใหม่ให้โพสออโต้เด่นๆ"): the multi-account auto-post is the main thing on the page, first. */}
    <RotationPanel accounts={accounts.map(a => ({ id: a.id, label: a.username ? `@${a.username}` : a.display_name }))} viaPhone={viaPhone} view={rotation} presenters={presenters} made={made}
      blocker={phoneMissing ? "ยังไม่ได้เชื่อมมือถือ: ดูขั้นที่ 1 ด้านล่าง" : full ? "พื้นที่คลาวด์ฟรีใกล้เต็ม ยังเริ่มไม่ได้ เปิดคอมไว้ให้ย้ายคลิปลง D: ก่อน" : null}
      lengths={lengths.map(l => ({ value: l, label: `${l} วิ · ${scenesLabel(l, shotSeconds)}` }))}
      phoneTikTok={viaPhone ? phoneTargets(plugged).filter(t => t.platform === "tiktok").map(t => t.account.trim().replace(/^@+/, "").toLowerCase()) : undefined}
      phoneSocials={viaPhone ? phoneTargets(plugged).filter(t => t.platform !== "tiktok").map(t => ({ value: t.value, label: `${phonePlatformLabels[t.platform]} · ${t.account}` })) : undefined} />
    <AppPlanPanel phones={appPhoneList} plans={appPlans} now={new Date().getTime()} accounts={accounts.map(a => ({ id: a.id, label: a.username || a.display_name }))}
      products={ranking.filter(needsClip).map(r => ({ id: r.product.product_id, title: r.product.title }))} />
    <SocialPlanPanel viaPhone={viaPhone} view={socialPlan} mainRunning={!!rotation && planRunning(rotation.plan)}
      phoneSocials={viaPhone ? phoneTargets(plugged).filter(t => t.platform !== "tiktok").map(t => ({ value: t.value, label: `${phonePlatformLabels[t.platform]} · ${t.account}` })) : undefined} />
    <h2 className="aff-manual-title">ตั้งค่า และทำคลิปเองทีละขั้น</h2>
    <AffStepFlow steps={steps} initial={initial}>
      {/* ── 1 · Setup ── */}
      <div className="aff-panel" data-panel="setup" id="aff-setup">
        <PanelHead n={1} title="ตั้งค่า (ทำครั้งเดียว)" note="เลือกว่าจะทำงานด้วยคอมหรือมือถือ เครื่องมือทำคลิป และเชื่อมโพสต์ออโต้ ตั้งครั้งเดียวแล้วข้ามไปขั้นที่ 2 ได้เลย" />
        <StudioBar owner={owner} back={BACK} />
        <section className="aff-device" aria-labelledby="aff-device-title">
          <h3 id="aff-device-title" className="aff-label">ทำงานและโพสต์ด้วย</h3>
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
            ? <p className="aff-warn">{phoneProblem} <Link href="/phones" prefetch={false}>ตั้งค่ามือถือ →</Link> <RecheckButton /></p>
            : <p className="aff-muted">เสียบอยู่: {phoneNames} · <Link href="/phones" prefetch={false}>ตั้งค่ามือถือและบัญชี →</Link></p>)}
        </section>
        {accounts.length === 0 && <p className="aff-warn">ต้องมีบัญชี TikTok ในระบบก่อน <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
        <section className="aff-device" aria-label="พื้นที่เก็บคลิป">
          <h3 className="aff-label">พื้นที่เก็บคลิป</h3>
          <p className="aff-muted"><strong>💾 คอม D:</strong> คลังหลัก ไม่จำกัด · {savedOnPc} คลิป · สำรองไว้ที่ <code>D:\ViralFlowAI\clip-library</code></p>
          {storage !== null && <>
            <div className={full ? "aff-meter full" : "aff-meter"} role="meter" aria-valuemin={0} aria-valuemax={CLOUD_LIMIT_BYTES} aria-valuenow={storage}
              aria-label="พื้นที่คลาวด์ฟรีที่ใช้"><span style={{ width: `${Math.min(100, (storage / CLOUD_LIMIT_BYTES) * 100)}%` }} /></div>
            <p className="aff-muted">☁ คลาวด์ฟรี {mb(storage)} / {mb(CLOUD_LIMIT_BYTES)} MB · {full ? "เต็มเกือบหมด หยุดทำคลิปใหม่ไว้ก่อน" : storage >= CLOUD_LOCAL_BYTES ? "เกิน 90% · คลิปใหม่เก็บในคอมแทน" : "ลบเองเมื่อโพสต์แล้ว · เกิน 90% ย้ายไปเก็บในคอม"}</p>
          </>}
        </section>
        <AutoPostSetup owner={owner} />
      </div>

      {/* ── 2 · Products ── */}
      <div className="aff-panel" data-panel="products" id="aff-rank">
        <PanelHead n={2} title={`เลือกสินค้า (${ranking.length})`} note={<>ไม่ต้องเลือกก็ได้: ตอนกด ▶ เริ่ม ระบบเลือกตัวที่ดีสุดให้เอง ไล่จากอันดับ 1 · ของดีก่อน: รีวิว ส่วนลดจริง ยอดขาย สต็อก แล้วค่าคอม · ร้านละ 1 ตัว · ตัวที่คลิปผ่านแล้วพัก {REST_DAYS} วัน</>} />
        <RefreshButton lastPull={lastPull ? bangkokTime(lastPull) : null} lastPullAt={lastPull} />
        <ManualPick client={client} owner={owner} filter={filter} accounts={accounts} lengths={lengths} />
        <LinkTools accounts={accountOptions} initialAccount={accounts[0]?.id ?? ""} working={working} />
        <h3 className="aff-sub">อันดับสินค้าที่ระบบจะทำ</h3>
        {ranking.length ? <>
          <ol className="aff-grid">{top.map(r => <ProductCard key={r.product.id} r={r} />)}</ol>
          {rest.length > 0 && <details className="aff-more"><summary>ดูอันดับ {top.length + 1}–{ranking.length}</summary>
            <ol className="aff-grid">{rest.map(r => <ProductCard key={r.product.id} r={r} />)}</ol></details>}
        </> : <Empty icon="🔎" text="ยังไม่มีสินค้าที่ได้ค่าคอม กด “อัปเดตราคา” หรือ “เริ่ม” ใน Chrome ที่มีส่วนขยาย ViralFlow ระบบจะอ่านโชว์เคสของคุณให้" />}
        {resting.length > 0 && <details className="aff-more"><summary>พักอยู่ {resting.length} ตัว (คลิปผ่านแล้ว กลับมาในลิสต์เมื่อครบ {REST_DAYS} วัน)</summary>
          <ul className="aff-resting">{resting.map(r => <li key={r.id}><span>{r.title}</span><small>กลับมา {bangkokTime(r.backAt)}</small></li>)}</ul></details>}
      </div>

      {/* ── 3 · Make ── */}
      <div className="aff-panel" data-panel="make" id="aff-make">
        <PanelHead n={3} title="สร้างคลิปพักไว้ (ตรวจก่อนโพสต์)" note="เลือกบัญชี ความยาว และจำนวน แล้วกด ▶ เริ่ม คลิปที่เสร็จจะไปรอในขั้นที่ 4 ยังไม่มีอะไรโพสต์ · ถ้าอยากให้โพสต์เองเลย ใช้ “โพสต์ออโต้หลายบัญชี” ด้านบน" />
        <section className="aff-start-card" aria-label="ตั้งค่าคลิปและเริ่ม">
          <div className="aff-start-main">
            {accounts.length ? <form id="aff-form" action={startAffiliateAction} className="aff-settings">
              <AccountPresenterFields accounts={accounts.map(a => ({ id: a.id, label: a.username ? `@${a.username}` : a.display_name }))} saved={presenters} made={made} />
              <label className="aff-select"><span className="aff-label">ความยาวคลิป</span><select name="lengthSeconds" defaultValue={String(lengths[0])}>
                {lengths.map(l => <option key={l} value={l}>{l} วิ · {scenesLabel(l, shotSeconds)}</option>)}</select></label>
              <label className="aff-select"><span className="aff-label">จำนวนคลิป</span><select name="count" defaultValue="1">
                {Array.from({ length: MAX_PER_RUN }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} คลิป</option>)}</select></label>
            </form> : <p className="aff-warn">ต้องมีบัญชี TikTok ในระบบก่อน <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
            <p className="aff-scenes">ซีนแรก <b>ดึงคนดู</b> → ซีนกลาง <b>จุดเด่นคนละข้อ</b> → ซีนสุดท้าย <b>ชวนกดตะกร้า</b></p>
            {shotSeconds === 10 && <p className="aff-scenes">คลิป 60 วิ: <b>ปัญหาที่เจอ</b> → แนะนำสินค้า → <b>ทดลองใช้</b> (2 ช็อต) → จุดเด่น → <b>บอกโปร</b> → ปิดการขาย</p>}
          </div>
          <div className="aff-start-cta">
            {accounts.length > 0 && !full && !phoneMissing ? <StartButton formId="aff-form" lastPull={lastPull} />
              : <button type="button" className="aff-go" disabled>▶<span>เริ่ม</span></button>}
            <p className="aff-muted">{phoneMissing ? "เสียบมือถือ USB ก่อน (ขั้นที่ 1)" : full ? "พื้นที่คลาวด์ฟรีใกล้เต็ม" : waiting ? `ทำต่อจากอันดับที่ยังไม่มีคลิป (${waiting} ตัว)` : "กดเพื่ออ่านสินค้าล่าสุด"}</p>
          </div>
        </section>
        <h3 className="aff-sub">กำลังทำคลิป ({working.length})</h3>
        {working.length ? <div className="aff-progress-list">{working.map(job => <Progress key={job.id} job={job} metaLogin={engineState.engine === "GOOGLE" ? null : engineState.metaLogin} />)}</div>
          : <Empty icon="🎬" text="ยังไม่มีคลิปที่กำลังทำ กด ▶ เริ่ม ด้านบน" />}
      </div>

      {/* ── 4 · Check ── */}
      <div className="aff-panel" data-panel="check" id="aff-library">
        <PanelHead n={4} title={`ตรวจคลิป (${review.length})`} note="ไม่มีอะไรโพสต์จนกว่าจะกดผ่าน · ดูคลิปแล้วกด “✓ ผ่าน” หรือ “✗ ไม่ผ่าน”" />
        {review.length ? <div className="aff-clip-list">{review.map(job => <AffiliateClipCard key={job.id} job={job} thumb={thumb(job)} ready={readiness.ready} />)}</div>
          : <Empty icon="🗂️" text="คลิปที่สร้างเสร็จจะมารอตรวจตรงนี้" />}
      </div>

      {/* ── 5 · Post ── */}
      <div className="aff-panel" data-panel="post" id="aff-post">
        <PanelHead n={5} title={`โพสต์เลย หรือตั้งเวลา (${toPost.length})`} note="แต่ละคลิปเลือก “โพสต์เลย” หรือ “ตั้งเวลา” · หลายคลิปพร้อมกันใช้ “ตั้งเวลารวม” เว้นระยะคลิปละกี่ชั่วโมงก็ได้" />
        {viaPhone && <PhonePostPanel client={client} owner={owner} ready={toPost} />}
        <BatchSchedule jobs={toPost} phone={phoneOptions} />
        {toPost.length ? <div className="aff-clip-list">{toPost.map(job => <AffiliateClipCard key={job.id} job={job} thumb={thumb(job)} ready={readiness.ready} phone={phoneOptions} phoneLive={engineState.phoneLive} price={job.external_id ? priceOf.get(job.external_id) ?? null : null} />)}</div>
          : <Empty icon="🚀" text="คลิปที่กดผ่านแล้วจะมาอยู่ตรงนี้ ให้เลือกโพสต์เลยหรือตั้งเวลา" />}
      </div>

      {/* ── 6 · Track ── */}
      <div className="aff-panel" data-panel="track" id="aff-scheduled">
        <PanelHead n={6} title={`รอโพสต์ตามเวลา (${scheduled.length})`} note={`ระบบโพสต์เองเมื่อถึงเวลา · ${viaPhone ? "เสียบมือถือและเปิดคอมไว้" : "เปิดคอมและ Chrome ไว้"} · ถ้าคอมปิดอยู่ จะโพสต์ทันทีที่เปิดกลับมา`} />
        {scheduled.length ? <div className="aff-clip-list">{scheduled.map(job => <AffiliateClipCard key={job.id} job={job} thumb={thumb(job)} ready={readiness.ready} phone={phoneOptions} phoneLive={engineState.phoneLive} price={job.external_id ? priceOf.get(job.external_id) ?? null : null} />)}</div>
          : <Empty icon="⏰" text="ยังไม่มีคลิปที่ตั้งเวลาไว้" />}
        <h3 className="aff-sub" id="aff-history">โพสต์แล้ว / ไม่ผ่าน ({history.length}) <small>ล่าสุด 12 คลิป</small></h3>
        {history.length ? <div className="aff-clip-list">{history.map(job => <AffiliateClipCard key={job.id} job={job} thumb={thumb(job)} ready={readiness.ready} />)}</div>
          : <Empty icon="📭" text="ยังไม่มีคลิปที่โพสต์แล้ว" />}
      </div>
    </AffStepFlow>
  </StudioPage>;
}

function PanelHead({ n, title, note }: { n: number; title: string; note: ReactNode }) {
  return <header className="aff-panel-head">
    <span className="aff-panel-n" aria-hidden="true">{n}</span>
    <div><p className="aff-kicker">ขั้นที่ {n}</p><h2>{title}</h2><p className="aff-muted">{note}</p></div>
  </header>;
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

function Progress({ job, metaLogin }: { job: ProductClipView; metaLogin: MetaLogin | null }) {
  const total = job.script.shots?.length ?? 0;
  const done = job.shots.filter(s => s?.status === "READY").length;
  const pct = job.status === "ASSEMBLING" ? 95 : job.status === "PUBLISHING" ? 100 : total ? Math.round((done / total) * 90) : 5;
  const resumes = metaPauseEnds(metaLogin);
  // eslint-disable-next-line react-hooks/purity
  const paused = job.status === "PRODUCING" && done < total && resumes !== null && resumes > Date.now();
  return <article className="aff-progress">
    <div className="aff-progress-head"><strong>{job.script.shortName ?? job.title}</strong>
      <span className="aff-chip work">{job.script.lookup ? "กำลังดึงข้อมูลสินค้า" : STATUS_TH[job.status]}</span></div>
    <div className="aff-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
    <p className="aff-meta">{job.length_seconds} วิ{total ? ` · ซีนเสร็จ ${done}/${total}` : ""}
      {total > 0 && job.status === "PRODUCING" && <> · {job.script.shots.map((s, i) => <span key={i} className={job.shots[i]?.status === "READY" ? "aff-scene ok" : "aff-scene"}>{s.roleTh}</span>)}</>}</p>
    {job.status === "PRODUCING" && total > 0 && <ul className="aff-waits">{job.script.shots.map((s, i) => {
      const note = shotNote(job.shots[i], job.shot_attempts[i] ?? 1, Math.max(MAX_SHOT_ATTEMPTS, job.shot_attempts[i] ?? 1),
        retryWait(isReelsClip(job.length_seconds, job.script.shotSeconds ?? 8), job.shots[i]?.error, SHOT_RETRY_WAIT_MS));
      return note ? <li key={i}><b>{s.roleTh}</b> {note}</li> : null;
    })}</ul>}
    {paused && <form action={clipEngineAction} className="aff-warn"><input type="hidden" name="back" value={BACK} />
      Meta AI พักไว้: {flowErrorLabel(metaLogin?.note) ?? "ล็อกอินไม่สำเร็จ"} จะลองใหม่ {new Date(resumes).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", ...(resumes - Date.now() > 12 * 3_600_000 ? { day: "numeric", month: "short" } : {}), hour: "2-digit", minute: "2-digit" })} น.{" "}
      <button className="aff-link" type="submit" name="retry" value="1">{/^META_LOGIN/.test(metaLogin?.note ?? "") ? "ล็อกอิน meta.ai แล้ว ลองใหม่" : "ลองใหม่เลย"}</button></form>}
    {job.error && <p className="aff-warn">{job.error}</p>}
    {job.status === "PRODUCING" && parkedShot(isReelsClip(job.length_seconds, job.script.shotSeconds ?? 8), job.shots.map(s => s?.status), job.shot_attempts, MAX_SHOT_ATTEMPTS) !== null &&
      <form action={retryProductShotAction} className="aff-warn"><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
        ช็อตที่เหลือยังไม่สำเร็จ คลิปรออยู่ไม่ถูกทิ้ง <button className="aff-link" type="submit">ลองช็อตนี้อีกครั้ง</button></form>}
    {job.status === "PRODUCING" && <form action={deleteProductClipAction}><input type="hidden" name="id" value={job.id} /><input type="hidden" name="back" value={BACK} />
      <button className="aff-link danger" type="submit">ยกเลิก</button></form>}
  </article>;
}

function Empty({ icon, text }: { icon: string; text: string }) {
  return <div className="aff-empty"><span aria-hidden="true">{icon}</span><p>{text}</p></div>;
}
