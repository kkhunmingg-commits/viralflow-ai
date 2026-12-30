/**
 * The "ViralFlow" Chrome extension, written by the worker into chrome-extension/ next to this file (the Windows
 * installer writes it there too and asks once to load that folder in Chrome; updates of the worker rewrite it and the
 * extension reloads itself).
 *
 * Shopee shows its product pages to the owner's own Chrome but blocks automated windows. So for a Shopee link the worker
 * opens ViralFlow's /product-clips/fetch?job=… page in the owner's normal Chrome (their own sign-ins); this extension
 * then opens the product link in a tab, reads what the page already shows (name, description, listing photos), hands it
 * to the ViralFlow tab, which posts it with the owner's ViralFlow sign-in, and closes both tabs. It never reads cookies
 * or passwords of the shop. On a product page the owner opens themselves it adds a "⚡ ส่งเข้า ViralFlow" button.
 *
 * The three scripts are plain functions turned into text (this file is shipped as is, never bundled).
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export const EXTENSION_VERSION = "1.11.61";
/** Other names of the same ViralFlow site (12 Dec: blond is back, it is the address TikTok has on file; 29 Dec: the website on the owner's PC). */
const SITE_NAMES = ["https://viralflow-ai-ivory.vercel.app", "https://viralflow-ai-blond.vercel.app", "https://luck.tail831301.ts.net"];
export const EXTENSION_DIR = "chrome-extension";

const SHOPEE = ["co.th", "com.my", "sg", "ph", "vn", "co.id", "com", "tw", "com.br"].flatMap(tld => [`https://shopee.${tld}/*`, `https://*.shopee.${tld}/*`]);
const LAZADA = ["co.th", "com.my", "sg", "com.ph", "vn", "co.id"].flatMap(tld => [`https://lazada.${tld}/*`, `https://*.lazada.${tld}/*`]);
/** 25 Nov (Lucky): TikTok Shop's own web pages, where the best-sellers (with TikTok's sales numbers) are read. */
const TIKTOK_SHOP = ["https://shop.tiktok.com/*"];
/** TikTok Shop's LIVE Manager (LIVE console) on the web: where the live basket is filled and products are pinned. */
const LIVE_MANAGER = ["https://shop.tiktok.com/streamer/*"];
/** 19 Nov (Lucky): where the extension posts finished clips, signed in as the user (no API keys). */
const SOCIAL = ["https://www.facebook.com/*", "https://web.facebook.com/*", "https://www.instagram.com/*", "https://studio.youtube.com/*", "https://www.tiktok.com/tiktokstudio/*"];
/** Where each platform's own "new reel / upload" page is. */
const SOCIAL_START = { FACEBOOK: "https://www.facebook.com/reels/create/", INSTAGRAM: "https://www.instagram.com/", YOUTUBE: "https://studio.youtube.com/",
  TIKTOK: "https://www.tiktok.com/tiktokstudio/upload" };
/**
 * 9 Dec (Lucky): Meta AI makes clips without a limit with a subscription but has no API, so the extension makes them on
 * meta.ai in the owner's own Chrome (their own Meta sign-in), like Google Flow on the PC. Its videos are served from
 * Facebook's CDN, which the background downloads before sending the file to the owner's private ViralFlow storage.
 */
const META_AI = ["https://www.meta.ai/*"];
const META_CDN = ["https://*.fbcdn.net/*"];
// 30 Dec (coordinator: a clip check must cost Supabase little): the listing photo for Meta AI's check comes from the shop's
// own image address, downloaded here (the meta.ai page could not read it across sites).
const SHOP_IMAGES = ["ibyteimg.com", "byteimg.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com", "susercontent.com"].map(host => `https://*.${host}/*`);
/** 14 Dec (Lucky): clips stay on the computer; the PC worker serves them here (see farm.mjs startLocalClipServer). */
const LOCAL_CLIPS = ["http://127.0.0.1:47391/*"];
/** 25 Dec (Vercel Hobby free CPU): the second, free host that can take the posting checks (see farm.mjs setPostHost). */
const POST_HOSTS = ["https://*.onrender.com/*", "https://*.ts.net/*"];

/* global chrome */
/**
 * Service worker: opens the shop tab for a ViralFlow page, passes the capture back, closes tabs. It also posts the
 * user's approved clips: about once a minute it asks ViralFlow (with the user's own sign-in) for the next clip to post
 * from this Chrome, opens that platform's upload page in a tab, and social.js there does what a person would do.
 */
