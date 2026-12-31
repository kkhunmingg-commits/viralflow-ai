import { createHash } from "node:crypto";
import { z } from "zod";
import { after } from "next/server";
import { secondaryPaused, tickDue, TICK_MS } from "@/lib/tick-throttle";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeFlowWorker } from "@/features/flow-farm/worker-auth";
import { claimSchema, clipRefSchema, completeSchema, exhaustedSchema, failSchema, loginStateSchema, progressSchema } from "@/features/flow-farm/contracts";
import { claimClip, clipUploadUrl, completeClip, failClip, finishWithoutCredits, markExhausted, reopenMissedClip, reportProgress, setLoginState, workerAccounts } from "@/features/flow-farm/service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Drama Studio cuts episodes (ffmpeg) in the background of the worker's poll.
// 4 Dec: maxDuration comes from the project default (300 s); a per-route value splits the build into more functions than Vercel Hobby allows (12).

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const KNOWN = new Set(["FLOW_ACCOUNT_UNAVAILABLE", "PRODUCT_IMAGE_UNAVAILABLE", "CLIP_NOT_GENERATING", "UPLOADED_VIDEO_MISSING", "INVALID_MP4",
  "CHECKSUM_MISMATCH", "NOT_PORTRAIT_9_16", "DUPLICATE_VIDEO", "CLIP_NOT_RECOVERABLE", "PRODUCT_CLIP_NOT_FOUND",
  "PHONE_JOB_NOT_FOUND", "CLIP_NOT_IN_LIBRARY", "VIDEO_UNAVAILABLE", "PHONE_NOT_PAIRED", "PHONE_LIVE", "PHONE_ACCOUNT_UNKNOWN", "PLAN_RUNNING"]);
const cutDoneSchema = z.object({ jobId: z.uuid(), clipId: z.uuid(), ok: z.boolean(), error: z.string().max(300).optional(), sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  bytes: z.number().int().positive().max(500_000_000).optional(), durationSeconds: z.number().positive().max(600).optional(), width: z.number().int().positive().max(4096).optional(),
  height: z.number().int().positive().max(4096).optional(), localPath: z.string().max(500).optional() });
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const accountsCache = new Map<string, { body: unknown; until: number }>();
/**
 * 25 Dec (Vercel Hobby free CPU): POSTING_HOST (https origin of the second, free host that runs this same app) takes the
 * PC workers' and extensions' posting calls off Vercel. Unset (the default) or invalid: everything stays here.
 */
function postingHost(owner: string) {
  // POSTING_HOST_OWNERS (optional, comma-separated account ids): only these accounts' computers move.
  const only = (process.env.POSTING_HOST_OWNERS ?? "").split(",").map(id => id.trim()).filter(Boolean);
  if (only.length && !only.includes(owner)) return "";
  const value = (process.env.POSTING_HOST ?? "").trim();
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && url.pathname === "/" ? url.origin : ""; } catch { return ""; }
}
let bundleCache: { body: { version: string } & Record<string, unknown>; until: number } | null = null;

/**
 * 30 Dec: ViralFlow Phone, the app that posts from the phone itself. phone-pair trades a code from /phones for the phone's own
 * token; with that token only the calls in phone-app.ts work. null: a computer is calling, go on as before.
 */
