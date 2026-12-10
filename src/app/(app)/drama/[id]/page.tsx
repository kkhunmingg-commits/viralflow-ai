/* eslint-disable @next/next/no-img-element -- signed Supabase URLs expire; next/image would cache them */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { dramaGenreLabels, episodePhaseLabels, episodeStatusLabels, seriesStatusLabels, type EpisodePhase, shotSecondsOf } from "@/features/drama/contracts";
import { CREDITS_PER_SHOT, TAKE_CREDIT_BUDGET, repairPool, seriesDetail, signedImage } from "@/features/drama/service";
import { repairShotsLeft } from "@/features/drama/engine";
import { seriesPlaces } from "@/features/drama/showrunner";
import { QC_CHECKS, averageTakeMs, clock, directorLog, episodeTakes, qcOf, type Take, type TakeClip } from "@/features/drama/board";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { DEFAULT_CLIP_ENGINE } from "@/features/flow-farm/meta-ai-contracts";
import { continueAfterCreditsAction, deleteSeriesAction, newStoryAction, redoShotAction, remakeTakeAction, retryEpisodeAction, reviewEpisodeAction, seriesStatusAction, shotSecondsAction, skipShotAction, startNextEpisodeAction, takeAction } from "../actions";
import { OneVideoAtATime } from "../one-video";
import { RestoreCut } from "../restore-cut";
import { StudioMessage, StudioPage } from "@/components/studio";
import "../../post/post.css";
import "../drama.css";
import "./board.css";
export const metadata = { title: "ละครซีรีส์ · Viral Flow AI" };
export const dynamic = "force-dynamic";

const roleLabels = { LEAD: "ตัวเอก", ALLY: "คู่หู", RIVAL: "คู่ปรับ" } as const;
const ENGINE_NAMES = { META: "Meta AI", GOOGLE: "Google Flow", BOTH: "Meta AI + Google Flow" } as const;
const bangkokClock = (iso: string) => new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const shotError = (error: string | null) => !error ? null : error === "NO_CREDIT" ? "เครดิต Flow หมด รอเครดิตรอบใหม่" : error;