function background({ portal, sites = [portal], start }) {
  // 13 Dec: local, not session storage. Session storage is wiped when the extension updates or reloads itself: the Meta AI
  // clip being made was forgotten, the next check claimed another one, and the first sat "making" for 25 minutes.
  const store = chrome.storage.local;
  const get = async key => (await store.get(key))[key];
  const api = portal + "/api/social-post/browser";
  // 29 Dec: Vercel paused the site (every page answers 402). Pages then open on another name of the site that answers.
  // sw.js is a small static file: asking for it costs no function call.
  async function openSite() {
    for (const site of sites) {
      if (await fetch(site + "/sw.js", { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(8000) }).then(r => r.ok, () => false)) return site;
    }
    return portal;
  }
  // 25 Dec (Vercel Hobby free CPU): when the clip maker on this computer sends its posting calls to a second, free host,
  // this extension's posting checks go there too, with that computer's worker token (no sign-in cookie on that host).
  // A host that does not answer, or no clip maker here: the site itself with the owner's sign-in, as before.
  async function postHost() {
    const known = await get("postHost");
    if (known && Date.now() - known.at < 10 * 60_000) return known.api ? known : null;
    let next = { at: Date.now(), api: "", token: "" };
    try {
      const response = await fetch("http://127.0.0.1:47391/post-host", { headers: { "x-vf-extension": "1" }, cache: "no-store", signal: AbortSignal.timeout(3000) });
      const body = response.ok ? await response.json() : null;
      if (body && /^https:\/\/([a-z0-9-]+\.onrender\.com|[a-z0-9-]+\.[a-z0-9-]+\.ts\.net)$/.test(String(body.api || "")) && String(body.token || "").length >= 32) next = { at: Date.now(), api: body.api, token: body.token };
    } catch { /* no clip maker running here */ }
    await store.set({ postHost: next });
    return next.api ? next : null;
  }
  async function postFetch(query, init = {}) {
    const host = await postHost();
    if (host) {
      try {
        const response = await fetch(host.api + "/api/social-post/browser" + query, { ...init, cache: "no-store", signal: AbortSignal.timeout(90_000),
          headers: { ...(init.headers || {}), "x-viralflow-extension": "1", authorization: `Bearer ${host.token}` } });
        if (response.status < 500 && response.status !== 401) return response;
      } catch { /* asleep too long or down */ }
      await store.set({ postHost: { at: Date.now(), api: "", token: "" } });
    }
    return fetch(api + query, { ...init, credentials: "include", cache: "no-store", headers: { ...(init.headers || {}), "x-viralflow-extension": "1" } });
  }
  const POST_LIMIT_MS = 25 * 60_000;
  async function report(task, result) {
    try {
      await postFetch("", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId: task.jobId, platform: task.platform, ok: !!result.ok, url: result.url || null,
          // 13 Dec: a post that went up can carry a warning (WARN_…), e.g. TikTok's AI label was not found.
          error: result.ok ? (/^WARN_/.test(String(result.warning || "")) ? String(result.warning).slice(0, 280) : null) : String(result.error || "UI").slice(0, 280) }) });
    } catch { /* the server marks a post nobody reported as "unknown" after 20 minutes */ }
  }
  async function finish(tabId, result) {
    const posting = await get("posting");
    if (!posting || posting.tabId !== tabId) return;
    await store.remove("posting");
    await report(posting.task, result);
    setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), result.ok ? 4000 : 15000);
    setTimeout(poll, 8000);
  }
  /** Meta AI: one clip at a time, in a background tab of meta.ai that meta.js drives. */
  // 24 Dec: a new chat first shows Meta the presenter (up to ~3 min), so a take may run a little longer.
  const META_LIMIT_MS = 18 * 60_000;
  async function metaCall0(whole) {
    const response = await postFetch("", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(whole) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(data.error || "HTTP_" + response.status));
    return data;
  }
  const metaCall = body => metaCall0({ meta: body });
  /**
   * 30 Dec (Lucky: "ให้ meta ai ตรวจเอง", the same on every computer): Meta AI checks a finished clip in a new chat of the
   * owner's own account: the clip's frames and the listing photo with ViralFlow's question; the answer goes back as it
   * is and ViralFlow decides. It takes the place of one clip to make, in the same tab handling.
   */
  // 30 Dec (Lucky: Supabase must not be at risk): a check reads nothing from Supabase. The clip's sheet of frames comes from
  // the clip maker on this computer (it cut the clip), the listing photo from the shop's own address; both are kept here
  // in memory for the one tab, never stored.
  let checkPictures = null;
  async function checkStart(check) {
    const clip = { id: String(check.clipId), title: "ตรวจคลิป: " + String(check.title || "").slice(0, 70),
      check: { jobId: String(check.jobId), question: String(check.question || "").slice(0, 2000), photoUrl: String(check.photoUrl || "") } };
    if (!/^[0-9a-f-]{36}$/i.test(clip.id) || !/^https:\/\//.test(clip.check.photoUrl) || clip.check.question.length < 50) return;
    const sheet = await imageData("http://127.0.0.1:47391/sheet/" + clip.id, { "x-vf-extension": "1" });
    // The clip was cut on another computer (or its maker is off): this Chrome cannot check it; ViralFlow keeps it for one that can.
    if (!sheet) { await metaCall0({ check: { jobId: clip.check.jobId, clipId: clip.id, error: "NOT_HERE: no sheet on this computer" } }).catch(() => {}); return; }
    const photo = await imageData(clip.check.photoUrl);
    if (!photo) { await metaCall0({ check: { jobId: clip.check.jobId, clipId: clip.id, error: "META_IMAGE: shop photo" } }).catch(() => {}); return; }
    checkPictures = { clipId: clip.id, pictures: [sheet, photo] };
    await metaStart(clip, false, true);
  }
  /**
   * 30 Dec (photo-pick.ts): a ranked product's TikTok Shop page in a background tab, one at a time. The page script
   * (tiktok.js) already reads the listing gallery and sends it ("vf-tt-media"); with no gallery in 45 s the page is looked
   * at for a sign-in or a check, which stops all page reading for a day.
   */
  async function photoPage(work) {
    if (await get("photoTab")) return;
    const productId = String(work.productId).slice(0, 40), url = String(work.url || "");
    if (!/^https:\/\/shop\.tiktok\.com\//.test(url)) { await metaCall0({ photo: { kind: "page", productId, error: "NOT_SHOP_URL" } }).catch(() => {}); return; }
    const tab = await chrome.tabs.create({ url, active: false }).catch(() => null);
    if (!tab) return;
    await store.set({ photoTab: { tabId: tab.id, productId, at: Date.now() } });
    await trackTab(tab.id, "photo");
  }
  async function photoPageEnd(tabId, images) {
    const job = await get("photoTab");
    if (!job || job.tabId !== tabId) return;
    await store.remove("photoTab");
    let wall = false;
    if (!images) {
      const [probe] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ url: location.href, text: (document.body ? document.body.innerText : "").slice(0, 3000),
        captcha: !!document.querySelector('[id*="captcha" i], [class*="captcha" i], iframe[src*="captcha" i]') }) }).catch(() => [null]);
      const r = probe && probe.result;
      wall = !r || r.captcha || /login|signin|passport|verify/i.test(r.url) || /verify to continue|ยืนยันตัวตน|เข้าสู่ระบบ|log in to/i.test(r.text);
    }
    chrome.tabs.remove(tabId).catch(() => {});
    await metaCall0({ photo: { kind: "page", productId: job.productId, images: (images || []).slice(0, 40).map(String), wall, ...(images ? {} : { error: "NO_GALLERY" }) } }).catch(() => {});
  }
  async function photoWatch() {
    const job = await get("photoTab");
    if (job && Date.now() - job.at > 45_000) await photoPageEnd(job.tabId, null);
  }
  /** 30 Dec: Meta AI picks the plainest of a product's listing photos, in a new chat, as a clip check does. */
  async function pickStart(work) {
    const productId = String(work.productId).slice(0, 40), urls = (Array.isArray(work.urls) ? work.urls : []).slice(0, 5).map(String);
    const question = String(work.question || "").slice(0, 2000);
    const pictures = [];
    for (const url of urls) { const data = /^https:\/\//.test(url) ? await imageData(url) : null; if (data) pictures.push(data); else break; }
    if (pictures.length !== urls.length || pictures.length < 2 || question.length < 50) {
      await metaCall0({ photo: { kind: "pick", productId, error: "META_IMAGE: listing photo" } }).catch(() => {}); return;
    }
    const clip = { id: "pick-" + productId, title: "เลือกรูปสินค้า", check: { kind: "pick", productId, question } };
    checkPictures = { clipId: clip.id, pictures };
    await metaStart(clip, false, true);
  }
  async function imageData(url, headers) {
    try {
      const response = await fetch(url, { cache: "no-store", credentials: "omit", headers: headers || {}, signal: AbortSignal.timeout(30_000) });
      const blob = response.ok ? await response.blob() : null;
      if (!blob || blob.size < 2000 || blob.size > 6_000_000 || !/^image\//.test(blob.type)) return null;
      return "data:" + blob.type + ";base64," + toBase64(await blob.arrayBuffer());
    } catch { return null; }
  }
  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }
  async function checkAnswer(tabId, msg) {
    const job = await get("metaJob");
    if (!job || job.tabId !== tabId || !job.clip.check) return { ok: false };
    const reply = String(msg.reply || "").slice(-8000);
    const answer = await metaCall0(job.clip.check.kind === "pick" ? { photo: { kind: "pick", productId: job.clip.check.productId, reply: reply.slice(-4000) } }
      : { check: { jobId: job.clip.check.jobId, clipId: job.clip.id, reply } }).catch(() => null);
    await store.remove("metaJob");
    checkPictures = null;
    await store.set({ metaPauseUntil: Math.max((await get("metaPauseUntil")) || 0, Date.now() + 30_000) });
    setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 3000);
    setTimeout(poll, 35_000);
    return { ok: !!(answer && answer.ok), word: answer && answer.word };
  }
  async function metaFinish(tabId, result) {
    const job = await get("metaJob");
    if (!job || job.tabId !== tabId) return;
    await store.remove("metaJob");
    // 30 Dec: a clip check that got no answer: ViralFlow hands it out again later; nothing else changes on this computer.
    if (job.clip && job.clip.check) {
      checkPictures = null;
      const error = String(result.error || "META_UI");
      await metaCall0(job.clip.check.kind === "pick" ? { photo: { kind: "pick", productId: job.clip.check.productId, error: error.slice(0, 200) } }
        : { check: { jobId: job.clip.check.jobId, clipId: job.clip.id, error: error.slice(0, 280) } }).catch(() => {});
      if (/^META_LIMIT/.test(String(result.error))) await store.set({ metaPauseUntil: Date.now() + 30 * 60_000 });
      if (/^META_LOGIN/.test(String(result.error))) await store.remove("metaReady");
      await store.set({ metaPauseUntil: Math.max((await get("metaPauseUntil")) || 0, Date.now() + 60_000) });
      setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 15000);
      return;
    }
    // 12 Dec: some Meta accounts (a new one) answer "Something went wrong" to ViralFlow's full prompt but make the video
    // from a short plain one. Try the same clip once more right away with the short prompt in a new chat, and keep using
    // the short prompt on this computer for 3 days (an account that takes the full prompt never gets here).
    // 12 Dec (Lucky: a second product photo): an account that refuses two photos tries the same clip again right away
    // with one photo, and keeps sending one photo on this computer for 3 days.
    if (!result.ok && /^META_(BUSY|REFUSED|IMAGE)/.test(String(result.error)) && !job.oneImage && (job.clip.imageUrls || []).length > 1) {
      await store.set({ metaOneImageUntil: Date.now() + 3 * 24 * 60 * 60_000 });
      setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 3000);
      await metaStart(job.clip, job.short, true);
      return;
    }
    if (!result.ok && /^META_BUSY/.test(String(result.error)) && !job.short) {
      await store.set({ metaShortUntil: Date.now() + 3 * 24 * 60 * 60_000 });
      setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 3000);
      await metaStart(job.clip, true, job.oneImage);
      return;
    }
    if (!result.ok) {
      await metaCall({ action: "fail", clipId: job.clip.id, reason: String(result.error || "META_UI").slice(0, 280), notStarted: !!result.notStarted }).catch(() => {});
      // Meta AI asked to wait: take no clip for 30 minutes.
      if (/^META_LIMIT/.test(String(result.error))) await store.set({ metaPauseUntil: Date.now() + 30 * 60_000 });
      // 12 Dec: "Something went wrong" right after sending (a new Meta account given 5 clips in a row): rest 5, then 15,
      // then 30 minutes before the next clip; the clip itself goes back to the queue once, then stops (failClip).
      if (/^META_BUSY/.test(String(result.error))) {
        const streak = ((await get("metaBusyStreak")) || 0) + 1;
        await store.set({ metaBusyStreak: streak, metaPauseUntil: Date.now() + [5, 15, 30][Math.min(streak, 3) - 1] * 60_000 });
      }
      if (/^META_(LOGIN|NO_VIDEO)/.test(String(result.error))) await store.remove("metaReady");
    }
    if (result.ok) await store.remove("metaBusyStreak");
    // 12 Dec: clips go to Meta AI one at a time with a rest of 1-2 minutes between them, never back to back.
    const rest = Date.now() + (60 + Math.floor(Math.random() * 60)) * 1000;
    if (!((await get("metaPauseUntil")) > rest)) await store.set({ metaPauseUntil: rest });
    setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), result.ok ? 3000 : 20000);
    if (result.ok) setTimeout(poll, 6000);
  }
  async function metaCheck() {
    const job = await get("metaJob");
    if (!job) return;
    // meta.ai sent to a sign-in page (no ViralFlow script there): nothing was made, the clip goes back to the queue.
    if (!job.started && Date.now() - (job.reloadedAt || job.at) > 180_000) await metaFinish(job.tabId, { ok: false, error: "META_LOGIN", notStarted: true });
    // 13 Dec: the last step (and whether the tab was hidden) goes with the timeout, so the reason is visible on ViralFlow.
    else if (Date.now() - job.at > META_LIMIT_MS) await metaFinish(job.tabId, { ok: false, error: `META_TIMEOUT: ${job.step || "-"}${job.hidden ? " (hidden)" : ""}`, notStarted: !job.submitted });
  }
  /**
   * 13 Dec (Lucky: "made 2 clips then stopped, I had to refresh"): with nobody at the computer, the Meta AI tab sat in the
   * background (behind the owner's tab, a minimized window) and every clip waited its full 15 minutes; a refresh by hand
   * got it going again. Every minute (the local 1-minute alarm, no call to ViralFlow): a tab stuck before sending is
   * reloaded once (what the refresh did); a sent clip still without a video is brought to the front every 3 minutes, and
   * when the owner is using the computer their own tab comes back after 15 seconds.
   */
  const userActive = () => new Promise(done => { try { chrome.idle.queryState(60, state => done(state === "active")); } catch { done(true); } });
  /**
   * 13 Dec: after an update (the old page script in the Meta AI tab is cut off from the extension) or a Chrome restart (the
   * tab is gone), the clip being made starts again in a fresh tab, instead of being lost until its 25-minute lease ran out.
   */
  async function metaResume() {
    const job = await get("metaJob");
    if (!job) return;
    if (Date.now() - job.at > META_LIMIT_MS) { await metaCheck(); return; }
    // 30 Dec: a clip check is never started again here (its pictures were in memory only); it reports no answer, and
    // ViralFlow hands it out again.
    if (job.clip && job.clip.check) { await metaFinish(job.tabId, { ok: false, error: "META_RESUMED", notStarted: true }); return; }
    const tab = await chrome.tabs.get(job.tabId).catch(() => null);
    if (tab) chrome.tabs.remove(tab.id).catch(() => {});
    await store.remove("metaJob");
    await metaStart(job.clip, job.short, job.oneImage);
  }
  /**
   * 13 Dec (Lucky: "Meta tabs never close, they pile up"): a tab is closed a few seconds after its clip from a timer in the
   * background, which Chrome may stop first, and tabs of clips lost in an update were never closed. Every minute, every
   * meta.ai tab that shows ViralFlow's box (opened for a clip) and is not the clip being made now is closed. The owner's
   * own Meta AI tabs (no ViralFlow box) are never touched.
   */
  async function metaSweep() {
    const job = await get("metaJob");
    const tabs = await chrome.tabs.query({ url: "https://www.meta.ai/*" }).catch(() => []);
    // Tabs this extension opened (kept on the computer), also one still loading or sent to a sign-in page.
    const opened = (await get("metaTabs")) || [];
    const open = new Set(tabs.map(t => t.id));
    await store.set({ metaTabs: opened.filter(id => open.has(id) || (job && id === job.tabId)) });
    for (const t of tabs) {
      if (job && t.id === job.tabId) continue;
      if (opened.includes(t.id)) { chrome.tabs.remove(t.id).catch(() => {}); continue; }
      const [probe] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () =>
        Array.prototype.some.call(document.querySelectorAll("div"), d => d.textContent === "ViralFlow กำลังทำคลิปด้วย Meta AI") }).catch(() => [null]);
      if (probe && probe.result === true) chrome.tabs.remove(t.id).catch(() => {});
    }
  }
  async function metaWatch() {
    await metaCheck();
    await metaSweep().catch(() => {});
    const job = await get("metaJob");
    if (!job) return;
    const now = Date.now();
    // Chrome was restarted: the tab of the clip is gone.
    if (!(await chrome.tabs.get(job.tabId).catch(() => null))) { await metaResume(); return; }
    // 30 Dec: a clip check is never reloaded (its pictures were handed over once); it ends on its own time limit instead.
    if (job.clip && job.clip.check) { if (now - job.at > 8 * 60_000) await metaFinish(job.tabId, { ok: false, error: "META_TIMEOUT: check" }); return; }
    if (job.started && !job.submitted && now - (job.reloadedAt || job.at) > 4 * 60_000 && !(job.reloads >= 1)) {
      await store.set({ metaJob: { ...job, reloads: (job.reloads || 0) + 1, reloadedAt: now, started: false, step: "reloaded" } });
      chrome.tabs.reload(job.tabId).catch(() => {});
      return;
    }
    if (!job.submitted || now - (job.submittedAt || job.at) < 3 * 60_000 || now - (job.shownAt || 0) < 3 * 60_000) return;
    const tab = await chrome.tabs.get(job.tabId).catch(() => null);
    if (!tab) return;
    await store.set({ metaJob: { ...job, shownAt: now } });
    const win = await chrome.windows.get(tab.windowId).catch(() => null);
    const [before] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    if (win && win.state === "minimized") await chrome.windows.update(win.id, { state: "normal" }).catch(() => {});
    if (before && before.id !== tab.id && await userActive()) setTimeout(() => chrome.tabs.update(before.id, { active: true }).catch(() => {}), 15_000);
  }
  async function metaStart(clip, short, oneImage) {
    // 13 Dec: never two Meta AI clips at once (two checks at the same moment both claimed one; the first was lost).
    const running = await get("metaJob");
    if (running && running.clip && running.clip.id !== clip.id) return;
    const useShort = short === true || (await get("metaShortUntil")) > Date.now();
    const useOne = oneImage === true || (await get("metaOneImageUntil")) > Date.now();
    // 9 Dec: Meta AI's message box only takes typing in a tab that has focus, so the tab opens in front for the few
    // seconds it takes to type and send; the tab the owner was on comes back as soon as the prompt is sent.
    const [before] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    // 13 Dec (Lucky): old ViralFlow tabs on meta.ai close before a new one opens, so only the clip being made has a tab.
    await metaSweep().catch(() => {});
    // 24 Dec (Lucky: "ไม่เปลี่ยนโพส"): a product take of an account with a presenter goes on in that account's own Meta AI
    // chat (one per account and presenter); a new presenter has no chat yet, so meta.js starts one and shows Meta who she is.
    const threads = (await get("metaThreads")) || {};
    const saved = clip.thread && threads[clip.thread.key];
    const url = saved && /^https:\/\/www\.meta\.ai\/[^\s]+$/.test(saved.url || "") ? saved.url : "https://www.meta.ai/";
    const tab = await chrome.tabs.create({ url, active: true });
    chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
    // The job first, so the minute check never takes the new tab for an old one.
    await store.set({ metaJob: { tabId: tab.id, clip, short: useShort, oneImage: useOne, at: Date.now(), started: false, submitted: false, back: before && before.id !== tab.id ? before.id : null } });
    await store.set({ metaTabs: [...((await get("metaTabs")) || []), tab.id].slice(-50) });
  }
  const toHex = buffer => Array.prototype.map.call(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");
  async function metaDeliver(tabId, msg) {
    const job = await get("metaJob");
    if (!job || job.tabId !== tabId) return { ok: false };
    // 13 Dec (Lucky: "the video must be in ViralFlow first"): the Meta AI tab closes only after ViralFlow has confirmed the
    // finished clip. A failed download or upload is tried again (3 times, 5 then 15 seconds apart) with the tab still open;
    // only then is the failure recorded on the clip and the tab closed.
    const tries = async work => {
      for (let i = 0; ; i++) {
        try { return await work(); } catch (error) { if (i >= 2) throw error; await new Promise(done => setTimeout(done, [5000, 15000][i])); }
      }
    };
    let bytes;
    try {
      bytes = await tries(async () => {
        let data;
        if (msg.base64) data = Uint8Array.from(atob(msg.base64), c => c.charCodeAt(0)).buffer;
        else {
          if (!/^https:\/\/[^/]+\.(fbcdn\.net|meta\.ai)\//.test(String(msg.src || ""))) throw new Error("source");
          const response = await fetch(msg.src, { cache: "no-store" });
          if (!response.ok) throw new Error("HTTP " + response.status);
          data = await response.arrayBuffer();
        }
        if (data.byteLength < 10_000) throw new Error("small");
        return data;
      });
    } catch (error) { await metaFinish(tabId, { ok: false, error: "META_DOWNLOAD: " + String(error && error.message || error).slice(0, 80) }); return { ok: false }; }
    try {
      const sha256 = toHex(await crypto.subtle.digest("SHA-256", bytes));
      await tries(async () => {
        const slot = await metaCall({ action: "upload-url", clipId: job.clip.id });
        const put = await fetch(slot.signedUrl, { method: "PUT", headers: { "content-type": "video/mp4", "x-upsert": "true" }, body: bytes });
        if (!put.ok) throw new Error("STORAGE_" + put.status);
        await metaCall({ action: "complete", clipId: job.clip.id, sha256, width: Math.round(msg.width), height: Math.round(msg.height), durationSeconds: Number(msg.duration) || 0 });
      });
      // 23 Dec (Supabase free egress): the same take also goes to the PC worker on this computer, which cuts the product
      // clip from its shot cache instead of downloading the take again. Best effort: no worker here, nothing happens.
      fetch("http://127.0.0.1:47391/shot/" + job.clip.id, { method: "PUT", headers: { "content-type": "video/mp4", "x-vf-extension": "1" }, body: bytes }).catch(() => {});
      if (!(await get("metaReady"))) { await metaCall({ action: "login", state: "READY" }).catch(() => {}); await store.set({ metaReady: true }); }
      await store.remove("metaJob");
      setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 3000);
      setTimeout(poll, 6000);
      return { ok: true };
    } catch (error) {
      // The server already marked the clip (wrong shape, duplicate…) or the upload failed 3 times: say so on the clip,
      // then close the tab (only after the failure is recorded).
      await metaCall({ action: "fail", clipId: job.clip.id, reason: "UPLOAD_FAILED: " + String(error && error.message || error).slice(0, 100), notStarted: false }).catch(() => {});
      await store.remove("metaJob");
      setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 5000);
      return { ok: false, error: String(error && error.message || error) };
    }
  }
  // 13 Dec: one check at a time. The 2-minute alarm and the check 6 s after a finished clip ran together and claimed two
  // Meta AI clips at 11:59:11 and 11:59:18; only one could be made.
  // 13 Dec (Lucky: a post approved at 21:39:56 started only at 21:43:40): a "look now" from ViralFlow that came while a
  // check was running was dropped, leaving the post to the next 2-minute alarm. It now runs one more check right after,
  // and a check that hangs (a page that never answers) lets go after 90 s instead of blocking every later one.
  let polling = null, again = false;
  function poll() {
    if (polling) { again = true; return polling; }
    polling = Promise.race([pollOnce(), new Promise(r => setTimeout(r, 90_000))]).catch(() => {})
      .finally(() => { polling = null; if (again) { again = false; poll(); } });
    return polling;
  }
  async function pollOnce() {
    await metaCheck();
    const posting = await get("posting");
    if (posting) {
      // A sign-in page (accounts.google.com, …) has no ViralFlow script: a post that never started means "sign in first".
      if (!posting.started && Date.now() - posting.at > 120_000) { await finish(posting.tabId, { ok: false, error: "LOGIN" }); return; }
      if (Date.now() - posting.at < POST_LIMIT_MS) return;
      // The page never answered: give up on it (it may have posted, so it is not tried again).
      await finish(posting.tabId, { ok: false, error: posting.published ? "UNKNOWN" : "TIMEOUT" });
      return;
    }
    let body;
    // The same check asks for a Meta AI clip when none is being made (no extra calls to ViralFlow).
    const metaIdle = !(await get("metaJob")) && !((await get("metaPauseUntil")) > Date.now());
    try {
      // 17 Dec (Lucky: find the Shopee link by itself as soon as the clip is made): the same check also asks for one
      // made clip that still has no Shopee commission link, when no Shopee Affiliate lookup is running.
      const saffIdle = !(await get("saff"));
      // 30 Dec: "check=1": this extension can also have Meta AI check a finished clip (an older one never asks), only when
      // the clip maker answers on this computer (the clip's sheet comes from it, never from the cloud).
      const maker = metaIdle ? await fetch("http://127.0.0.1:47391/ping", { cache: "no-store", signal: AbortSignal.timeout(2000) }).then(r => r.ok, () => false) : false;
      // The clips on this computer: only one of them is handed out to check here (the owner may have several computers).
      const have = maker ? await fetch("http://127.0.0.1:47391/clip-ids", { cache: "no-store", headers: { "x-vf-extension": "1" }, signal: AbortSignal.timeout(3000) }).then(r => r.ok ? r.json() : null).then(d => (d && d.ids || []).filter(id => /^[0-9a-f]{8}$/.test(id)).slice(0, 200), () => []) : [];
      // 30 Dec: "photo=1": with nothing to check or make, read a ranked product's listing photos or have Meta AI pick one.
      const photoIdle = metaIdle && !(await get("photoTab"));
      const query = [metaIdle ? (have.length ? "meta=1&check=1&have=" + have.join(".") : "meta=1") + (photoIdle ? "&photo=1" : "") : "", saffIdle ? "shopee=1" : ""].filter(Boolean).join("&");
      const response = await postFetch(query ? "?" + query : "");
      body = await response.json();
    } catch { return; }
    // 25 Dec (Lucky: posting earns the money): while posting is going on, look again in 5 min instead of 20.
    if (body && body.posting) chrome.alarms.create("vf-post-soon", { delayInMinutes: 5 });
    if (metaIdle && body && body.check && body.check.clipId && body.check.jobId) await checkStart(body.check);
    else if (metaIdle && body && body.meta && body.meta.id) await metaStart(body.meta);
    else if (metaIdle && body && body.photo && body.photo.kind === "page" && body.photo.productId) await photoPage(body.photo);
    else if (metaIdle && body && body.photo && body.photo.kind === "pick" && body.photo.productId) await pickStart(body.photo);
    if (body && body.shopee && body.shopee.job && !(await get("saff"))) {
      const ask = body.shopee;
      const tab = await chrome.tabs.create({ url: "https://affiliate.shopee.co.th/offer/product_offer", active: false });
      await trackTab(tab.id, "saff");
      await store.set({ saff: { tabId: tab.id, vfTab: null, auto: true, at: Date.now(), job: String(ask.job).slice(0, 40), query: String(ask.query || "").slice(0, 120), title: String(ask.title || ask.query || "").slice(0, 300), price: Number(ask.price) || null } });
    }
    // 20 Dec (Lucky: "ค้นหาใหม่ก่อนเริ่มแต่ละรอบ"): before a round of the multi-account auto-post, read the showcase again: the
    // Affiliate page opens in a background tab and starts the read by itself (?autopull=1); the tab closes when it is saved.
    if (body && body.showcase && !(Date.now() - ((await get("autoPullAt")) || 0) < 10 * 60_000)) {
      const tab = await chrome.tabs.create({ url: (await openSite()) + "/product-clips/affiliate?autopull=1", active: false }).catch(() => null);
      if (tab) { await store.set({ autoPullTab: tab.id, autoPullAt: Date.now() }); await trackTab(tab.id, "pull"); }
    }
    const task = body && body.task;
    if (!task || !start[task.platform]) return;
    const tab = await chrome.tabs.create({ url: start[task.platform], active: true });
    await store.set({ posting: { tabId: tab.id, task, at: Date.now(), started: false, published: false } });
  }
  /**
   * 19 Nov (Lucky: install once): the clip maker on this computer rewrites this folder whenever it updates itself.
   * An unpacked extension serves its files straight from the folder, so a newer manifest there means: reload now.
   */
  async function reloadIfUpdated() {
    try {
      const disk = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
      if (disk.version && disk.version !== chrome.runtime.getManifest().version && !(await get("posting"))) { chrome.runtime.reload(); return true; }
    } catch { /* folder being rewritten: try next minute */ }
    return false;
  }
  // 9 Dec: create an alarm only when it is missing. The service worker starts again on every vf-live-tick (each minute), and
  // creating "vf-post" again each time restarted its 2-minute countdown, so it never fired (no post or Meta AI checks).
  const ensureAlarm = (name, periodInMinutes) => chrome.alarms.get(name).then(a => { if (!a || a.periodInMinutes !== periodInMinutes) chrome.alarms.create(name, { periodInMinutes }); });
  // 14 Dec (Vercel Hobby free quota): every 3 min (2 min on each Chrome with the extension was ~65 calls/h). A finished
  // clip or post still checks again 6-8 s later, and ViralFlow's "look now" still starts a check at once.
  // 24 Dec (Vercel Hobby free CPU, ~3 Chromes): every 10 min. Work in hand never waits for it: a finished clip or post looks
  // again 6-8 s later, and each ViralFlow page that opens (approve, order, paste a link) starts a check at once (vf-kick).
  // 25 Dec (Lucky: Vercel must not fill before 8 Jan): every 20 min.
  ensureAlarm("vf-post", 20);
  chrome.alarms.onAlarm.addListener(async alarm => { if ((alarm.name === "vf-post" || alarm.name === "vf-post-soon") && !(await reloadIfUpdated())) poll(); });
  // 1 Dec: Chrome slows timers in a hidden or minimized tab; during a live LIVE Manager is often behind other windows. An alarm
  // here (service worker, not throttled like a page) nudges the LIVE Manager tab every 30 s to run its basket/pin/chat step.
  ensureAlarm("vf-live-tick", 1);
  // 17 Dec (Lucky: no hourly product update; the products are read when a clip run starts): the old hourly alarm is removed.
  chrome.alarms.clear("vf-showcase").catch(() => {});
  chrome.alarms.onAlarm.addListener(async alarm => {
    if (alarm.name !== "vf-live-tick") return;
    metaWatch().catch(() => {});
    photoWatch().catch(() => {});
    tabSweep().catch(() => {});
    try {
      const tabs = await chrome.tabs.query({ url: "https://shop.tiktok.com/streamer/live/*" });
      for (const t of tabs) {
        // 1 Dec: Chrome's Memory Saver unloads a LIVE Manager tab left in the background before the live: nothing ran there
        // (no basket fill, no prices). Keep it loaded; one that was already unloaded is loaded again (an unloaded tab is never live).
        if (t.autoDiscardable !== false) chrome.tabs.update(t.id, { autoDiscardable: false }).catch(() => {});
        if (t.discarded) { chrome.tabs.reload(t.id).catch(() => {}); continue; }
        chrome.tabs.sendMessage(t.id, { type: "vf-live-tick" }).catch(() => {});
      }
    } catch { /* no LIVE Manager tab */ }
  });
  chrome.runtime.onStartup.addListener(() => metaResume().catch(() => {}).then(poll));
  chrome.runtime.onInstalled.addListener(() => metaResume().catch(() => {}).then(poll));
  // 13 Dec: showcase-read tabs left by an earlier version (opened in the background from a ViralFlow tab) close once.
  chrome.runtime.onInstalled.addListener(async () => {
    for (const t of await chrome.tabs.query({ url: "https://shop.tiktok.com/streamer/showcase/*" }).catch(() => [])) {
      if (t.active || !t.openerTabId || ttWaiting.has(t.id)) continue;
      const opener = await chrome.tabs.get(t.openerTabId).catch(() => null);
      if (opener && sites.some(site => String(opener.url || "").startsWith(site))) chrome.tabs.remove(t.id).catch(() => {});
    }
  });
  /**
   * 1 Dec (Lucky: no more F5 after every update): after an update, the open TikTok Shop tabs still run the old page script,
   * cut off from the extension. LIVE Manager tab not live -> reload it once; live (running timer or practice badge) -> never
   * reload (it is the stream): load the new page script into it instead. Other TikTok Shop tabs get the new script too.
   */
  chrome.runtime.onInstalled.addListener(async details => {
    if (details.reason !== "update") return;
    try {
      for (const t of await chrome.tabs.query({ url: "https://shop.tiktok.com/*" })) {
        const lm = /^https:\/\/shop\.tiktok\.com\/streamer\//.test(t.url || "");
        if (!lm) { chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["tiktok.js"] }).catch(() => {}); continue; }
        const [probe] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: () =>
          Array.prototype.some.call(document.querySelectorAll("span,div,p"), e => e.getClientRects().length > 0 && !e.children.length
            && ((/^\d{2}:\d{2}:\d{2}$/.test((e.textContent || "").trim()) && (e.textContent || "").trim() !== "00:00:00") || /^(Practice mode|โหมดฝึกซ้อม)$/i.test((e.textContent || "").trim()))) }).catch(() => [{ result: true }]);
        if (probe && probe.result === false) chrome.tabs.reload(t.id);
        else chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["live-manager.js"] }).catch(() => {});
      }
    } catch { /* no TikTok Shop tab */ }
  });
  chrome.tabs.onRemoved.addListener(async tabId => {
    const job = await get("metaJob");
    if (job && job.tabId === tabId) await metaFinish(tabId, { ok: false, error: "META_TAB_CLOSED", notStarted: !job.submitted });
    const posting = await get("posting");
    if (posting && posting.tabId === tabId) await finish(tabId, { ok: false, error: posting.published ? "UNKNOWN" : "STOPPED" });
    // 19 Dec: a Shopee Affiliate lookup whose tab closed (by the minute check or by the owner) is over: the next one can start.
    const saff = await get("saff");
    if (saff && saff.tabId === tabId) {
      await store.remove("saff");
      if (!saff.auto && saff.vfTab) chrome.tabs.sendMessage(saff.vfTab, { type: "vf-saff-result", job: saff.job, result: { ok: false, error: "TIMEOUT" } }).catch(() => {});
    }
  });
  /**
   * 25 Nov: "ดึงสินค้าขายดีจาก TikTok" on ViralFlow opens TikTok Shop's best-seller pages one at a time in background
   * tabs of this Chrome, tiktok.js there reads the listed products (what the page already shows), the tab closes, and
   * each page's products go back to the ViralFlow tab, which saves them with the owner's sign-in.
   */
  const ttWaiting = new Map();
  let ttRunning = false, ttVf = null;
  /**
   * 13 Dec (Lucky: "why does the TikTok Shop page stay open"): the showcase read gives its LIVE Manager tab 6 minutes from
   * a timer in the background; when the extension updated itself in that time (three times on 13 Dec) the timer was gone
   * and the tab stayed open for good. A product page opened for a clip stayed open too when it never sent its details
   * back. The tabs this extension opens for these jobs are kept in a list on the computer, and every minute the ones whose
   * job is over are closed (a read no longer running; a product page 1 minute after its details went to ViralFlow, or 6
   * minutes after it opened). Tabs the owner opened are not on the list and are never touched, nor is a live LIVE Manager.
   */
  async function trackTab(id, kind, extra) {
    const list = ((await get("openTabs")) || []).filter(t => t.id !== id);
    await store.set({ openTabs: [...list, { id, kind, at: Date.now(), ...(extra || {}) }].slice(-60) });
  }
  /**
   * 19 Dec (Lucky: "แท็บไหนใช้เสร็จแล้วให้ปิด เปิดเต็มไปหมด ปิดของเก่าก่อนค่อยเปิดใหม่"): the ViralFlow fetch page the clip
   * maker opens in this Chrome (/product-clips/fetch?auto=1, not opened by the extension) closes itself when its job ends,
   * but stayed open for good when it never got that far (a sign-in page, an extension that had just updated). It is put on
   * the same list when it opens: older ones for the same product, or past their 4 minutes, close first, and the minute
   * check closes it 4 minutes after it opened. Shopee Affiliate lookup tabs are on the list too (5 minutes at most).
   */
  const seenAuto = new Set();
  chrome.tabs.onUpdated.addListener(async (tabId, change) => {
    if (!change.url || seenAuto.has(tabId)) return;
    let u;
    try { u = new URL(change.url); } catch { return; }
    if (!sites.includes(u.origin) || u.pathname !== "/product-clips/fetch" || u.searchParams.get("auto") !== "1") return;
    seenAuto.add(tabId);
    const job = String(u.searchParams.get("job") || "").slice(0, 40), now = Date.now();
    for (const t of (await get("openTabs")) || []) {
      if (t.kind === "vf" && t.id !== tabId && ((job && t.job === job) || now - t.at > 3 * 60_000)) chrome.tabs.remove(t.id).catch(() => {});
    }
    await trackTab(tabId, "vf", { job });
  });
  /**
   * 21 Dec (Lucky: "ทุกแท็บที่ทำงานเสร็จแล้วให้ปิดทั้งหมด เหลือไว้แค่หน้าเว็บหลักแสดงผลอย่างเดียว"): only one ViralFlow page stays
   * open. The main one is the ViralFlow tab in front (or the one used last); every other ViralFlow tab that nobody has
   * looked at for 3 minutes closes, unless a job still needs it (a TikTok read or a Shopee Affiliate lookup reporting to
   * it, or a job tab with its own rule above). Tabs of other sites the owner opened are never touched.
   */
  async function oneMainPage(list) {
    const pages = await chrome.tabs.query({ url: sites.map(site => site + "/*") }).catch(() => []);
    if (pages.length < 2) return;
    const busy = new Set(list.map(t => t.id));
    const saff = await get("saff");
    if (saff && saff.vfTab) busy.add(saff.vfTab);
    if (ttRunning && ttVf) busy.add(ttVf);
    const [front] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    const seen = t => t.lastAccessed || 0;
    const main = pages.find(t => front && t.id === front.id) || [...pages].sort((a, b) => seen(b) - seen(a) || b.id - a.id)[0];
    const now = Date.now();
    for (const t of pages) {
      if (t.id === main.id || t.active || busy.has(t.id)) continue;
      if (t.lastAccessed && now - t.lastAccessed < 3 * 60_000) continue;
      chrome.tabs.remove(t.id).catch(() => {});
    }
  }
  /**
   * 22 Dec (Lucky: "หน้า shopee หาสินค้าเปิดทิ้งไว้เต็มไปหมด"): a page the extension opened for a job can open more tabs by
   * itself (Shopee's app-download / sign-in pages, a product opened from Shopee Affiliate). Those were on no list and
   * stayed open. A tab opened from a job tab now joins the list as that job's tab and closes with it.
   */
  chrome.tabs.onCreated.addListener(async tab => {
    if (!tab || typeof tab.openerTabId !== "number") return;
    const parent = ((await get("openTabs")) || []).find(t => t.id === tab.openerTabId);
    if (parent) await trackTab(tab.id, "child", { parent: parent.id });
  });
  /**
   * 23 Dec (Lucky: "browser shopee affiliate เปิดทิ้งไว้ 4 อัน ไม่ยอมปิดเอง"): a Shopee Affiliate tab can drop off the job
   * list (opened by an older copy of the extension, or the list was rewritten while it opened), and then nothing closed
   * it. Now, whatever the list says, every Shopee Affiliate tab that is not the lookup running now, not in front, and
   * not looked at for 5 minutes closes.
   */
  async function affiliateSweep() {
    const saff = await get("saff");
    const now = Date.now(), seen = (await get("affSeen")) || {}, next = {};
    for (const t of await chrome.tabs.query({ url: "https://affiliate.shopee.co.th/*" }).catch(() => [])) {
      // When Chrome gives no "last looked at" time, count from the first minute this check saw the tab.
      const since = Math.max(t.lastAccessed || 0, t.active ? now : 0, seen[t.id] || (t.lastAccessed ? 0 : now));
      next[t.id] = seen[t.id] || now;
      if (t.active || (saff && saff.tabId === t.id) || now - since < 5 * 60_000) continue;
      chrome.tabs.remove(t.id).catch(() => {});
    }
    await store.set({ affSeen: next });
  }
  async function tabSweep() {
    const list = (await get("openTabs")) || [];
    await oneMainPage(list).catch(() => {});
    await affiliateSweep().catch(() => {});
    if (!list.length) return;
    const now = Date.now(), keep = [];
    const saffTab = ((await get("saff")) || {}).tabId;
    for (const t of list) {
      const tab = await chrome.tabs.get(t.id).catch(() => null);
      if (!tab) { seenAuto.delete(t.id); continue; }
      const over = t.kind === "child" ? !(await chrome.tabs.get(t.parent).catch(() => null)) || now - t.at > 6 * 60_000
        : t.kind === "tt" ? !ttWaiting.has(t.id) && now - t.at > 60_000
        : t.kind === "vf" ? now - t.at > 4 * 60_000
        // 20 Dec (Lucky: "หน้า shop ที่เด้งอัพเดทสินค้าไม่ปิดเอง"): the read's own ViralFlow tab closes 45 s after the read ended
        // (time to save), or 10 minutes after it opened when the read never started.
        : t.kind === "pull" ? (t.done && now - t.done > 45_000) || now - t.at > 10 * 60_000
        : t.kind === "saff" ? (saffTab !== t.id && now - t.at > 60_000) || now - t.at > 5 * 60_000
        : (t.done && now - t.done > 60_000) || now - t.at > 6 * 60_000;
      if (over && (t.kind === "pull" || t.kind === "tt" || !/^https:\/\/shop\.tiktok\.com\/streamer\/live\//.test(tab.url || ""))) chrome.tabs.remove(t.id).catch(() => {});
      else keep.push(t);
    }
    // 20 Dec: tabs opened (or marked done) while this sweep was checking stay on the list: writing only `keep` dropped
    // them, and a tab no longer on the list was never closed.
    const latest = (await get("openTabs")) || [], seen = new Set(list.map(t => t.id));
    const fresh = new Map(latest.map(t => [t.id, t]));
    await store.set({ openTabs: [...keep.map(t => fresh.get(t.id) || t), ...latest.filter(t => !seen.has(t.id))].slice(-60) });
  }
  async function ttPull(vfTab, urls) {
    if (ttRunning) return;
    ttRunning = true; ttVf = vfTab;
    // 11 Dec: Chrome stops an idle service worker after ~30 s and its timers with it, which left the ViralFlow tab waiting
    // for ever; an extension call every 20 s keeps it awake while a read runs.
    const awake = setInterval(() => { chrome.runtime.getPlatformInfo().catch(() => {}); }, 20_000);
    try {
      for (let i = 0; i < urls.length; i++) {
        let tab = null;
        const items = await new Promise(async done => {
          // The owner's showcase (LIVE Manager) is read through ~40 list pages, ~4 s each (26 Nov: 1,966 products took
          // about 2.5 minutes): give it 6 minutes.
          const timer = setTimeout(() => done([]), /\/streamer\//.test(urls[i]) ? 360_000 : 30_000);
          try {
            tab = await chrome.tabs.create({ url: urls[i], active: false, openerTabId: vfTab });
            ttWaiting.set(tab.id, list => { clearTimeout(timer); done(list || []); });
            await trackTab(tab.id, "tt");
          } catch { clearTimeout(timer); done([]); }
        });
        if (tab) { ttWaiting.delete(tab.id); await chrome.tabs.remove(tab.id).catch(() => {}); }
        try { await chrome.tabs.sendMessage(vfTab, { type: "vf-tt-batch", items, done: i + 1, total: urls.length }); } catch { return; }
        await new Promise(r => setTimeout(r, 1500));
      }
    } finally {
      ttRunning = false; clearInterval(awake);
      // 15 Dec: the hourly read's own tab closes once the page has saved what it got.
      if (vfTab === (await get("autoPullTab"))) {
        await store.remove("autoPullTab");
        // The page closes itself once it has saved; the minute check closes it 45 s from now if it did not.
        await store.set({ openTabs: ((await get("openTabs")) || []).map(t => t.id === vfTab ? { ...t, done: Date.now() } : t) });
      }
    }
  }
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    const tabId = sender.tab && sender.tab.id;
    const work = async () => {
      if (msg.type === "vf-tt-pull") { if (ttRunning) return { ok: false, busy: true }; if (Array.isArray(msg.urls) && tabId) ttPull(tabId, msg.urls.filter(u => /^https:\/\/shop\.tiktok\.com\//.test(u)).slice(0, 40)); return { ok: true }; }
      // 10 Dec (Lucky: one product on every platform): find the clip's product in Shopee Affiliate and take its commission link.
      if (msg.type === "vf-saff-search") {
        const old = await get("saff");
        if (old && Date.now() - old.at < (old.auto ? 180_000 : 90_000)) return { ok: false, busy: true };
        if (old) chrome.tabs.remove(old.tabId).catch(() => {});
        const tab = await chrome.tabs.create({ url: "https://affiliate.shopee.co.th/offer/product_offer", active: false, openerTabId: tabId });
        await trackTab(tab.id, "saff");
        await store.set({ saff: { tabId: tab.id, vfTab: tabId, at: Date.now(), job: String(msg.job || "").slice(0, 40), query: String(msg.query || "").slice(0, 120), title: String(msg.title || msg.query || "").slice(0, 300), price: Number(msg.price) || null } });
        return { ok: true };
      }
      if (msg.type === "vf-saff-task") { const job = await get("saff"); return job && job.tabId === tabId ? { task: job } : {}; }
      if (msg.type === "vf-saff-done") {
        const job = await get("saff");
        if (!job || job.tabId !== tabId) return { ok: false };
        await store.remove("saff");
        if (job.auto) {
          await postFetch("", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ shopee: { job: job.job, result: msg.result || { ok: false, error: "UI" } } }) }).catch(() => {});
        } else chrome.tabs.sendMessage(job.vfTab, { type: "vf-saff-result", job: job.job, result: msg.result || { ok: false, error: "UI" } }).catch(() => {});
        setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 1500);
        return { ok: true };
      }
      if (msg.type === "vf-tt-pending") return { pending: ttWaiting.has(tabId) };
      // 14 Dec: a clip kept only on this computer: the extension reads it from the PC worker and hands it to the page.
      if (msg.type === "vf-local-video") {
        if (!/^http:\/\/127\.0\.0\.1:47391\/clip\/[0-9a-f-]{36}$/i.test(String(msg.url || ""))) return { ok: false, error: "BAD_URL" };
        const response = await fetch(msg.url, { cache: "no-store" });
        if (!response.ok) return { ok: false, error: "HTTP " + response.status };
        const bytes = new Uint8Array(await response.arrayBuffer());
        let text = "";
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return { ok: true, b64: btoa(text) };
      }
      if (msg.type === "vf-tt-items") { const done = ttWaiting.get(tabId); if (done) done(msg.items); return { ok: !!done }; }
      if (msg.type === "vf-tt-manual") {
        const vf = await chrome.tabs.create({ url: (await openSite()) + "/product-clips/affiliate?import=1", active: true, openerTabId: tabId });
        await store.set({ ["ttmanual:" + vf.id]: { items: msg.items, at: Date.now() } });
        return { ok: true };
      }
      if (msg.type === "vf-tt-hello") {
        const got = await get("ttmanual:" + tabId);
        if (got) await store.remove("ttmanual:" + tabId);
        return got ? { items: got.items } : {};
      }
      if (msg.type === "vf-basket") {
        try {
          const response = await fetch(portal + "/api/tiktok-shop/live-basket", { credentials: "include", headers: { "x-viralflow-extension": "1" }, cache: "no-store" });
          const body = await response.json().catch(() => ({}));
          return { ok: response.ok && !!body.ok, signedIn: body.signedIn !== false, products: Array.isArray(body.products) ? body.products : [], pinEverySec: Number(body.pinEverySec) || 180 };
        } catch { return { ok: false, offline: true, products: [] }; }
      }
      if (msg.type === "vf-live-comment") {
        // 27 Nov: TikTok refuses the comment reader on this network, so LIVE Manager's own chat goes to Praew through
        // ViralFlow (Chrome keeps web pages away from this computer's own ports); the PC bridge picks it up.
        try {
          const response = await fetch(portal + "/api/praew-live", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-viralflow-extension": "1" }, body: JSON.stringify({ type: "comment", user: String(msg.user || "").slice(0, 24), text: String(msg.text || "").slice(0, 200) }) });
          return { ok: response.ok, signedIn: response.status !== 401 };
        } catch { return { ok: false, offline: true }; }
      }
      if (msg.type === "vf-live-pin") {
        // 1 Dec: tell Praew (through ViralFlow -> PC bridge) which product is really pinned, so she talks about that one.
        try {
          const response = await fetch(portal + "/api/praew-live", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-viralflow-extension": "1" },
            body: JSON.stringify({ type: "pin", title: String(msg.title || "").slice(0, 300), productId: String(msg.productId || "").slice(0, 40) }) });
          return { ok: response.ok };
        } catch { return { ok: false, offline: true }; }
      }
      if (msg.type === "vf-live-title") {
        // 1 Dec (Lucky: name the live automatically): what was filled, and which fields the page has (for checking)
        const body = { type: "liveTitle", title: String(msg.title || "").slice(0, 100), filled: !!msg.filled, saved: !!msg.saved,
          fields: (Array.isArray(msg.fields) ? msg.fields : []).slice(0, 20).map(f => String(f).slice(0, 160)) };
        try {
          const response = await fetch(portal + "/api/praew-live", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-viralflow-extension": "1" }, body: JSON.stringify(body) });
          return { ok: response.ok };
        } catch { return { ok: false, offline: true }; }
      }
      if (msg.type === "vf-tt-media" && tabId) {
        const job = await get("photoTab");
        if (job && job.tabId === tabId) {
          if (String(msg.productId || "") === job.productId) await photoPageEnd(tabId, Array.isArray(msg.images) ? msg.images : []);
          return { ok: true };
        }
      }
      if (msg.type === "vf-live-prices" || msg.type === "vf-tt-media") {
        // 1 Dec: LIVE Manager basket prices (Praew's price strip) / photos of a product page the owner opened (Praew's photo window)
        const body = msg.type === "vf-live-prices"
          ? { type: "prices", items: (Array.isArray(msg.items) ? msg.items : []).slice(0, 30).map(i => ({ title: String(i.title || "").slice(0, 300), price: String(i.price || "").slice(0, 40), sample: String(i.sample || "").slice(0, 200) })).filter(i => i.title) }
          : { type: "media", productId: String(msg.productId || ""), title: String(msg.title || "").slice(0, 300), images: (Array.isArray(msg.images) ? msg.images : []).slice(0, 12).map(String) };
        try {
          const response = await fetch(portal + "/api/praew-live", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-viralflow-extension": "1" }, body: JSON.stringify(body) });
          return { ok: response.ok };
        } catch { return { ok: false, offline: true }; }
      }
      if (msg.type === "vf-wait") { await new Promise(r => setTimeout(r, Math.max(0, Math.min(Number(msg.ms) || 0, 20_000)))); return { ok: true }; }
      if (msg.type === "vf-kick") { setTimeout(poll, 500); return { ok: true }; }
      if (msg.type === "vf-task") {
        const posting = await get("posting");
        if (!posting || posting.tabId !== tabId) return {};
        await store.set({ posting: { ...posting, started: true } });
        return { task: posting.task, step: posting.step || null };
      }
      if (msg.type === "vf-step") {
        const posting = await get("posting");
        if (posting && posting.tabId === tabId) await store.set({ posting: { ...posting, step: msg.step || null, published: posting.published || !!msg.published } });
        return { ok: true };
      }
      if (msg.type === "vf-meta-task") {
        const job = await get("metaJob");
        if (!job || job.tabId !== tabId) return {};
        await store.set({ metaJob: { ...job, started: true } });
        const threads = (await get("metaThreads")) || {};
        const thread = job.clip.thread ? { ...job.clip.thread, url: (threads[job.clip.thread.key] || {}).url || null } : null;
        // 30 Dec: a check's two pictures, read on this computer before the tab opened, go to the page as data.
        if (job.clip.check) {
          const pics = checkPictures && checkPictures.clipId === job.clip.id ? checkPictures : null;
          if (!pics) { await metaFinish(tabId, { ok: false, error: "META_RESUMED", notStarted: true }); return {}; }
          return { clip: { ...job.clip, check: { ...job.clip.check, pictures: pics.pictures } }, short: false, oneImage: true, thread: null };
        }
        return { clip: job.clip, short: !!job.short, oneImage: !!job.oneImage, thread };
      }
      // 24 Dec: the account's Meta AI chat (its address once Meta gave it one), forgotten when it no longer opens.
      if (msg.type === "vf-meta-thread") {
        const job = await get("metaJob");
        if (!job || job.tabId !== tabId || !job.clip.thread || job.clip.thread.key !== msg.key) return { ok: false };
        const threads = (await get("metaThreads")) || {};
        if (msg.url && /^https:\/\/www\.meta\.ai\/[^\s]+$/.test(msg.url)) threads[msg.key] = { url: msg.url, at: Date.now() };
        else delete threads[msg.key];
        const kept = Object.entries(threads).sort((a, b) => b[1].at - a[1].at).slice(0, 60);
        await store.set({ metaThreads: Object.fromEntries(kept) });
        return { ok: true };
      }
      if (msg.type === "vf-meta-face") {
        const job = await get("metaJob");
        if (!job || job.tabId !== tabId) return {};
        const answer = await metaCall({ action: "presenter-face", clipId: job.clip.id }).catch(() => null);
        return { url: answer && typeof answer.url === "string" ? answer.url : null };
      }
      if (msg.type === "vf-meta-step") {
        const job = await get("metaJob");
        if (job && job.tabId === tabId) await store.set({ metaJob: { ...job, step: String(msg.step || "").slice(0, 120), hidden: !!msg.hidden, submitted: job.submitted || !!msg.submitted, submittedAt: job.submittedAt || (msg.submitted ? Date.now() : undefined) } });
        // 13 Dec: the owner's tab comes back only when someone is using the computer; otherwise Meta AI stays in front.
        if (job && job.tabId === tabId && msg.submitted && !job.submitted && job.back && await userActive()) chrome.tabs.update(job.back, { active: true }).catch(() => {});
        return { ok: true };
      }
      if (msg.type === "vf-meta-video") return metaDeliver(tabId, msg);
      if (msg.type === "vf-meta-answer") return checkAnswer(tabId, msg);
      if (msg.type === "vf-meta-fail") { await metaFinish(tabId, { ok: false, error: msg.error, notStarted: !!msg.notStarted }); return { ok: true }; }
      if (msg.type === "vf-posted") { await finish(tabId, msg.result || { ok: false }); return { ok: true }; }
      if (msg.type === "vf-open") {
        const shop = await chrome.tabs.create({ url: msg.link, active: true, openerTabId: tabId });
        await store.set({ ["shop:" + shop.id]: { vfTab: tabId, job: msg.job || null, at: Date.now() } });
        await trackTab(shop.id, "shop");
        return { ok: true, tab: shop.id };
      }
      if (msg.type === "vf-pending") {
        const got = await get("shop:" + tabId);
        return { pending: !!got && Date.now() - got.at < 5 * 60_000 };
      }
      if (msg.type === "vf-captured") {
        const got = await get("shop:" + tabId);
        if (!got) return { ok: false };
        await store.remove("shop:" + tabId);
        // The ViralFlow page saves the details and then closes this tab; if it does not, the minute check does 1 minute later.
        await store.set({ openTabs: ((await get("openTabs")) || []).map(t => t.id === tabId ? { ...t, done: Date.now() } : t) });
        await chrome.tabs.sendMessage(got.vfTab, { type: "vf-capture", job: got.job, capture: msg.capture || null, error: msg.error || null, shopTab: tabId });
        return { ok: true };
      }
      if (msg.type === "vf-manual") {
        const vf = await chrome.tabs.create({ url: (await openSite()) + "/product-clips/fetch?manual=1", active: true, openerTabId: tabId });
        await store.set({ ["manual:" + vf.id]: { capture: msg.capture, at: Date.now() } });
        return { ok: true };
      }
      if (msg.type === "vf-hello") {
        const got = await get("manual:" + tabId);
        if (got) await store.remove("manual:" + tabId);
        return got ? { capture: got.capture } : {};
      }
      if (msg.type === "vf-close") {
        for (const id of msg.tabs || []) if (typeof id === "number") await chrome.tabs.remove(id).catch(() => {});
        if (msg.self && tabId) await chrome.tabs.remove(tabId).catch(() => {});
        return { ok: true };
      }
      return {};
    };
    work().then(reply, error => reply({ ok: false, error: String(error) }));
    return true;
  });
}

/** On ViralFlow's /product-clips/fetch page: open the product, then post what came back with the owner's sign-in. */
function viralflowPage() {
  // Lets ViralFlow's install button show "ติดตั้งแล้ว".
  document.documentElement.dataset.vfExtension = "1";
  document.documentElement.dataset.vfVersion = chrome.runtime.getManifest().version;
  // A clip was just approved for posting (or the page was opened): look for work now instead of within a minute.
  try { chrome.runtime.sendMessage({ type: "vf-kick" }); } catch { /* extension reloading */ }
  // 24 Dec (the idle check is every 10 min now): a click on a ViralFlow page (approve, order, paste a link; the page moves
  // without loading again) looks for work 4 s later, at most once a minute.
  let kickedAt = Date.now();
  document.addEventListener("click", () => {
    if (Date.now() - kickedAt < 60_000) return;
    kickedAt = Date.now();
    setTimeout(() => { try { chrome.runtime.sendMessage({ type: "vf-kick" }); } catch { /* extension reloading */ } }, 4000);
  }, { capture: true, passive: true });
  // 14 Dec (Lucky): clips live on this computer. Chrome keeps a web page from reading 127.0.0.1 without asking, so the
  // extension reads each clip from the PC worker and gives the player a local copy (one at a time).
  (async () => {
    for (const video of document.querySelectorAll("video[data-local-clip]")) {
      if (video.readyState > 0 && !video.error) continue;
      try {
        const got = await chrome.runtime.sendMessage({ type: "vf-local-video", url: "http://127.0.0.1:47391/clip/" + video.dataset.localClip });
        if (!got || !got.ok) continue;
        const raw = atob(got.b64), bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        video.src = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" })) + "#t=0.1";
      } catch { /* extension reloading or the PC worker is off */ }
    }
  })();
  // Shopee Affiliate match for a clip: the page asks with a DOM event, the answer comes back as one (JSON text both ways).
  window.addEventListener("vf-shopee-search", event => {
    let ask = {};
    try { ask = JSON.parse(String(event.detail || "{}")); } catch { return; }
    const answer = result => window.dispatchEvent(new CustomEvent("vf-shopee-result", { detail: JSON.stringify({ job: ask.job, result }) }));
    try { chrome.runtime.sendMessage({ type: "vf-saff-search", job: ask.job, query: ask.query, title: ask.title, price: ask.price }, a => { if (!a || !a.ok) answer({ ok: false, error: a && a.busy ? "BUSY" : "EXTENSION" }); }); }
    catch { answer({ ok: false, error: "EXTENSION" }); }
  });
  chrome.runtime.onMessage.addListener(msg => {
    if (msg && msg.type === "vf-saff-result") window.dispatchEvent(new CustomEvent("vf-shopee-result", { detail: JSON.stringify({ job: msg.job, result: msg.result }) }));
  });
  const tt = document.getElementById("vf-tt");
  if (tt) {
    // 25 Nov: ViralFlow's TikTok Shop page. Pull best-sellers from TikTok Shop's pages, or save what the owner sent from one.
    const status = text => { const el = document.getElementById("vf-tt-status"); if (el) { el.hidden = false; el.textContent = text; } };
    const saveChunk = async items => {
      const response = await fetch("/api/tiktok-shop/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items }) });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok && !!body.ok, saved: Number(body.saved) || 0, text: body.message || "บันทึกไม่สำเร็จ" };
    };
    // A showcase holds up to 2,000 products: send them 400 at a time.
    const save = async items => {
      let last = { ok: false, saved: 0, text: "บันทึกไม่สำเร็จ" }, saved = 0;
      for (let i = 0; i < items.length; i += 400) { last = await saveChunk(items.slice(i, i + 400)); saved += last.saved; }
      return { ...last, saved, text: items.length > 400 && saved ? `ได้สินค้าจาก TikTok Shop ${saved} รายการ` : last.text };
    };
    let total = 0;
    chrome.runtime.onMessage.addListener(msg => {
      if (!msg || msg.type !== "vf-tt-batch") return;
      (async () => {
        if (msg.items && msg.items.length) {
          const r = await save(msg.items); total += r.saved;
          // A whole showcase came back: products it no longer lists lose their mark.
          if (r.saved && msg.items.some(i => i && i.showcase)) {
            await fetch("/api/tiktok-shop/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: [], closeShowcase: true }) }).catch(() => null);
          }
        }
        status(`กำลังดึงสินค้าขายดีจาก TikTok Shop… หน้า ${msg.done}/${msg.total} · ได้แล้ว ${total} รายการ`);
        if (msg.done === msg.total) {
          // 20 Dec (Lucky): the tab the extension opened to read before an auto-post round closes once it has saved.
          if (new URLSearchParams(location.search).get("autopull") === "1") {
            status(`ดึงเสร็จแล้ว ได้สินค้า ${total} รายการ กำลังปิดแท็บนี้…`);
            setTimeout(() => { try { chrome.runtime.sendMessage({ type: "vf-close", self: true }); } catch { /* the minute check closes it */ } }, 1500);
            return;
          }
          status(`ดึงเสร็จแล้ว ได้สินค้า ${total} รายการ กำลังโหลดรายการใหม่…`); setTimeout(() => location.reload(), 1500);
        }
      })();
    });
    const button = document.getElementById("vf-tt-pull");
    if (button) {
      button.disabled = false;
      button.onclick = async () => {
        let urls = [];
        try { urls = JSON.parse(tt.dataset.urls || "[]"); } catch { /* none */ }
        button.disabled = true; total = 0;
        status("กำลังเปิดหน้า TikTok Shop ในแท็บเบื้องหลัง (หน้าละไม่เกิน 30 วิ)…");
        chrome.runtime.sendMessage({ type: "vf-tt-pull", urls });
      };
    }
    // 26 Nov (Lucky: only products that pay commission): the owner's own showcase in LIVE Manager, with commissions.
    const showcase = document.getElementById("vf-tt-showcase");
    if (showcase) {
      showcase.disabled = false;
      showcase.onclick = () => {
        showcase.disabled = true; total = 0;
        status("กำลังอ่านโชว์เคสของคุณใน LIVE Manager (แท็บเบื้องหลัง ประมาณ 3 นาที อย่าปิดแท็บนั้น)… ต้องล็อกอิน TikTok ใน Chrome นี้");
        // 11 Dec: a read already running, or a page left from before the extension updated itself, used to say nothing.
        try {
          chrome.runtime.sendMessage({ type: "vf-tt-pull", urls: [showcase.dataset.url] }, answer => {
            if (chrome.runtime.lastError || !answer) { status("ส่วนขยายเพิ่งอัปเดต รีเฟรชหน้านี้แล้วกดอีกครั้ง"); showcase.disabled = false; return; }
            if (answer.busy) status("กำลังอ่านโชว์เคสอยู่แล้วจากรอบก่อน เสร็จแล้วหน้าจะโหลดใหม่เอง");
          });
        } catch { status("ส่วนขยายเพิ่งอัปเดต รีเฟรชหน้านี้แล้วกดอีกครั้ง"); showcase.disabled = false; }
      };
    }
    (async () => {
      for (let i = 0; i < 4; i++) {
        const answer = await new Promise(done => { try { chrome.runtime.sendMessage({ type: "vf-tt-hello" }, a => done(a || {})); } catch { done({}); } });
        if (answer.items) { const r = await save(answer.items); location.href = "/product-clips/affiliate?msg=" + encodeURIComponent(r.text); return; }
        await new Promise(r => setTimeout(r, 700));
      }
    })();
    return;
  }
  const root = document.getElementById("vf-fetch");
  if (!root) return;
  const say = text => { const el = document.getElementById("vf-status"); if (el) el.textContent = text; };
  const send = msg => new Promise(done => { try { chrome.runtime.sendMessage(msg, answer => done(answer || {})); } catch { done({}); } });
  const wait = ms => new Promise(done => setTimeout(done, ms));
  async function post(job, capture, error) {
    say("กำลังส่งข้อมูลสินค้าเข้า ViralFlow…");
    try {
      const response = await fetch("/api/product-capture/auto", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId: job || undefined, capture: capture || undefined, error: error || undefined }) });
      const body = await response.json().catch(() => ({}));
      const text = body.message || (response.ok ? "ส่งแล้ว" : "ส่งไม่สำเร็จ");
      say(text);
      return { ok: response.ok && !!body.ok, text };
    } catch (cause) {
      say("ส่งไม่สำเร็จ: " + String(cause));
      return { ok: false, text: "ส่งไม่สำเร็จ" };
    }
  }
  // 18 Dec (Lucky: "tab โปรแกรมขึ้นเต็มไปหมด"): a tab the worker opened always closes itself, also when nothing came back.
  const auto = root.dataset.auto === "1";
  let answered = false;
  chrome.runtime.onMessage.addListener(msg => {
    if (!msg || msg.type !== "vf-capture" || answered) return;
    answered = true;
    post(msg.job, msg.capture, msg.error).then(async result => {
      await send({ type: "vf-close", tabs: [msg.shopTab] });
      // Opened by the worker: close this tab too once the owner could see the result.
      if (auto) { await wait(result.ok ? 4000 : 8000); await send({ type: "vf-close", self: true }); }
    });
  });
  (async () => {
    if (root.dataset.link) {
      say("กำลังเปิดหน้าสินค้าใน Chrome ของคุณ…");
      const opened = await send({ type: "vf-open", link: root.dataset.link, job: root.dataset.job });
      say("กำลังอ่านหน้าสินค้า (ไม่เกิน 2 นาที)…");
      // The product page never answered (not loaded, not a product page): say so once (counts as a try) and close both tabs.
      await wait(120_000);
      if (answered) return;
      answered = true;
      await post(root.dataset.job, null, "PAGE_NOT_READY");
      await send({ type: "vf-close", tabs: typeof opened.tab === "number" ? [opened.tab] : [] });
      if (auto) { await wait(5000); await send({ type: "vf-close", self: true }); }
      return;
    }
    if (root.dataset.job && auto) {
      // The clip stopped waiting before this tab opened (done, failed, or read by another tab): nothing to do here.
      say("คลิปนี้ไม่ได้รอข้อมูลสินค้าแล้ว ปิดแท็บนี้เอง");
      await wait(5000);
      return void await send({ type: "vf-close", self: true });
    }
    for (let i = 0; i < 6; i++) {
      const answer = await send({ type: "vf-hello" });
      if (answer.capture) {
        const result = await post(null, answer.capture);
        location.href = "/product-clips/affiliate?msg=" + encodeURIComponent(result.text);
        return;
      }
      await wait(800);
    }
    say("ไม่มีข้อมูลสินค้ารออยู่ เปิดหน้าสินค้า Shopee/Lazada แล้วกดปุ่ม ⚡ ส่งเข้า ViralFlow ที่มุมขวาล่าง");
  })();
}

