import { after, NextResponse, type NextRequest } from "next/server";
import { secondaryPaused, tickDue, TICK_MS } from "@/lib/tick-throttle";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { POST_PLATFORMS, type PostPlatform } from "@/features/social-publish/config";
import { nextBrowserPost, reportBrowserPost } from "@/features/product-links/service";
import { siteOrigin } from "@/lib/site-origin";

/**
 * The ViralFlow Chrome extension asks here for the next clip to post from the user's own Chrome (GET), and says how it
 * went (POST). The user's ViralFlow sign-in comes with the request (the extension has this site's host permission).
 * Only ViralFlow's own pages or a Chrome extension may call it: a web page elsewhere can neither send its Origin as one
 * nor read the answer, and the extension's own header cannot be sent from another site without a CORS preflight,
 * which this route never approves.
 */
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };
const allowedOrigin = (request: NextRequest) => {
  if (request.headers.get("x-viralflow-extension") !== "1") return false;
  const origin = request.headers.get("origin");
  return !origin || origin === siteOrigin(request) || /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
};
async function signedIn(request: NextRequest) {
  // 25 Dec (Vercel Hobby free CPU): on the second, free posting host the extension has no sign-in cookie; it sends the
  // worker token of the clip maker on the same computer instead (the same owner, see farm.mjs /post-host).
  if ((request.headers.get("authorization") ?? "").startsWith("Bearer ")) {
    const { authorizeFlowWorker } = await import("@/features/flow-farm/worker-auth");
    const auth = await authorizeFlowWorker(request);
    return auth.ok ? auth.owner : null;
  }
  const { data, error } = await (await createClient()).auth.getUser();
  return error || !data.user ? null : data.user.id;
}

export async function GET(request: NextRequest) {
  if (!allowedOrigin(request)) return NextResponse.json({ ok: false }, { status: 403, headers: noStore });
  const owner = await signedIn(request);
  if (!owner) return NextResponse.json({ ok: false, signedIn: false }, { status: 401, headers: noStore });
  try {
    const admin = createAdminClient();
    const task = await nextBrowserPost(admin, owner);
    // 9 Dec (Lucky): the same check hands an idle extension (?meta=1) its next clip to make on Meta AI, so Meta AI
    // adds no calls of its own. An older extension never asks and gets nothing.
    let meta = null;
    // 30 Dec (Lucky: Meta AI checks its own clips): an extension that can check (?check=1) first gets a finished auto-post
    // clip to check, when one waits; then the next clip to make. Same request.
    let check = null;
    if (request.nextUrl.searchParams.get("meta") === "1" && request.nextUrl.searchParams.get("check") === "1")
      check = await import("@/features/affiliate/meta-check").then(m => m.claimMetaCheck(admin, owner, new Date(), (request.nextUrl.searchParams.get("have") ?? "").split(".").filter(id => /^[0-9a-f]{8}$/.test(id)).slice(0, 200))).catch(error => { console.error("[social-post/browser] check claim failed", error); return null; });
    if (request.nextUrl.searchParams.get("meta") === "1" && !check) {
      const { claimMetaClip } = await import("@/features/flow-farm/meta-ai");
      meta = await claimMetaClip(admin, owner).catch(error => { console.error("[social-post/browser] meta claim failed", error); return null; });
      // 11 Dec: with Meta AI as the main maker the PC worker may be off, so an idle extension's regular check also moves
      // drama series on (queues their next shot). Same request, no extra calls.
      if (!meta && !secondaryPaused() && tickDue("drama", owner, TICK_MS.drama)) after(() => import("@/features/drama/service").then(m => m.tickOwner(admin, owner)).catch(() => {}));
      // 13 Dec (Lucky: had to refresh the page): a product clip whose take failed is queued again only by a tick; with the
      // product-clips page closed nothing ticked it. The idle extension's regular check ticks it too (same request).
      if (!meta && tickDue("productClips", owner, TICK_MS.productClips)) after(() => import("@/features/product-links/service").then(m => m.tickProductClips(admin, owner)).catch(() => {}));
    }
    // 30 Dec: nothing to check or make: an extension that can (?photo=1) reads a ranked product's listing photos, or has
    // Meta AI pick the plainest one (photo-pick.ts; off until proven). Same request.
    let photo = null;
    if (!check && !meta && request.nextUrl.searchParams.get("meta") === "1" && request.nextUrl.searchParams.get("photo") === "1")
      photo = await import("@/features/affiliate/photo-pick").then(m => m.claimPhotoWork(admin, owner)).catch(error => { console.error("[social-post/browser] photo claim failed", error); return null; });
    // 17 Dec (Lucky): the same check hands an idle extension one made clip to find in Shopee Affiliate (no extra calls).
    let shopee = null;
    if (request.nextUrl.searchParams.get("shopee") === "1")
      shopee = await import("@/features/product-links/service").then(m => m.claimShopeeLookup(admin, owner)).catch(error => { console.error("[social-post/browser] shopee claim failed", error); return null; });
    // 20 Dec 20:48 (Lucky): before each round of the multi-account auto-post, this Chrome reads the TikTok showcase again.
    const showcase = await import("@/features/affiliate/rotation").then(m => m.rotationWantsShowcase(admin, owner)).catch(() => false);
    // 25 Dec (Lucky: posting earns the money): while posting is going on, the extension looks again in 5 min (idle: 20 min).
    const posting = await import("@/features/affiliate/posting-active").then(m => m.postingActive(admin, owner)).catch(() => true);
    return NextResponse.json({ ok: true, signedIn: true, task, meta, shopee, ...(check ? { check } : {}), ...(photo ? { photo } : {}), ...(showcase ? { showcase: true } : {}), ...(posting ? { posting: true } : {}) }, { headers: noStore });
  } catch (error) {
    console.error("[social-post/browser] next failed", error);
    return NextResponse.json({ ok: false, signedIn: true, task: null }, { status: 500, headers: noStore });
  }
}