/** What a shot is doing right now, in words. */
function shotNow(shot: { status: string; retry_after: string | null; video_path: string | null }, generating: boolean) {
  if (shot.status === "DONE") return "ผ่านแล้ว";
  if (shot.status === "QUEUED") return generating ? "กำลังสร้าง" : "อยู่ในคิว รอเครื่องรับงาน";
  if (shot.status === "PLANNED") return shot.retry_after ? "รอเครดิต/รอคิว" : "รอถ่าย";
  if (shot.status === "FAILED") return "ไม่สำเร็จ ต้องตรวจ";
  return "ข้ามช็อตนี้";
}
const verdictText: Record<Take["verdict"], string> = {
  PASS: "ผ่าน", QC_FAIL: "ตก", MAKER_FAIL: "สร้างไม่สำเร็จ", MAKING: "กำลังสร้าง", QUEUED: "รอคิว", CHECKING: "ได้ไฟล์ รอตรวจ", NOT_SENT: "ย้ายเครื่อง", DROPPED: "เลิกใช้",
};
const minutesText = (ms: number) => ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} วิ` : `${Math.round(ms / 60_000)} นาที`;

/** Reads outside render (the clock). */
async function readClock() { return Date.now(); }

/**
 * One series as a production board (Lucky, 11 Dec): the episode being shot, shot by shot with every take and why it
 * passed or failed, a progress summary, the director's log and QC checks, a timeline of the cut, and the series' cast,
 * places, memory and finished episodes. Only what the system records is shown.
 */
export default async function DramaSeriesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect("/login?next=/drama");
  const owner = data.user.id;
  const { id } = await params, { msg } = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const detail = await seriesDetail(client, owner, id).catch(() => null);
  if (!detail) notFound();
  const { series, episodes, shots } = detail, bible = series.bible, memory = series.story_state;
  const admin = createAdminClient();
  // The episode being made, or else its cut waiting for review: either way each shot can be watched and made again.
  const current = episodes.find(e => e.status !== "READY") ?? episodes.find(e => e.status === "READY" && e.review === "PENDING" && e.number === series.next_episode_number) ?? null;
  // The board shows the episode in production, else the latest one that still has its shots.
  const boardEpisode = current ?? episodes.filter(e => shots.some(s => s.episode_id === e.id)).toSorted((a, b) => b.number - a.number || b.take - a.take)[0] ?? null;
  const boardShots = boardEpisode ? shots.filter(s => s.episode_id === boardEpisode.id).toSorted((a, b) => a.position - b.position) : [];
  const isCurrent = Boolean(current && boardEpisode && current.id === boardEpisode.id);

  const [keyStill, takeRows, pool, engineState, otherSeries, accountRows] = await Promise.all([
    signedImage(admin, series.key_still_path).catch(() => null),
    boardEpisode ? client.from("flow_clips").select("id,title,status,error,flow_account_id,required_flow_account_id,duration_seconds,created_at,ready_at,updated_at")
      .eq("owner_id", owner).eq("batch_id", boardEpisode.id).eq("kind", "DRAMA_SHOT").order("created_at").then(r => (r.data ?? []) as TakeClip[]) : Promise.resolve([] as TakeClip[]),
    repairPool(admin, owner).catch(() => []),
    clipEngine(admin, owner).catch(() => ({ engine: DEFAULT_CLIP_ENGINE, metaLogin: null })),
    client.from("drama_series").select("id,title,status,genre,next_episode_number,total_episodes").eq("owner_id", owner).neq("status", "ARCHIVED")
      .order("updated_at", { ascending: false }).limit(8).then(r => (r.data ?? []) as Array<{ id: string; title: string; status: keyof typeof seriesStatusLabels; genre: keyof typeof dramaGenreLabels; next_episode_number: number; total_episodes: number }>),
    client.from("flow_accounts").select("id,label").eq("owner_id", owner).then(r => (r.data ?? []) as Array<{ id: string; label: string }>),
  ]);
  const accountLabel = (accountId: string | null) => accountRows.find(g => g.id === accountId)?.label ?? null;
  const mainLabel = accountLabel(series.flow_account_id);
  const poolLeft = pool.reduce((sum, a) => sum + repairShotsLeft(a), 0);
  const thumbs = new Map(await Promise.all(boardShots.filter(s => s.status === "DONE" && s.last_frame_path)
    .map(async s => [s.id, await signedImage(admin, s.last_frame_path).catch(() => null)] as const)));

  const takesByShot = episodeTakes(takeRows, boardShots), allTakes = [...takesByShot.values()].flat();
  const queuedClips = boardShots.filter(s => s.status === "QUEUED" && s.flow_clip_id).map(s => s.flow_clip_id as string);
  const generating = new Set(takeRows.filter(t => queuedClips.includes(t.id) && t.status === "GENERATING").map(t => t.id));
  const busy = isCurrent && boardShots.some(s => s.status === "QUEUED");
  const waitingCredits = isCurrent && !busy && boardShots.some(s => s.status === "PLANNED" && s.retry_after);
  const canRedo = Boolean(isCurrent && current && current.review === "PENDING" && current.status !== "ASSEMBLING");

  // Progress summary.
  const passed = boardShots.filter(s => s.status === "DONE").length, skipped = boardShots.filter(s => s.status === "SKIPPED").length;
  const retakes = allTakes.filter(t => t.verdict === "QC_FAIL" || t.verdict === "MAKER_FAIL").length;
  const avgMs = averageTakeMs(allTakes), left = boardShots.length - passed - skipped;
  const producing = isCurrent && current?.status === "PRODUCING" && series.status === "ACTIVE" && !waitingCredits;
  const etaMs = producing && avgMs && left > 0 ? avgMs * left : null;
  const spentCredits = engineState.engine === "META" ? null : allTakes.filter(t => t.maker === "GOOGLE" && t.verdict !== "QUEUED" && t.verdict !== "NOT_SENT").length * CREDITS_PER_SHOT;
  const now = await readClock();

  // Episode cut and its file.
  const clipIds = episodes.map(e => e.flow_clip_id).filter((v): v is string => Boolean(v));
  const clips = clipIds.length ? ((await client.from("flow_clips").select("id,status,storage_path").eq("owner_id", owner).in("id", clipIds)).data ?? []) as Array<{ id: string; status: string; storage_path: string | null }> : [];
  const inLibrary = new Set(clips.filter(c => c.status === "READY" || c.status === "SCHEDULED").map(c => c.id));
  const posted = new Set(clips.filter(c => c.status === "POSTED").map(c => c.id));
  const watchable = new Set(clips.filter(c => c.storage_path && (inLibrary.has(c.id) || posted.has(c.id))).map(c => c.id));
  const byNumber = new Map(episodes.map(e => [e.number, e]));
  const exportable = boardEpisode?.status === "READY" && boardEpisode.flow_clip_id && watchable.has(boardEpisode.flow_clip_id) ? boardEpisode.flow_clip_id : null;
  const finished = episodes.filter(e => e.status === "READY");

  const places = seriesPlaces(bible);
  const placeOf = (prompt: string) => places.find(p => prompt.includes(`Setting: ${p.look}`))?.name ?? null;
  const log = boardEpisode ? directorLog({ episode: boardEpisode, takes: allTakes, shots: boardShots, label: accountLabel }).slice(0, 14) : [];
  const lastJudged = allTakes.filter(t => t.verdict !== "QUEUED" && t.verdict !== "NOT_SENT" && t.verdict !== "DROPPED").toSorted((a, b) => (b.ready_at ?? b.updated_at).localeCompare(a.ready_at ?? a.updated_at))[0] ?? null;
  const seconds = shotSecondsOf(bible);
  const plannedLength = boardShots.reduce((sum, s) => sum + (s.status === "SKIPPED" ? 0 : Number(s.duration_seconds ?? seconds)), 0);
  const doneLength = boardShots.reduce((sum, s) => sum + (s.status === "DONE" ? Number(s.duration_seconds ?? seconds) : 0), 0);
  const working = boardShots.find(s => s.status === "QUEUED") ?? boardShots.find(s => s.status === "PLANNED");
  const workingTakes = working ? takesByShot.get(working.position)?.length ?? 0 : 0;

  const statusPill = !boardEpisode ? { tone: "idle", text: "ยังไม่เริ่มถ่าย" }
    : !isCurrent ? { tone: "ok", text: `ตอนที่ ${boardEpisode.number} เสร็จแล้ว` }
    : boardEpisode.status === "FAILED" ? { tone: "bad", text: "หยุดรอคุณตรวจ" }
    : boardEpisode.status === "ASSEMBLING" ? { tone: "live", text: "กำลังตัดต่อ" }
    : boardEpisode.status === "READY" ? { tone: "ok", text: "ตัดต่อเสร็จ รอคุณตรวจ" }
    : waitingCredits ? { tone: "warn", text: "รอเครดิต" }
    : working ? { tone: "live", text: `กำลังถ่าย ช็อต ${working.position} · เทค ${Math.max(1, workingTakes)}` } : { tone: "live", text: "กำลังถ่าย" };

  const hidden = (shotId: string) => <><input type="hidden" name="seriesId" value={series.id} /><input type="hidden" name="shotId" value={shotId} /></>;

  return <StudioPage className="drama-page db-page">
    <OneVideoAtATime />
    <header className="db-top">
      <div className="db-title">
        <p className="db-crumb"><Link href="/drama">หนัง/ละครซีรีส์</Link> / {series.title}</p>
        <h1>{boardEpisode ? <>EP.{boardEpisode.number} <span>{boardEpisode.title}</span></> : series.title}</h1>
      </div>
      <span className={`db-live db-live-${statusPill.tone}`}><i aria-hidden="true" />{statusPill.text}</span>
      <div className="db-top-actions">
        <span className="db-chip"><small>ตัวสร้าง</small> {ENGINE_NAMES[engineState.engine]} · ซีนละ {seconds} วิ</span>
        {boardEpisode && <a className="db-btn" href="#script">บทตอนนี้</a>}
        {exportable ? <a className="db-btn db-btn-primary" href={`/api/library/${exportable}/video`} download={`${series.title} EP${boardEpisode?.number}.mp4`}>ดาวน์โหลดตอนนี้ (MP4)</a>
          : <span className="db-btn db-btn-primary is-off" title="ดาวน์โหลดได้เมื่อตัดต่อเสร็จ">ดาวน์โหลดได้เมื่อตัดต่อเสร็จ</span>}
      </div>
    </header>
    <StudioMessage msg={msg} />

    <div className="db-layout">
      {/* Left rail: the owner's series, this series' sections, and the maker. */}
      <aside className="db-rail" aria-label="เรื่องและเมนูสตูดิโอ">
        <p className="db-rail-head">เรื่องของฉัน</p>
        <ul className="db-series">{otherSeries.map(s => <li key={s.id} className={s.id === series.id ? "on" : undefined}>
          <Link href={`/drama/${s.id}`}>
            {s.id === series.id && keyStill ? <img src={keyStill} alt="" /> : <span className={`db-series-dot drama-genre-${s.genre.toLowerCase()}`} aria-hidden="true">{dramaGenreLabels[s.genre].slice(0, 1)}</span>}
            <span><b>{s.title}</b><small>EP.{Math.min(s.next_episode_number, s.total_episodes)}/{s.total_episodes} · {seriesStatusLabels[s.status]}</small></span>
          </Link></li>)}</ul>
        <Link className="db-rail-new" href="/drama#step-new">+ เริ่มเรื่องใหม่</Link>
        <p className="db-rail-head">สตูดิโอ</p>
        <nav className="db-nav">
          <a href="#board">บอร์ดถ่ายทำ <b>{boardShots.length || ""}</b></a>
          <a href="#cast">ตัวละคร <b>{bible.cast.length}</b></a>
          <a href="#places">ฉาก / โลเคชัน <b>{places.length}</b></a>
          <a href="#arc">แผนทั้งซีซัน <b>{series.total_episodes}</b></a>
          <a href="#done">ตอนที่ตัดต่อเสร็จ <b>{finished.length || ""}</b></a>
          <a href="#manage">ตั้งค่าเรื่อง</a>
        </nav>
        <div className="db-maker">
          <p><b>{ENGINE_NAMES[engineState.engine]}</b>{engineState.engine !== "GOOGLE" && <span className={engineState.metaLogin?.state === "FAILED" ? "bad" : "ok"}>
            {engineState.metaLogin?.state === "FAILED" ? "● Meta AI หยุดไว้" : "● พร้อม"}</span>}</p>
          <small>{engineState.engine === "META" ? "ส่วนขยาย Chrome ทำทุกช็อตบน meta.ai ไม่ใช้เครดิต Google"
            : engineState.engine === "BOTH" ? "Google ทำก่อนถ้ามีเครดิต ไม่พอส่งให้ Meta AI" : `บัญชีซ่อมกองกลาง ${pool.length} บัญชี · ซ่อมได้อีก ${poolLeft} ช็อตวันนี้`}</small>
          {engineState.engine !== "META" && <div className="db-meter" aria-hidden="true"><span style={{ width: `${pool.length ? Math.min(100, poolLeft / Math.max(1, pool.reduce((s, a) => s + a.perDay, 0)) * 100) : 0}%` }} /></div>}
          <Link href="/drama" className="db-maker-link">เปลี่ยนตัวสร้างคลิป →</Link>
          <p className="db-cost"><small>ค่าใช้จ่ายเรื่องนี้</small><b>฿0</b></p>
        </div>
      </aside>

      {/* Main: summary banner and the shot board. */}
      <main className="db-main">
        <section className="db-banner" aria-label="สรุปความคืบหน้า">
          <span className="db-banner-icon" aria-hidden="true">{series.status === "ACTIVE" ? "🎬" : series.status === "PAUSED" ? "⏸" : "✓"}</span>
          <div className="db-banner-copy">
            <b>{series.status === "ACTIVE" ? "ถ่ายทำอัตโนมัติ เปิดอยู่" : series.status === "PAUSED" ? "พักการผลิตไว้" : seriesStatusLabels[series.status]}</b>
            <small>{series.status === "ACTIVE" ? "ปิดหน้านี้ได้เลย ผู้กำกับ AI ส่งช็อต ตรวจทุกเทค ถ่ายซ่อม และตัดต่อเองจนครบตอน" : series.status === "PAUSED" ? "กด “สร้างตอนต่อไป” เมื่อพร้อม" : "ดูตอนที่เสร็จด้านล่าง"}</small>
          </div>
          <dl className="db-stats">
            <div><dt>ช็อตผ่าน</dt><dd>{passed}/{boardShots.length || series.shots_per_episode}</dd></div>
            <div><dt>ถ่ายซ่อม</dt><dd>{retakes}</dd></div>
            <div><dt>นาที/ช็อต</dt><dd>{avgMs ? `~${clock(avgMs / 1000)}` : "—"}</dd></div>
            <div><dt>{spentCredits === null ? "เครดิต" : "เครดิตเวอร์ชันนี้"}</dt><dd>{spentCredits === null ? "ไม่ใช้" : `${spentCredits}/${TAKE_CREDIT_BUDGET}`}</dd></div>
          </dl>
          <div className="db-eta">
            <b>{etaMs ? bangkokClock(new Date(now + etaMs).toISOString()) : boardEpisode?.status === "ASSEMBLING" ? "ตัดต่อ" : !isCurrent || boardEpisode?.status === "READY" ? "เสร็จ" : "—"}</b>
            <small>{etaMs ? `คาดว่าถ่ายครบทั้งตอน (อีก ~${minutesText(etaMs)})` : waitingCredits ? "รอเครดิตก่อน แล้วทำต่อเอง" : boardEpisode?.status === "ASSEMBLING" ? "กำลังรวมช็อตเป็นตอน" : !isCurrent || boardEpisode?.status === "READY" ? "ถ่ายครบทุกช็อตแล้ว" : "ยังประเมินไม่ได้ (ยังไม่มีเทคที่เสร็จ)"}</small>
          </div>
        </section>

        {isCurrent && current?.error && <p className="db-alert">{current.error}</p>}
        {waitingCredits && <form action={continueAfterCreditsAction} className="db-alert db-alert-form"><input type="hidden" name="id" value={series.id} />
          <span>เครดิตหมดระหว่างตอน ระบบจะทำต่อเองเมื่อเครดิตรอบใหม่มา ถ้าเครดิตกลับมาแล้วกดทำต่อได้เลย</span>
          <button className="db-btn db-btn-primary" type="submit">เครดิตมาแล้ว ทำต่อเลย</button></form>}

        <section id="board" className="db-board" aria-labelledby="board-title">
          <div className="db-section-head"><h2 id="board-title">บอร์ดถ่ายทำ{boardEpisode ? ` · ตอนที่ ${boardEpisode.number}${boardEpisode.take > 1 ? ` เวอร์ชัน ${boardEpisode.take}` : ""}` : ""}</h2>
            {boardEpisode && <small>{episodePhaseLabels[boardEpisode.phase as EpisodePhase] ?? boardEpisode.phase} · {isCurrent ? (boardEpisode.status === "READY" ? "ตัดต่อเสร็จ รอคุณตรวจ" : episodeStatusLabels[boardEpisode.status]) : "ตอนล่าสุดที่เสร็จ"}</small>}</div>
          {!boardEpisode ? <p className="manual-muted">ยังไม่ได้เริ่มถ่ายตอนแรก ระบบจะเริ่มเองเมื่อถึงคิว</p> : <>
            <p className="db-summary">{boardEpisode.summary}</p>
            <ol className="db-rows">{boardShots.map(shot => {
              const takes = takesByShot.get(shot.position) ?? [];
              const place = placeOf(shot.prompt), thumb = thumbs.get(shot.id) ?? null;
              const redoable = canRedo && (shot.status === "FAILED" || shot.status === "SKIPPED" || (shot.status === "DONE" && Boolean(shot.video_path)));
              const skippable = isCurrent && (shot.status === "FAILED" || (shot.status === "PLANNED" && shot.attempts > 0));
              const passTake = takes.find(t => t.verdict === "PASS");
              return <li key={shot.id} className={`db-row db-row-${shot.status.toLowerCase()}`}>
                <div className="db-row-info">
                  <p className="db-row-code">SH {String(shot.position).padStart(2, "0")}{place ? ` · ${place}` : ""}</p>
                  <h3>{shot.subtitle ? `“${shot.subtitle}”` : `ช็อต ${shot.position}`}</h3>
                  <p className="db-row-meta">{shotNow(shot, Boolean(shot.flow_clip_id && generating.has(shot.flow_clip_id)))} · {takes.length} เทค{shot.route === "REPAIR" ? " · ถ่ายซ่อม" : ""}</p>
                  <p className="db-row-ref">{shot.reference_mode === "PREVIOUS_FRAME" ? "ต่อจากเฟรมสุดท้ายของช็อตก่อน" : shot.reference_mode === "KEY_STILL" ? "ล็อกหน้าตัวละครจากภาพหลัก" : "ช็อตเปิด สร้างภาพหลักของเรื่อง"}</p>
                  {shotError(shot.error) && shot.status !== "DONE" && <p className="db-row-warn">{shotError(shot.error)}{shot.attempts ? ` · ลองแล้ว ${shot.attempts} ครั้ง` : ""}</p>}
                  <div className="db-row-actions">
                    {redoable && <form action={redoShotAction}>{hidden(shot.id)}<button className="db-btn" type="submit">ถ่ายช็อตนี้ใหม่</button></form>}
                    {skippable && <form action={skipShotAction}>{hidden(shot.id)}<button className="db-btn" type="submit">ข้ามช็อตนี้</button></form>}
                    <details><summary>คำสั่งที่ส่งให้ตัวสร้าง</summary><pre className="drama-prompt">{shot.prompt}</pre></details>
                  </div>
                </div>
                <div className="db-takes">
                  {takes.map(take => {
                    const kept = take.verdict === "PASS";
                    const live = take.verdict === "MAKING" || take.verdict === "QUEUED" || take.verdict === "CHECKING";
                    return <figure key={take.id} className={`db-take db-take-${take.verdict.toLowerCase()}`}>
                      <div className="db-take-frame">
                        {kept && shot.video_path ? <video controls playsInline preload="none" poster={thumb ?? undefined} src={`/api/drama/shots/${shot.id}/video`} aria-label={`ช็อต ${shot.position} เทค ${take.number}`} />
                          : kept && thumb ? <img src={thumb} alt="" />
                          : live ? <div className="db-take-live"><span className="db-spin" aria-hidden="true" /><b>{verdictText[take.verdict]}</b>
                            <small>{take.verdict === "MAKING" ? `เริ่ม ${minutesText(now - Date.parse(take.updated_at))}ก่อน` : `เข้าคิว ${minutesText(now - Date.parse(take.created_at))}ก่อน`}</small></div>
                          : <div className="db-take-empty"><span aria-hidden="true">✕</span><small>ไม่เก็บไฟล์เทคที่ตก</small></div>}
                        <span className="db-take-tag">SH{shot.position} · TK{take.number}</span>
                        {kept && <span className="db-take-badge ok" aria-label="ผ่าน">✓</span>}
                        {(take.verdict === "QC_FAIL" || take.verdict === "MAKER_FAIL") && <span className="db-take-badge bad" aria-label="ไม่ผ่าน">✕</span>}
                        <span className="db-take-foot"><span>{take.duration_seconds ? `${Number(take.duration_seconds).toFixed(1)}s` : "—"}</span><span>{take.maker === "META" ? "Meta AI" : take.maker === "GOOGLE" ? "Flow" : ""}</span></span>
                      </div>
                      <figcaption className={kept ? "ok" : take.verdict === "QC_FAIL" || take.verdict === "MAKER_FAIL" ? "bad" : undefined}>
                        {verdictText[take.verdict]}{take.reason ? ` · ${take.reason}` : kept ? (take.number > 1 ? ` (ถ่ายซ่อม ${take.number - 1} ครั้ง)` : " · ตรวจครบ 5 ข้อ") : ""}
                      </figcaption>
                    </figure>;
                  })}
                  {!passTake && takes.length === 0 && <div className="db-take db-take-next"><div className="db-take-frame"><small>{shot.status === "SKIPPED" ? "ข้ามช็อตนี้" : "ยังไม่ได้ถ่าย"}</small></div></div>}
                  {redoable && <form action={redoShotAction} className="db-take db-take-next">{hidden(shot.id)}<button type="submit" className="db-take-frame">+ เทคใหม่</button></form>}
                </div>
              </li>;
            })}</ol>
            {isCurrent && current && <div className="db-row-actions db-episode-actions">
              {current.status === "FAILED" && <form action={retryEpisodeAction}><input type="hidden" name="id" value={series.id} />
                <button className="db-btn db-btn-primary" type="submit">ลองใหม่ทั้งตอน</button></form>}
              {current.status === "READY" ? <form action={reviewEpisodeAction}><input type="hidden" name="seriesId" value={series.id} />
                <input type="hidden" name="episodeId" value={current.id} /><input type="hidden" name="back" value="series" />
                <button className="db-btn" name="verdict" value="APPROVE" type="submit">ผ่าน ไปตอนถัดไป</button>
                <button className="db-btn db-btn-danger" name="verdict" value="REJECT" type="submit">สร้างใหม่ทั้งตอน (เก็บเวอร์ชันนี้ไว้เทียบ)</button></form>
                : current.status !== "ASSEMBLING" && <form action={remakeTakeAction}><input type="hidden" name="id" value={series.id} />
                <button className="db-btn db-btn-danger" type="submit" disabled={busy}>สร้างใหม่ทั้งตอน (ทิ้งช็อตที่ทำไว้)</button></form>}
              {busy && current.status !== "READY" && <small className="manual-muted">มีช็อตกำลังสร้างอยู่ กด “สร้างใหม่ทั้งตอน” ได้เมื่อช็อตนั้นเสร็จ</small>}
            </div>}
            <details id="script" className="db-script"><summary>บทตอนนี้ (ซับไทยทุกช็อต)</summary>
              <ol>{boardShots.map(s => <li key={s.id}><b>ช็อต {s.position}</b> {s.subtitle || "(ไม่มีบทพูด)"}</li>)}</ol>
              {boardEpisode.cliffhanger && <p><b>ค้างไว้ตอนจบ:</b> {boardEpisode.cliffhanger}</p>}
              {boardEpisode.caption && <p><b>แคปชันโพสต์:</b> {boardEpisode.caption}</p>}
            </details>
          </>}
        </section>
      </main>

      {/* Right: the director's log, the latest take's QC and the commands the director takes. */}
      <aside className="db-side" aria-label="ผู้กำกับ AI">
        <div className="db-side-head"><span className="db-avatar" aria-hidden="true">AI</span>
          <div><b>ผู้กำกับ AI</b><small>คุมกอง · ตรวจทุกเทค · ถ่ายซ่อมเอง</small></div>
          <span className="db-auto">{series.status === "ACTIVE" ? "อัตโนมัติ" : seriesStatusLabels[series.status]}</span></div>
        <ol className="db-log">{log.length === 0 ? <li className="manual-muted">ยังไม่มีบันทึก</li> : log.map((entry, i) => <li key={i}>
          <time dateTime={entry.at}>{bangkokClock(entry.at)}</time>
          <div><p>{entry.text}</p>{entry.tags.length > 0 && <p className="db-tags">{entry.tags.map((tag, j) => <span key={j} className={tag.tone ? `db-tag ${tag.tone}` : "db-tag"}>{tag.text}</span>)}</p>}</div>
        </li>)}</ol>
        {lastJudged && <div className="db-qc">
          <p className="db-qc-head"><b>ตรวจงาน ช็อต {lastJudged.position} เทค {lastJudged.number}</b><small>QC · {QC_CHECKS.length} ข้อ</small></p>
          <ul>{qcOf(lastJudged).map((state, i) => <li key={i}><span>{QC_CHECKS[i].label}</span>
            <b className={state === "PASS" ? "ok" : state === "FAIL" ? "bad" : undefined}>{state === "PASS" ? "ผ่าน" : state === "FAIL" ? "ตก" : state === "WAIT" ? "รอตรวจ" : "—"}</b></li>)}</ul>
          <small>ระบบตรวจไฟล์ทุกเทคอัตโนมัติ ส่วนหน้าตา/ฉากตรงบทหรือไม่ ดูเองจากภาพในบอร์ด แล้วกด “ถ่ายช็อตนี้ใหม่”</small>
        </div>}
        <div className="db-command">
          <p className="db-qc-head"><b>สั่งผู้กำกับ</b></p>
          {canRedo && boardShots.some(s => s.status === "DONE" || s.status === "FAILED" || s.status === "SKIPPED") && <form action={redoShotAction} className="db-command-row">
            <input type="hidden" name="seriesId" value={series.id} />
            <select name="shotId" aria-label="เลือกช็อตที่จะถ่ายใหม่">{boardShots.filter(s => s.status === "DONE" || s.status === "FAILED" || s.status === "SKIPPED").map(s =>
              <option key={s.id} value={s.id}>ถ่ายช็อต {s.position} ใหม่{s.subtitle ? `: ${s.subtitle.slice(0, 24)}` : ""}</option>)}</select>
            <button className="db-send" type="submit" aria-label="ส่งคำสั่ง">→</button></form>}
          {series.status === "PAUSED" && <form action={startNextEpisodeAction}><input type="hidden" name="id" value={series.id} /><button className="db-btn db-btn-primary" type="submit">สร้างตอนต่อไป</button></form>}
          {series.status === "ACTIVE" && <form action={seriesStatusAction}><input type="hidden" name="id" value={series.id} /><input type="hidden" name="status" value="PAUSED" />
            <button className="db-btn" type="submit">พักการผลิต</button></form>}
          {!canRedo && series.status !== "PAUSED" && series.status !== "ACTIVE" && <small className="manual-muted">ไม่มีคำสั่งตอนนี้</small>}
        </div>
      </aside>
    </div>

    {/* Timeline of the episode's cut. */}
    {boardEpisode && boardShots.length > 0 && <section className="db-timeline" aria-labelledby="timeline-title">
      <div className="db-timeline-head"><h2 id="timeline-title">ไทม์ไลน์ EP.{boardEpisode.number}</h2>
        <b>{clock(doneLength)} / {clock(plannedLength)}</b>
        <small>ช็อตที่ผ่านเรียงเข้าตอนเอง · ใส่ซับไทย ชื่อเรื่อง/ตอน และภาพเฟดระหว่างช็อตตอนตัดต่อ</small></div>
      <ol className="db-strip">{boardShots.map(s => {
        const thumb = thumbs.get(s.id) ?? null, length = s.status === "SKIPPED" ? 0 : Number(s.duration_seconds ?? seconds);
        return <li key={s.id} className={`db-seg db-seg-${s.status.toLowerCase()}`} style={{ flexGrow: Math.max(1, length) }} title={`ช็อต ${s.position}${s.subtitle ? `: ${s.subtitle}` : ""}`}>
          {thumb && <img src={thumb} alt="" />}<span>SH{s.position}{length ? ` · ${length.toFixed(0)}s` : ""}</span></li>;
      })}</ol>
    </section>}

    {/* Story reference: cast, places, memory, the season plan and finished episodes. */}
    <div className="db-lower">
      <section className="manual-panel" id="cast" aria-labelledby="cast-title">
        <h2 id="cast-title">ตัวละคร ({bible.cast.length})</h2>
        <div className="db-cast-wrap">
          {keyStill && <img className="drama-still" src={keyStill} alt="ภาพหลักของตัวละครจากตอนที่ 1 ใช้ล็อกหน้าทุกช็อต" />}
          <ul className="drama-cast">{bible.cast.map(c => <li key={c.role}>
            <strong>{c.name}</strong> <small>{roleLabels[c.role]} · {c.age}</small>
            <p>{c.trait} · อยากได้: {c.want}</p>
            {memory.conditions?.[c.role] && <p className="drama-change">ตอนนี้: {memory.conditions[c.role]?.th}</p>}
            <details><summary>ความลับ (ผู้ชมยังไม่รู้)</summary><p>{c.secret}</p></details>
          </li>)}</ul>
        </div>
      </section>
      <section className="manual-panel" id="places" aria-labelledby="places-title">
        <h2 id="places-title">ฉาก / โลเคชัน ({places.length})</h2>
        <ul className="db-places">{places.map(p => <li key={p.key}><b>{p.name}</b>{boardShots.some(s => s.prompt.includes(`Setting: ${p.look}`)) && <span className="db-tag ok">ใช้ในตอนนี้</span>}</li>)}
          <li><b>สิ่งของสำคัญ: {bible.object.name}</b></li></ul>
        <h3>ความทรงจำของเรื่อง</h3>
        <p className="manual-muted">ตอนถัดไปเขียนจากข้อมูลนี้เสมอ</p>
        {memory.lastCliff ? <p><strong>ค้างไว้ที่:</strong> {memory.lastCliff.th}</p> : <p className="manual-muted">ยังไม่มีตอนที่ตัดเสร็จ</p>}
        {memory.clues?.length > 0 && <><h3>เบาะแสที่ผู้ชมรู้แล้ว</h3><ul>{memory.clues.map(c => <li key={c}>{c}</li>)}</ul></>}
        {memory.recap?.length > 0 && <details><summary>เรื่องย่อตอนล่าสุด</summary><ul className="drama-recap">{memory.recap.toReversed().map(r => <li key={r.episode}><strong>EP.{r.episode} {r.title}</strong> {r.summary}</li>)}</ul></details>}
        <details><summary>ความจริงที่ซ่อนอยู่ (เฉลยในไคลแมกซ์)</summary><p>{bible.truth}</p></details>
      </section>
    </div>

    <section className="manual-panel" id="arc" aria-labelledby="arc-title">
      <h2 id="arc-title">แผนทั้งซีซัน ({series.total_episodes} ตอน)</h2>
      <ol className="drama-arc">{bible.arc.map((phase: EpisodePhase, i: number) => {
        const episode = byNumber.get(i + 1), state = episode?.status ?? (i + 1 < series.next_episode_number ? "READY" : "PLANNED");
        const target = episode?.status === "READY" ? `#ep-${i + 1}` : episode && episode.id === current?.id ? "#board" : null;
        const tile = <><span>{i + 1}</span><small>{episodePhaseLabels[phase]}</small></>;
        return <li key={i} className={`drama-arc-${state.toLowerCase()}`} title={`ตอนที่ ${i + 1} · ${episodePhaseLabels[phase]}${episode ? ` · ${episode.title}` : ""}`}>
          {target ? <a href={target} aria-label={`ดูตอนที่ ${i + 1}`}>{tile}</a> : tile}</li>;
      })}</ol>
      <p className="manual-muted">ตอนจบถูกล็อกไว้ตั้งแต่วันแรก: {bible.ending}</p>
    </section>

    <section className="manual-panel" id="done" aria-labelledby="done-title">
      <h2 id="done-title">ตอนที่ตัดต่อเสร็จ</h2>
      {finished.length === 0 ? <p className="manual-muted">ตอนแรกจะตัดต่อเสร็จเมื่อครบ {series.shots_per_episode} ช็อต</p> :
        <div className="drama-episodes">{finished.toReversed().map(e => <article key={e.id} id={e.review === "REJECTED" ? undefined : `ep-${e.number}`} className="drama-episode">
          {e.flow_clip_id && watchable.has(e.flow_clip_id) && <video controls playsInline preload="none" src={`/api/library/${e.flow_clip_id}/video`} aria-label={e.title} />}
          <h3>EP.{e.number} {e.title}{e.take > 1 || e.review === "REJECTED" ? ` · เวอร์ชัน ${e.take}` : ""}</h3>
          <p className="drama-meta">{e.review === "APPROVED" ? "✓ ผ่านแล้ว" : e.review === "REJECTED" ? "ไม่ผ่าน · เก็บไว้เทียบ" : "รอคุณตรวจ"}</p>
          {e.review === "REJECTED" && <form action={takeAction} className="drama-review-buttons"><input type="hidden" name="seriesId" value={series.id} />
            <input type="hidden" name="episodeId" value={e.id} /><input type="hidden" name="back" value="series" />
            <button className="manual-primary" name="op" value="CHOOSE" type="submit">เลือกเวอร์ชันนี้ (ลบเวอร์ชันอื่น)</button>
            <button className="library-link danger" name="op" value="DELETE" type="submit">ลบเวอร์ชันนี้</button></form>}
          {e.review === "PENDING" && <form action={reviewEpisodeAction} className="drama-review-buttons"><input type="hidden" name="seriesId" value={series.id} />
            <input type="hidden" name="episodeId" value={e.id} /><input type="hidden" name="back" value="series" />
            <button className="manual-primary" name="verdict" value="APPROVE" type="submit">ผ่าน</button>
            <button className="manual-secondary" name="verdict" value="REJECT" type="submit">ไม่ผ่าน ทำเวอร์ชันใหม่</button></form>}
          <p className="manual-muted">{e.summary}</p>
          {e.flow_clip_id && watchable.has(e.flow_clip_id) && <a className="drama-more" href={`/api/library/${e.flow_clip_id}/video`} download={`${series.title} EP${e.number}.mp4`}>ดาวน์โหลด MP4</a>}
          <p className="drama-meta">{e.flow_clip_id && posted.has(e.flow_clip_id) ? (watchable.has(e.flow_clip_id) ? "โพสต์แล้ว · เก็บไฟล์ไว้ดูย้อนหลัง" : <>โพสต์แล้ว · ไฟล์ถูกลบจากระบบแล้ว <RestoreCut clipId={e.flow_clip_id} /></>) : e.review === "REJECTED" ? "เทียบกับเวอร์ชันอื่นได้ที่การ์ดละคร" : e.flow_clip_id && inLibrary.has(e.flow_clip_id) ? <Link href="/drama#library">อยู่ในคลังละคร รอโพสต์ →</Link> : "ไฟล์ถูกลบจากคลังแล้ว"}</p>
        </article>)}</div>}
    </section>

    <section className="manual-panel" id="manage" aria-labelledby="manage-title">
      <h2 id="manage-title">ตั้งค่าเรื่อง</h2>
      <p className="manual-muted">{dramaGenreLabels[series.genre]} · ตอนละ {series.shots_per_episode} ช็อต · ซีนละ {seconds} วิ · {series.episodes_per_day} ตอน/วัน · ตัวเขียนบท {series.writer}
        {mainLabel && engineState.engine !== "META" ? ` · บัญชีหลัก ${mainLabel}` : ""}{series.auto_next && series.flow_account_id ? " · จบแล้วเริ่มเรื่องใหม่แนวเดิมให้เอง" : ""}</p>
      <div className="drama-controls">
        {series.status === "COMPLETED" && <form action={newStoryAction}><input type="hidden" name="id" value={series.id} />
          <button className="manual-primary" type="submit">สร้างเรื่องใหม่ (แนวเดิม)</button></form>}
        {engineState.engine !== "META" && series.status !== "ARCHIVED" && series.status !== "COMPLETED" && <form action={shotSecondsAction} className="drama-seconds"><input type="hidden" name="id" value={series.id} />
          <label className="manual-filter">ความยาวต่อซีน<select name="seconds" defaultValue={String(seconds)}>
            <option value="10">ซีนละ 10 วิ</option><option value="8">ซีนละ 8 วิ (Veo 720p)</option></select></label>
          <button className="manual-secondary" type="submit">บันทึก (ใช้ตอนถัดไป)</button></form>}
        {series.status !== "ARCHIVED" && <form action={seriesStatusAction}><input type="hidden" name="id" value={series.id} /><input type="hidden" name="status" value="ARCHIVED" />
          <button className="manual-secondary" type="submit">เก็บเข้ากรุ</button></form>}
        <form action={deleteSeriesAction} className="drama-delete"><input type="hidden" name="id" value={series.id} />
          <label className="manual-muted"><input type="checkbox" name="confirm" value="yes" required /> ยืนยันลบทั้งเรื่อง (ลบคลิปและไฟล์ทุกตอน กู้คืนไม่ได้)</label>
          <button className="manual-secondary" type="submit">ลบทั้งเรื่อง</button></form>
      </div>
    </section>
  </StudioPage>;
}