/** On Shopee/Lazada pages: read the product the page shows (auto for a ViralFlow tab, or by the owner's button). */
function shopPage() {
  const send = msg => new Promise(done => { try { chrome.runtime.sendMessage(msg, answer => done(answer || {})); } catch { done({}); } });
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const all = selector => Array.prototype.slice.call(document.querySelectorAll(selector));
  const ldTexts = () => all('script[type="application/ld+json"]').map(s => s.textContent || "");
  const hasProduct = () => ldTexts().some(t => /"@type"\s*:\s*"Product"/.test(t));
  function full(raw) {
    const url = String(raw || "").replace(/^\/\//, "https://");
    const shopee = /^(https:\/\/[^/]+susercontent\.com\/file\/[\w-]+?)(_tn)?(@.*)?$/.exec(url);
    if (shopee) return shopee[1];
    return url.replace(/_\d+x\d+q\d+\.(jpg|png|webp)(_\.webp)?$/i, "").split("?")[0];
  }
  async function photo(url) {
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      const blob = await response.blob();
      if (!/^image\/(jpeg|png|webp)$/.test(blob.type) || blob.size > 700_000) return null;
      const data = await new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = fail; r.readAsDataURL(blob); });
      return { url, base64: data.split(",")[1] || "" };
    } catch { return null; }
  }
  async function capture() {
    const ld = ldTexts();
    const metas = all('meta[property^="og:"],meta[name="description"]').map(m => m.outerHTML);
    const html = "<html><head><title>" + document.title.replace(/</g, "") + "</title>" + metas.join("")
      + ld.map(t => '<script type="application/ld+json">' + t + "</scr" + "ipt>").join("") + "</head></html>";
    let main = [];
    for (const t of ld) { try { for (const o of [].concat(JSON.parse(t))) if (o && o["@type"] === "Product" && o.image) main = main.concat(o.image); } catch { /* not JSON */ } }
    const og = document.querySelector('meta[property="og:image"]');
    if (og && og.content) main.push(og.content);
    main = main.map(full);
    const family = u => { const m = /\/file\/([a-z]+-\d+)-/.exec(u); return m ? m[1] : null; };
    const families = new Set(main.map(family).filter(Boolean));
    const imgs = all("img");
    const gallery = imgs.map(i => full(i.currentSrc || i.src)).filter(u => families.has(family(u)));
    const large = imgs.filter(i => i.naturalWidth >= 400 && i.naturalHeight >= 400).map(i => full(i.currentSrc || i.src));
    const images = [...new Set(main.concat(gallery, large))].filter(u => /^https:\/\//.test(u)).slice(0, 12);
    const photos = [];
    for (const url of images) { if (photos.length >= 3) break; const p = await photo(url); if (p) photos.push(p); }
    const h = document.querySelector("h1");
    return { finalUrl: location.origin + location.pathname, html, dom: { title: document.title.slice(0, 500), h1: (h ? h.innerText : "").slice(0, 500), images }, images: photos };
  }
  async function auto() {
    for (let i = 0; i < 60 && !hasProduct(); i++) await wait(1000);
    if (!hasProduct()) return send({ type: "vf-captured", error: "PAGE_NOT_READY" });
    // Let the gallery photos load before reading them.
    window.scrollBy(0, 500); await wait(2500); window.scrollTo(0, 0); await wait(500);
    return send({ type: "vf-captured", capture: await capture() });
  }
  function button() {
    if (document.getElementById("vf-send")) return;
    const b = document.createElement("button");
    b.id = "vf-send";
    b.textContent = "⚡ ส่งเข้า ViralFlow";
    b.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:14px 20px;border:0;border-radius:14px;background:#ff3b6b;color:#fff;font:700 16px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.3);cursor:pointer";
    b.onclick = async () => {
      b.disabled = true; b.textContent = "กำลังส่ง…";
      await send({ type: "vf-manual", capture: await capture() });
      b.disabled = false; b.textContent = "⚡ ส่งเข้า ViralFlow";
    };
    document.body.appendChild(b);
  }
  (async () => {
    let pending = false;
    for (let i = 0; i < 3 && !pending; i++) { pending = !!(await send({ type: "vf-pending" })).pending; if (!pending) await wait(700); }
    if (pending) return auto();
    // The shop changes pages without reloading: show the button whenever a product is on screen.
    setInterval(() => {
      const shown = document.getElementById("vf-send");
      if (hasProduct()) button(); else if (shown) shown.remove();
    }, 2000);
  })();
}

