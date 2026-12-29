import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeFlowWorker } from "@/features/flow-farm/worker-auth";
import { commandsAfter, reportSchema, snapshotSchema } from "@/features/praew-live/contract";
import { overlayToken } from "@/features/live-overlay/model";
import { ownOverlay } from "@/features/live-overlay/service";
import { productFeed, readDesired, saveReport, saveSnapshot } from "@/features/praew-live/service";
import { presenterId } from "@/features/presenter-studio/contract";
import { isBackgroundFile, PC_FILES, pcLibraryUploadUrl, pcUploadUrl, saveStudioReport, workerJobs, type PcFile } from "@/features/presenter-studio/service";
import { siteOrigin } from "@/lib/site-origin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

/**
 * 20 Dec (Lucky: Praew bridge off for now, it will be rebuilt; Vercel Hobby free quota): the bridge's poll, report and
 * snapshot calls answer at once, before any sign-in check or database read, so a bridge still running on any computer
 * costs next to nothing. Set PRAEW_BRIDGE_ENABLED=1 on Vercel to turn it back on. The OBS overlay link and the presenter
 * studio (presenters, presenter-upload) keep working.
 */
const presenterCache = new Map<string, { body: unknown; until: number }>();
/** 24 Dec (Vercel Hobby free CPU): the presenter worker reports every minute; the same report again is saved every 5 min. */
const lastReport = new Map<string, { key: string; at: number }>();
const REPORT_KEEP_MS = 5 * 60_000;
const BRIDGE_ACTIONS = new Set(["poll", "report", "snapshot"]);
const bridgePaused = (action: string) => process.env.PRAEW_BRIDGE_ENABLED !== "1" && BRIDGE_ACTIONS.has(action);
const pausedReply = () => Response.json({ error: "bridge_paused" }, { status: 503, headers: { ...headers, "Retry-After": "3600" } });

/**
 * The live bridge on the owner's PC (same computer token as the Flow worker).
 * GET poll?after=N → settings + commands with id > N + the products Praew presents (empty while "พูดถึงสินค้า" is off).
 * GET overlay → the OBS Browser Source link of the live overlay.
 * POST report / snapshot → what the show is doing.
 * Presenter studio (photo_presenter/presenter_worker.py on the same PC, same token):
 * GET presenters → the presenters the owner wants built + which one goes live.
 * POST presenters → build progress; POST presenter-upload {id, file} → a signed upload address for face/voice files.
 */
export async function GET(request: Request, context: { params: Promise<{ action: string }> }) {
  const action = (await context.params).action;
  if (bridgePaused(action)) return pausedReply();
  const auth = await authorizeFlowWorker(request);
  if (!auth.ok) return reply({ error: "unauthorized" }, auth.status);
  // The OBS setup script on the PC asks for the overlay's Browser Source link (it holds the overlay secret).
  if (action === "overlay") {
    const overlay = await ownOverlay(createAdminClient(), auth.owner);
    return reply({ url: `${siteOrigin(request)}/live-overlay?k=${overlayToken(auth.owner, overlay.secret)}`, width: 720, height: 1280 });
  }
  if (action === "presenters") {
    // 21 Dec (Vercel Hobby free CPU): the presenter worker asks about every 45 s; a warm server answers from a 2-minute
    // copy per owner. A progress report from that computer clears it, so its own changes show at once.
    const cached = presenterCache.get(auth.owner);
    if (cached && cached.until > Date.now()) return reply(cached.body);
    const body = await workerJobs(createAdminClient(), auth.owner);
    if (presenterCache.size > 1000) presenterCache.clear();
    presenterCache.set(auth.owner, { body, until: Date.now() + 2 * 60_000 });
    return reply(body);
  }
  if (action !== "poll") return reply({ error: "not_found" }, 404);
  const after = Number(new URL(request.url).searchParams.get("after") ?? 0);
  const admin = createAdminClient();
  const desired = await readDesired(admin, auth.owner);
  // On unless the owner switched "พูดถึงสินค้า" off: a sales live needs Praew to know the products from the start.
  const products = desired.settings.products !== false ? await productFeed(admin, auth.owner) : [];
  return reply({ seq: desired.seq, settings: desired.settings, commands: commandsAfter(desired, Number.isFinite(after) ? after : 0), products });
}

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (bridgePaused(action)) return pausedReply();
  const auth = await authorizeFlowWorker(request);
  if (!auth.ok) return reply({ error: "unauthorized" }, auth.status);
  let body: unknown = {};
  try { body = await request.json(); } catch { return reply({ error: "invalid_json" }, 400); }
  const admin = createAdminClient();
  try {
    if (action === "report") {
      const parsed = reportSchema.safeParse(body);
      if (!parsed.success) return reply({ error: "invalid_report", issues: parsed.error.issues.slice(0, 5).map(i => `${i.path.join(".")}: ${i.message}`) }, 400);
      await saveReport(admin, auth.owner, { ...parsed.data, receivedAt: new Date().toISOString() });
      return reply({ ok: true });
    }
    if (action === "snapshot") {
      const parsed = snapshotSchema.safeParse(body);
      if (!parsed.success) return reply({ error: "invalid_snapshot" }, 400);
      await saveSnapshot(admin, auth.owner, parsed.data.jpeg);
      return reply({ ok: true });
    }
    if (action === "presenters") {
      const key = JSON.stringify(body), last = lastReport.get(auth.owner);
      if (last && last.key === key && Date.now() - last.at < REPORT_KEEP_MS) return reply({ ok: true });
      presenterCache.delete(auth.owner);
      try { await saveStudioReport(admin, auth.owner, body); lastReport.set(auth.owner, { key, at: Date.now() }); if (lastReport.size > 1000) lastReport.clear(); }
      catch (error) { if (error instanceof Error && error.name === "ZodError") return reply({ error: "invalid_report" }, 400); throw error; }
      return reply({ ok: true });
    }
    if (action === "presenter-upload") {
      const b = body as { id?: unknown; file?: unknown };
      // shop-set previews (library) are shared by all presenters: {id: "library", file: "bg_<theme>.jpg"}
      if (b.id === "library" && typeof b.file === "string" && isBackgroundFile(b.file)) return reply({ url: await pcLibraryUploadUrl(admin, auth.owner, b.file) });
      if (!presenterId.safeParse(b.id).success || !PC_FILES.includes(b.file as PcFile)) return reply({ error: "invalid_upload" }, 400);
      return reply({ url: await pcUploadUrl(admin, auth.owner, b.id as string, b.file as PcFile) });
    }
    return reply({ error: "not_found" }, 404);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "failed" }, 500);
  }
}