const reportSchema = z.object({
  jobId: z.uuid(),
  platform: z.enum(POST_PLATFORMS as [PostPlatform, ...PostPlatform[]]),
  ok: z.boolean(),
  url: z.string().max(500).nullish(),
  error: z.string().max(300).regex(/^[A-Z_]+(:[\s\S]*)?$/).nullish(),
});
export async function POST(request: NextRequest) {
  if (!allowedOrigin(request)) return NextResponse.json({ ok: false }, { status: 403, headers: noStore });
  const owner = await signedIn(request);
  if (!owner) return NextResponse.json({ ok: false }, { status: 401, headers: noStore });
  const body = await request.json().catch(() => null) as { meta?: unknown } | null;
  if (body && typeof body === "object" && "meta" in body) return metaReport(owner, body.meta, request.headers.get("origin"));
  if (body && typeof body === "object" && "check" in body) return checkReport(owner, (body as { check?: unknown }).check);
  if (body && typeof body === "object" && "photo" in body) return photoReport(owner, (body as { photo?: unknown }).photo);
  if (body && typeof body === "object" && "shopee" in body) return shopeeReport(owner, (body as { shopee?: unknown }).shopee);
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400, headers: noStore });
  try {
    const saved = await reportBrowserPost(createAdminClient(), owner, parsed.data.jobId, parsed.data);
    return NextResponse.json({ ok: saved }, { headers: noStore });
  } catch (error) {
    console.error("[social-post/browser] report failed", error);
    return NextResponse.json({ ok: false }, { status: 500, headers: noStore });
  }
}