/**
 * On TikTok Shop's web pages (shop.tiktok.com): read the products the page lists, with the numbers TikTok Shop shows
 * (price, sold, rating). Automatically in a tab ViralFlow opened for "ดึงสินค้าขายดี", or by the owner's button.
 * Reads only the page's own product data; never cookies or sign-ins.
 */
function tiktokPage() {
  const send = msg => new Promise(done => { try { chrome.runtime.sendMessage(msg, answer => done(answer || {})); } catch { done({}); } });
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const category = () => { const m = /\/c\/([a-z0-9-]+)\//.exec(location.pathname); return m ? m[1] : null; };
  const first = list => (Array.isArray(list) && typeof list[0] === "string" ? list[0] : null);
  function fromData() {
    const out = [];
    for (const id of ["__MODERN_ROUTER_DATA__", "__MODERN_SSR_DATA__"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      let data;
      try { data = JSON.parse(el.textContent || ""); } catch { continue; }
      const walk = (o, depth) => {
        if (!o || typeof o !== "object" || depth > 18 || out.length > 600) return;
        if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return; }
        if (o.product_id && typeof o.title === "string" && (o.sold_info || o.product_price_info)) {
          const price = o.product_price_info || {}, rate = o.rate_info || {}, seo = o.seo_url || {};
          out.push({ productId: String(o.product_id), title: o.title, shopName: (o.seller_info && o.seller_info.shop_name) || null,
            price: price.sale_price_decimal || null, originalPrice: price.origin_price_decimal || null,
            sold: o.sold_info ? o.sold_info.sold_count : null, rating: rate.score || null, reviews: rate.review_count || null,
            image: o.image ? first(o.image.url_list) : null, url: seo.canonical_url || null, category: category() });
          return;
        }
        for (const k in o) walk(o[k], depth + 1);
      };
      walk(data, 0);
    }
    return out;
  }
  /** Products loaded while scrolling are only on screen (no numbers): kept so the owner can still pick them. */
  function fromCards(known) {
    const out = [];
    for (const a of Array.prototype.slice.call(document.querySelectorAll('a[href*="/pdp/"]'))) {
      const m = /\/pdp\/(?:[^/]+\/)?(\d{6,30})/.exec(a.pathname);
      if (!m || known.has(m[1])) continue;
      const title = (a.innerText || "").split("\n").map(t => t.trim()).filter(t => t.length > 5)[0];
      const img = a.querySelector("img");
      if (title) { known.add(m[1]); out.push({ productId: m[1], title: title.slice(0, 300), image: img ? img.currentSrc || img.src : null, url: a.href, category: category() }); }
    }
    return out;
  }
  const collect = () => { const list = fromData(); return list.concat(fromCards(new Set(list.map(i => i.productId)))); };
  /**
   * 1 Dec: on a product page the owner opened, the product's own photos (TikTok's image servers only) go to Praew's photo
   * window for that product. Read from the page's own product data; no extra requests to TikTok, nothing opened by itself.
   */
  const IMG = /^https:\/\/[a-z0-9.-]+\.(ibyteimg|tiktokcdn|tiktokcdn-us|byteimg)\.com\//;
  function productId() { const m = /\/(?:pdp|view\/product)\/(?:[^/]+\/)?(\d{6,30})/.exec(location.pathname); return m ? m[1] : null; }
  function gallery(id) {
    const urls = [], add = u => { if (typeof u === "string" && IMG.test(u) && !urls.includes(u) && urls.length < 12) urls.push(u); };
    let title = "";
    for (const elId of ["__MODERN_ROUTER_DATA__", "__MODERN_SSR_DATA__"]) {
      const el = document.getElementById(elId); if (!el) continue;
      let data; try { data = JSON.parse(el.textContent || ""); } catch { continue; }
      const pics = (o, depth, path) => {
        if (!o || typeof o !== "object" || depth > 6) return;
        if (Array.isArray(o)) { for (const x of o) pics(x, depth + 1, path); return; }
        if (Array.isArray(o.url_list) && /image|img|cover/i.test(path) && !/seller|shop|logo|avatar|icon|review|comment|video|live|banner/i.test(path)) add(o.url_list[0]);
        for (const k in o) pics(o[k], depth + 1, path + "/" + k);
      };
      const find = (o, depth) => {
        if (!o || typeof o !== "object" || depth > 18) return;
        if (Array.isArray(o)) { for (const x of o) find(x, depth + 1); return; }
        if (String(o.product_id || "") === id) { if (!title && typeof o.title === "string") title = o.title; pics(o, 0, ""); }
        for (const k in o) find(o[k], depth + 1);
      };
      find(data, 0);
    }
    return { title, urls };
  }
  /**
   * 17 Dec (Lucky: furniture clips say their size, filled in automatically): in a product tab ViralFlow opened for a clip
   * that waits for a furniture product's size, read what the product's own data says (description, specifications)
   * plus the lines on screen that look like a size, and hand them back. Reads only the page; nothing is clicked.
   */
  function productText(id) {
    const lines = [], add = t => { const v = String(t || "").replace(/\s+/g, " ").trim(); if (v.length >= 2 && v.length <= 400 && !/^https?:/.test(v) && !lines.includes(v) && lines.length < 200) lines.push(v); };
    const strings = (o, depth) => {
      if (o == null || depth > 12) return;
      if (typeof o === "string") {
        const t = o.trim();
        if (/^[[{]/.test(t)) { try { strings(JSON.parse(t), depth + 1); return; } catch { /* plain text */ } }
        for (const part of t.split(/\n+/)) add(part);
        return;
      }
      if (typeof o !== "object") return;
      if (Array.isArray(o)) { for (const x of o) strings(x, depth + 1); return; }
      const name = o.name || o.prop_name || o.attr_name || o.key, value = o.value || o.value_name || o.attr_value || o.values;
      if (typeof name === "string" && (typeof value === "string" || Array.isArray(value))) add(name + ": " + [].concat(value).map(v => typeof v === "object" && v ? v.name || v.value || "" : v).join(", "));
      for (const k in o) if (!/url|image|img|video|icon|avatar|logo|seller|shop|review|comment|recommend|similar|track|log_?id|^id$/i.test(k)) strings(o[k], depth + 1);
    };
    for (const elId of ["__MODERN_ROUTER_DATA__", "__MODERN_SSR_DATA__"]) {
      const el = document.getElementById(elId); if (!el) continue;
      let data; try { data = JSON.parse(el.textContent || ""); } catch { continue; }
      const find = (o, depth) => {
        if (!o || typeof o !== "object" || depth > 18) return;
        if (Array.isArray(o)) { for (const x of o) find(x, depth + 1); return; }
        if (String(o.product_id || "") === id) strings(o, 0);
        for (const k in o) find(o[k], depth + 1);
      };
      find(data, 0);
    }
    // What the page shows that looks like a size (the description may be drawn only on screen).
    const size = /\d+(?:\.\d+)?\s*[x×*]\s*\d+|กว้าง|ยาว|สูง|ลึก|ขนาด|dimension|width|length|height/i;
    for (const line of (document.body ? document.body.innerText : "").split(/\n+/)) if (size.test(line) && /\d/.test(line)) add(line);
    return lines;
  }
  async function captureForClip() {
    const id = productId();
    if (!id) return send({ type: "vf-captured", error: "PAGE_NOT_READY" });
    for (let i = 0; i < 30 && !gallery(id).title; i++) await wait(1000);
    // Let the description below the photos load before reading.
    for (let i = 0; i < 4; i++) { window.scrollBy(0, 900); await wait(900); }
    window.scrollTo(0, 0); await wait(400);
    const g = gallery(id), h = document.querySelector("h1");
    const text = productText(id);
    if (!g.title && !text.length) return send({ type: "vf-captured", error: "PAGE_NOT_READY" });
    return send({ type: "vf-captured", capture: { finalUrl: location.origin + location.pathname,
      dom: { title: (g.title || document.title).slice(0, 500), h1: (h ? h.innerText : "").slice(0, 500), description: text.join("\n").slice(0, 6000), images: g.urls } } });
  }
  const mediaSent = new Set();
  setInterval(() => {
    const id = productId(); if (!id || mediaSent.has(id)) return;
    const g = gallery(id); if (!g.urls.length) return;
    mediaSent.add(id); send({ type: "vf-tt-media", productId: id, title: g.title, images: g.urls });
  }, 3000);
  (async () => {
    if (productId()) {
      let clip = false;
      for (let i = 0; i < 3 && !clip; i++) { clip = !!(await send({ type: "vf-pending" })).pending; if (!clip) await wait(600); }
      if (clip) return captureForClip();
    }
    let pending = false;
    for (let i = 0; i < 3 && !pending; i++) { pending = !!(await send({ type: "vf-tt-pending" })).pending; if (!pending) await wait(600); }
    if (pending) { await wait(2500); return send({ type: "vf-tt-items", items: collect() }); }
    const b = document.createElement("button");
    b.id = "vf-tt-send";
    b.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;padding:14px 20px;border:0;border-radius:14px;background:#ff3b6b;color:#fff;font:700 16px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.3);cursor:pointer";
    b.textContent = "⚡ ส่งสินค้าหน้านี้เข้า ViralFlow";
    b.onclick = async () => {
      const items = collect();
      if (!items.length) { b.textContent = "หน้านี้ไม่มีรายการสินค้า"; setTimeout(() => { b.textContent = "⚡ ส่งสินค้าหน้านี้เข้า ViralFlow"; }, 2500); return; }
      b.disabled = true; b.textContent = `กำลังส่ง ${items.length} รายการ…`;
      await send({ type: "vf-tt-manual", items });
      b.disabled = false; b.textContent = "⚡ ส่งสินค้าหน้านี้เข้า ViralFlow";
    };
    document.body.appendChild(b);
  })();
}

/**
 * 26 Nov (Lucky: pin the basket automatically): on TikTok Shop's LIVE Manager (shop.tiktok.com/streamer/…), signed in
 * as the owner. Every 15 s it asks ViralFlow for the live basket (the owner's switched-on TikTok picks), adds any that
 * are missing to the LIVE product list through LIVE Manager's own "Product URL" box, and while the owner is live it
 * pins the next one every few minutes; Praew presents whatever is pinned. It only adds and pins: it never removes a
 * product, never starts or ends a live, and a button on the page pauses it. Never reads cookies or passwords.
 */
function liveManagerPage() {
  const send = msg => new Promise(done => { try { chrome.runtime.sendMessage(msg, answer => done(answer || {})); } catch { done({}); } });
  // 1 Dec: Chrome slows timers in a hidden tab to about once a minute (LIVE Manager usually sits behind other windows before the
  // live), so filling the basket took many minutes. Waits are timed by the extension's background instead (not slowed).
  const wait = ms => new Promise(done => { let over = false; const end = () => { if (!over) { over = true; done(); } };
    const t = setTimeout(end, ms); try { chrome.runtime.sendMessage({ type: "vf-wait", ms }, () => { void chrome.runtime.lastError; clearTimeout(t); end(); }); } catch { /* old page */ } });
  /**
   * In a tab ViralFlow opened to read the owner's showcase: list every showcase product with its commission, through
   * the same list LIVE Manager's "Showcase products" page loads (the owner's own sign-in, read only), and hand it back.
   */
  async function readShowcase() {
    const num = v => { const m = String(v == null ? "" : v).replace(/,/g, "").match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
    const get = url => new Promise(done => { const x = new XMLHttpRequest(); x.open("GET", url); x.withCredentials = true;
      x.onload = () => { try { done(JSON.parse(x.responseText)); } catch { done(null); } }; x.onerror = () => done(null); x.send(); });
    // The list sometimes says has_more: false early or answers a page empty: read up to data.total, each page up to 4 tries.
    const byId = new Map();
    let total = null;
    for (let offset = 0; offset < 2500 && (total == null || offset < total); offset += 50) {
      let data = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const body = await get(`/api/v1/streamer_desktop/search_product/list?size=50&offset=${offset}&origin=2&user_language=en&locale=en&aid=253642&app_name=i18n_ecom_alliance&device_platform=web&carrier_region=th`);
        data = body && body.data;
        if (data && (data.products || []).length) break;
        await wait(800);
      }
      if (data && data.total) total = Number(data.total);
      for (const p of (data && data.products) || []) {
        if (!p || !p.product_id || !p.title || p.is_hide) continue;
        const cover = p.cover && Array.isArray(p.cover.url_list) ? p.cover.url_list[0] : null;
        byId.set(String(p.product_id), { productId: String(p.product_id), title: String(p.title).slice(0, 300), shopName: p.seller_info && p.seller_info.shop_name || null,
          price: num(p.format_available_price), originalPrice: num(p.format_origin_price),
          commission: num(p.affiliate_info && p.affiliate_info.est_commission_expense), stock: p.stock_status === 1 ? num(p.stock_num) : 0,
          image: cover, showcase: true });
      }
      if (total == null && !(data && data.has_more)) break;
      await wait(300);
    }
    const items = [...byId.values()];
    return items;
  }
  const pendingRead = (async () => {
    for (let i = 0; i < 3; i++) { if ((await send({ type: "vf-tt-pending" })).pending) return true; await wait(600); }
    return false;
  })();
  const vis = el => !!el && el.getClientRects().length > 0;
  const text = el => ((el && (el.innerText || el.textContent)) || "").trim();
  const all = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
  const visibleButtons = root => all("button", root).filter(vis);
  async function until(find, ms) { const end = Date.now() + ms; while (Date.now() < end) { const v = find(); if (v) return v; await wait(300); } return null; }
  function setValue(input, value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const ADD = /^(Add products|เพิ่มสินค้า)$/i;
  const PIN = /^(Pin|ปักหมุด|ปัก)$/i;
  const UNPIN = /^(Unpin|เลิกปักหมุด|ยกเลิกปักหมุด|ยกเลิกการปักหมุด|เลิกปัก)$/i;
  const drawer = () => all(".arco-drawer").find(d => vis(d) && d.querySelector(".arco-tabs-header-title"));
  const blockingModal = () => all(".arco-modal").find(m => vis(m));

  pendingRead.then(async pending => {
    if (pending) { await wait(1500); await send({ type: "vf-tt-items", items: await readShowcase() }); return; }
    // 13 Dec (Lucky's screenshot, 22:09): the LIVE helper's black box showed on the Showcase Products page ("no products
    // chosen for the live"). It belongs to the live only: it starts once this tab is on a LIVE page (/streamer/live/…, also
    // when the owner moves there inside LIVE Manager without a reload), never on the showcase or other pages.
    const onLive = () => /\/streamer\/live\//.test(location.pathname);
    if (onLive()) { automate(); return; }
    const look = setInterval(() => { if (onLive()) { clearInterval(look); automate(); } }, 3000);
  });
  function automate() {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:2147483647;max-width:360px;padding:10px 12px;border-radius:12px;background:#111;color:#fff;font:600 13px system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center";
  const line = document.createElement("span");
  const toggle = document.createElement("button");
  toggle.style.cssText = "border:0;border-radius:8px;padding:6px 10px;font:700 12px system-ui,sans-serif;cursor:pointer";
  box.append(line, toggle);
  document.body.appendChild(box);
  let paused = false;
  // 30 Nov: declared here, before the first say(). It used to be declared with the chat reader further down, so say("กำลังเชื่อม…")
  // threw (temporal dead zone) and stopped everything: no basket fill, no pinning, no comments.
  let chatNote = "";
  const say = t => { line.textContent = "ViralFlow · " + t + (chatNote ? " · " + chatNote : ""); };
  const showToggle = () => { toggle.textContent = paused ? "▶ เริ่มออโต้" : "⏸ หยุดออโต้"; toggle.style.background = paused ? "#25c26e" : "#444"; toggle.style.color = "#fff"; };
  toggle.onclick = async () => { paused = !paused; showToggle(); await chrome.storage.local.set({ vfLivePaused: paused }); say(paused ? "หยุดออโต้ไว้" : "เริ่มออโต้แล้ว"); };
  chrome.storage.local.get("vfLivePaused").then(v => { paused = !!v.vfLivePaused; showToggle(); });
  showToggle();
  say("กำลังเชื่อม…");

  /** Tip pop-ups cover the page on every load: close them (✕, "Got it" or Esc). Esc on a confirm box only cancels it. */
  async function clearPopups() {
    for (let i = 0; i < 3; i++) {
      const modal = blockingModal();
      if (!modal) return true;
      const close = modal.querySelector(".arco-modal-close-icon") || visibleButtons(modal).find(b => /^(Got it|รับทราบ|เข้าใจแล้ว)$/i.test(text(b)));
      // Esc (what a person would press) closes the "AI-generated insights" one, which has no ✕; it never confirms anything.
      if (close) close.click();
      else for (const el of [document.activeElement, modal, document]) if (el) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
      await wait(800);
    }
    return !blockingModal();
  }

  async function openAddDrawer() {
    const open = drawer();
    if (open) return open;
    const empty = visibleButtons().find(b => ADD.test(text(b)) && !b.closest(".arco-drawer"));
    if (empty) { empty.click(); return until(drawer, 6000); }
    const plus = visibleButtons().find(b => /^\+?\s*(Add|เพิ่ม)$/i.test(text(b)));
    if (!plus) return null;
    for (let i = 0; i < 3; i++) {
      plus.click();
      const item = await until(() => {
        const menu = all(".arco-dropdown").find(vis);
        return menu && all("div,span", menu).find(e => ADD.test(text(e)));
      }, 2000);
      if (item) { item.click(); return until(drawer, 6000); }
    }
    return null;
  }

  /** Adds one product by its link; "added", "there" (already in the list or not addable) or "fail". */
  async function addOne(d, url) {
    const tab = all(".arco-tabs-header-title", d).find(t => /Product URL|URL|ลิงก์/i.test(text(t)));
    if (!tab) return "fail";
    if (!/active/.test(tab.className)) { tab.click(); await wait(800); }
    const pane = d.querySelector(".arco-tabs-content-item-active");
    const input = pane && pane.querySelector("input");
    const find = pane && pane.querySelector("button");
    if (!input || !find) return "fail";
    setValue(input, url);
    await wait(300);
    // The box keeps the last product's row until the new one loads: wait for the row to change (26 Nov: without this,
    // the 2nd and 3rd product read the 1st one's row and were skipped).
    const before = text(pane);
    find.click();
    await until(() => { const now = text(pane); return now !== before && /฿|Unidentified|ไม่พบ|ไม่รู้จัก/.test(now) && !/Loading/.test(now); }, 8000);
    await wait(600);
    const add = visibleButtons(d).find(b => ADD.test(text(b)));
    // A product row with "Add products" greyed out = it is already in the LIVE list (checked 26 Nov); no row = bad link.
    if (!add || add.disabled) return /฿/.test(text(pane)) && !/Unidentified|ไม่พบ|ไม่รู้จัก/.test(text(pane)) ? "there" : "fail";
    // The last product's "added" note can still be on screen: only a new one counts.
    const notes = () => all(".arco-message").filter(m => /success|สำเร็จ/i.test(text(m))).length;
    const seen = notes();
    add.click();
    // TikTok keeps one copy of a product: re-adding one already listed says nothing (or not "success") and changes nothing.
    const ok = await until(() => notes() > seen, 6000);
    return ok ? "added" : "there";
  }

  const checkedAt = new Map();
  // Adding a product that is already listed does nothing on TikTok's side (checked 26 Nov), so a slow recheck is safe.
  const RECHECK_MS = 30 * 60_000;
  const quietCount = new Map();
  async function fillBasket(products) {
    // 1 Dec: a product whose row is already in "Buy now" needs no add window (after a reload all were re-checked one by one)
    const rows = basketRows().map(rowTitle);
    for (const p of products) if (rows.some(t => chosenRow(t, [p]))) checkedAt.set(p.productId, Date.now());
    const due = products.filter(p => !checkedAt.has(p.productId) || Date.now() - checkedAt.get(p.productId) > RECHECK_MS);
    if (!due.length) return;
    if (!(await clearPopups())) { say("มีหน้าต่างค้างบนหน้านี้ ปิดก่อนแล้วระบบจะเติมตะกร้าต่อ"); return; }
    const d = await openAddDrawer();
    if (!d) { say("หาปุ่มเพิ่มสินค้าไม่เจอ"); return; }
    let added = 0, failed = 0;
    for (const p of due) {
      say(`กำลังเช็กสินค้าในตะกร้า ${p.title.slice(0, 30)}…`);
      const result = await addOne(d, p.url);
      if (result === "added") added++;
      if (result === "fail") failed++;
      // "there" without TikTok's note can also be an add that silently did not take: try once more on the next round.
      const quiet = (quietCount.get(p.productId) || 0) + (result === "there" ? 1 : 0);
      quietCount.set(p.productId, result === "added" ? 0 : quiet);
      if (result === "added" || quiet >= 2) checkedAt.set(p.productId, Date.now());
      await wait(2000);
    }
    const cancel = visibleButtons(d).find(b => /^(Cancel|ยกเลิก)$/i.test(text(b)));
    if (cancel) cancel.click();
    await wait(800);
    say(`ตะกร้าไลฟ์ครบ ${products.length} ตัว` + (added ? ` (เพิ่มใหม่ ${added})` : "") + (failed ? ` · เพิ่มไม่ได้ ${failed}` : ""));
  }

  /**
   * 30 Nov (Lucky: fully automatic): before the live, take out of "Buy now" what ViralFlow did not choose this time (the best
   * products are re-chosen at every start). Only rows whose title is read; never during a live. Each removed title is logged
   * (chrome.storage "vfRemoved") so it can be added back by its link.
   */
  const tkey = t => String(t || "").toLowerCase().replace(/^\s*\[live\]\s*/i, "").replace(/[^a-z0-9฀-๿]+/g, "");
  const chosenRow = (title, products) => {
    const k = tkey(title);
    return products.some(p => { const q = tkey(p.title); return !!k && !!q && (k.startsWith(q.slice(0, 20)) || q.startsWith(k.slice(0, 20))); });
  };
  const basketRows = () => all("div.rounded-4.mb-8").filter(r => vis(r) && r.querySelector("svg[class*=arco-icon-del]") && !r.closest(".arco-drawer"));
  const rowTitle = r => (text(r).split(String.fromCharCode(10)).find(l => l.trim().length > 8) || "").trim();
  async function pruneBasket(products) {
    if (live() || !products.length) return 0;
    let removed = 0;
    for (let round = 0; round < 25; round++) {
      let row = basketRows().find(r => !chosenRow(rowTitle(r), products));
      if (!row) {   // the list draws rows as it scrolls: look further down once
        const list = basketRows()[0] && basketRows()[0].parentElement && basketRows()[0].parentElement.closest("[class*=overflow]");
        if (list) { list.scrollTop = list.scrollHeight; await wait(800); row = basketRows().find(r => !chosenRow(rowTitle(r), products)); list.scrollTop = 0; }
        if (!row) break;
      }
      const title = rowTitle(row);
      const icon = row.querySelector("svg[class*=arco-icon-del]");
      (icon.closest("button,span,div") || icon).dispatchEvent(new MouseEvent("click", { bubbles: true }));
      // TikTok asks "... will be removed from your LIVE list once ...": confirm with its other button (not Cancel). It only takes
      // the product off this LIVE's list; it can be added back by its link.
      const box = await until(() => all(".arco-modal,.arco-popconfirm,.arco-popover-content").find(e => vis(e) && /removed from your LIVE list|ออกจากรายการ/i.test(text(e))), 3000);
      const btns = box ? visibleButtons(box) : [];
      const ok = btns.length === 2 && btns.some(b => /^(Cancel|ยกเลิก)$/i.test(text(b))) ? btns.find(b => !/^(Cancel|ยกเลิก)$/i.test(text(b))) : null;
      if (!ok) break;
      ok.click(); removed++;
      const log = ((await chrome.storage.local.get("vfRemoved")).vfRemoved || []).slice(-49);
      log.push({ title: title.slice(0, 200), at: new Date().toISOString() });
      await chrome.storage.local.set({ vfRemoved: log });
      say(`เอาออกจากตะกร้า (ไม่ได้ถูกเลือกรอบนี้): ${title.slice(0, 30)}…`);
      await wait(1800);
    }
    return removed;
  }

  /** The pin control of the product card that shows this title, or null when that card is not on screen. */
  function pinOf(title) {
    // 1 Dec: only product rows of the Buy now list (the rows with a trash-can icon). A coupon/promo card ("ลด 12%") is never touched.
    const key = title.replace(/\s+/g, " ").slice(0, 24);
    for (const row of basketRows()) {
      if (!text(row).replace(/\s+/g, " ").includes(key)) continue;
      const b = all("button,[role=button]", row).find(x => vis(x) && (PIN.test(text(x) || x.getAttribute("aria-label") || "") || UNPIN.test(text(x) || x.getAttribute("aria-label") || "")));
      if (!b) return { button: null, pinned: /ปักหมุดแล้ว|Pinned/i.test(text(row)), row };
      return { button: b, pinned: UNPIN.test(text(b) || b.getAttribute("aria-label") || ""), row };
    }
    return null;
  }
  /** The product list only draws the cards in view: scroll it a screen at a time until the card shows up. */
  async function findPin(title) {
    let found = pinOf(title);
    if (found) return found;
    const list = all("div").find(e => /virtualized/.test(String(e.className)) && e.scrollHeight > e.clientHeight + 10)
      || all("div").find(e => /virtualized/.test(String(e.className)));
    const scroller = list && (list.scrollHeight > list.clientHeight + 10 ? list : list.parentElement);
    if (!scroller) return null;
    const start = scroller.scrollTop;
    scroller.scrollTop = 0;
    await wait(400);
    for (let i = 0; i < 40 && !(found = pinOf(title)); i++) {
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) break;
      scroller.scrollTop += Math.max(200, scroller.clientHeight - 80);
      await wait(400);
    }
    // 1 Dec: always put the list back where it was (the jump showed on the browser-pushed live)
    if (!found) scroller.scrollTop = start;
    else setTimeout(() => { scroller.scrollTop = start; }, 1500);
    return found;
  }
  /**
   * 27 Nov: the sidebar keeps its "Go LIVE now" button while a live from TikTok LIVE Studio runs, so that button says
   * nothing. A live shows its running clock (hh:mm:ss) over the video preview: that clock is the sign.
   */
  // 1 Dec: Practice mode (Lucky's test before a real live) has no running clock but a "Practice mode"/"โหมดฝึกซ้อม" badge; it
  // counts as live so pinning and chat can be tried without a public live.
  const live = () => all("span,div,p").some(e => vis(e) && !e.children.length && ((/^\d{2}:\d{2}:\d{2}$/.test(text(e)) && text(e) !== "00:00:00") || /^(Practice mode|โหมดฝึกซ้อม)$/i.test(text(e))));
  let lastPinAt = 0, next = 0;
  async function pinLog(entry) {
    const log = ((await chrome.storage.local.get("vfPinLog")).vfPinLog || []).slice(-49);
    log.push({ at: new Date().toISOString(), ...entry });
    await chrome.storage.local.set({ vfPinLog: log });
  }
  const isPinnedNow = async title => { const f = await findPin(title); return !!f && f.pinned; };
  async function pinNext(products, everySec) {
    if (!live()) { say(`ตะกร้า ${products.length} ตัวพร้อม · ระบบจะปักให้เองเมื่อเริ่มไลฟ์`); return; }
    if (Date.now() - lastPinAt < everySec * 1000) return;
    for (let tries = 0; tries < products.length; tries++) {
      const p = products[next % products.length];
      next++;
      const found = await findPin(p.title);
      if (!found || (!found.button && !found.pinned)) continue;
      let ok = found.pinned;
      // 1 Dec: click, then check on the page that the row really shows it is pinned; one retry.
      for (let attempt = 0; !ok && attempt < 2 && found.button; attempt++) {
        const f = attempt ? await findPin(p.title) : found;
        if (!f || !f.button) break;
        f.button.click();
        for (let i = 0; i < 10 && !ok; i++) { await wait(500); ok = await isPinnedNow(p.title); }
      }
      await pinLog({ productId: p.productId, title: p.title.slice(0, 80), ok });
      if (!ok) { say(`ปักไม่ติด: ${p.title.slice(0, 30)}… จะลองตัวถัดไป`); continue; }
      lastPinAt = Date.now();
      const told = await send({ type: "vf-live-pin", productId: p.productId, title: p.title });
      say(`📌 ปักแล้ว: ${p.title.slice(0, 40)}` + (told.ok ? " · บอกแพรวแล้ว" : " · ส่งให้แพรวไม่ได้") + ` · ตัวต่อไปใน ${Math.round(everySec / 60)} นาที`);
      return;
    }
    say("ไลฟ์อยู่ แต่ปักสินค้าในตะกร้าไม่ติด");
  }

  /**
   * 1 Dec: the price each basket row shows (the price a viewer pays in this live), for the price strip on Praew's screen.
   * Only a row's own plain baht amount that is not struck through and not a commission line; a row without one sends no price.
   */
  const BAHT = /^฿\s?[\d,]+(?:\.\d+)?$/;
  // a price range ("฿199 - ฿399", variants) is shown as the basket shows its low end: "เริ่ม ฿199"
  const RANGE = /^฿\s?([\d,]+(?:\.\d+)?)\s*[-–~]\s*฿?\s?[\d,]+(?:\.\d+)?$/;
  function rowPrice(r) {
    const rg = all("*", r).find(e => !e.children.length && vis(e) && RANGE.test(text(e)));
    if (rg) return "เริ่ม ฿" + RANGE.exec(text(rg))[1];
    const c = all("*", r).find(e => !e.children.length && vis(e) && BAHT.test(text(e))
      && !/line-through/.test(getComputedStyle(e).textDecorationLine || "")
      && !/ค่าคอม|คอมมิชชั่น|Commission|Earn|รายได้/i.test(text(e.parentElement && e.parentElement.parentElement)));
    return c ? text(c).replace(/\s/g, "") : "";
  }
  let lastPrices = "", lastPricesAt = 0;
  async function sendPrices() {
    const items = basketRows().map(r => ({ title: rowTitle(r), price: rowPrice(r), sample: text(r).replace(/\s+/g, " ").slice(0, 200) })).filter(i => i.title);
    if (!items.length) return;
    const key = JSON.stringify(items.map(i => [i.title, i.price]));
    if (key === lastPrices && Date.now() - lastPricesAt < 2 * 60_000) return;   // re-read every 2 min (the screen hides prices older than 5 min)
    const r = await send({ type: "vf-live-prices", items });
    if (r.ok) { lastPrices = key; lastPricesAt = Date.now(); }
  }

  /**
   * 1 Dec (Lucky: "name the live automatically"): before going live, fill LIVE Manager's LIVE title box with a real title made
   * from the products of this live, and press that box's own Save/บันทึก (never Go LIVE / start). Only while not live and only
   * when the box is on screen; a title the owner typed themself (not "Untitled" and not one of ours) is left alone. What the page
   * shows (its text boxes, any AI-content option) is reported once so it can be checked.
   */
  const shortName = t => String(t || "").replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 3).join(" ").slice(0, 22);
  const describe = e => [e.tagName.toLowerCase(), e.placeholder || "", e.getAttribute("aria-label") || "", (text(e.closest("label")) || text(e.parentElement && e.parentElement.previousElementSibling) || "").slice(0, 40), "val=" + String(e.value || "").slice(0, 30), "max=" + (e.maxLength > 0 ? e.maxLength : "")].join(" | ");
  const TITLE_HINT = /title|ชื่อ\s*(live|ไลฟ์)|หัวข้อ|ชื่อเรื่อง/i;
  function titleBox() {
    return all("input,textarea").filter(e => vis(e) && !e.disabled && !e.readOnly && e.type !== "file" && e.type !== "checkbox" && e.type !== "radio")
      .find(e => TITLE_HINT.test([e.placeholder, e.getAttribute("aria-label"), e.name, e.id, text(e.closest("label")), text(e.parentElement && e.parentElement.previousElementSibling), text(e.parentElement && e.parentElement.parentElement && e.parentElement.parentElement.previousElementSibling)].join(" ")));
  }
  let titleDone = false, titleReported = "", lastProducts = [];
  // the LIVE title is asked in the window "เริ่ม LIVE ตอนนี้" opens: look every second while a window is open (fill before the owner confirms)
  setInterval(() => { if (!titleDone && all(".arco-modal,.arco-drawer,[role=dialog]").some(vis)) setTitle(lastProducts).catch(() => {}); }, 1000);
  async function setTitle(products) {
    if (titleDone || live()) return;
    const box = titleBox();
    // report what is on screen (once, and again whenever a dialog/drawer opens): text boxes, buttons, any AI-content option
    const dialogs = all(".arco-modal,.arco-drawer,[role=dialog]").filter(vis);
    const seen = "d:" + dialogs.map(d => text(d).slice(0, 40)).join("|");
    if (seen !== titleReported) {
      titleReported = seen;
      const root = dialogs.length ? dialogs : [document.body];
      const fields = root.flatMap(r => all("input,textarea", r).filter(vis).map(describe));
      const buttons = root.flatMap(r => all("button,[role=button],[role=switch],[role=checkbox]", r).filter(vis).map(b => "button: " + (text(b) || b.getAttribute("aria-label") || "").slice(0, 40))).filter(x => x.length > 8);
      const ai = all("span,div,p,label").filter(e => vis(e) && !e.children.length && /AI|AIGC|ปัญญาประดิษฐ์|generated|สร้างขึ้น|เนื้อหาที่สร้าง/i.test(text(e))).map(e => "AI-text: " + text(e).slice(0, 120));
      send({ type: "vf-live-title", title: dialogs.length ? "(dialog open)" : "", filled: false, saved: false, fields: ai.concat(fields, buttons).slice(0, 20) });
    }
    if (!box) return;
    const cur = String(box.value || "").trim();
    if (cur && !/untitled/i.test(cur) && !/^แพรวพาช้อป/.test(cur)) { titleDone = true; return; }
    const first = products[0] ? shortName(products[0].title) : "";
    const max = box.maxLength > 0 ? box.maxLength : 32;
    let title = first ? `แพรวพาช้อป · ${first} ราคาพิเศษในตะกร้า` : "แพรวพาช้อป ราคาพิเศษในตะกร้า";
    if (title.length > max) title = first ? `แพรวพาช้อป · ${first}`.slice(0, max) : title.slice(0, max);
    if (cur === title) { titleDone = true; return; }
    const proto = box.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    box.focus(); Object.getOwnPropertyDescriptor(proto, "value").set.call(box, title);
    box.dispatchEvent(new Event("input", { bubbles: true })); box.dispatchEvent(new Event("change", { bubbles: true })); box.blur();
    await wait(400);
    // the box's own Save button: inside the same dialog/form, labelled exactly Save / บันทึก (never Confirm/OK: in a go-live
    // dialog that could start the live)
    let saved = false;
    for (let root = box.parentElement, i = 0; root && i < 8 && !saved; root = root.parentElement, i++) {
      const b = all("button", root).filter(vis).find(x => /^(Save|บันทึก)$/i.test(text(x)));
      if (b && !b.disabled) { b.click(); saved = true; }
    }
    titleDone = true;
    send({ type: "vf-live-title", title, filled: true, saved, fields: [describe(box)] });
    say(`ตั้งชื่อไลฟ์แล้ว: ${title}`);
  }

  let busy = false, busySince = 0;
  async function tick() {
    if (busy && Date.now() - busySince > 4 * 60_000) { busy = false; say("รอบก่อนค้าง เริ่มใหม่"); }   // a stuck step never blocks for long
    if (busy || paused) return;
    busy = true; busySince = Date.now();
    try {
      const basket = await send({ type: "vf-basket" });
      if (basket.offline) { say("ต่อ ViralFlow ไม่ได้ (เน็ตหรือเซิร์ฟเวอร์)"); return; }
      if (!basket.signedIn) { say("ล็อกอิน ViralFlow ใน Chrome นี้ก่อน"); return; }
      const products = (basket.products || []).filter(p => p && /^\d{6,30}$/.test(String(p.productId)) && /^https:\/\/shop\.tiktok\.com\//.test(String(p.url)));
      if (!products.length) { say("ยังไม่มีสินค้าที่เลือกไว้ขายในไลฟ์ (เลือกที่หน้า สินค้าขายดี TikTok)"); return; }
      if (!/\/streamer\/live\//.test(location.pathname)) { say("เปิดหน้า LIVE console เพื่อให้ระบบเติมและปักตะกร้า"); return; }
      await fillBasket(products);
      await pruneBasket(products);
      await pinNext(products, basket.pinEverySec || 180);
      await sendPrices().catch(() => {});
      lastProducts = products;
      await setTitle(products).catch(() => {});
    } catch (error) {
      say("สะดุด: " + String(error && error.message || error).slice(0, 80));
    } finally { busy = false; }
  }
  setTimeout(tick, 4000);
  chrome.runtime.onMessage.addListener(msg => { if (msg && msg.type === "vf-live-tick") { tick(); readChat().catch(() => {}); } });
  // prices are read on their own too (reading only): they keep coming even while a basket step is busy
  setInterval(() => { sendPrices().catch(() => {}); }, 180_000);
  setInterval(tick, 60_000); // 4 Dec (Vercel Hobby free quota): the basket/prices calls ran 24/7 in the kept-alive LIVE Manager tab.

  /**
   * 27 Nov: Praew reads the viewers' comments from this page's Chat panel (TikTok blocks the comment reader on this
   * network). Only comments that appear after the page opened are sent, each once, while a live runs.
   */
  const seen = new WeakSet();
  let primed = false, sent = 0;
  function chatList() {
    // 30 Nov: LIVE Manager can be in Thai (Lucky switched it): the chat panel's heading is then "แชท".
    const header = all("div,span,p").find(e => vis(e) && !e.children.length && /^(Chat|แชท)$/i.test(text(e)));   // the heading is a <p> (checked 30 Nov)
    for (let box = header && header.parentElement, i = 0; box && i < 8; box = box.parentElement, i++) {
      const list = box.querySelector(".arco-list-content");
      if (list) return list;
    }
    return null;
  }
  function parseRow(row) {
    const lines = (row.innerText || "").split("\n").map(l => l.trim()).filter(Boolean);
    if (!lines.length) return null;
    if (lines.length >= 2) return { user: lines[0].replace(/[:：]$/, ""), text: lines.slice(1).join(" ") };
    const m = lines[0].match(/^(.{1,40}?)\s*[:：]\s*(.+)$/);
    return m ? { user: m[1], text: m[2] } : null;
  }
  async function readChat() {
    if (!live()) { primed = false; return; }
    const list = chatList();
    if (!list) return;
    const rows = Array.prototype.slice.call(list.children).flatMap(c => c.children.length === 1 && c.firstElementChild.children.length > 1 ? [c.firstElementChild] : [c]);
    for (const row of rows) {
      if (seen.has(row)) continue;
      seen.add(row);
      if (!primed) continue;
      const c = parseRow(row);
      if (!c || !c.text || /Welcome to TikTok LIVE|Community Guidelines|ยินดีต้อนรับสู่|แนวทางชุมชน|แนวทางปฏิบัติของชุมชน/i.test(c.text)) continue;
      const answer = await send({ type: "vf-live-comment", user: c.user, text: c.text });
      if (answer.ok) sent++;
      chatNote = answer.ok ? `ส่งคอมเมนต์ให้แพรวแล้ว ${sent}` : answer.signedIn === false ? "ล็อกอิน ViralFlow ใน Chrome นี้ก่อน แพรวถึงจะอ่านคอมเมนต์ได้" : "ส่งคอมเมนต์ให้แพรวไม่ได้ (เน็ตหรือเซิร์ฟเวอร์)";
    }
    primed = true;
  }
  setInterval(() => { readChat().catch(() => {}); }, 2000);
  }
}

/**
 * On Facebook, Instagram and YouTube Studio: only in a tab the extension opened to post a clip (any other page is
 * left alone). Does what a person would do in the platform's own upload page, signed in as the user, with an overlay
 * that says ViralFlow is working and a STOP button. Never reads cookies or passwords.
 */
function socialPage() {
  const send = msg => new Promise(done => { try { chrome.runtime.sendMessage(msg, answer => done(answer || {})); } catch { done({}); } });
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const host = location.hostname;
  const platform = /facebook\.com$/.test(host) ? "FACEBOOK" : /instagram\.com$/.test(host) ? "INSTAGRAM" : /youtube\.com$/.test(host) ? "YOUTUBE" : /tiktok\.com$/.test(host) ? "TIKTOK" : null;
  if (!platform) return;
  let stopped = false, overlay = null, stepText = null;
  class Stop extends Error {}
  const fail = code => { throw new Stop(code); };

  function showOverlay(task) {
    overlay = document.createElement("div");
    overlay.id = "vf-overlay";
    overlay.style.cssText = "position:fixed;inset:0;z-index:2147483646;pointer-events:none;background:rgba(5,10,20,.35);display:flex;align-items:center;justify-content:center";
    const card = document.createElement("div");
    card.style.cssText = "pointer-events:auto;min-width:300px;max-width:420px;padding:18px 22px;border-radius:16px;background:#0b1220;color:#e6fff4;border:1px solid #1ee6a0;box-shadow:0 0 32px rgba(30,230,160,.45);font:600 14px system-ui,sans-serif;text-align:center";
    const spin = document.createElement("div");
    spin.style.cssText = "width:34px;height:34px;margin:0 auto 10px;border-radius:50%;border:3px solid rgba(30,230,160,.25);border-top-color:#1ee6a0;animation:vfspin 1s linear infinite";
    const style = document.createElement("style");
    style.textContent = "@keyframes vfspin{to{transform:rotate(360deg)}}";
    const title = document.createElement("div");
    title.textContent = "ViralFlow กำลังทำงานอยู่…";
    title.style.cssText = "color:#1ee6a0;font-size:16px;margin-bottom:4px";
    const what = document.createElement("div");
    what.textContent = "โพสต์ “" + task.name + "”";
    what.style.cssText = "font-weight:500;opacity:.9";
    stepText = document.createElement("div");
    stepText.style.cssText = "font-weight:500;opacity:.75;margin:6px 0 10px;font-size:13px";
    const note = document.createElement("div");
    note.textContent = "อย่าปิดแท็บนี้ · กด STOP เพื่อหยุด";
    note.style.cssText = "font-weight:500;opacity:.6;font-size:12px;margin-bottom:10px";
    const stop = document.createElement("button");
    stop.textContent = "STOP";
    stop.style.cssText = "padding:8px 22px;border:0;border-radius:10px;background:#ff3b6b;color:#fff;font:700 14px system-ui,sans-serif;cursor:pointer";
    stop.onclick = () => { stopped = true; stop.disabled = true; stop.textContent = "กำลังหยุด…"; };
    card.append(style, spin, title, what, stepText, note, stop);
    overlay.append(card);
    document.documentElement.append(overlay);
  }
  const step = (text, published) => { if (stepText) stepText.textContent = text; send({ type: "vf-step", step: text, published: !!published }); };

  const shown = el => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !(overlay && overlay.contains(el));
  async function until(find, timeoutMs, code) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (stopped) fail("STOPPED");
      let found = null;
      try { found = find(); } catch { found = null; }
      if (found) return found;
      if (Date.now() > end) fail(typeof code === "function" ? code() : code);
      await wait(700);
    }
  }
  const all = (selector, root) => Array.prototype.slice.call((root || document).querySelectorAll(selector));
  const disabled = el => el.disabled || el.getAttribute("aria-disabled") === "true" || !!el.closest('[aria-disabled="true"]');
  /** A visible button whose own words (aria-label or text) are exactly one of `words`; the innermost one wins. */
  function button(words, root, { enabled = true } = {}) {
    const re = new RegExp("^(" + words.join("|") + ")$", "i");
    const list = all('button,[role="button"],a[role="link"],[role="menuitem"],[role="tab"]', root).filter(el => shown(el) && (re.test((el.getAttribute("aria-label") || "").trim()) || re.test((el.innerText || "").replace(/\s+/g, " ").trim())));
    const inner = list.filter(el => !list.some(other => other !== el && el.contains(other)));
    const pick = inner.find(el => !enabled || !disabled(el));
    return pick || null;
  }
  function click(el) {
    el.scrollIntoView({ block: "center" });
    const at = el.getBoundingClientRect(), opts = { bubbles: true, cancelable: true, view: window, clientX: at.left + at.width / 2, clientY: at.top + at.height / 2 };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, opts));
    el.click();
  }
  function setFile(input, file) {
    const data = new DataTransfer();
    data.items.add(file);
    input.files = data.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function typeInto(el, text, replace) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const setter = Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set;
      setter.call(el, replace ? text : el.value + text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    if (replace) document.execCommand("selectAll", false);
    // Line by line: the platforms' editors turn Enter into a new paragraph.
    text.split("\n").forEach((line, i) => {
      if (i && !document.execCommand("insertParagraph", false)) document.execCommand("insertLineBreak", false);
      if (line) document.execCommand("insertText", false, line);
    });
  }
  const pageSays = re => re.test(document.body ? document.body.innerText : "");
  const videoInput = root => all('input[type="file"]', root).find(i => /video|mp4|\*/.test(i.accept || "*")) || null;

  async function video(task) {
    step("กำลังโหลดไฟล์คลิป…");
    try {
      let blob;
      // 20 Dec (Supabase Free egress): a clip also kept on this computer is read from there first, the cloud link only if that fails.
      const local = /^http:\/\/127\.0\.0\.1:/.test(task.videoUrl) ? await chrome.runtime.sendMessage({ type: "vf-local-video", url: task.videoUrl }).catch(() => null) : null;
      if (local && !local.ok && task.cloudUrl) task = { ...task, videoUrl: task.cloudUrl };
      if (/^http:\/\/127\.0\.0\.1:/.test(task.videoUrl)) {
        // 14 Dec: the clip is on this computer only (the PC worker must be running).
        const got = local;
        if (!got || !got.ok) fail("NO_VIDEO: " + ((got && got.error) || "เปิดโปรแกรม ClipMaker ในคอมก่อน"));
        const raw = atob(got.b64), bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        blob = new Blob([bytes], { type: "video/mp4" });
      } else {
        const response = await fetch(task.videoUrl, { cache: "no-store" });
        if (!response.ok) fail("NO_VIDEO: HTTP " + response.status);
        blob = await response.blob();
      }
      if (blob.size < 1000) fail("NO_VIDEO: empty");
      return new File([blob], "viralflow-clip.mp4", { type: "video/mp4" });
    } catch (error) { if (error instanceof Stop) throw error; fail("NO_VIDEO: " + String(error).slice(0, 80)); }
  }

  // ------------------------------------------------------------ Facebook Reels (the profile or Page the user is using)
  const NEXT = ["Next", "ถัดไป"];
  async function facebook(task) {
    if (document.querySelector('form[action*="login"] input[name="email"], input[name="pass"]') || /\/login/.test(location.pathname)) fail("LOGIN");
    const file = await video(task);
    step("กำลังอัปโหลดคลิปไป Facebook…");
    const input = await until(() => videoInput(), 60_000, "UI: no upload box");
    setFile(input, file);
    const box = () => all('[contenteditable="true"][role="textbox"]').find(shown);
    // Upload, then the edit step; the description box is on the last step.
    for (let i = 0; i < 4 && !box(); i++) {
      const next = await until(() => box() || button(NEXT), 10 * 60_000, "UI: no Next button");
      if (next === box()) break;
      click(next);
      await wait(2500);
    }
    step("กำลังใส่แคปชัน…");
    const text = await until(box, 60_000, "UI: no description box");
    typeInto(text, task.caption, true);
    await wait(1200);
    const publish = await until(() => button(["Publish", "เผยแพร่", "Share now", "แชร์เลย", "Post", "โพสต์"]), 10 * 60_000, "UI: no Publish button");
    const start = location.href;
    step("กำลังเผยแพร่…", true);
    click(publish);
    await until(() => location.href !== start || pageSays(/Your reel (is|was) (published|shared|live)|reel.{0,20}published|เผยแพร่รีล.{0,20}แล้ว|รีลของคุณ.{0,30}(แล้ว|เผยแพร่)/i)
      || !document.contains(publish) || !shown(publish), 5 * 60_000, "TIMEOUT");
    await wait(3000);
    return { ok: true, url: null };
  }

  // ------------------------------------------------------------ Instagram Reels
  async function instagram(task) {
    if (/\/accounts\/login/.test(location.pathname) || document.querySelector('input[name="username"]')) fail("LOGIN");
    const file = await video(task);
    step("กำลังเปิดหน้าสร้างโพสต์ Instagram…");
    const create = await until(() => {
      const svg = all("svg[aria-label]").find(s => /^(New post|Create|โพสต์ใหม่|สร้าง)$/i.test(s.getAttribute("aria-label")) && shown(s));
      return svg ? svg.closest('a,[role="link"],[role="button"],button') || svg : null;
    }, 60_000, "UI: no Create button");
    click(create);
    await wait(1500);
    const dialog = () => all('[role="dialog"]').filter(shown).pop() || null;
    for (let i = 0; i < 8 && !videoInput(dialog() || document); i++) {
      const item = button(["Post", "โพสต์"]);
      if (item) { click(item); await wait(1500); } else await wait(700);
    }
    const input = await until(() => videoInput(dialog() || document), 30_000, "UI: no upload box");
    step("กำลังอัปโหลดคลิปไป Instagram…");
    setFile(input, file);
    const caption = () => all('[contenteditable="true"][role="textbox"]', dialog() || document).find(shown);
    for (let i = 0; i < 5 && !caption(); i++) {
      const next = await until(() => caption() || button(["OK", "ตกลง"], dialog() || document) || button(NEXT, dialog() || document), 5 * 60_000, "UI: no Next button");
      if (next === caption()) break;
      click(next);
      await wait(2500);
    }
    step("กำลังใส่แคปชัน…");
    typeInto(await until(caption, 60_000, "UI: no caption box"), task.caption.slice(0, 2200), true);
    await wait(1200);
    const share = await until(() => button(["Share", "แชร์"], dialog() || document), 60_000, "UI: no Share button");
    step("กำลังแชร์…", true);
    click(share);
    await until(() => pageSays(/(reel|post) has been shared|Your (reel|post) has been shared|แชร์(รีล|โพสต์)ของคุณแล้ว|ถูกแชร์แล้ว|แชร์แล้ว/i)
      || all('img[alt*="checkmark" i]').some(shown), 10 * 60_000, "TIMEOUT");
    await wait(2000);
    return { ok: true, url: null };
  }

  // ------------------------------------------------------------ YouTube Shorts (YouTube Studio)
  async function youtube(task) {
    const file = await video(task);
    step("กำลังเปิดหน้าอัปโหลด YouTube…");
    let input = videoInput();
    if (!input) {
      const create = await until(() => document.querySelector("#create-icon, ytcp-button#create-icon") || button(["Create", "สร้าง"]), 60_000, "LOGIN");
      click(create);
      await wait(1200);
      const upload = await until(() => document.querySelector("#text-item-0, tp-yt-paper-item#text-item-0") || button(["Upload videos", "อัปโหลดวิดีโอ"]), 20_000, "UI: no Upload item");
      click(upload);
      input = await until(() => videoInput(), 30_000, "UI: no upload box");
    }
    step("กำลังอัปโหลดคลิปไป YouTube…");
    setFile(input, file);
    const title = await until(() => all("#title-textarea #textbox, ytcp-social-suggestions-textbox#title-textarea [contenteditable]").find(shown), 3 * 60_000, "UI: no title box");
    step("กำลังใส่ชื่อและคำอธิบาย…");
    await wait(1500);
    typeInto(title, task.title, true);
    const description = all("#description-textarea #textbox, ytcp-social-suggestions-textbox#description-textarea [contenteditable]").find(shown);
    if (description) typeInto(description, task.caption.slice(0, 4900), true);
    const radio = name => all('tp-yt-paper-radio-button[name="' + name + '"]').find(shown);
    click(await until(() => radio("VIDEO_MADE_FOR_KIDS_NOT_MFK"), 30_000, "UI: no made-for-kids choice"));
    // AI-made footage: answer YouTube's "altered or synthetic content" question with yes, where Studio asks it.
    let altered = radio("VIDEO_HAS_ALTERED_CONTENT_YES");
    if (!altered) { const more = document.querySelector("#toggle-button"); if (more && shown(more)) { click(more); await wait(800); altered = radio("VIDEO_HAS_ALTERED_CONTENT_YES"); } }
    if (altered) click(altered);
    for (let i = 0; i < 4 && !radio("PUBLIC"); i++) {
      click(await until(() => { const b = document.querySelector("#next-button"); return b && shown(b) && !disabled(b) ? b : null; }, 60_000, "UI: no Next button"));
      await wait(1500);
    }
    click(await until(() => radio("PUBLIC"), 30_000, "UI: no Public choice"));
    const link = all('a[href*="youtu"]').map(a => a.href).find(h => /youtu\.be\/|\/shorts\/|watch\?v=/.test(h)) || null;
    step("รออัปโหลดเสร็จ (อย่าปิดแท็บ)…");
    // Studio keeps uploading in this tab: wait until the file is fully sent before pressing Publish.
    await until(() => {
      const progress = all("ytcp-video-upload-progress, .progress-label").map(el => el.innerText || "").join(" ");
      return !/Uploading|กำลังอัปโหลด|\d+%/i.test(progress);
    }, 20 * 60_000, "TIMEOUT");
    const done = await until(() => { const b = document.querySelector("#done-button"); return b && shown(b) && !disabled(b) ? b : null; }, 5 * 60_000, "UI: no Publish button");
    step("กำลังเผยแพร่…", true);
    click(done);
    await until(() => document.querySelector("ytcp-video-share-dialog, ytcp-uploads-still-processing-dialog, ytcp-prechecks-warning-dialog")
      || !document.querySelector("ytcp-uploads-dialog"), 5 * 60_000, "TIMEOUT");
    await wait(2000);
    return { ok: true, url: link };
  }


  // ------------------------------------------------------------ TikTok (TikTok Studio upload, with the clip's product as its basket)
  // 10 Dec (Lucky: pin the basket to this clip's product when posting). Never posts without the product attached.
  // 20 Dec (Lucky: auto-post over several TikTok accounts): a clip that names its account is posted only as that account.
  // Which account TikTok has signed in is read from TikTok's own account info (same site, the owner's sign-in); when it
  // is another one, the account menu's "Switch account" is used once (the accounts must be added in this Chrome's TikTok).
  const norm = v => String(v || "").trim().replace(/^@+/, "").toLowerCase();
  async function tiktokHandle() {
    try {
      const r = await fetch("/passport/web/account/info/?aid=1988&app_name=tiktok_web", { credentials: "include", cache: "no-store" });
      const j = await r.json();
      const name = j && j.data && (j.data.username || j.data.unique_id);
      if (name) return norm(name);
    } catch { /* read from the page below */ }
    const link = all('a[href*="/@"]').map(a => (/\/@([^/?#]+)/.exec(a.getAttribute("href") || "") || [])[1]).find(Boolean);
    return link ? norm(decodeURIComponent(link)) : "";
  }
  async function switchTikTok(want) {
    const words = el => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    const SWITCH = /^(Switch account|Switch accounts|สลับบัญชี|เปลี่ยนบัญชี)$/i;
    const findSwitch = () => all('div,span,p,li,button,a,[role="menuitem"]').find(el => shown(el) && el.children.length <= 2 && SWITCH.test(words(el)));
    // The account menu: the avatar at the top of Studio (or of tiktok.com).
    const avatars = all('[data-e2e="profile-icon"],[data-e2e="nav-profile"],header img,[class*="avatar" i] img,[class*="Avatar" i]').filter(shown);
    for (const avatar of avatars.slice(0, 4)) {
      if (findSwitch()) break;
      avatar.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); click(avatar); await wait(1500);
    }
    const sw = findSwitch();
    if (!sw) return false;
    click(sw); await wait(2500);
    const row = all('div,li,button,a,[role="menuitem"],[role="option"]').filter(el => shown(el) && norm(words(el)).includes(want) && words(el).length < 80);
    const inner = row.filter(el => !row.some(o => o !== el && el.contains(o)));
    if (!inner.length) return false;
    click(inner[0]);
    return true;
  }
  async function ensureTikTokAccount(task) {
    if (!task.account) return;
    const want = norm(task.account), key = "vf-tt-switch:" + task.jobId;
    step("กำลังตรวจบัญชี TikTok @" + want + "…");
    const have = await tiktokHandle();
    if (have === want) { sessionStorage.removeItem(key); return; }
    if (!have) fail("TIKTOK_ACCOUNT_UNKNOWN: อ่านชื่อบัญชีที่ล็อกอินไม่ได้ ไม่โพสต์ (กันโพสต์ผิดบัญชี)");
    const tries = Number(sessionStorage.getItem(key) || 0);
    if (tries < 2) {
      sessionStorage.setItem(key, String(tries + 1));
      step("กำลังสลับบัญชี TikTok จาก @" + have + " ไป @" + want + "…");
      if (await switchTikTok(want)) {
        await wait(6000);
        // The switch reloads TikTok; open the upload page again (this script starts over there and checks again).
        location.href = "https://www.tiktok.com/tiktokstudio/upload";
        await wait(60_000);
      }
    }
    sessionStorage.removeItem(key);
    fail("TIKTOK_WRONG_ACCOUNT: Chrome ล็อกอิน @" + have + " อยู่ ต้องการ @" + want + " (เพิ่มบัญชีนี้ใน TikTok ของ Chrome นี้ด้วย “สลับบัญชี/เพิ่มบัญชี”)");
  }

  async function tiktok(task) {
    if (!task.productId) fail("TIKTOK_NO_PRODUCT: no product id");
    await ensureTikTokAccount(task);
    const file = await video(task);
    step("กำลังเปิดหน้าอัปโหลด TikTok…");
    const input = await until(() => videoInput(), 90_000, "LOGIN");
    step("กำลังอัปโหลดคลิปไป TikTok…");
    setFile(input, file);
    const editor = await until(() => all('.public-DraftEditor-content, [contenteditable="true"]').find(shown), 5 * 60_000, "UI: no caption box");
    await until(() => pageSays(/Uploaded|อัปโหลดแล้ว|อัปโหลดเสร็จ/i), 15 * 60_000, "TIMEOUT");
    step("กำลังใส่แคปชัน…");
    await wait(1500);
    // TikTok's caption box (Draft.js) breaks the page on typed edits: replace its text with one paste, as a person would.
    editor.focus();
    const range = document.createRange(); range.selectNodeContents(editor);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    await wait(300);
    const pasted = new DataTransfer(); pasted.setData("text/plain", task.caption.slice(0, 2200));
    editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: pasted, bubbles: true, cancelable: true }));
    await wait(1500);
    if (pageSays(/Something went wrong/i)) fail("UI: caption box");

    step("กำลังปักตะกร้าสินค้า…");
    const words = (el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    const leaf = re => all("div,span,p,label,h1,h2,h3").find(el => shown(el) && el.children.length === 0 && re.test(words(el)));
    const ADD = ["Add", "เพิ่ม"], NEXT = ["Next", "ถัดไป"], CANCEL = ["Cancel", "ยกเลิก"];
    /** The innermost visible box that holds every one of these. */
    const boxWith = (...finders) => { let found = null; for (const el of all("div")) { if (shown(el) && finders.every(f => f(el))) found = el; } return found; };
    const linkRow = () => {
      const label = leaf(/^(Add link|เพิ่มลิงก์)$/i);
      for (let el = label, i = 0; el && i < 5; el = el.parentElement, i++) { const b = button(ADD, el); if (b) return b; }
      return null;
    };
    // 13 Dec (new PC, Thai TikTok Studio): the dialog says "ประเภทของลิงก์", not "ประเภทลิงก์".
    const TYPE = /^(Link type|ประเภท(ของ)?ลิงก์)$/i;
    const typeStep = () => boxWith(el => !!leaf(TYPE) && el.contains(leaf(TYPE)), el => !!button(NEXT, el));
    const picker = () => boxWith(el => !!all("table", el).find(shown), el => !!all('input[type="text"],input:not([type])', el).find(shown), el => !!button(NEXT, el, { enabled: false }));
    // 13 Dec (new PC, "Madame Fin"): only "TIKTOK_NO_LINK" came back. Say which step had nothing to press and the short
    // texts the page showed around links / products, so the cause can be read without the owner's screen.
    const seen = () => [...new Set(all("div,span,p,label,button").filter(el => shown(el) && el.children.length === 0)
      .map(words).filter(t => t && t.length < 40 && /link|ลิงก์|product|สินค้า|ตะกร้า|shop|ร้าน/i.test(t)))].slice(0, 8).join(" / ");
    const noLink = where => () => `TIKTOK_NO_LINK: ${where}; ${location.pathname}; ${document.documentElement.lang || "-"}; seen: ${seen() || "none"}`.slice(0, 280);
    click(await until(linkRow, 60_000, noLink("no Add link row")));
    // TikTok may first ask to turn on automatic checks: answer no, the owner's settings stay as they are.
    for (let i = 0; i < 20 && !typeStep() && !picker(); i++) {
      await wait(800);
      if (pageSays(/automatic content checks|ตรวจสอบเนื้อหาอัตโนมัติ/i)) { const no = button(CANCEL); if (no) { click(no); await wait(1200); } }
      if (i === 8 && !typeStep() && !picker()) { const again = linkRow(); if (again) click(again); }
    }
    if (!picker()) click(button(NEXT, await until(typeStep, 20_000, noLink("no link type step"))));
    const list = await until(picker, 30_000, noLink("no product list"));
    const search = all('input[type="text"],input:not([type])', list).find(shown);
    await wait(1200);
    typeInto(search, String(task.productId), true);
    for (const type of ["keydown", "keypress", "keyup"]) search.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    const row = () => all("tr", picker() || document).find(tr => shown(tr) && words(tr).includes(String(task.productId)));
    let found = null;
    for (let i = 0; i < 25 && !found; i++) {
      if (stopped) fail("STOPPED");
      await wait(800);
      found = row();
      // Enter did not search: press the magnifier next to the box.
      if (!found && i === 6) { const icon = search.parentElement && search.parentElement.parentElement && all("svg,button", search.parentElement.parentElement).find(shown); if (icon) click(icon); }
    }
    if (!found) fail("TIKTOK_NO_PRODUCT: " + task.productId);
    const radio = found.querySelector('input[type="radio"]') || found.querySelector("label");
    if (!radio) fail("UI: no product choice");
    radio.click();
    click(await until(() => { const box = picker(); return box && button(NEXT, box); }, 20_000, "UI: product not selectable"));
    // Last step: the short product name shown on the video (TikTok fills it in).
    const confirm = await until(() => { const box = boxWith(el => !!button(CANCEL, el), el => !!button(ADD, el), el => !all("table", el).find(shown)); return box && button(ADD, box); }, 20_000, "UI: no Add button");
    await wait(800);
    click(confirm);
    await until(() => !picker() && !boxWith(el => !!button(CANCEL, el), el => !!button(ADD, el)), 20_000, "UI: product not added");
    await wait(1500);

    // 13 Dec (Lucky): TikTok labels these clips as AI-made by itself; the extension leaves that setting alone.

    const post = await until(() => { const b = document.querySelector('[data-e2e="post_video_button"]') || button(["Post", "โพสต์"]); return b && shown(b) && !disabled(b) && b.getAttribute("data-loading") !== "true" ? b : null; },
      10 * 60_000, "UI: no Post button");
    step("กำลังโพสต์…", true);
    click(post);
    // Posted: Studio moves on to the posts list (or says so). A last question ("post now?") is answered yes.
    await until(() => {
      if (/\/tiktokstudio\/content/.test(location.pathname) || pageSays(/Your video has been (uploaded|published)|Video published|โพสต์วิดีโอ(ของคุณ)?แล้ว|เผยแพร่วิดีโอแล้ว/i)) return true;
      const now = button(["Post now", "โพสต์เลย", "โพสต์ทันที"]); if (now) click(now);
      return false;
    }, 10 * 60_000, "TIMEOUT");
    await wait(2000);
    return { ok: true, url: null };
  }

  (async () => {
    // Pages load in steps (and Studio can redirect): ask a few times whether this tab was opened to post.
    let answer = {};
    for (let i = 0; i < 4 && !answer.task; i++) { answer = await send({ type: "vf-task" }); if (!answer.task) await wait(1500); }
    const task = answer.task;
    if (!task || task.platform !== platform) return;
    showOverlay(task);
    let result;
    try {
      await wait(2500);
      result = await (platform === "FACEBOOK" ? facebook : platform === "INSTAGRAM" ? instagram : platform === "TIKTOK" ? tiktok : youtube)(task);
      step("✓ โพสต์แล้ว ปิดแท็บนี้ให้เองใน 4 วินาที");
    } catch (error) {
      const code = error instanceof Stop ? error.message : "UI: " + String(error && error.message || error).slice(0, 120);
      result = { ok: false, error: code };
      step("✗ ไม่สำเร็จ: " + code);
    }
    await send({ type: "vf-posted", result });
  })();
}

/**
 * On meta.ai, only in a tab the extension opened for a clip: type the clip's prompt (with the product photo when there
 * is one), send it, wait for the new video, and hand it to the background, which sends it to ViralFlow. It sends the
 * prompt once and never again on its own; it never reads cookies or sign-ins.
 */
function metaPage() {
  const send = msg => new Promise(done => { try { chrome.runtime.sendMessage(msg, answer => done(answer || {})); } catch { done({}); } });
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const all = (selector, root) => Array.prototype.slice.call((root || document).querySelectorAll(selector));
  let overlay = null, stepText = null, stopped = false;
  class Stop extends Error { constructor(code, notStarted) { super(code); this.notStarted = !!notStarted; } }
  const fail = (code, notStarted) => { throw new Stop(code, notStarted); };
  const shown = el => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !(overlay && overlay.contains(el));
  const step = (text, submitted) => { if (stepText) stepText.textContent = text; send({ type: "vf-meta-step", step: text, submitted: !!submitted, hidden: document.hidden }); };
  const pageText = () => (document.body ? document.body.innerText : "");
  const count = (re, text) => (text.match(new RegExp(re.source, "gi")) || []).length;
  // What Meta AI says when it will not make the video (English or Thai).
  const NO_VIDEO = /(can.?t|cannot|unable to) (create|generate|make) videos?( yet| right now)?|video (creation|generation) (isn.?t|is not) available|ยังสร้างวิดีโอไม่ได้|ไม่สามารถสร้างวิดีโอ/;
  // 30 Dec (the phone: "โควต้าสร้างสื่อหมด" until 2 Jan after about 10 clips): Meta's quota words, Thai and English.
  const LIMIT = /(reached|hit) (your|the) (daily |weekly |video |generation |usage )?limits?|try again (later|tomorrow|on)|too many requests|out of (free )?(video |media )?(generations|credits)|(usage|generation|media) (limit|quota)|quota|ถึงขีดจำกัด|ลองใหม่ภายหลัง|โควต้า|โควตา/;
  // The words of Meta's own quota line (it may say until when); never a button: nothing in it is pressed.
  const limitLine = text => (String(text).split(/\n+/).reverse().find(l => LIMIT.test(l)) || "").trim().slice(0, 220);
  const BUSY = /something went wrong|please try again|เกิดข้อผิดพลาดบางอย่าง/i;
  const REFUSED = /(can.?t|cannot|won.?t) (help with|generate|create) (that|this)|against our (policies|guidelines)|ไม่สามารถช่วย|ขัดต่อนโยบาย/;

  function showOverlay(clip) {
    overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483646;max-width:360px;padding:14px 18px;border-radius:14px;background:#0b1220;color:#e6fff4;border:1px solid #1ee6a0;box-shadow:0 0 24px rgba(30,230,160,.4);font:600 13px system-ui,sans-serif";
    const title = document.createElement("div");
    title.textContent = "ViralFlow กำลังทำคลิปด้วย Meta AI";
    title.style.cssText = "color:#1ee6a0;font-size:14px;margin-bottom:4px";
    const what = document.createElement("div");
    what.textContent = String(clip.title || "").slice(0, 80);
    what.style.cssText = "font-weight:500;opacity:.85";
    stepText = document.createElement("div");
    stepText.style.cssText = "font-weight:500;opacity:.7;margin:6px 0";
    const stop = document.createElement("button");
    stop.textContent = "STOP";
    stop.style.cssText = "padding:6px 16px;border:0;border-radius:8px;background:#ff3b6b;color:#fff;font:700 12px system-ui,sans-serif;cursor:pointer";
    stop.onclick = () => { stopped = true; stop.disabled = true; stop.textContent = "กำลังหยุด…"; };
    overlay.append(title, what, stepText, stop);
    document.documentElement.append(overlay);
  }
  async function until(find, timeoutMs, code, notStarted) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (stopped) fail("META_STOPPED", notStarted);
      let found = null;
      // 12 Dec: a Stop thrown by the check itself (Meta said "Something went wrong", a limit, a refusal) ends the clip;
      // it used to be swallowed here, so the clip waited the full 12 minutes and the pause never started.
      try { found = find(); } catch (error) { if (error instanceof Stop) throw error; found = null; }
      if (found) return found;
      if (Date.now() > end) fail(code, notStarted);
      await wait(1000);
    }
  }
  const disabled = el => el.disabled || el.getAttribute("aria-disabled") === "true";
  function click(el) {
    el.scrollIntoView({ block: "center" });
    const at = el.getBoundingClientRect(), opts = { bubbles: true, cancelable: true, view: window, clientX: at.left + at.width / 2, clientY: at.top + at.height / 2 };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, opts));
    el.click();
  }
  /** Meta AI's message box: a textarea, an input ("Ask Meta AI anything…") or a rich-text editor, the lowest one on screen. */
  function composer() {
    const own = all('[data-testid="composer-input"]').find(shown);
    if (own) return own;
    const list = all('textarea, input[type="text"][aria-label], input[placeholder], [contenteditable="true"][role="textbox"], div[contenteditable="true"]')
      .filter(el => shown(el) && !el.closest("[aria-hidden=true]") && !/search|ค้นหา/i.test(el.getAttribute("aria-label") || el.getAttribute("placeholder") || ""));
    return list.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0] || null;
  }
  function typeInto(el, text) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const setter = Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set;
      setter.call(el, text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    // Meta AI's editor (Lexical) takes typed text from insertText; a paste is the fallback when the page had no focus.
    click(el);
    el.focus();
    document.execCommand("insertText", false, text.replace(/\n+/g, " "));
  }
  async function typeVerified(el, text) {
    typeInto(el, text);
    await wait(1500);
    if (boxText(el).length > 10) return;
    const data = new DataTransfer();
    data.setData("text/plain", text.replace(/\n+/g, " "));
    el.focus();
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    await wait(1500);
  }
  const boxText = el => (el.tagName === "TEXTAREA" || el.tagName === "INPUT" ? el.value : el.innerText || "").trim();
  function sendButton() {
    const re = /^(send|send message|submit|ส่ง|ส่งข้อความ)$/i;
    return all('button,[role="button"]').find(el => shown(el) && !disabled(el) && (re.test((el.getAttribute("aria-label") || "").trim()) || re.test((el.innerText || "").trim()))) || null;
  }
  async function attachImage(url, more) {
    const response = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (!response || !response.ok) fail("META_IMAGE: download", true);
    const blob = await response.blob();
    await attachFile(new File([blob], "product." + (/png/.test(blob.type) ? "png" : /webp/.test(blob.type) ? "webp" : "jpg"), { type: blob.type || "image/jpeg" }), more);
  }
  /** 24 Dec: one still from the presenter's sample clip (taken here, in this Chrome: nothing for the server to cut). */
  async function frameOf(url) {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous"; video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = url;
    await new Promise((ok, bad) => { video.onloadeddata = ok; video.onerror = bad; setTimeout(() => bad(new Error("timeout")), 90_000); });
    video.currentTime = Math.min(1.5, (Number.isFinite(video.duration) ? video.duration : 3) / 2);
    await new Promise(ok => { video.onseeked = ok; setTimeout(ok, 10_000); });
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    const blob = await new Promise(ok => canvas.toBlob(ok, "image/jpeg", 0.92));
    video.removeAttribute("src"); video.load();
    if (!blob) throw new Error("no frame");
    return new File([blob], "presenter.jpg", { type: "image/jpeg" });
  }
  async function attachFile(file, more) {
    let input = all('input[type="file"]').find(i => /image|\*/.test(i.accept || "*"));
    if (!input) {
      const add = all('[data-testid="composer-add-attachment-button"], button[aria-label*="ttach" i], button[aria-label*="แนบ"], button[aria-label*="photo" i], button[aria-label*="image" i]').find(shown);
      if (add) { click(add); await wait(1200); }
      input = all('input[type="file"]').find(i => /image|\*/.test(i.accept || "*"));
    }
    if (!input) fail("META_IMAGE: no file input", true);
    const before = all("img").length;
    const data = new DataTransfer();
    data.items.add(file);
    input.files = data.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => all("img").length > before, more ? 20_000 : 30_000, more ? "META_IMAGE: second photo" : "META_IMAGE: preview", true);
    // 12 Dec: the preview shows before Meta AI has finished uploading the photo; sending then gives "Something went wrong"
    // (a new Meta account uploads slower). Wait at least 5 seconds, then until no upload spinner is left (up to a minute).
    await wait(5000);
    const busy = () => all('[role="progressbar"], [aria-busy="true"], progress').some(shown);
    for (let i = 0; i < 200 && busy(); i++) await wait(300);
    await wait(1500);
  }
  const srcOf = v => v.currentSrc || v.getAttribute("src") || (v.querySelector("source") && v.querySelector("source").getAttribute("src")) || "";
  // 26 Dec: the LUKA take was the chat's previous video (FNKvision camera): its link came back with a new signature and,
  // being the last old video itself, it counted as new. Compare links without their query, and never take an old one.
  const srcKey = src => String(src).split(/[?#]/)[0];
  let lastOld = null, oldOnes = new Set();
  function newVideos(known) {
    const keys = new Set([...known].map(srcKey));
    return all("video").filter(v => { const src = srcOf(v); return src && !keys.has(srcKey(src)) && !oldOnes.has(v) && (!lastOld || !!(lastOld.compareDocumentPosition(v) & Node.DOCUMENT_POSITION_FOLLOWING)); });
  }
  async function metadata(video) {
    if (!(video.readyState >= 1)) {
      video.muted = true; video.preload = "metadata";
      try { video.load(); } catch { /* already loading */ }
      await until(() => video.readyState >= 1, 60_000, "META_DOWNLOAD: no metadata");
    }
    return { width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? video.duration : 0 };
  }
  async function base64Of(src) {
    const blob = await (await fetch(src)).blob();
    const buffer = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (let i = 0; i < buffer.length; i += 0x8000) text += String.fromCharCode.apply(null, buffer.subarray(i, i + 0x8000));
    return btoa(text);
  }

  /** Waits until Meta AI's answer stops changing (at least `min` ms after sending; up to `max`). */
  async function settled(min, max) {
    const start = Date.now();
    let last = pageText(), still = Date.now();
    while (Date.now() - start < max) {
      if (stopped) fail("META_STOPPED");
      await wait(1000);
      const now = pageText();
      if (now !== last) { last = now; still = Date.now(); }
      const busy = all('[role="progressbar"], [aria-busy="true"], progress').some(shown);
      if (Date.now() - start > min && Date.now() - still > 5000 && !busy) return;
    }
  }
  async function press(target) {
    let go = sendButton();
    for (let i = 0; i < 300 && !go; i++) { await wait(300); go = sendButton(); }
    if (go) click(go);
    else target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
  }
  /**
   * 24 Dec (Lucky: "สร้างโพสใหม่ใน meta และส่งคลิปพรีเซนเตอร์เข้าไปก่อนให้ meta รู้จัก"): the first message of an account's
   * new chat shows Meta AI its presenter: a still from her approved sample clip (made presenters), or, for a built-in
   * presenter, a portrait Meta makes of her here. The chat's address is kept, and every later take of the account goes on in it.
   */
  async function introduce(thread) {
    step("แชทใหม่ของบัญชีนี้: กำลังแนะนำพรีเซนเตอร์ให้ Meta AI รู้จัก…");
    let shownFace = false;
    if (thread.face) {
      const { url } = await send({ type: "vf-meta-face" });
      const file = url ? await frameOf(url).catch(() => null) : null;
      if (file) { await attachFile(file); shownFace = true; }
    }
    const who = String(thread.who || "").replace(/[.\s]+$/, "");
    const text = shownFace
      ? `This photo is the presenter of my shop channel: ${who}. Remember this person exactly: the same face, hair, skin tone and clothes. Every video I ask for in this chat must show this exact same person. Do not create anything now, just reply OK.`
      : `Create one photo of the presenter of my shop channel: ${who}, waist-up, looking at the camera, soft natural light, vertical. Remember this person exactly: every video I ask for later in this chat must show this exact same person with the same face, hair, skin tone and clothes.`;
    const box = await until(composer, 30_000, "META_PROMPT_BOX", true);
    await typeVerified(box, text);
    const home = location.pathname;
    await press(box);
    await settled(shownFace ? 6000 : 20_000, shownFace ? 60_000 : 150_000);
    // Meta gives the chat its own address once the first message is sent.
    await until(() => location.pathname !== home && location.pathname.length > 2 ? true : null, 30_000, "META_THREAD").catch(() => null);
    if (location.pathname.length > 2) await send({ type: "vf-meta-thread", key: thread.key, url: location.href });
    await wait(2000);
  }

  /**
   * 30 Dec: a clip check: a new chat, the clip's frames and the listing photo, ViralFlow's question; Meta AI's whole
   * answer goes back (ViralFlow reads its RESULT- word). Nothing is made.
   */
  async function checkClip(check) {
    try {
      step("ตรวจคลิป: กำลังโหลดหน้า Meta AI…");
      await until(composer, 45_000, "META_PROMPT_BOX", true);
      await wait(2500);
      if (all('[data-testid="login-button"]').some(shown) || all("button,a").some(el => shown(el) && /^(log in|เข้าสู่ระบบ)$/i.test((el.innerText || "").trim()))) fail("META_LOGIN", true);
      const pictures = Array.isArray(check.pictures) ? check.pictures : [];
      if (pictures.length < 2) fail("META_IMAGE: pictures", true);
      for (const [i, picture] of pictures.entries()) { step(`ตรวจคลิป: กำลังใส่รูปที่ ${i + 1} จาก ${pictures.length}…`); await attachImage(picture, i > 0); }
      const target = composer();
      if (!target) fail("META_PROMPT_BOX", true);
      await typeVerified(target, check.question);
      await until(() => boxText(target).length > 10, 10_000, "META_PROMPT_BOX", true);
      const tail = check.question.slice(-40);
      await press(target);
      step("ตรวจคลิป: ส่งคำถามแล้ว รอ Meta AI ตอบ…", true);
      const answer = () => {
        const text = pageText(), at = text.lastIndexOf(tail);
        const reply = at >= 0 ? text.slice(at + tail.length) : "";
        if (BUSY.test(reply) && !/RESULT-|PHOTO-/i.test(reply)) fail("META_BUSY");
        return (check.kind === "pick" ? /PHOTO-\s*\**\s*(NONE|\d{1,2})/i : /RESULT-\s*\**\s*(SAME|DIFFERENT|UNSURE)/i).test(reply) ? reply : null;
      };
      await until(answer, 4 * 60_000, "META_TIMEOUT: no answer word");
      await settled(3000, 60_000);
      const reply = answer() || "";
      const sent = await send({ type: "vf-meta-answer", reply: reply.trim().slice(0, 8000) });
      step(sent.ok ? "✓ ตรวจแล้ว (" + (sent.word || "") + ") ปิดแท็บนี้ให้เอง" : "✗ ส่งผลตรวจไม่สำเร็จ");
    } catch (error) {
      const code = error instanceof Stop ? error.message : "META_UI: " + String(error && error.message || error).slice(0, 120);
      step("✗ ตรวจไม่สำเร็จ: " + code);
      await send({ type: "vf-meta-fail", error: code, notStarted: error instanceof Stop && error.notStarted });
    }
  }

  (async () => {
    // Give the page a moment, then ask whether this tab is one the extension opened for a clip.
    await wait(1500);
    const { clip, short, oneImage, thread } = await send({ type: "vf-meta-task" });
    if (!clip) return;
    showOverlay(clip);
    if (clip.check) { await checkClip(clip.check); return; }
    try {
      step("กำลังโหลดหน้า Meta AI…");
      const box = await until(composer, 45_000, "META_PROMPT_BOX", true);
      await wait(2500);
      // Signed out: meta.ai still shows a message box, next to a "Log in" button.
      if (all('[data-testid="login-button"]').some(shown) || all("button,a").some(el => shown(el) && /^(log in|เข้าสู่ระบบ)$/i.test((el.innerText || "").trim()))) fail("META_LOGIN", true);
      // 24 Dec: the account's chat did not open (deleted, or Meta sent us home): forget it and start a new one here.
      if (thread && thread.url && (location.pathname.length <= 2 || !pageText().length)) { await send({ type: "vf-meta-thread", key: thread.key, url: null }); thread.url = null; }
      if (thread && !thread.url) await introduce(thread);
      else if (thread) {
        // An old chat: let its earlier videos finish loading so none of them is taken for the new one.
        window.scrollTo(0, document.body.scrollHeight);
        await wait(4000);
      }
      if (clip.imageUrl) { step("กำลังใส่รูปสินค้า…"); await attachImage(clip.imageUrl); }
      // 12 Dec (Lucky): a second photo of the same product, so the video matches the listing (ตรงปก). Each photo has
      // finished uploading before the next step (attachImage waits), and the send button waits for both.
      const photos = clip.imageUrl && !oneImage && Array.isArray(clip.imageUrls) ? clip.imageUrls.filter(u => u && u !== clip.imageUrl).slice(0, 1) : [];
      for (const url of photos) { step("กำลังใส่รูปสินค้ารูปที่ 2…"); await attachImage(url, true); }
      // 12 Dec: the short plain prompt (no brand, no "real-looking", no speech) for Meta accounts that refuse the full one.
      // Lucky: the short one must still speak Thai: the Thai sales line from the full prompt goes in as it is.
      // Lucky: relaxed, like chatting with a friend, not an ad. 12 Dec: the same full Thai line (brand and model, a relaxed close to the basket on the last take) and talk until the end, or Meta fills the silence with laughing.
      // Lucky: the same presenter as the full prompt (an account's own presenter keeps the same face and clothes), the
      // same place, and hands only with a voice-over when the full prompt has no person.
      const full = String(clip.prompt || "");
      const line = ((full.match(/Thai line[^"]*"([^"]{2,240})"/) || [])[1] || "").trim();
      const person = ((full.match(/^PERSON: ([^;\n]{5,220})/m) || [])[1] || "").trim();
      const place = ((full.match(/^PLACE: ([^;.\n]{5,140})/m) || [])[1] || "").trim();
      const talking = /^SPEECH, THAI ONLY/m.test(full) || !/^VOICE-OVER/m.test(full) && !!person;
      // 12 Dec (Lucky: real size): a large product stands at real size and is pointed at, never held; a medium one rests on the table.
      const size = ((full.match(/^SIZE: (LARGE|MEDIUM|SMALL)/m) || [])[1] || "");
      const it = clip.imageUrl ? "this" : "a";
      const withIt = size === "LARGE" ? `standing beside ${it} product where it really stands, pointing at it and touching it, never holding or lifting it` : size === "MEDIUM" ? `with ${it} product at its real size on the table right beside, touching it` : `holding ${it} product`;
      const handsWith = size === "LARGE" ? `${it} product standing at real-life scale where it belongs, the camera gliding past it, nobody lifting it` : `hands casually using ${it} product`;
      // 12 Dec (Lucky: still smaller than the real thing): a large product does not start on the photo (it fills the
      // frame and shrinks the product); the photo is only its look. Its size against the presenter comes from the full prompt.
      // 26 Dec (Lucky: not ตรงปก): the cover is often a banner with several colours, a model and text; only the main product, in one colour.
      const colour = ((full.match(/^PRODUCT: [^\n]*?, in its ([a-z ]{3,12}) colour/m) || [])[1] || "");
      const banner = ` If the photo shows several colours, extras or text, show only the main product in one colour${colour ? ` (${colour})` : ""}, never a box or the photo itself.`;
      const look = photos.length ? "Both photos show this exact product (ตรงปก): same shape, colour, logo, buttons and proportions." + banner : clip.imageUrl ? "Match the product in the photo exactly (ตรงปก): same shape, colour, logo, buttons and proportions." + banner : "";
      const scale = ((full.match(/^SIZE: LARGE\.[^\n]*?(?:touches it|lifts it)\.\s*([^\n]*?)\s*True real-world/m) || [])[1] || "").trim();
      // 26 Dec: the old "animate the image" start made Meta AI show the banner itself (a box with the cover printed on it); the photo is only the product's look.
      const start = !clip.imageUrl ? "Create a vertical 9:16 video" : "Make a vertical 9:16 video (the photo only shows the product's look)";
      const where = place ? ` in ${short ? place.split(",")[0] : place}` : " at home";
      const said = line ? `: "${line}"` : ".";
      // 24 Dec: in the account's own chat, the person is the presenter shown at its start.
      // 26 Dec: in an account's own chat Meta AI carried earlier products and rooms into the new video; only the person comes from earlier.
      const FRESH = "Only the person comes from earlier in this chat; the product is only the one in this message's photo, the place the one described here.";
      const who = thread ? `the same presenter shown at the start of this chat (${(person || thread.who || "").replace(/[.\s]+$/, "")}), exactly the same face, hair, skin tone and clothes`
        : (person || "a young Thai woman").replace(/[.\s]+$/, "");
      // The spoken line is never cut: the description before it gives way first (about 1,100 characters in all).
      const speech = talking
        ? ` The very same person, face, hair and clothes from the first frame to the last. ${/\bman\b/.test(who) ? "He" : "She"} speaks Thai, lively and casual like a young Thai TikToker telling a friend${said} ${/\bman\b/.test(who) ? "He" : "She"} talks steadily to the very end, no pause and no laughing at the end.`
        : ` A lively, casual young Thai voice-over${said} The voice talks steadily to the very end, no silence at the end.`;
      const scene = talking
        ? `${start} of ${who}${where}, casually chatting to the camera like talking to a friend ${withIt}.${size === "LARGE" ? ` ${scale} True real-world size, never miniature, never on a table.`.replace("  ", " ") : ""} ${look}`
        : `${start} of ${handsWith}${where}, relaxed and natural, no face. ${look}`;
      const prompt = short
        ? scene.trim().slice(0, Math.max(300, 1100 - speech.length)) + speech + (thread ? ` ${FRESH}` : "")
        : `${start}.${thread ? " The same presenter as at the start of this chat (face, hair, skin tone, clothes); only the person comes from earlier: the product is only the one in this message's photo, the place the one described here." : ""} ` + String(clip.prompt || "").replace(/\s+/g, " ").trim();
      step("กำลังใส่คำสั่ง…");
      const target = composer() || box;
      await typeVerified(target, prompt.slice(0, 2000));
      await until(() => boxText(target).length > 10, 10_000, "META_PROMPT_BOX", true);
      const known = new Set(all("video").map(srcOf).filter(Boolean)), before = pageText();
      // 24 Dec: in a chat with earlier videos only one that comes after all of them is the new one.
      oldOnes = new Set(all("video")); lastOld = all("video").pop() || null;
      const counts = { no: count(NO_VIDEO, before), limit: count(LIMIT, before), refused: count(REFUSED, before), busy: count(BUSY, before) };
      await wait(800);
      // 12 Dec: the send button stays disabled while the photo is still uploading. Pressing Enter then sent the prompt
      // too early; wait for the button (up to 90 seconds) and only fall back to Enter when the page never shows one.
      let go = sendButton();
      for (let i = 0; i < 300 && !go; i++) { await wait(300); go = sendButton(); }
      if (go) click(go);
      else target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      step("ส่งคำสั่งแล้ว Meta AI กำลังสร้างวิดีโอ…", true);
      const started = Date.now();
      const found = await until(() => {
        const text = pageText();
        if (count(NO_VIDEO, text) > counts.no) fail("META_NO_VIDEO", true);
        if (count(LIMIT, text) > counts.limit) fail(`META_LIMIT: ${limitLine(text)}`.slice(0, 290), true);
        if (count(BUSY, text) > counts.busy && !newVideos(known).length) fail("META_BUSY", true);
        if (count(REFUSED, text) > counts.refused && Date.now() - started > 8000 && !newVideos(known).length) fail("META_REFUSED");
        const fresh = newVideos(known);
        return fresh.length ? fresh : null;
      }, 12 * 60_000, "META_TIMEOUT");
      // Meta AI may show several takes: let them finish appearing, then pick the most upright one.
      await wait(6000);
      const takes = newVideos(known).length ? newVideos(known) : found;
      step("ได้วิดีโอแล้ว กำลังส่งเข้าคลัง ViralFlow…", true);
      let best = null;
      for (const video of takes.slice(0, 4)) {
        const meta = await metadata(video).catch(() => null);
        if (!meta || !meta.width || !meta.height) continue;
        const off = Math.abs(meta.width / meta.height - 9 / 16);
        if (!best || off < best.off) best = { video, meta, off };
      }
      if (!best) fail("META_DOWNLOAD: no playable video");
      const src = srcOf(best.video);
      const payload = { type: "vf-meta-video", width: best.meta.width, height: best.meta.height, duration: best.meta.duration };
      const answer = await send(/^blob:/.test(src) ? { ...payload, base64: await base64Of(src).catch(() => fail("META_DOWNLOAD: blob")) } : { ...payload, src: new URL(src, location.href).href });
      step(answer.ok ? "✓ เข้าคลังแล้ว ปิดแท็บนี้ให้เอง" : "✗ ส่งเข้าคลังไม่สำเร็จ: " + (answer.error || ""));
    } catch (error) {
      const code = error instanceof Stop ? error.message : "META_UI: " + String(error && error.message || error).slice(0, 120);
      step("✗ ไม่สำเร็จ: " + code);
      await send({ type: "vf-meta-fail", error: code, notStarted: error instanceof Stop && error.notStarted });
    }
  })();
}

/**
 * On Shopee Affiliate's product-offer page, only in the tab the extension opened for a clip: search the clip's product,
 * pick the offer whose name and price are closest among those that pay a commission, press "get link" and hand the
 * short commission link back. Reads only what the page shows; never touches the account's settings.
 */
function shopeeAffiliatePage() {
  const send = msg => new Promise(done => { try { chrome.runtime.sendMessage(msg, answer => done(answer || {})); } catch { done({}); } });
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const all = (selector, root) => Array.prototype.slice.call((root || document).querySelectorAll(selector));
  const text = el => (el && (el.innerText || el.textContent) || "").replace(/\s+/g, " ").trim();
  const number = value => { const n = Number(String(value || "").replace(/[^\d.]/g, "")); return Number.isFinite(n) ? n : null; };
  const tokens = value => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(t => t.length > 1);
  /** Thai has no spaces: compare by shared 3-letter pieces as well as whole words. */
  const grams = value => { const flat = tokens(value).join(""); const set = new Set(); for (let i = 0; i + 3 <= flat.length; i++) set.add(flat.slice(i, i + 3)); return set; };
  /** Spec-like words ("65w", "20000mah", "a15"): a different number here is a different product. */
  const specs = value => new Set(tokens(value).filter(t => /\d/.test(t) && /[a-z]/.test(t) && t.length >= 2 && t.length <= 12));
  const COMMON = new Set("sofa bed with for the and pro max mini plus new set auto smart machine coffee portable wireless bluetooth original official store shop free gift size color black white pink blue green premium style home edition series model version".split(" "));
  /** "เครื่องสั่น", "เครื่องชั่ง": the first machine a name speaks of, never the general "exercise machine". */
  const machineOf = value => { const m = /เครื่อง(?!ออกก|ใช้|มือ|สำอาง)([\u0E00-\u0E7F]{3,4})/.exec(String(value || "").normalize("NFKC")); return m ? "เครื่อง" + m[1] : ""; };
  // 27 Dec (straightener JMF-ET9920 pinned as "… สำหรับมืออาชีพ 9928 … CODE 1"): words every listing of a shop carries say
  // nothing about which product it is, and a model number is the one thing that does.
  const BOILER = /มอก\.?\s*[\d-]+(?:\s*-\s*\d+)?|รับประกัน\S*|สำหรับมืออาชีพ|มืออาชีพ|\bcode\s*\d+\b|ของแท้|ส่งฟรี|พร้อมส่ง|ขายดี/gi;
  const plain = value => String(value || "").normalize("NFKC").replace(BOILER, " ");
  /** Model numbers: 3-6 digits (with up to 4 letters before / 3 after) that are not a size, unit, amount, price or year. */
  const codesOf = value => {
    const t = plain(value).toLowerCase(), out = new Set();
    for (const m of t.matchAll(/(?<![\p{L}\p{N}.,])([a-z]{0,4}\d{3,6}[a-z]{0,3})(?![\p{N}.,])\s*(%|w\b|mah|นิ้ว|inch|mm|cm|ml|g\b|kg|บาท|฿|ปี|ชิ้น|เส้น|วัตต์|ลิตร|l\b|gb|tb|mbps|rpm|hz|v\b|btu|ซอง|แผ่น|เม็ด|ม\.)?/gu)) {
      const code = m[1];
      if (m[2] || /^(19|20|25)\d{2}$/.test(code) || /^\d+(w|v|l|g|mm|cm|ml|kg|btu|mah|gb|tb|hz)$/.test(code)) continue;
      out.add(code.replace(/^[a-z]+/, "") || code);
    }
    return out;
  };
  function score(title, price, item) {
    const a = grams(plain(title)), b = grams(plain(item.title));
    let shared = 0; a.forEach(g => { if (b.has(g)) shared++; });
    const name = Math.min(a.size, b.size) ? shared / Math.min(a.size, b.size) : 0;
    const wanted = specs(title), have = specs(item.title);
    // 17 Dec (seen: TikTok "CM1480B/W", Shopee "CM1480"): a model code with a colour/version letter added is the same model.
    const like = (x, y) => x === y || (Math.min(x.length, y.length) >= 4 && /\d/.test(x.slice(0, 4) + y.slice(0, 4)) && (x.startsWith(y) || y.startsWith(x)) && Math.abs(x.length - y.length) <= 2);
    let same = 0; wanted.forEach(t => { if ([...have].some(h => like(t, h))) same++; });
    const spec = wanted.size && have.size ? same / Math.min(wanted.size, have.size) : 1;
    const ratio = price && item.price ? Math.min(price, item.price) / Math.max(price, item.price) : null;
    // 17 Dec (seen: "Thames รุ่น BEDDY …" vs "Thames โซฟาเบด รุ่น BEDDY …"): the brand plus a model word in both names.
    const latin = v => tokens(v).filter(t => /^[a-z][a-z0-9-]{3,}$/.test(t) && !COMMON.has(t));
    const mine = latin(title), theirs = new Set(latin(item.title));
    const brand = mine.length > 0 && theirs.has(mine[0]) && mine.slice(1).some(t => theirs.has(t));
    // 26 Dec (seen: TikTok "RIFOAM เครื่องสั่นสลายไขมัน", Shopee "RIFOAM เครื่องสั่นออกกำลังกายทั้งตัว"): the same brand and the same machine.
    const machine = machineOf(title), kind = mine.length > 0 && theirs.has(mine[0]) && !!machine && String(item.title).normalize("NFKC").replace(/\s+/g, "").includes(machine.normalize("NFKC"));
    const gen = v => (/(?:รุ่นที่|\bgen(?:eration)?\.?)\s*(\d+)/i.exec(String(v || "")) || [])[1];
    // 26 Dec (seen: TikTok "KULTHIRA รุ่น ผ้าแพรsilk cotton", Shopee "KULTHIRA รุ่น Cotton Two tone"): both name a model, and it differs.
    const modelOf = v => { for (const m of String(v || "").normalize("NFC").toLowerCase().matchAll(/รุ่น\s*([^\s|｜,，/()【】\[\]!]+)/g)) { const w = m[1].replace(/[^\p{L}\p{M}\p{N}]+/gu, ""); if (w.length >= 3 && !/^(ที่|ขายดี|ใหม่|ล่าสุด|ยอดนิยม|พิเศษ|อัพเกรด|อัปเกรด|ฮิต|hot|top|best)/i.test(w)) return w; } return ""; };
    const ma = modelOf(title), mb = modelOf(item.title), otherModel = !!ma && !!mb && !(ma.startsWith(mb) || mb.startsWith(ma));
    // 27 Dec (BAGSMART laptop backpack matched to a BAGSMART cosmetics organiser): one brand, another kind of bag.
    const bags = v => { const t = String(v || "").normalize("NFKC"); if (!/กระเป๋า|bag|backpack|wallet|luggage|suitcase/i.test(t)) return []; return [["backpack", /เป้|backpack|laptop|แล็ปท็อป|โน้ตบุ๊ก|โน๊ตบุ๊ค|notebook/i], ["organiser", /จัดระเบียบ|เครื่องสำอาง|cosmetic|toiletry|makeup|ห้องน้ำ/i], ["luggage", /ล้อลาก|luggage|suitcase|กระเป๋าเดินทาง/i], ["wallet", /สตางค์|wallet|ใส่บัตร/i]].filter(([, re]) => re.test(t)).map(([k]) => k); };
    const ba = bags(title), bb = bags(item.title), otherBag = ba.length > 0 && bb.length > 0 && !ba.some(k => bb.includes(k));
    // 27 Dec: a model number on one side only, or a different one on each side, is never a confirmed match.
    const thread = v => (/(\d{3,4})\s*เส้นด้าย/.exec(String(v || "").normalize("NFKC")) || [])[1] || "";
    const threadOff = !!thread(title) && !!thread(item.title) && thread(title) !== thread(item.title); // 27 Dec: 600 vs 500 เส้นด้าย
    const na = codesOf(title), nb = codesOf(item.title), numberOff = threadOff || (na.size > 0) !== (nb.size > 0) || (na.size > 0 && ![...na].some(c => nb.has(c)));
    // 27 Dec (Orsen E29: confirmed here, refused by the phone): the phone's rule (phone_agent.py tier_off). A tier word on one
    // side only ("E29 Ultra", "Space 2 Pro") is another model, unless the listing also names the clip's code with its own tier.
    const TIER = "ultra|pro|max|plus|mini|lite|air|neo|prime|se";
    // 28 Dec 13:49 (Zinney "Portable air conditioner"): "air" naming the machine's kind is no tier (phone_agent.py _AIR_NOT_TIER).
    const airKind = "conditioner|conditioning|cooler|cooling|purifier|fryer|pump|filter|cushion|mattress|bed|flow|freshener|humidifier|compressor|duster|blower";
    const tierText = v => String(v || "").replace(/(portable\s+)air(?![A-Za-z])/gi, "$1_").replace(new RegExp(`(?<![A-Za-z])air(?=\\s*(?:-\\s*)?(?:${airKind})\\b)`, "gi"), "_")
      .replace(/(?<![A-Za-z])air(?=\s*แอร์)/gi, "_").replace(/(แอร์\s*)air(?![A-Za-z])/gi, "$1_");
    const tierWords = v => new Set([...tierText(v).matchAll(new RegExp(`(?<![A-Za-z])(${TIER})(?![A-Za-z])`, "gi"))].map(m => m[1].toLowerCase()));
    const tiersAt = (v, code) => { const body = code.replace(/[\s-]+/g, "").split("").map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s-]?");
      const got = [...tierText(v).matchAll(new RegExp(`(?<![A-Za-z0-9])${body}(?![0-9])(?:[\\s-]*(${TIER})(?![A-Za-z]))?`, "gi"))].map(m => (m[1] || "").toLowerCase());
      return new Set(got.length ? got : [""]); };
    const ta = tierWords(title), tb = tierWords(item.title);
    const tierOff = (ta.size !== tb.size || [...ta].some(w => !tb.has(w))) && ![...String(title).matchAll(/(?<![A-Za-z0-9])([A-Za-z]{1,4}-?\d{1,5}[A-Za-z]?)(?![A-Za-z0-9])/g)].map(m => m[1])
      .some(c => new RegExp(`(?<![A-Za-z0-9])${c.replace(/[-]/g, "\\-")}(?![0-9])`, "i").test(String(item.title)) && [...tiersAt(title, c)].some(t => tiersAt(item.title, c).has(t)));
    const other = tierOff || numberOff || otherModel || otherBag || (!!gen(title) && !!gen(item.title) && gen(title) !== gen(item.title)) || !!machine && !kind && !!machineOf(item.title) && !String(item.title).normalize("NFKC").includes(machine) && !brand && !(wanted.size && have.size && spec === 1); // another machine or generation
    return { name, spec, ratio, brand, kind, other, hasSpec: wanted.size > 0 && have.size > 0, total: name * 0.6 + spec * 0.1 + (ratio === null ? 0.15 : ratio * 0.3) };
  }
  /** Strict on purpose (Lucky: "check as well as possible"): same name, same specs, a price in the same range, and a commission. */
  // 17 Dec: a shared model code with a close price is the same product even when the shop words the name differently.
  const passes = (s, item) => item.rate > 0 && !s.other && s.spec >= 0.5 && (s.ratio === null || s.ratio >= 0.6)
    && (s.name >= 0.45 || (s.name >= 0.3 && s.spec === 1 && s.hasSpec && s.ratio !== null && s.ratio >= 0.8) || (s.name >= 0.3 && s.brand && s.ratio !== null && s.ratio >= 0.6) || (s.name >= 0.3 && s.kind && s.spec === 1 && s.ratio !== null && s.ratio >= 0.6));
  function cards() {
    return all(".AffiliateItemCard").map(card => {
      const href = (card.querySelector("a") || {}).getAttribute ? card.querySelector("a").getAttribute("href") || "" : "";
      const id = (/product_offer\/(\d+)/.exec(href) || [])[1] || null;
      const whole = text(card);
      const rate = number((/(?:อัตราค่าคอมมิชชัน|Commission rate)\s*([\d.]+)\s*%/i.exec(whole) || [])[1]);
      const image = all("img", card).map(i => i.src).find(src => /susercontent\.com/.test(src)) || null;
      return { id, card, title: text(card.querySelector(".ItemCard__name")).slice(0, 200), price: number(text(card.querySelector(".ItemCardPrice__wrap .price") || card.querySelector(".ItemCardPrice__wrap"))),
        sold: text(card.querySelector(".ItemCardSold__wrap")).slice(0, 40), rate, image };
    }).filter(item => item.id && item.title);
  }
  /**
   * 27 Dec (Lucky: "ต่อไปนี้ถ้ามี pop up ไหนบังการทำงานให้ปิดทิ้งให้หมด", a "ตรวจสอบข้อมูลโซเชียลมีเดีย" pop-up over the
   * page): close every pop-up that is not the link window, only by its X or a "later / skip / close" button. Nothing is
   * ever confirmed, filled in or submitted. Returns the text of what was closed (for the job's record).
   */
  const LATER = /^(เตือนฉันในภายหลัง|เตือนฉันภายหลัง|ภายหลัง|ไว้ทีหลัง|ไว้ภายหลัง|ไว้คราวหน้า|ไม่ใช่ตอนนี้|ข้าม|ปิด|ยกเลิก|ไม่ ขอบคุณ|ไม่เป็นไร|เข้าใจแล้ว|รับทราบ|Later|Remind me later|Not now|Skip|Close|Cancel|No thanks|Got it|OK)$/i;
  function closePopups() {
    const closed = [];
    const shown = el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    for (const box of all(".ant-modal-wrap, .ant-modal, [role='dialog'], .shopee-popup, .shopee-modal").filter(shown)) {
      if (all("textarea, input", box).some(el => /^https:\/\/s\.shopee\.co\.th\//.test(String(el.value || "")))) continue; // the link window
      if (/s\.shopee\.co\.th\/|คัดลอกลิงก์|Copy\s*link/i.test(text(box))) continue; // the link window, its link shown as text
      const x = box.querySelector(".ant-modal-close, [aria-label='Close'], [aria-label='close'], .shopee-popup__close-btn, .close-btn");
      const later = x || all("button, a, [role='button']", box).find(b => LATER.test(text(b)));
      if (!later) continue;
      closed.push(text(box).slice(0, 80)); later.click();
    }
    return closed;
  }
  let gettingLink = false; // the link window opens after "get link": it is never closed while the link is awaited
  setInterval(() => { try { if (!gettingLink) closePopups(); } catch { /* the page changed */ } }, 2000);
  (async () => {
    let task = null;
    for (let i = 0; i < 4 && !task; i++) { task = (await send({ type: "vf-saff-task" })).task || null; if (!task) await wait(1200); }
    if (!task || !task.query) return;
    const done = result => send({ type: "vf-saff-done", result });
    try {
      let input = null;
      for (let i = 0; i < 40 && !input; i++) { input = all("input").find(el => el.type !== "hidden" && el.getClientRects().length && !el.readOnly && el.closest(".ant-input-search, .ant-input-group, .ant-input-affix-wrapper, form, div")); if (!/\/offer\/product_offer/.test(location.pathname)) return done({ ok: false, error: "LOGIN" }); if (!input) await wait(700); }
      if (!input) return done({ ok: false, error: "LOGIN" });
      const wantedTitle = task.title || task.query;
      async function search(query) {
        const before = all(".AffiliateItemCard").map(c => text(c).slice(0, 60)).join("|");
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, query);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await wait(400);
        for (const type of ["keydown", "keypress", "keyup"]) input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        const button = all("button").find(b => /^(ค้นหา|Search)$/i.test(text(b)));
        await wait(600);
        if (button) button.click();
        // The list reloads: wait for it to settle on the search's own results.
        let list = [], stable = 0, last = "";
        for (let i = 0; i < 30 && stable < 3; i++) {
          await wait(800);
          list = cards();
          const key = list.map(item => item.id).join(",");
          const now = all(".AffiliateItemCard").map(c => text(c).slice(0, 60)).join("|");
          stable = key === last && (list.length || i > 8) && (i > 2 || now !== before) ? stable + 1 : 0;
          last = key;
        }
        return { list, ranked: list.map(item => ({ item, s: score(wantedTitle, task.price, item) })).filter(x => passes(x.s, x.item)).sort((x, y) => y.s.total - x.s.total) };
      }
      // 17 Dec (Lucky: "it is there but the system says not found"): try several searches and rank everything seen:
      // the name, its first words, brand + model code, the first two words.
      const words = task.query.split(" ").filter(Boolean);
      // Model names: codes with digits ("CM1480B") and all-capital words ("BEDDY"); Shopee finds "Thames BEDDY", not the long name.
      const model = words.filter(w => (/\d/.test(w) && /[a-z]/i.test(w)) || /^[A-Z][A-Z0-9-]{2,}$/.test(w));
      // 26 Dec (Lucky: "ถ้าชื่อมันยาวไปก็เอาแต่ยี่ห้อรุ่น"): the brand and model code from the full name; the model may be at its end.
      const latin = (wantedTitle.match(/[A-Za-z0-9][A-Za-z0-9.+-]{2,}/g) || []);
      const brandWord = latin.find(w => !/\d/.test(w) && !COMMON.has(w.toLowerCase())) || "";
      const codes = latin.filter(w => w.length >= 4 && /[A-Za-z]/.test(w) && /\d/.test(w) && !/^[\d.]+[A-Za-z]{1,4}$/.test(w));
      const queries = [task.query, brandWord && codes[0] ? brandWord + " " + codes[0] : "", brandWord && machineOf(wantedTitle) ? brandWord + " " + machineOf(wantedTitle) : "", brandWord, words.slice(0, 3).join(" ").slice(0, 28).trim(), [words[0], ...model].filter((w, i, a) => w && a.indexOf(w) === i).join(" "), words.slice(0, 2).join(" ")]
        .filter((q, i, a) => q && q.length >= 4 && a.indexOf(q) === i);
      const seen = new Map();
      let ranked = [];
      for (const q of queries) {
        const got = await search(q);
        got.list.forEach(item => seen.set(item.id, item));
        ranked = [...seen.values()].map(item => ({ item, s: score(wantedTitle, task.price, item) })).filter(x => passes(x.s, x.item)).sort((x, y) => y.s.total - x.s.total);
        if (ranked.length && ranked[0].s.total >= 0.7) break;
      }
      const list = [...seen.values()], best = ranked[0];
      // Not clearly the same product with a commission: say so instead of linking something else.
      if (!best) return done({ ok: false, error: "NO_MATCH", seen: list.length, paying: list.filter(item => item.rate > 0).length });
      const get = best.item.card.querySelector(".AffiliateItemCard__getlinkBtn") || all("button", best.item.card).find(b => /เอา\s*ลิงก์|Get\s*link/i.test(text(b)));
      if (!get) return done({ ok: false, error: "UI: no get-link button" });
      closePopups(); await wait(500);
      gettingLink = true;
      get.click();
      let link = null;
      // 27 Dec ("UI: no link" twice in one evening): the link may sit in the dialog's text or an input of another kind, and
      // the dialog can take longer than 15 s; a pop-up over it is closed and the button pressed once more.
      const SHORT = /https:\/\/s\.shopee\.co\.th\/[A-Za-z0-9_-]+/;
      const readLink = () => {
        const boxes = all(".ant-modal, [role='dialog'], .ant-drawer, [class*='modal'], [class*='Modal']");
        const fromFields = boxes.flatMap(box => all("textarea, input", box)).map(el => String(el.value || "").trim()).find(v => SHORT.test(v));
        const fromText = boxes.map(box => (text(box).match(SHORT) || [])[0]).find(Boolean);
        return (fromFields || fromText || "").match(SHORT)?.[0] || null;
      };
      for (let i = 0; i < 40 && !link; i++) {
        await wait(600); link = readLink();
        if (!link && i === 20) { closePopups(); await wait(400); if (document.contains(get)) get.click(); }
      }
      if (!link) return done({ ok: false, error: "UI: no link" });
      const { id, title, price, sold, rate, image } = best.item;
      return done({ ok: true, match: { itemId: id, title, price, sold, rate, image, link: link.trim(), score: Math.round(best.s.total * 100),
        nameMatch: Math.round(best.s.name * 100), priceMatch: best.s.ratio === null ? null : Math.round(best.s.ratio * 100), candidates: ranked.length, seen: list.length } });
    } catch (error) { return done({ ok: false, error: "UI: " + String(error && error.message || error).slice(0, 100) }); }
  })();
}

const run = (fn, arg) => `(${fn.toString()})(${arg === undefined ? "" : JSON.stringify(arg)});\n`;

/** The extension's files for the given ViralFlow origin (the worker's FLOW_PORTAL_URL). */
export function extensionFiles(portal, { icon = false } = {}) {
  const origin = new URL(portal).origin;
  // 12 Dec: the site answers on both names (TikTok only accepts the blond one), so the extension works on whichever one is open.
  const sites = [origin, ...(SITE_NAMES.includes(origin) ? SITE_NAMES.filter(name => name !== origin) : [])];
  const manifest = {
    manifest_version: 3, name: "ViralFlow", version: EXTENSION_VERSION,
    description: "ส่งสินค้าจาก Shopee/Lazada และสินค้าขายดีจาก TikTok Shop เข้า ViralFlow, เติมและปักตะกร้าไลฟ์ใน LIVE Manager ให้เอง โพสต์คลิปที่คุณกดผ่านไป Facebook, Instagram, YouTube และทำคลิปด้วย Meta AI ด้วยบัญชีใน Chrome ของคุณ",
    permissions: ["storage", "alarms", "scripting", "idle"],
    host_permissions: [...sites.map((site) => `${site}/*`), ...SHOPEE, ...LAZADA, ...SOCIAL, ...TIKTOK_SHOP, ...META_AI, ...META_CDN, ...SHOP_IMAGES, ...LOCAL_CLIPS, ...POST_HOSTS],
    ...(icon ? { icons: { 128: "icon-128.png" }, action: { default_icon: { 128: "icon-128.png" }, default_title: "ViralFlow" } } : {}),
    background: { service_worker: "background.js" },
    content_scripts: [
      { matches: sites.map((site) => `${site}/product-clips*`), js: ["viralflow.js"], run_at: "document_idle" },
      { matches: [...SHOPEE, ...LAZADA], js: ["shop.js"], run_at: "document_idle" },
      { matches: SOCIAL, js: ["social.js"], run_at: "document_idle" },
      { matches: ["https://affiliate.shopee.co.th/*"], js: ["shopee-affiliate.js"], run_at: "document_idle" },
      { matches: TIKTOK_SHOP, exclude_matches: LIVE_MANAGER, js: ["tiktok.js"], run_at: "document_idle" },
      { matches: LIVE_MANAGER, js: ["live-manager.js"], run_at: "document_idle" },
      { matches: META_AI, js: ["meta.js"], run_at: "document_idle" },
    ],
  };
  return {
    "manifest.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "background.js": run(background, { portal: origin, sites, start: SOCIAL_START }),
    "viralflow.js": run(viralflowPage),
    "shop.js": run(shopPage),
    "social.js": run(socialPage),
    "tiktok.js": run(tiktokPage),
    "shopee-affiliate.js": run(shopeeAffiliatePage),
    "live-manager.js": run(liveManagerPage),
    "meta.js": run(metaPage),
  };
}

/** Writes (or refreshes) the extension folder; returns its path. Chrome keeps using a loaded unpacked folder. */
export async function writeExtension(baseDir, portal) {
  const dir = join(baseDir, EXTENSION_DIR);
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(extensionFiles(portal))) {
    const old = await readFile(join(dir, name), "utf8").catch(() => null);
    if (old !== text) await writeFile(join(dir, name), text, "utf8");
  }
  return dir;
}

/**
 * 22 Dec (Lucky: "บอกให้ปิดทิ้งให้หมดหลังใช้เสร็จ ทำไมไม่ทำตาม"): Chrome on the owner's computers ran ViralFlow 1.7.0 and
 * 1.11.0, loaded from folders unzipped by hand (the download, or an older copy), while the worker kept writing 1.11.33
 * into its own folder, which no Chrome profile loads. So no fix since then ever reached Chrome. The worker now finds
 * every ViralFlow extension Chrome loads as an unpacked folder (each profile's Preferences) and refreshes that folder
 * too; the running extension sees the newer manifest within minutes and reloads itself. Only folders whose manifest is
 * named "ViralFlow" are written, and only this extension's own files.
 */
export async function chromeExtensionFolders(env = process.env) {
  const roots = [["Google", "Chrome"], ["Google", "Chrome Beta"], ["Microsoft", "Edge"]].map(p => env.LOCALAPPDATA ? join(env.LOCALAPPDATA, ...p, "User Data") : null).filter(Boolean);
  const found = new Set();
  for (const root of roots) {
    const profiles = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const profile of profiles) {
      if (!profile.isDirectory()) continue;
      for (const file of ["Secure Preferences", "Preferences"]) {
        const prefs = JSON.parse(await readFile(join(root, profile.name, file), "utf8").catch(() => "{}") || "{}");
        for (const entry of Object.values(prefs?.extensions?.settings ?? {})) {
          if (!entry || entry.location !== 4 || typeof entry.path !== "string") continue; // 4: loaded unpacked
          const dir = resolve(entry.path);
          const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8").catch(() => "{}") || "{}");
          if (manifest.name === "ViralFlow") found.add(dir);
        }
      }
    }
  }
  return [...found];
}
/** Brings every ViralFlow folder Chrome loads up to this version (keeps their icon). Returns the folders that changed. */
export async function refreshChromeExtensions(portal, { folders, own } = {}) {
  const changed = [];
  for (const dir of folders ?? await chromeExtensionFolders()) {
    if (own && resolve(dir).toLowerCase() === resolve(own).toLowerCase()) continue;
    const hasIcon = await readFile(join(dir, "icon-128.png")).then(() => true, () => false);
    let wrote = false;
    for (const [name, text] of Object.entries(extensionFiles(portal, { icon: hasIcon }))) {
      const old = await readFile(join(dir, name), "utf8").catch(() => null);
      if (old !== text) { await writeFile(join(dir, name), text, "utf8"); wrote = true; }
    }
    if (wrote) changed.push(dir);
  }
  return changed;
}