async function phoneApp(request: Request, action: string) {
  const pairing = request.method === "POST" && action === "phone-pair";
  if (!pairing && !(request.headers.get("authorization") ?? "").startsWith("Bearer vfp_")) return null;
  try {
    const { authorizePhone, pairPhone, phonePairSchema } = await import("@/features/phone-usb/phone-auth");
    if (pairing) {
      const { enforceRateLimit } = await import("@/lib/security/rate-limit");
      const from = createHash("sha256").update((request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim()).digest("hex");
      await enforceRateLimit({ scope: "phone-pair", keyHash: from, limit: 10, windowSeconds: 60 });
      const input = phonePairSchema.parse(await request.json().catch(() => null)), admin = createAdminClient();
      const paired = await pairPhone(admin, input);
      if (!paired) return reply({ error: "code_not_valid" }, 404);
      // On the /phones list at once, where the owner fills in its accounts or takes it off again.
      const { syncPhoneDevices } = await import("@/features/phone-usb/service");
      await syncPhoneDevices(admin, paired.owner, [{ serial: input.serial, model: input.model ?? null, connected: true }], new Date(), input.serial);
      const { siteOrigin } = await import("@/lib/site-origin");
      // The app shows which account it was paired with. Only a caller that held a working code gets here.
      const account = (await admin.auth.admin.getUserById(paired.owner).catch(() => null))?.data.user?.email ?? null;
      return reply({ token: paired.token, account, addresses: [...new Set([postingHost(paired.owner), siteOrigin(request)].filter(address => address.startsWith("https:")))] });
    }
    const phone = await authorizePhone(request, createAdminClient);
    if (!phone) return reply({ error: "unauthorized" }, 401);
    // 31 Dec: a clip a computer made for this phone's plan, from the PC's own disk (phone-files.ts).
    if (request.method === "GET" && action === "phone-file") {
      const jobId = z.uuid().parse(new URL(request.url).searchParams.get("jobId"));
      const file = await (await import("@/features/phone-usb/phone-practice")).keepClipFile(createAdminClient(), phone, jobId);
      return file ? new Response(new Uint8Array(file), { headers: { ...headers, "Content-Type": "video/mp4", "Content-Length": String(file.byteLength) } }) : reply({ error: "not_found" }, 404);
    }
    const { phoneAppCall, phoneAppState } = await import("@/features/phone-usb/phone-app");
    const answer = request.method === "GET"
      ? action === "phone-state" ? await phoneAppState(createAdminClient(), phone, Number(request.headers.get("x-phone-agent")) || 0, Date.now(), /\bmetaCheck\b/.test(request.headers.get("x-phone-kinds") ?? ""), /\bkeepClip\b/.test(request.headers.get("x-phone-kinds") ?? "")) : { body: { error: "forbidden" }, status: 403 }
      : await phoneAppCall(createAdminClient(), phone, action, await request.json().catch(() => ({})));
    return reply(answer.body, answer.status);
  } catch (error) {
    if (error && typeof error === "object" && "issues" in error) return reply({ error: "invalid_request" }, 400);
    if (error instanceof Error && error.name === "RequestSecurityError") return reply({ error: "too_many" }, 429);
    const code = error instanceof Error ? error.message : "";
    return KNOWN.has(code) ? reply({ error: code }, 409) : reply({ error: "server_error" }, 500);
  }
}

/** Endpoints for each owner's local Flow worker (workers/flow-browser/farm.mjs). The token decides whose queue it serves. */
export async function GET(request: Request, context: { params: Promise<{ action: string }> }) {
  const viaPhone = await phoneApp(request, (await context.params).action);
  if (viaPhone) return viaPhone;
  const auth = await authorizeFlowWorker(request);
  if (!auth.ok) return reply({ error: "unauthorized" }, auth.status);
  const action = (await context.params).action;
  if (action === "worker-files") {
    // 20 Dec (Vercel Hobby free CPU): the same files for every computer until the next deploy; a warm server builds the
    // bundle once every 10 minutes instead of on each computer's 10-minute update check.
    if (!bundleCache || bundleCache.until < Date.now()) {
      const { workerBundle } = await import("@/features/flow-farm/installer");
      bundleCache = { body: await workerBundle(), until: Date.now() + 10 * 60_000 };
    }
    // 25 Dec (Vercel Hobby free CPU): a computer that already runs this version gets the version alone (not ~0.5 MB of
    // files every 20 minutes), and every answer names the second, free host for posting calls when one is set.
    const postHost = postingHost(auth.owner);
    if (new URL(request.url).searchParams.get("have") === bundleCache.body.version) return reply({ version: bundleCache.body.version, postHost });
    return reply({ ...bundleCache.body, postHost });
  }
  if (action === "tick") {
    // 28 Dec: Vercel hands the round work to the owner's PC (lib/pc-ticks.ts), which may run newer rules.
    if (process.env.VF_POSTING_ONLY !== "1") return reply({ ticked: false });
    after(() => import("@/features/product-links/service").then(m => m.tickProductClips(createAdminClient(), auth.owner)).catch(() => {}));
    return reply({ ticked: true });
  }
  if (action === "product-lookups") {
    // Product pages Shopee/Lazada would not show the server: the worker opens them in its own Chrome.
    const { claimProductLookups } = await import("@/features/product-links/service");
    return reply({ lookups: await claimProductLookups(createAdminClient(), auth.owner) });
  }
  if (action === "library") {
    // 9 Dec: finished product clips for the computer's clip library (D:), and cloud copies that are no longer needed go.
    // 14 Dec: and clips the computer should delete from its own drive (posted, or deleted in ViralFlow).
    const { freeCloudCopies, pendingLocalClips, pendingLocalRemovals } = await import("@/features/affiliate/library");
    const admin = createAdminClient();
    after(() => freeCloudCopies(admin, auth.owner).catch(() => {}));
    const [clips, remove] = await Promise.all([pendingLocalClips(admin, auth.owner), pendingLocalRemovals(admin, auth.owner).catch(() => [])]);
    return reply({ clips, remove });
  }
  if (action === "presenters") {
    // The owner's computer turns a ready AI LIVE presenter into a lip-sync bundle: ?id= gives its takes' links.
    const service = await import("@/features/ai-live/presenter-service");
    if (service.aiLivePaused()) return reply({ presenters: [] }); // 25 Dec: AI LIVE paused (Lucky)
    const id = new URL(request.url).searchParams.get("id");
    const admin = createAdminClient();
    if (!id) return reply({ presenters: await service.readyPresenters(admin, auth.owner) });
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "not_found" }, 404);
    try { return reply({ presenter: await service.presenterDownloads(admin, auth.owner, id) }); }
    catch (error) { return reply({ error: error instanceof Error ? error.message : "failed" }, 404); }
  }
  if (action !== "accounts") return reply({ error: "not_found" }, 404);
  const admin = createAdminClient();
  // The worker polls every minute, which makes it a free clock for pulling clip stats from TikTok (hourly per account).
  // 20 Dec (Vercel Hobby free CPU): at most every 10 min per owner (it ran on every check; each account syncs hourly anyway).
  if (!secondaryPaused() && tickDue("tiktokStats", auth.owner, 10 * 60_000)) after(() => import("@/features/flow-farm/learning-store").then(m => m.syncStaleAccounts(admin, auth.owner)).catch(() => {}));
  // The same poll drives Drama Studio: queue each series' next shot, take finished shots' last frames, cut episodes.
  if (!secondaryPaused() && tickDue("drama", auth.owner, TICK_MS.drama)) after(() => import("@/features/drama/service").then(m => m.tickOwner(admin, auth.owner)).catch(() => {}));
  // And product clips from pasted Shopee/Lazada links: requeue failed takes, cut finished ones, advance posting.
  if (tickDue("productClips", auth.owner, TICK_MS.productClips)) after(() => import("@/features/product-links/service").then(m => m.tickProductClips(admin, auth.owner)).catch(() => {}));
  // And AI LIVE presenters: face take, then the talking and idle takes that start from it.
  if (tickDue("presenters", auth.owner, TICK_MS.presenters)) after(() => import("@/features/ai-live/presenter-service").then(m => m.tickPresenters(admin, auth.owner)).catch(() => {}));
  // And the channel's AI girl: keep finished candidate faces as pictures, retry failed ones.
  if (tickDue("girl", auth.owner, TICK_MS.girl)) after(() => import("@/features/channel-girl/service").then(m => m.tickGirl(admin, auth.owner)).catch(() => {}));
  // 25 Dec (Vercel Hobby free CPU, Supabase free egress): an owner's computers check within seconds of each other; the
  // answer is kept 60 s per owner so the second one costs no database reads. The background work above still runs.
  const agentRev = Number(request.headers.get("x-phone-agent")) || 0;
  const cacheKey = `${auth.owner}|${agentRev}|${request.headers.get("x-flow-cut") === "1"}|${request.headers.get("x-flow-lookups") === "1"}`;
  const cached = accountsCache.get(cacheKey);
  if (cached && cached.until > Date.now()) return reply(cached.body);
  // 9 Dec (Lucky): while Meta AI alone makes the clips (Chrome extension), the PC's Flow worker gets no Google account.
  const { clipEngine, googleMakesClips } = await import("@/features/flow-farm/meta-ai");
  // 14 Dec phone mode rides on this same check: phones, their accounts and queued phone posts (only for owners with phones).
  const [accounts, phone] = await Promise.all([workerAccounts(admin, auth.owner),
    import("@/features/phone-usb/service").then(m => m.workerPhoneState(admin, auth.owner, agentRev)).catch(() => null)]);
  const flow = googleMakesClips((await clipEngine(admin, auth.owner)).engine) ? accounts : [];
  // 20 Dec (Lucky: Vercel's free CPU): a worker that can cut clips (newer copies say so) gets told when one waits for it.
  const canCut = request.headers.get("x-flow-cut") === "1";
  if (canCut && tickDue("pcCut", auth.owner, 10 * 60_000)) after(() => import("@/features/product-links/service").then(m => m.notePcCutWorker(admin, auth.owner)).catch(() => {}));
  const cut = canCut && await import("@/features/product-links/service").then(m => m.pcCutWaiting(admin, auth.owner)).catch(() => false);
  // 24 Dec (Vercel Hobby free CPU): a worker that says so reads Shopee/Lazada pages only when this check says one waits,
  // instead of asking product-lookups every 2 minutes (that was half of all its calls).
  const lookups = request.headers.get("x-flow-lookups") === "1"
    && await import("@/features/product-links/service").then(m => m.productLookupWaiting(admin, auth.owner)).catch(() => true);
  // 25 Dec (Lucky: posting earns the money): an auto-post run, a scheduled post or phone posts keep the worker's fast pace.
  const posting = request.headers.get("x-flow-lookups") === "1"
    && await import("@/features/affiliate/posting-active").then(m => m.postingActive(admin, auth.owner)).catch(() => true);
  // 31 Dec: finished clips a phone's plan waits for: the computer that has the file sends it (POST plan-clip).
  const send = await import("@/features/phone-usb/app-plan").then(m => m.clipsToSend(admin, auth.owner)).catch(() => []);
  // 31 Dec: the owner's answers on which phones may be used (remembered by the server: no database read).
  const phonesUse = await import("@/features/phone-usb/phone-use").then(async m => m.answers(await m.readPhoneUses(admin, auth.owner))).catch(() => ({}));
  const body = { accounts: flow, ...(phone ? { phone } : {}), ...(Object.keys(phonesUse).length ? { phonesUse } : {}), ...(cut ? { cut: true } : {}), ...(lookups ? { lookups: true } : {}), ...(posting ? { posting: true } : {}), ...(send.length ? { send } : {}) };
  // Queued phone posts are never served from the copy.
  if (accountsCache.size > 1000) accountsCache.clear();
  if (!phone?.jobs?.length) accountsCache.set(cacheKey, { body, until: Date.now() + 60_000 });
  return reply(body);
}

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const viaPhone = await phoneApp(request, (await context.params).action);
  if (viaPhone) return viaPhone;
  const auth = await authorizeFlowWorker(request);
  if (!auth.ok) return reply({ error: "unauthorized" }, auth.status);
  const { action } = await context.params;
  if (action === "plan-clip") {
    // The mp4 itself, only for a clip the owner's running plan waits for; kept on this PC's disk, never in Supabase.
    try {
      const size = Number(request.headers.get("content-length"));
      const { clipArrived } = await import("@/features/phone-usb/app-plan"), { MAX_CLIP_BYTES } = await import("@/features/phone-usb/phone-files");
      if (!(size > 0 && size <= MAX_CLIP_BYTES)) return reply({ error: "invalid_request" }, 413);
      const ok = await clipArrived(createAdminClient(), auth.owner, z.uuid().parse(new URL(request.url).searchParams.get("clipId")), async () => new Uint8Array(await request.arrayBuffer()));
      if (ok) accountsCache.clear();
      return ok ? reply({ ok: true }) : reply({ error: "not_found" }, 404);
    } catch (error) { console.error("[phone] plan clip", error); return reply({ error: "clip_not_saved" }, 409); }
  }
  let body: unknown = {};
  try { body = await request.json(); } catch { body = {}; }
  const admin = createAdminClient(), owner = auth.owner;
  try {
    switch (action) {
      // A worker without self-update (the 31 Oct copy kept coming back after reboots) cannot see finished clips and
      // spends 10 credits per clip for nothing: it gets no new clips, only the self-updating worker does.
      case "claim": if (!request.headers.get("x-flow-worker")) {
          // Tell the clip page, so a stuck queue says why instead of looking idle.
          await reportProgress(admin, owner, { stage: "IDLE", detail: "WORKER_OUTDATED" }).catch(() => {});
          return reply({ error: "WORKER_OUTDATED" }, 409);
        }
        return reply({ clip: await claimClip(admin, owner, claimSchema.parse(body).flowAccountId) });
      case "cut-claim": {
        const { claimPcCut } = await import("@/features/product-links/service");
        // 31 Dec: the worker lists the takes already in its shot cache (no download needed for those).
        const have = Array.isArray((body as { have?: unknown })?.have) ? ((body as { have: unknown[] }).have).filter((v): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)).slice(0, 500) : undefined;
        return reply({ cut: await claimPcCut(admin, owner, new Date(), have) });
      }
      case "cut-done": {
        const input = cutDoneSchema.parse(body);
        const { finishPcCut } = await import("@/features/product-links/service");
        return reply(await finishPcCut(admin, owner, input));
      }
      case "upload-url": return reply(await clipUploadUrl(admin, owner, clipRefSchema.parse(body).clipId));
      case "complete": {
        const done = await completeClip(admin, owner, completeSchema.parse(body));
        // A finished drama shot lets the series queue its next shot straight away.
        if (!secondaryPaused()) after(() => import("@/features/drama/service").then(m => m.tickOwner(admin, owner)).catch(() => {}));
        after(() => import("@/features/product-links/service").then(m => m.tickProductClips(admin, owner)).catch(() => {}));
        after(() => import("@/features/ai-live/presenter-service").then(m => m.tickPresenters(admin, owner)).catch(() => {}));
        after(() => import("@/features/channel-girl/service").then(m => m.tickGirl(admin, owner)).catch(() => {}));
        return reply(done);
      }
      case "fail": {
        const input = failSchema.parse(body);
        await failClip(admin, owner, input);
        // A drama shot the repair account cannot make goes back to the series' main account.
        if (input.notStarted) await import("@/features/drama/service").then(m => m.fallBackToMainAccount(admin, owner, input.clipId, input.reason)).catch(() => {});
        return reply({ ok: true });
      }
      case "exhausted": await markExhausted(admin, owner, exhaustedSchema.parse(body).flowAccountId); return reply({ ok: true });
      case "login": await setLoginState(admin, owner, loginStateSchema.parse(body)); return reply({ ok: true });
      case "reopen": await reopenMissedClip(admin, owner, clipRefSchema.parse(body).clipId); return reply({ ok: true });
      case "progress": await reportProgress(admin, owner, progressSchema.parse(body)); return reply({ ok: true });
      case "finish": {
        // Google is out of credits for today, but Meta AI (no credit limit) still makes the queued clips: skip nothing.
        const { clipEngine, skipWhenGoogleIsOut } = await import("@/features/flow-farm/meta-ai");
        if (!skipWhenGoogleIsOut((await clipEngine(admin, owner)).engine)) return reply({ skipped: 0 });
        return reply(await finishWithoutCredits(admin, owner));
      }
      case "product-lookup": {
        const { lookupResultSchema } = await import("@/features/product-links/browser-lookup");
        const { finishProductLookup } = await import("@/features/product-links/service");
        return reply(await finishProductLookup(admin, owner, lookupResultSchema.parse(body)));
      }
      case "library-saved": {
        const { freeCloudCopies, markSavedLocally, savedLocallySchema } = await import("@/features/affiliate/library");
        const done = await markSavedLocally(admin, owner, savedLocallySchema.parse(body));
        after(() => freeCloudCopies(admin, owner).catch(() => {}));
        return reply(done);
      }
      case "library-removed": {
        const { markRemovedLocally, removedLocallySchema } = await import("@/features/affiliate/library");
        return reply(await markRemovedLocally(admin, owner, removedLocallySchema.parse(body)));
      }
      // Phone mode (workers/phone-usb): sent only when the phones changed, a job moves on, or a clip is missing on the PC.
      case "phone-devices": {
        const [{ phoneDevicesSchema }, { syncPhoneDevices }] = await Promise.all([import("@/features/phone-usb/contracts"), import("@/features/phone-usb/service")]);
        const devices = await syncPhoneDevices(admin, owner, phoneDevicesSchema.parse(body).devices);
        return reply({ devices: devices.map(device => ({ serial: device.serial, accounts: device.accounts })) });
      }
      // 31 Dec: may this computer use the phones on its cables? Asked when they change, not on every check (phone-use.ts).
      case "phone-use": {
        const [{ phoneUseSchema }, { askPhoneUse }] = await Promise.all([import("@/features/phone-usb/contracts"), import("@/features/phone-usb/phone-use")]);
        return reply({ phones: await askPhoneUse(admin, owner, phoneUseSchema.parse(body).phones) });
      }
      case "phone-status": {
        const [{ phoneStatusSchema }, { savePhoneStatus }] = await Promise.all([import("@/features/phone-usb/contracts"), import("@/features/phone-usb/service")]);
        await savePhoneStatus(admin, owner, phoneStatusSchema.parse(body));
        return reply({ ok: true });
      }
      case "phone-job": {
        const [{ phoneJobUpdateSchema }, { updatePhoneJob }] = await Promise.all([import("@/features/phone-usb/contracts"), import("@/features/phone-usb/service")]);
        const update = phoneJobUpdateSchema.parse(body);
        // 30 Dec: the phone's own app started something there since this computer got its list: the job stays in line.
        if (update.status === "RUNNING" && await (await import("@/features/phone-usb/phone-shared")).appHasPhone(admin, owner, update.jobId).catch(() => false)) return reply({ ok: false });
        return reply(await updatePhoneJob(admin, owner, update));
      }
      // 30 Dec: the website copy on the PC queued a phone app's job or took the phone off (phone-memory.ts). Its own token only.
      case "phone-changed": {
        if (request.headers.get("authorization")?.slice(7).trimStart().startsWith("vfw_")) return reply({ error: "forbidden" }, 403);
        const input = z.object({ owner: z.uuid(), serial: z.string().max(80) }).parse(body);
        (await import("@/features/phone-usb/phone-memory")).forgetPhone(input.owner, input.serial);
        return reply({ ok: true });
      }
      // 31 Dec: tries the way of a computer's clip to the phone without a plan: keep one file, or check a kept one. Practice only,
      // the PC's own token only.
      case "phone-keep-test": {
        if (request.headers.get("authorization")?.slice(7).trimStart().startsWith("vfw_")) return reply({ error: "forbidden" }, 403);
        const input = z.object({ owner: z.uuid(), serial: z.string().max(80), clipId: z.uuid().optional(), check: z.uuid().optional(), remove: z.uuid().optional(), quota: z.iso.date().optional() }).parse(body), phone = { owner: input.owner, serial: input.serial };
        const practice = await import("@/features/phone-usb/phone-practice");
        if (input.quota) return reply({ quota: await practice.setPhoneQuota(admin, phone, input.quota) });
        if (input.remove) return reply({ removed: await practice.removePractice(admin, phone, input.remove) }); // the same as เอาออก on the phone page: only one still waiting
        if (input.check) return reply({ jobId: (await practice.queuePracticeCheck(admin, phone, input.check)).id });
        return input.clipId ? reply({ jobId: await practice.queueKeepTest(admin, phone, input.clipId) }) : reply({ error: "invalid_request" }, 400);
      }
      // 31 Dec: the whole plan "คอมทำคลิป มือถือโพสต์" with one finished clip, practice only; the PC's own token only.
      case "phone-plan-test": {
        if (request.headers.get("authorization")?.slice(7).trimStart().startsWith("vfw_")) return reply({ error: "forbidden" }, 403);
        const input = z.object({ owner: z.uuid(), serial: z.string().max(80), start: z.object({ clipId: z.uuid(), accounts: z.array(z.string().min(1).max(80)).min(1).max(2), socials: z.array(z.string().regex(/^(shopee|facebook|instagram|youtube):.{1,80}$/)).max(8).default([]) }).optional(), stop: z.literal(true).optional() }).parse(body);
        const plans = await import("@/features/phone-usb/app-plan");
        if (input.start) return reply({ planId: (await plans.startTrialPlan(admin, input.owner, { serial: input.serial, ...input.start })).id });
        const plan = (await plans.readAppPlans(admin, input.owner)).plans[input.serial];
        if (!plan?.testClip) return reply({ plan: null }); // the owner's own plans are not touched from here
        if (input.stop) { await plans.stopAppPlan(admin, input.owner, input.serial); return reply({ ok: true }); }
        return reply({ plan: { ...plan, items: plan.items.map(i => ({ ...i, product: i.product?.title })) } });
      }
      case "phone-dump": {
        const [{ phoneDumpSchema }, { savePhoneDump }] = await Promise.all([import("@/features/phone-usb/contracts"), import("@/features/phone-usb/service")]);
        await savePhoneDump(admin, owner, phoneDumpSchema.parse(body));
        return reply({ ok: true });
      }
      case "phone-hold": {
        const [{ phoneJobRefSchema }, { phoneJobHeld }] = await Promise.all([import("@/features/phone-usb/contracts"), import("@/features/phone-usb/service")]);
        return reply(await phoneJobHeld(admin, owner, phoneJobRefSchema.parse(body).jobId));
      }
      case "phone-clip": {
        const [{ phoneJobRefSchema }, { phoneJobClipUrl }] = await Promise.all([import("@/features/phone-usb/contracts"), import("@/features/phone-usb/service")]);
        return reply(await phoneJobClipUrl(admin, owner, phoneJobRefSchema.parse(body).jobId));
      }
      default: return reply({ error: "not_found" }, 404);
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (KNOWN.has(code)) return reply({ error: code }, 409);
    if (error && typeof error === "object" && "issues" in error) return reply({ error: "invalid_request" }, 400);
    return reply({ error: "server_error" }, 500);
  }
}