/** The extension's steps for a clip it makes on Meta AI: an upload slot, the finished file, a failure, or the sign-in it saw. */
async function metaReport(owner: string, input: unknown, origin: string | null) {
  const { extensionId, metaReportSchema } = await import("@/features/flow-farm/meta-ai-contracts");
  const parsed = metaReportSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  const report = parsed.data, admin = createAdminClient();
  const meta = await import("@/features/flow-farm/meta-ai");
  const farm = await import("@/features/flow-farm/service");
  try {
    if (report.action === "login") {
      await meta.setMetaLogin(admin, owner, { state: report.state, note: report.note ?? null });
      return NextResponse.json({ ok: true }, { headers: noStore });
    }
    await meta.assertMetaClip(admin, owner, report.clipId);
    if (report.action === "presenter-face") return NextResponse.json({ ok: true, url: await meta.presenterFaceLink(admin, owner, report.clipId) }, { headers: noStore });
    if (report.action === "upload-url") return NextResponse.json({ ok: true, ...await farm.clipUploadUrl(admin, owner, report.clipId) }, { headers: noStore });
    if (report.action === "complete") {
      const done = await farm.completeClip(admin, owner, report);
      after(() => meta.clearMetaPause(admin, owner).catch(() => {}));
      const id = extensionId(origin);
      if (id) after(() => meta.noteMadeBy(admin, owner, id).catch(() => {}));
      // A finished drama shot, product take or presenter take moves its series/clip/presenter on, as after Flow.
      if (!secondaryPaused()) after(() => import("@/features/drama/service").then(m => m.tickOwner(admin, owner)).catch(() => {}));
      after(() => import("@/features/product-links/service").then(m => m.tickProductClips(admin, owner)).catch(() => {}));
      after(() => import("@/features/ai-live/presenter-service").then(m => m.tickPresenters(admin, owner)).catch(() => {}));
      return NextResponse.json({ ok: true, ...done }, { headers: noStore });
    }
    const ownBrowser = /^META_(NO_VIDEO|LOGIN)/.test(report.reason) && await meta.handToWorkingBrowser(admin, owner, report.clipId, report.reason, extensionId(origin));
    // 30 Dec (coordinator): Meta's quota answer pauses making until it ends; the take waits in the queue, unblamed.
    if (!ownBrowser && /^META_LIMIT/.test(report.reason)) await meta.pauseForLimit(admin, owner, report.clipId, report.reason);
    else if (!ownBrowser) {
      const noVideo = /^META_NO_VIDEO/.test(report.reason);
      const before = noVideo ? ((await admin.from("flow_clips").select("error").eq("owner_id", owner).eq("id", report.clipId).maybeSingle()).data as { error: string | null } | null)?.error ?? null : null;
      await farm.failClip(admin, owner, { clipId: report.clipId, reason: report.reason, notStarted: report.notStarted });
      // Before the ticks below read the queue.
      if (noVideo) await meta.pauseForNoVideo(admin, owner, report.clipId, report.reason, before);
      // Signed out of Meta AI: stop claiming until the owner presses "ลองใหม่" (or an hour passes).
      if (/^META_LOGIN/.test(report.reason)) await meta.setMetaLogin(admin, owner, { state: "FAILED", note: report.reason });
    }
    if (!secondaryPaused()) after(() => import("@/features/drama/service").then(m => m.tickOwner(admin, owner)).catch(() => {}));
    after(() => import("@/features/product-links/service").then(m => m.tickProductClips(admin, owner)).catch(() => {}));
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : "server_error";
    if (/^[A-Z_]+$/.test(code)) return NextResponse.json({ ok: false, error: code }, { status: 409, headers: noStore });
    console.error("[social-post/browser] meta report failed", error);
    return NextResponse.json({ ok: false, error: "server_error" }, { status: 500, headers: noStore });
  }
}

/** 17 Dec: what the extension's background Shopee Affiliate lookup found for a clip. */
const shopeeReportSchema = z.object({ job: z.uuid(), result: z.object({ ok: z.boolean().optional(), error: z.string().max(200).optional(), match: z.unknown().optional(), seen: z.number().int().optional(), paying: z.number().int().optional() }) });
async function shopeeReport(owner: string, input: unknown) {
  const parsed = shopeeReportSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400, headers: noStore });
  try {
    const { reportShopeeLookup } = await import("@/features/product-links/service");
    const saved = await reportShopeeLookup(createAdminClient(), owner, parsed.data.job, parsed.data.result);
    return NextResponse.json({ ok: saved }, { headers: noStore });
  } catch (error) {
    console.error("[social-post/browser] shopee report failed", error);
    return NextResponse.json({ ok: false }, { status: 500, headers: noStore });
  }
}

/** 30 Dec: Meta AI's answer to a clip check (or why there was none). */
async function checkReport(owner: string, input: unknown) {
  const { metaCheckReportSchema, reportMetaCheck } = await import("@/features/affiliate/meta-check");
  const parsed = metaCheckReportSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    return NextResponse.json(await reportMetaCheck(createAdminClient(), owner, parsed.data), { headers: noStore });
  } catch (error) {
    console.error("[social-post/browser] check report failed", error);
    return NextResponse.json({ ok: false }, { status: 500, headers: noStore });
  }
}

/** 30 Dec: a product page's listing photos, or Meta AI's pick among them. */
async function photoReport(owner: string, input: unknown) {
  const { photoReportSchema, reportPhotoWork } = await import("@/features/affiliate/photo-pick");
  const parsed = photoReportSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400, headers: noStore });
  try {
    return NextResponse.json(await reportPhotoWork(createAdminClient(), owner, parsed.data), { headers: noStore });
  } catch (error) {
    console.error("[social-post/browser] photo report failed", error);
    return NextResponse.json({ ok: false }, { status: 500, headers: noStore });
  }
}
