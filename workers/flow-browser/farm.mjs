#!/usr/bin/env node
/**
 * ViralFlow Flow farm — the semi-auto worker that runs on the owner's computer.
 *
 *   node farm.mjs --login <flowAccountId>   sign one Flow account in (visible window, once per account)
 *   node farm.mjs --probe <flowAccountId>   check sign-in, prompt box, Generate button and credit cost; never generates
 *   node farm.mjs --dry-run                 claim one clip, prepare it in Flow, stop before Generate (clip goes back)
 *   node farm.mjs --once                    make clips until the queue is empty or every account is out of credits
 *   node farm.mjs --recover <clipId> <mp4>  put a clip Flow made (but the worker missed) into the library
 *   node farm.mjs --watch                   keep doing --once whenever the library page queues new clips
 *
 * Settings come from the environment (or workers/flow-browser/farm.env): FLOW_PORTAL_URL, FLOW_WORKER_TOKEN,
 * FLOW_WINDOW (offscreen | headless | visible), FLOW_CHROME_CHANNEL (e.g. chrome), FLOW_MAX_CREDITS_PER_CLIP (10),
 * FLOW_URL (https://flow.google.com/), FLOW_WATCH_SECONDS (60).
 */
import { access, appendFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { message, runFarmPass, runLoginPass } from "./farm-core.mjs";
import { openFlowAccount, openInOwnChrome, openPlainChrome, openShopLogin, readShopPage, signInFlowAccount } from "./farm-driver.mjs";
import { cutProductClip, clipMoves, clipSheet, ffmpegBinary, inspectVideo, probeBinary } from "./media.mjs";
import { createHash } from "node:crypto";
import { hostname } from "node:os";

const here = fileURLToPath(new URL(".", import.meta.url));
await loadEnvFile(join(here, "farm.env"));
const root = resolve(process.env.FLOW_WORKSPACE || join(here, "workspace"));
const dirs = { shots: join(root, "shot-cache"), profiles: join(root, "profiles"), ready: join(root, "ready"), journal: join(root, "farm-journal"), scratch: join(root, "tmp"), downloads: join(root, "downloads"), debug: join(root, "debug") };
const [command = "--once", argument] = process.argv.slice(2);

async function loadEnvFile(path) {
  let text;
  try {
    // Windows PowerShell may save the file as UTF-16 or with a BOM.
    const bytes = await readFile(path);
    text = (bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString("utf16le") : bytes.toString("utf8")).replace(/^\uFEFF/, "");
  } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

function config() {
  const portal = new URL(process.env.FLOW_PORTAL_URL || "http://localhost:3000");
  const local = ["localhost", "127.0.0.1"].includes(portal.hostname);
  if ((portal.protocol !== "https:" && !(local && portal.protocol === "http:")) || portal.username || portal.password) throw new Error("INVALID_FLOW_PORTAL_URL");
  const token = process.env.FLOW_WORKER_TOKEN ?? "";
  if (token.length < 32) throw new Error("SET_FLOW_WORKER_TOKEN (same value as the server's FLOW_WORKER_TOKEN)");
  const windowMode = ["offscreen", "headless", "visible"].includes(process.env.FLOW_WINDOW) ? process.env.FLOW_WINDOW : "offscreen";
  return {
    portal: portal.origin, token, windowMode, channel: process.env.FLOW_CHROME_CHANNEL || (process.platform === "win32" ? "chrome" : ""),
    flowUrl: process.env.FLOW_URL || "https://flow.google.com/",
    costPolicy: { maxCredits: Number(process.env.FLOW_MAX_CREDITS_PER_CLIP || 10), requireKnownCost: process.env.FLOW_ALLOW_UNKNOWN_COST !== "1" },
    maxWaitMs: Number(process.env.FLOW_MAX_WAIT_SECONDS || 600) * 1000, noCreditGraceMs: Number(process.env.FLOW_NO_CREDIT_GRACE_SECONDS || 240) * 1000, pollMs: 3000,
    // 14 Dec (Vercel Hobby free quota): each pass makes several calls; at 60 s the worker alone was ~275 calls/h. 180 s at
    // least, whatever farm.env says (it ships FLOW_WATCH_SECONDS=60).
    watchSeconds: Math.max(180, Number(process.env.FLOW_WATCH_SECONDS || 180)),
  };
}

/**
 * 25 Dec (Vercel Hobby free CPU): the site can name a second, free host that runs the same app (worker-files postHost);
 * this computer's calls, its phone posts and its Chrome extension's posting checks then go there. A host that does not
 * answer (asleep for more than 90 s, down, gone) sends the calls back to the site itself for 10 minutes.
 */
let postHosts = [];
const hostDown = new Map(); // host → when it is asked again
const HOST_REST_MS = 10 * 60_000;
const RETRY_MS = Number(process.env.VF_HOST_RETRY_MS || 5000);
/**
 * 30 Dec (the Funnel address did not open from the owner's home internet, and the paused site answers 402): several
 * addresses of the same host, in order of choice. A call goes to the first one that is not resting; one that does not
 * answer rests for 10 minutes and the same call goes to the next. The site itself comes last.
 */
export function setPostHosts(values) {
  const next = [];
  for (const value of values) {
    try { const url = new URL(String(value || "")); if (url.protocol === "https:" && !url.username && url.pathname === "/" && !next.includes(url.origin)) next.push(url.origin); } catch { /* none */ }
  }
  if (next.join() !== postHosts.join()) {
    postHosts = next; hostDown.clear();
    if (next.length || values.every(value => value === "")) stamp(next.length ? `งานโพสต์ไปที่ ${next.join(" หรือ ")}` : "งานโพสต์กลับไปที่เว็บหลัก");
  }
}
export const setPostHost = value => setPostHosts([value]);
const hostsUp = () => postHosts.filter(host => Date.now() > (hostDown.get(host) ?? 0));
const restHost = (host, why) => { hostDown.set(host, Date.now() + HOST_REST_MS); stamp(`${host} ไม่ตอบ (${why}) พักที่อยู่นี้ 10 นาที`); };
/** 27 Dec: deploy/posting-host/host.json on GitHub ({"postHost": "https://….onrender.com"} or ""), read with each update check. */
/** 27 Dec: a Render service, or the owner's own PC published through Tailscale Funnel (fixed https name). */
export const POST_HOST_PATTERN = /^https:\/\/([a-z0-9-]+\.onrender\.com|[a-z0-9-]+\.[a-z0-9-]+\.ts\.net)$/;
export const POST_HOST_FILE = "https://raw.githubusercontent.com/kkhunmingg-commits/viralflow-ai/refs/heads/claude/project-thread-s1uqs1-web/deploy/posting-host/host.json";
export async function postHostFromFile(fetchImpl = fetch) {
  try {
    const response = await fetchImpl(POST_HOST_FILE, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return null;
    const body = await response.json();
    // 30 Dec: "postHosts" lists every address of the host in order; "postHost" stays for computers that know only one.
    const named = Array.isArray(body?.postHosts) ? body.postHosts : [body?.postHost];
    return named.filter(host => typeof host === "string" && POST_HOST_PATTERN.test(host)).slice(0, 5);
  } catch { return null; } // not read: nothing changes. An empty list means the file names no host, so everything goes back to the site
}
export const updateBase = portal => hostsUp()[0] ?? postHosts[0] ?? portal;
/** 29 Dec: where a web page opens. The site itself; while Vercel has paused it, the website on the posting host's PC. */
export async function pageSite(portal, fetchImpl = fetch) {
  const up = site => fetchImpl(`${site}/sw.js`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).then(r => r.ok, () => false);
  if (!postHosts.length || await up(portal)) return portal;
  for (const host of postHosts) if (await up(host)) return host;
  return portal;
}
export const apiBase = portal => hostsUp()[0] ?? portal;
/** Where the phone's program may send a call when apiBase does not answer: the other addresses, then the site. */
export const otherBases = portal => [...hostsUp().slice(1), portal];

/** Talks to ViralFlow's /api/flow-worker endpoints with the worker token. */
export function portalApi({ portal, token }, fetchImpl = fetch) {
  async function call(action, body) {
    const phoneRev = await runningPhoneRev();
    const send = base => fetchImpl(`${base}/api/flow-worker/${action}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-flow-worker": "self-update-1", "x-flow-lookups": "1", "x-phone-agent": String(phoneRev), ...(Date.now() > cutBrokenUntil ? { "x-flow-cut": "1" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(base !== portal ? { signal: AbortSignal.timeout(90_000) } : {}),
    });
    let response = null;
    for (const base of hostsUp()) {
      const sentAt = Date.now();
      response = await send(base).catch(() => null);
      // 28 Dec: the host swaps in a new version in about a second; a quick "not there" is asked once more.
      if ((!response || response.status === 502) && Date.now() - sentAt < 10_000) { await new Promise(done => setTimeout(done, RETRY_MS)); response = await send(base).catch(() => null); }
      // 27 Dec: a host that does not know this computer's token (401/403) is passed over too. 30 Dec: so is one that is
      // paused (402) or over its free daily limit (429).
      if (response && response.status < 500 && ![401, 402, 403, 429].includes(response.status)) break;
      restHost(base, response?.status ?? "ไม่มีสัญญาณ"); response = null;
    }
    if (!response) {
      response = await send(portal);
      // 30 Dec: the paused site (402) is no way in: every address is asked again on the next call.
      if (response.status === 402) hostDown.clear();
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`PORTAL_${action.toUpperCase()}_${data.error ?? response.status}`);
    return data;
  }
  return {
    accounts: async () => {
      const data = await call("accounts");
      // 14 Dec phone mode: the same one-minute check carries this owner's phone jobs; nothing extra is asked for.
      if (data.phone) handPhoneState({ portal, token }, data.phone);
      // 20 Dec: and whether a product clip waits for this computer to cut it.
      cutWaiting = data.cut === true;
      // 24 Dec (Vercel Hobby free CPU): and whether a pasted link waits for its product page to be read.
      lookupWaiting = data.lookups === true;
      // 25 Dec (Lucky: posting earns the money): an auto-post run, a scheduled post or phone posts keep the 5-min pace.
      postingBusy = data.posting === true;
      // 31 Dec: finished clips a phone's plan waits for (sendPass).
      clipsWanted = Array.isArray(data.send) ? data.send.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 10) : [];
      return data.accounts;
    },
    claim: async accountId => (await call("claim", { flowAccountId: accountId })).clip,
    fail: (clipId, reason, notStarted) => call("fail", { clipId, reason, notStarted }),
    exhausted: accountId => call("exhausted", { flowAccountId: accountId }),
    login: (accountId, state, note) => call("login", { flowAccountId: accountId, state, note }),
    finish: () => call("finish", {}),
    reopen: clipId => call("reopen", { clipId }),
    /** Shopee/Lazada pages the server could not read; an older server answers 404 and there is simply nothing to do. */
    productLookups: async () => (await call("product-lookups").catch(() => ({ lookups: [] }))).lookups ?? [],
    productLookup: result => call("product-lookup", result),
    /** 9 Dec: finished product clips for the clip library on this computer; an older server answers 404: nothing to save. */
    cutClaim: async () => (await call("cut-claim", {})).cut ?? null,
    cutDone: body => call("cut-done", body),
    library: async () => (await call("library").catch(() => ({ clips: [] }))).clips ?? [],
    /** 14 Dec: the same call, with the clips this computer should delete from its drive (posted / deleted on the web). */
    libraryAll: async () => { const data = await call("library").catch(() => ({ clips: [], remove: [] })); return { clips: data.clips ?? [], remove: data.remove ?? [] }; },
    libraryRemoved: body => call("library-removed", body),
    phoneStatus: body => call("phone-status", body),
    phoneDump: body => call("phone-dump", body),
    librarySaved: body => call("library-saved", body),
    /** Live step for the web page. Never stops the work: an older server without the endpoint just ignores it. */
    progress: (clipId, stage, detail) => call("progress", { ...(clipId ? { clipId } : {}), stage, ...(detail ? { detail: String(detail).slice(0, 120) } : {}) }).catch(() => {}),
    async upload(clip, result) {
      const slot = await call("upload-url", { clipId: clip.id });
      const bytes = await readFile(result.path);
      const put = await fetchImpl(slot.signedUrl, { method: "PUT", headers: { "content-type": result.contentType ?? "video/mp4", "x-upsert": "true" }, body: bytes });
      if (!put.ok) throw new Error(`STORAGE_UPLOAD_${put.status}`);
      await call("complete", { clipId: clip.id, sha256: result.sha256, width: result.media.width, height: result.media.height,
        durationSeconds: result.media.durationSeconds });
      // The library holds the copy now; keep the computer's disk clean. 20 Dec: a product clip's take stays here until the
      // clip is cut on this computer (cutPass), so it is never downloaded back.
      if (clip.kind === "PRODUCT_SHOT" && /^[0-9a-f-]{36}$/i.test(clip.id ?? "")) {
        await mkdir(dirs.shots, { recursive: true });
        await rename(result.path, join(dirs.shots, `${clip.id}.mp4`)).catch(() => rm(result.path, { force: true }));
      } else await rm(result.path, { force: true });
    },
  };
}

async function journal(clipId, entry) {
  await mkdir(dirs.journal, { recursive: true });
  const path = join(dirs.journal, `${clipId}.json`);
  let prior = {};
  try { prior = JSON.parse(await readFile(path, "utf8")); } catch { prior = {}; }
  await writeFile(path, JSON.stringify({ ...prior, ...entry, updatedAt: new Date().toISOString() }, null, 2));
}

async function selectors() {
  try { return JSON.parse(await readFile(process.env.FLOW_SELECTORS || join(here, "selectors.json"), "utf8")).farm ?? {}; }
  catch { return {}; }
}

// The installed worker's stdout redirect (worker.log) stopped receiving lines after a sleep/resume on 1 Nov, which left
// nothing to diagnose a stuck clip with. The worker keeps its own dated log in the workspace too: logs/worker-YYYY-MM-DD.log.
const bangkokDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
let lastPrune = "";
async function writeLog(text) {
  try {
    const logs = join(root, "logs"), day = bangkokDay();
    await mkdir(logs, { recursive: true });
    await appendFile(join(logs, `worker-${day}.log`), text + "\n");
    if (lastPrune !== day) {
      lastPrune = day;
      const keep = new Set(Array.from({ length: 7 }, (_, i) => new Date(Date.now() - i * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" })));
      for (const name of await readdir(logs)) if (/^worker-\d{4}-\d{2}-\d{2}\.log$/.test(name) && !keep.has(name.slice(7, 17))) await rm(join(logs, name), { force: true });
    }
  } catch { /* logging must never stop the work */ }
}
const now = () => new Date().toLocaleString("th-TH", { timeZone: "Asia/Bangkok" });
const stamp = line => { const text = `${now()} ${line}`; console.log(text); void writeLog(text); };

// Must match src/features/flow-farm/installer.ts. The version hashes the first five files only: a worker from before
// extension.mjs existed hashes those five, and must still accept the update (so a change to extension.mjs alone ships
// with a touch of farm.mjs, e.g. EXTENSION_REV below).
const VERSION_FILES = ["farm.mjs", "farm-core.mjs", "farm-driver.mjs", "core.mjs", "media.mjs"];
const WORKER_FILES = ["farm.mjs", "farm-core.mjs", "farm-driver.mjs", "core.mjs", "media.mjs", "extension.mjs", "phone_agent.py"];
export const PHONE_AGENT_REV = 213; // 213: the name on a TikTok video drops leading sales words ("NEW Package") and keeps a brand of two words whole ("Madame Fin Glam"); a menu-only deletion practice skips the hold look; before 212: the computer tells the ViralFlow app on the phone to wait (PC_JOB) while it runs a job, and waits for a job the app is running (wake lock vf:job), else leaves its job queued; before (211): 211: a computer and our phone app side by side: the app left open no longer holds the computer's posts back, and each new phone is set up by itself (one with our app by adb alone); before (210): TikTok looks, checks and deletions count a post only when the age it shows can be ours and no size it shows differs from the clip; two matches are never settled; every match keeps a picture; before 209: 209: the TikTok product name on the video is the brand and model, no promo tag, never cut in a word; before 208: 30 Dec 22:15: a TikTok look, profile check or deletion that knows the post's time walks by the age each post shows ("3 ชม. ก่อน", "1 วันก่อน", dates): from the newest, a caption counts only on a post about our post's age, and the walk is settled once a post is clearly older (at most 40 posts; pinned ones passed, never older); short of that: not settled; TikTok and Shopee looks need 208; before (207): 30 Dec 21:45: a Shopee look or deletion closes Shopee's big product card by its "close product panel" button only (never ซื้อเลย or the card) before reading the strip, stops when it stays, and keeps a picture once the clip is found; before (206): 30 Dec 21:05: the gallery banner's X is looked for only inside the banner's own box (205 took the top bar's "✓ เลือก" multi-select switch for it and turned it off); after the pick TikTok goes by the page really open (gallery, editor or post page, with or without the gallery's ถัดไป) and goes straight to the caption on the post page; a first tile whose shown length is not our clip's is never picked; live TikTok jobs need 206; before (205): 30 Dec 20:45: TikTok's gallery pick closes a floating banner over the first row ("ฟีเจอร์พิเศษ …") by its X only, never its offer, taps the first tile where nothing covers it, checks the pick by ถัดไป and tries once more; still not: stops before posting (can be tried again); live TikTok jobs need 205; before (204): 30 Dec 20:15: TikTok's grid walk (looks, profile checks, deletions) never opens a scheduled clip: tiles with a date, a time or a schedule word are left out and the walk starts at the first tile with a play count (scrolling up to 10 screens; none for certain: nothing opened, not reached); a scheduled post in the player is passed uncounted; a deletion or menu run never touches a post its page shows as scheduled; a Shopee look or deletion that knows the post's time goes on down until a video is clearly older than the post (at most 40 videos, 15 minutes), and short of that says the check could not be made, never not found; TikTok looks and deletions and Shopee looks need 204; before (203): 30 Dec 17:05: TikTok's showcase search counts a result card only below the sheet's search box and filter row (read from the page) and with a price, so the search box's words are never a product; no readable card: the first two cards are opened and read on their own page, where only a title with its price beside it can be another product; a size the shown name states must be the clip's (HAN RIVER 10L is not the 12L) in the showcase and basket checks; the name page's own labels are no product name; a blind read after the add tap is not a closed page; a button that cannot be read is told apart from one under the keyboard; live TikTok jobs need 203; before (202): 30 Dec 16:30: a bottom button after typing is tapped only once the keyboard is down (Back only while it is really up, from its own state or its window in the read) and the button reads visible to the user and clear of the keyboard: TikTok's name page (the add button lay under the keyboard and the tap hit the space bar), and the final button of all five apps; TikTok's name page is confirmed only once it has closed, and the name must still be the checked or typed one; TikTok's way out closes the camera page by its unlabelled X; live jobs on every platform need 202; before (201): 30 Dec 16:20: TikTok's showcase add opens only a search result that is the clip's product by the basket check's rules (other results tried; only other products: the post stops with a Thai note naming them; unreadable: nothing added, no tick trusted); each refused basket result is logged with its name and price; a name page that was read is no longer taken for a blind reader; every TikTok way out reopens TikTok and closes its camera page until the feed shows; the failure note leaves out the keyboard; live TikTok jobs need 201; before (200): 30 Dec 15:20: YouTube finds a choice's label again on a fresh screen read before every look (the "ตั้งค่าโดยคุณ" badge moves it 87 px), tested on the OPPO's own pictures; a tap refused while leaving falls back to Back and leaving goes on; live IG/FB/YT/Shopee jobs need 200, TikTok 199; before (199): 30 Dec 14:55: a failed screen picture no longer stops a job (dump keeps the read and goes on; YouTube's read-backs try 3 pictures); every post command of all five apps that ends in an unexpected error backs out and discards like a normal stop, never after the final button (POST_TAPPED now on TikTok too); live jobs on every platform need 199; before (198): 30 Dec 14:45: YouTube leaves the editor by ทิ้งการแก้ไข and the camera's X until its own page shows (never a draft), reads visibility (must be สาธารณะ), sets the audience to not made for kids and AI use to yes, both read back from the picture, and checks the channel after an upload (daily limit = FAILED, the account waits for tomorrow; unseen = unconfirmed); a practice is "discarded" only when the editor really closed; one clip is never posted twice to one account; live IG/FB/YT/Shopee jobs need 198; before (197): 30 Dec 14:35: ids are matched with or without their package (Shopee's "labelUserName" has none, and the account check stopped every Shopee post); before (196): 30 Dec 14:30: after the account check Facebook goes to its Home tab by "หน้าหลัก, แท็บ …" and waits for the composer; a put-back is confirmed by Facebook's own "สลับเป็น <name>", and one that cannot be re-read is noted as ยืนยันไม่ได้; before (195): 30 Dec 14:20: YouTube no longer scrolls the feed before Create (this version hides its bottom bar on scroll), pulls the bar back when hidden, taps Create by its exact label, closes a TV pairing sheet (never typed in) and reads the account again; each YouTube step leaves its screen read; before (194): 30 Dec 14:00: every app start is followed until the app is in front (started again up to 3 times); every posting command puts the app back on its earlier account however it ends, logs each way out, and the job note says in Thai which account an app was left on when it could not; before (193): 30 Dec 13:45: Instagram link Story: the tick found in one screen read and tried 4 times, every way out ends at the home feed, a Reel whose Story fails still counts as posted (the Story apart in the note; a storyOnly job does the Story alone); Instagram's "เพิ่มป้าย AI" switched on and read back; a post that went out and then stopped or hung is POSTED, never queued again; live Instagram, Facebook, YouTube and Shopee jobs need 193; before (192): 30 Dec 13:30: Instagram, Facebook, YouTube and Shopee read the signed-in account on the profile screen before anything is typed, switch to the job's account or stop, check it again on the post screen (Facebook's composer must name it), and put the app back on its earlier account afterwards; live jobs on every platform need 192; before (191): 30 Dec 13:15: a TikTok box with no word inside and 1 or 3 dividers is decided by its shape alone; back_out stops once the app leaves the front or its home feed shows; once a job reaches its end (final button next, posted, or backing out) no in-use check stops it or puts it back in the queue (JOB_END); live TikTok jobs need 191; before (190): 30 Dec 12:10: TikTok's wordless boxes are told apart by their dividers (three: the "เพิ่มสินค้าหรือไม่" question, เพิ่ม tapped between the first two; one: the refusal; else a refusal, never tapped), each closed with its own button before Back; live TikTok jobs need 190; before (189): 30 Dec 13:00: TikTok never taps an unreadable box after "เพิ่ม" (a refusal), a shop page after adding is a refusal, the basket is read on both layouts (the chip with its close icon; the old row only by name or close icon), no red-button press off the post screen, and a stopped post backs out and closes TikTok; live TikTok jobs need 189; before (188): 30 Dec: several addresses of the posting host, one after the other. 29 Dec 22:40: the TikTok delete keeps the menu row's height from the first screen and knows more of its labels (ดูเอ็ท, แก้ไขโพสต์…), so it swipes on to ลบ; Shopee waits up to 25 s for the add-product row, opens the caption page once more, then stops with the screen saved (two in a row pause Shopee); before (186): 29 Dec 20:50: TikTok's refusal box ("สินค้าไม่พร้อมจำหน่าย", a temporary promotion limit) is read right after the showcase tap and ends the post as a refusal (no second try, another product); before (185): 29 Dec 19:50: a web job runs the look-only Shopee best-seller read (shopee_offers.py) and sends its file to the web; before (184): 29 Dec 18:50: look-only Shopee list survey, once, after Kera; Shopee posts pause until midnight Thai after two not-confirmed in a row (shopee-survey: numbers, captions, ages; no way to the menu); before (183): 29 Dec 18:40: a Shopee post is POSTED only once the caption page has gone (up to 120 s after the tap); otherwise it ends "not confirmed" (FAILED, never posted again or replaced by itself) with its screen saved; before (182): 29 Dec 17:20: a listed Shopee deletion goes on down from its counted place up to its reach (30) and stops once a video is older than the post by two days (clips not in our records may sit on top); before (181): 29 Dec 16:35: the "ยินดีต้อนรับกลับมา" / "สร้างบัญชี" page is the sign-in page (looked for before the account list); before (180): 29 Dec 16:30: TikTok closes the account list (Back) before the Profile tab is tapped, never taps an already ticked account, and stops on the sign-in or add-account page; before (179): 28 Dec 18:30: Shopee create (+) and the add-product row tapped again while still on screen, the saved Shopee item known in the list by its name start, price and commission (ZENTIA Linea), QUEENBERRY, the check after a Shopee deletion, brand plus model first, NFKC names, usb-log lines only from a computer that has seen a phone and named by computer; before (178): 28 Dec 18:25: another listing is the same product only with the same deal counts ("2 แถม 1"), the same plain numbers ("palette 1") and names alike (letter pairs 0.85); the web sends all the brand's names; before (177): 28 Dec 18:15: a "wrong" from pin_confirmed is let through when the clip's own full name starts with exactly the box's text (a code cut by the 30-letter box); before (176): 28 Dec 18:05: a "wrong" from pin_confirmed always wins; a box that also fits another showcase name of another product (other words, sizes, counts, Gen) is refused; before (175): 28 Dec 17:40: a shop's other listing of the same name (product.twins) is refused for another size, count or model, and taken only when the clip's own listing is not among the results; before (174): 28 Dec 17:00: the web hands out one post at a time; a phone run that took a job asks for the next 20 s after it ends; before (173): 28 Dec 16:05: TikTok's name box, 25 letters or more, that the clip's raw title starts with exactly, is the clip's product unless another showcase name (sent by the web) starts the same way; before (172): 28 Dec 15:55: Shopee searches take the brand both names carry (else the one after a "|" slogan), never a lead or praise word ("Carry On Backpack", "Super Professional Premium"), a connector ("Type-C 4") or a material share ("PP100%") as line or model, keep a split code whole ("JMF-ET 9932") and drop shop words ("มีส่งทันที"); the pick check is unchanged; before (171): 28 Dec 15:40: with a confirmed Shopee item, after brand plus line or model the search tries its own name's first words, the web's search-ahead words and brand plus the variant word (up to five), and offer brackets ("[1 แถม 1]") leave every search; before (170): 28 Dec 15:25: the product search waits out a banner over its box (swiped, never tapped), taps the box (its X first when another search's word is in it) until it has the focus, and types again once when the box does not hold the word; before (169): 28 Dec 13:49: "air" that names the machine's kind (portable air, air conditioner, beside แอร์) is no tier; before (168): the Shopee pin check also compares the clip's name without bracketed promo words ("【HOT】") and sales text after "|" (kept when it names a model, size, scent or colour), and the item the web confirmed proves it when the tagged name is that item; "HOT" is never a brand; before (167): "250 กรัม" (and other Thai amounts) is not a model number; before (166): the walk counts a move only when the caption, date or basket strip changes to a post not seen on the walk (unknown or a repeat ends it short), and "missing" / "gone" need a post our records put next to it seen, marked WALK_SETTLED; before (165): the walk swipes longer and slower mid-video, closes a popup and swipes another way before it calls a post the last (words and picture both unchanged), and saves a screen per swipe; a short walk is "not reached", never gone; before (164): TikTok looks and deletions go through the account's posts in the player (swiped one by one, pinned skipped) from 2 before the post's place, so a post below the first screen is reached; before (163): a profile look says missing only after going past where the post should be; before (162): a Shopee look with no strip on screen plays the video and opens the caption panel again before it says no basket; before (161): the typing check takes the app's own focused EditText (never a keyboard key), else the edit box just tapped with the keyboard open; dumps mark focus (F); before (160): pin_confirmed uses the same model list (_models_of); lumens, CVIA, ANSI, dpi and other spec numbers are not models; before (159): short model codes count (P10, L6, Y1S, 100P) and ratings, versions, resolutions never do (IPX7, Wi-Fi 6, 1080P, 4K); Shopee tags only the saved item itself (name, tier, every code); Shopee jobs need 159; before (158): before typing or Enter: no message banner (swiped up, never tapped), no chat page (left unsent), a focused edit box in TikTok and Shopee; a tap near the top waits out a banner; TikTok and Shopee jobs need 158; before (157): a rowTap TikTok deletion also accepts the two-button sheet (exactly Button ลบ above Button ยกเลิก, no other words) and taps its ลบ once; before (156): a Shopee look or deletion goes to the post's expected place (at), opens at most 8 within 5 min, and closes a stuck comment sheet with its X; before (155): the fresh-start look calls a post gone only when every newest video was read and none shows its caption, else "unsure", nothing tapped; before (154): a TikTok deletion marked rowTap looks first after a fresh start, taps the clickable delete row (not the word) and saves the screen 1, 3 and 6 s after; before (153): Shopee is searched by brand plus the model or line name of the confirmed Shopee item ("ONKE Faymar"), never half a word or brackets; an empty result is not read as results; before (152): the TikTok delete presses only the red ลบ row of TikTok's own "ลบ" sheet (never "ลบและแก้ไขอีกครั้ง"); before (151): 28 Dec: the phone's web calls fall back to the site when the posting host is down, and a job starts only once its start is saved; before (150): the TikTok delete swipes only the menu sheet's own-actions row to reach ลบ, and stops unless the confirmation is about deleting the post; before (149): a Shopee post only for the item the web confirmed, two-word brands searched whole, the TikTok delete menu found by "แชร์วิดีโอ" (menu-only run); before: deletions match whole phrases, reach older Shopee posts (up to 45, 15 min); look-alike note only for the clip's own brand
export const EXTENSION_REV = 55; // 29 Dec: extension 1.11.55 (pages open on the owner's PC while Vercel has paused the site)
export function workerVersion(files) {
  const hash = createHash("sha256");
  for (const name of VERSION_FILES) hash.update(name).update("\0").update(files[name] ?? "").update("\0");
  return hash.digest("hex").slice(0, 16);
}
async function ownVersion() {
  const files = {};
  for (const name of WORKER_FILES) files[name] = await readFile(join(here, name), "utf8").catch(() => "");
  return workerVersion(files);
}
/**
 * The installed worker keeps itself on the site's copy: an update written from inside the Claude desktop app lands in
 * its private LocalCache, so the copy Windows starts at logon never saw the 1 Nov fixes. Returns true when files changed
 * (the caller exits and run-hidden.vbs starts the new code a minute later).
 */
async function selfUpdate(settings, current) {
  if (process.env.FLOW_INSTALLED !== "1" || process.env.FLOW_AUTO_UPDATE === "0") return false;
  // A file this version needs but an older updater never wrote (extension.mjs) is fetched even at the same version.
  const missing = (await Promise.all(WORKER_FILES.map(name => access(join(here, name)).then(() => false, () => true)))).some(Boolean);
  // 25 Dec (Vercel Hobby free CPU): with every file here, the site answers "same version" without sending ~0.5 MB.
  // 27 Dec: the posting host can also be named in a file on GitHub, which wins, so computers find it (and keep updating
  // from it) even while the site itself is paused.
  const fromFile = await postHostFromFile();
  if (fromFile !== null) setPostHosts(fromFile);
  const path = `/api/flow-worker/worker-files${missing ? "" : `?have=${encodeURIComponent(current)}`}`, auth = { headers: { authorization: `Bearer ${settings.token}` } };
  // 28 Dec: the posting host (the owner's PC) gets fixes first and Vercel only once or twice a day, so updates come from
  // the host. While it is off this computer keeps what it has: the site's older copy would take it back a version.
  let response = null;
  for (const base of postHosts.length ? postHosts : [updateBase(settings.portal)]) {
    response = await fetch(`${base}${path}`, { ...auth, signal: AbortSignal.timeout(90_000) }).catch(() => null);
    if (response?.ok) break;
  }
  if (!response?.ok && postHosts.length && missing) response = await fetch(`${settings.portal}${path}`, auth).catch(() => null);
  if (!response?.ok) return false;
  const bundle = await response.json().catch(() => null);
  if (!fromFile?.length && bundle && "postHost" in bundle) setPostHost(bundle.postHost ?? "");
  if (!bundle?.version || (bundle.version === current && !missing) || !WORKER_FILES.every(name => typeof bundle.files?.[name] === "string" && bundle.files[name].length > 100)) return false;
  if (workerVersion(bundle.files) !== bundle.version) return false;
  const { spawnSync } = await import("node:child_process");
  // ".mjs" keeps the staged copy an ES module for node --check.
  const staged = name => join(here, name.endsWith(".mjs") ? `${name.replace(/\.mjs$/, "")}.next.mjs` : `${name}.next`);
  for (const name of WORKER_FILES) {
    await writeFile(staged(name), bundle.files[name], "utf8");
    if (name.endsWith(".mjs") && spawnSync(process.execPath, ["--check", staged(name)]).status !== 0) throw new Error(`UPDATE_SYNTAX_${name}`);
  }
  for (const name of WORKER_FILES) await rename(staged(name), join(here, name));
  stamp(`อัปเดตตัวเองจากเว็บ ${current} → ${bundle.version} เริ่มใหม่ในอีก 1 นาที`);
  return true;
}

/**
 * Product pages, beside the Flow work (its own Chrome profile, its own loop): the server asks, this computer opens the
 * link like the owner would and sends back what the page shows. A sign-in wall opens a visible window once.
 */
let shopLoginShownAt = 0, lookupsRunning = true;
async function lookupPass(settings) {
  const api = portalApi(settings);
  const lookups = await api.productLookups();
  for (const job of lookups) {
    const config = { ...settings, profilesDir: dirs.profiles };
    stamp(`  ดึงข้อมูลสินค้า ${job.link}`);
    // 17 Dec: a TikTok Shop product page (a furniture product's size) is read the same way, in the owner's signed-in Chrome.
    if (job.platform === "SHOPEE" || job.platform === "TIKTOK") {
      // Shopee blocks automated windows: the owner's own Chrome opens it, and the ViralFlow extension sends the page back.
      await openInOwnChrome(`${await pageSite(settings.portal)}/product-clips/fetch?job=${job.id}&auto=1`, config);
      stamp("  เปิดหน้าสินค้าใน Chrome ของคุณ ส่วนขยาย ViralFlow จะส่งข้อมูลกลับเอง");
      continue;
    }
    let result = await readShopPage(job, config);
    if (!result.ok && result.error === "LOGIN_REQUIRED") {
      await api.productLookup({ jobId: job.id, ok: false, error: "LOGIN_REQUIRED", finalUrl: result.finalUrl }).catch(() => {});
      // Shopee blocks this automated window even when signed in: the owner sends the page with the bookmark button instead.
      if (job.platform === "SHOPEE" || Date.now() - shopLoginShownAt < 30 * 60_000) { stamp(`  ${job.platform} ไม่เปิดหน้าสินค้าให้: กดปุ่ม ส่งเข้า ViralFlow ใน Chrome ของคุณ`); continue; }
      shopLoginShownAt = Date.now();
      stamp(`  ${job.platform} ขอให้ล็อกอิน: เปิดหน้าต่างให้ล็อกอินครั้งเดียว แล้วปิดหน้าต่าง`);
      await openShopLogin(job.platform, config);
      result = await readShopPage(job, config);
    }
    const sent = await api.productLookup({ jobId: job.id, ...result }).catch(error => ({ status: message(error) }));
    stamp(`  ข้อมูลสินค้า: ${result.ok ? `รูป ${result.images?.length ?? 0}` : result.error} → ${sent?.status ?? "?"}`);
  }
  return lookups.length;
}
/**
 * 9 Dec (Lucky: the clip library must never fill the server or cost money): every finished product clip is saved to
 * D:\ViralFlowAI\clip-library\<yyyy-mm>\ with its caption next to it. The site then drops its cloud copy once the clip is
 * posted (or a week later). Runs every 10 minutes from --watch, so it adds almost nothing to the site's free quota.
 */
/**
 * 30 Dec (Supabase free egress): a clip that cannot be kept here (disk full, wrong checksum) was downloaded whole again on
 * every library pass, up to three clips every 20 minutes. Now two tries a day per clip; it still posts from the cloud copy.
 */
export function downloadTries(max = 2, restMs = 24 * 3600_000) {
  const failed = new Map();
  return {
    allowed: (id, now = Date.now()) => { const f = failed.get(id); return !f || f.n < max || now - f.at >= restMs; },
    failed: (id, now = Date.now()) => { const f = failed.get(id); failed.set(id, { n: f && now - f.at < restMs ? f.n + 1 : 1, at: now }); },
    done: id => failed.delete(id),
  };
}
const libraryTries = downloadTries();
export const libraryDir = () => resolve(process.env.FLOW_LIBRARY_DIR || (process.platform === "win32" ? "D:\\ViralFlowAI\\clip-library" : join(root, "clip-library")));
async function libraryPass(settings) {
  const api = portalApi(settings);
  const { clips, remove } = await api.libraryAll();
  // 14 Dec (Lucky): delete this computer's copy of clips that were posted or deleted in ViralFlow.
  for (const item of remove) {
    if (!/^[0-9a-f-]{36}$/i.test(item.clipId ?? "")) continue;
    try {
      const path = resolve(String(item.path ?? ""));
      // Only files inside this computer's clip library, never anything else the path might point at.
      if (path.toLowerCase().startsWith(libraryDir().toLowerCase() + "\\") || path.toLowerCase().startsWith(libraryDir().toLowerCase() + "/")) {
        if (/\.mp4$/i.test(path)) { await rm(path, { force: true }); await rm(path.replace(/\.mp4$/i, ".txt"), { force: true }); }
      }
      await api.libraryRemoved({ clipId: item.clipId });
      localIndexAt = 0;
      stamp(`  ลบคลิปในคอมแล้ว (โพสต์แล้วหรือกดลบในเว็บ): ${path}`);
    } catch (error) { stamp(`  ลบคลิป ${String(item.clipId).slice(0, 8)} ในคอมไม่สำเร็จ: ${message(error)}`); }
  }
  let saved = 0;
  for (const clip of clips) {
    if (!/^[0-9a-f-]{36}$/i.test(clip.clipId ?? "") || !/^\d{4}-\d{2}$/.test(clip.folder ?? "") || !libraryTries.allowed(clip.clipId)) continue;
    const name = String(clip.fileName ?? `${clip.clipId}.mp4`).replace(/[\\/:*?"<>|]+/g, " ").slice(0, 120);
    const folder = join(libraryDir(), clip.folder), path = join(folder, name), part = `${path}.part`;
    try {
      await mkdir(folder, { recursive: true });
      const response = await fetch(clip.url);
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (clip.sha256 && sha256 !== clip.sha256) throw new Error("CHECKSUM_MISMATCH");
      await writeFile(part, bytes);
      await rm(path, { force: true });
      await rename(part, path);
      if (clip.caption) await writeFile(path.replace(/\.mp4$/i, ".txt"), String(clip.caption), "utf8");
      await api.librarySaved({ clipId: clip.clipId, path, sha256 });
      libraryTries.done(clip.clipId);
      saved++; localIndexAt = 0;
      stamp(`  เก็บคลิปลงคลังในคอม: ${path}`);
    } catch (error) {
      libraryTries.failed(clip.clipId);
      await rm(part, { force: true }).catch(() => {});
      stamp(`  เก็บคลิป ${String(clip.clipId).slice(0, 8)} ลงคอมไม่สำเร็จ: ${message(error)}`);
    }
  }
  return saved;
}

/**
 * 14 Dec (Lucky: clips stay on the drive of the computer that made them): the clip library is served on this computer
 * only (127.0.0.1), so the web page opened here and the Chrome extension's posting can play / read a clip whose cloud
 * copy is gone. Files are found by the first 8 characters of the clip id at the end of their names.
 */
export const LOCAL_CLIP_PORT = Number(process.env.FLOW_LOCAL_CLIP_PORT || 47391);
let localIndex = new Map(), localIndexAt = 0;
async function findLocalClip(clipId) {
  if (Date.now() - localIndexAt > 60_000) {
    const next = new Map();
    const months = await readdir(libraryDir(), { withFileTypes: true }).catch(() => []);
    for (const month of months) {
      if (!month.isDirectory()) continue;
      for (const name of await readdir(join(libraryDir(), month.name)).catch(() => [])) {
        const m = name.match(/ ([0-9a-f]{8})\.mp4$/i);
        if (m) next.set(m[1].toLowerCase(), join(libraryDir(), month.name, name));
      }
    }
    localIndex = next; localIndexAt = Date.now();
  }
  return localIndex.get(clipId.slice(0, 8).toLowerCase()) ?? null;
}
/** The newest clips of the library index; the file names start with their date. */
export const newestClipIds = (index, most = 200) => [...index].sort(([, a], [, b]) => basename(b).localeCompare(basename(a))).slice(0, most).map(([id]) => id);
/** The sheet beside a clip in the library ("… 1a2b3c4d.mp4" → "… 1a2b3c4d.sheet.jpg"). */
export const sheetBeside = clipPath => clipPath.replace(/\.mp4$/i, ".sheet.jpg");
async function localSheet(clipId) {
  const clip = await findLocalClip(clipId);
  if (!clip) return null;
  const path = sheetBeside(clip);
  const binary = await ffmpegBinary(here);
  // 30 Dec: a clip whose frames never change (one still picture) gets no sheet: the check would compare a photo with itself.
  if (!(await clipMoves(binary, clip))) return null;
  const saved = await readFile(path).catch(() => null);
  if (saved && saved.length > 1000) return saved;
  const media = await inspectVideo(clip);
  if (!(media.durationSeconds > 0)) return null;
  await clipSheet(binary, clip, media.durationSeconds, path);
  return readFile(path);
}
let localSettings = null;
async function startLocalClipServer(settings = null) {
  localSettings = settings;
  const { createServer } = await import("node:http");
  const { createReadStream } = await import("node:fs");
  const server = createServer(async (req, res) => {
    const head = { "access-control-allow-origin": "*", "access-control-allow-private-network": "true", "access-control-allow-headers": "range",
      "access-control-expose-headers": "content-length, content-range, accept-ranges", "cache-control": "no-store" };
    if (req.method === "OPTIONS") { res.writeHead(204, head); return res.end(); }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    // 25 Dec (Vercel Hobby free CPU): the Chrome extension asks where its posting checks go and with which token. The
    // x-vf-extension header needs a CORS preflight this server never allows, so a web page cannot read the token.
    if (url.pathname === "/post-host") {
      if (req.headers["x-vf-extension"] !== "1" || !localSettings) { res.writeHead(403, head); return res.end(); }
      const api = apiBase(localSettings.portal);
      res.writeHead(200, { ...head, "content-type": "application/json" });
      return res.end(JSON.stringify(api === localSettings.portal ? { api: "" } : { api, token: localSettings.token }));
    }
    // 30 Dec: which finished clips are on this computer (8 letters each, newest first): the extension tells ViralFlow, so a
    // clip's check only goes to a Chrome beside the file, never to the owner's other computer.
    if (url.pathname === "/clip-ids" && req.method === "GET") {
      if (req.headers["x-vf-extension"] !== "1") { res.writeHead(403, head); return res.end(); }
      await findLocalClip("00000000").catch(() => null);
      res.writeHead(200, { ...head, "content-type": "application/json" });
      return res.end(JSON.stringify({ ids: newestClipIds(localIndex) }));
    }
    if (url.pathname === "/ping") { res.writeHead(200, { ...head, "content-type": "application/json" }); return res.end(JSON.stringify({ ok: true })); }
    // 23 Dec (Supabase free egress): the Chrome extension hands each Meta AI take it uploaded to this computer's shot cache
    // as well, so cutting the product clip here no longer downloads every take again from the cloud (~5 MB each).
    // Only the extension can send it: the x-vf-extension header needs a CORS preflight this server never allows.
    const shotPut = url.pathname.match(/^\/shot\/([0-9a-f-]{36})$/i);
    if (shotPut && req.method === "PUT") {
      if (req.headers["x-vf-extension"] !== "1") { res.writeHead(403, head); return res.end(); }
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 60_000_000) { res.writeHead(413, head); return res.end(); } chunks.push(chunk); }
      const bytes = Buffer.concat(chunks);
      if (bytes.length < 10_000 || bytes.toString("ascii", 4, 8) !== "ftyp") { res.writeHead(400, head); return res.end(); }
      try {
        await mkdir(dirs.shots, { recursive: true });
        const path = join(dirs.shots, `${shotPut[1].toLowerCase()}.mp4`);
        await writeFile(`${path}.part`, bytes); await rm(path, { force: true }); await rename(`${path}.part`, path);
        res.writeHead(204, head); return res.end();
      } catch { res.writeHead(500, head); return res.end(); }
    }
    // 30 Dec (Lucky: Supabase must not be at risk): Meta AI's clip check takes the clip's sheet of frames from here, never
    // from the cloud: the one saved beside the clip when it was cut, or made now from the clip on this drive (once).
    const sheetGet = url.pathname.match(/^\/sheet\/([0-9a-f-]{36})$/i);
    if (sheetGet && req.method === "GET") {
      if (req.headers["x-vf-extension"] !== "1") { res.writeHead(403, head); return res.end(); }
      const sheet = await localSheet(sheetGet[1]).catch(() => null);
      if (!sheet) { res.writeHead(404, head); return res.end(); }
      res.writeHead(200, { ...head, "content-type": "image/jpeg", "content-length": String(sheet.length) });
      return res.end(sheet);
    }
    const m = url.pathname.match(/^\/clip\/([0-9a-f-]{36})$/i);
    const path = m && (req.method === "GET" || req.method === "HEAD") ? await findLocalClip(m[1]) : null;
    const info = path ? await stat(path).catch(() => null) : null;
    if (!info) { res.writeHead(404, head); return res.end(); }
    const size = info.size, range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    const base = { ...head, "content-type": "video/mp4", "accept-ranges": "bytes",
      ...(url.searchParams.has("download") ? { "content-disposition": `attachment; filename="clip-${m[1].slice(0, 8)}.mp4"` } : {}) };
    let start = 0, end = size - 1, status = 200;
    if (range) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2] || 0));
      end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) { res.writeHead(416, { ...base, "content-range": `bytes */${size}` }); return res.end(); }
      status = 206;
    }
    res.writeHead(status, { ...base, "content-length": String(end - start + 1), ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) });
    if (req.method === "HEAD") return res.end();
    createReadStream(path, { start, end }).on("error", () => res.destroy()).pipe(res);
  });
  await new Promise(done => { server.once("error", error => { stamp(`เปิดคลังคลิปในคอม (พอร์ต ${LOCAL_CLIP_PORT}) ไม่ได้: ${message(error)}`); done(); });
    server.listen(LOCAL_CLIP_PORT, "127.0.0.1", () => { stamp(`คลังคลิปในคอมเปิดที่ http://127.0.0.1:${LOCAL_CLIP_PORT}`); done(); }); });
  server.unref();
}

/**
 * 20 Dec (Lucky: "ย้ายการตัดต่อคลิปไปทำบนคอม"): Vercel's free CPU was at 3 h of 4 h, most of it cutting product clips.
 * This computer cuts them now: the takes Flow made here are still in the shot cache (others are downloaded once), ffmpeg
 * joins them like the site did, the cut goes straight into the clip library on D: and to the cloud (upload is free), and
 * the site only records it. If anything fails the site is told and cuts the clip itself, so no clip is ever stuck.
 */
let clipsWanted = [];
/**
 * 31 Dec ("คอมทำคลิป มือถือโพสต์"): the finished clips a phone's plan waits for go from this drive to the PC that serves
 * ViralFlow, which hands them to the phone. Only files in this computer's library; never through Supabase.
 */
async function sendPass(settings) {
  const wanted = clipsWanted; clipsWanted = [];
  for (const id of wanted) {
    try {
      const path = await findLocalClip(id);
      if (!path) continue; // on another computer
      const bytes = await readFile(path);
      let sent = null;
      for (const base of hostsUp()) {
        sent = await fetch(`${base}/api/flow-worker/plan-clip?clipId=${id}`, { method: "POST", headers: { authorization: `Bearer ${settings.token}`, "content-type": "video/mp4", "x-flow-worker": "self-update-1" },
          body: bytes, signal: AbortSignal.timeout(180_000) }).catch(() => null);
        if (sent?.ok) break;
      }
      stamp(sent?.ok ? `  ส่งคลิปให้มือถือแล้ว: ${path}` : `  ส่งคลิป ${id.slice(0, 8)} ให้มือถือไม่สำเร็จ: ${sent?.status ?? "ไม่มีสัญญาณ"} (ลองใหม่รอบหน้า)`);
    } catch (error) { stamp(`  ส่งคลิป ${id.slice(0, 8)} ให้มือถือไม่สำเร็จ: ${message(error)}`); }
  }
}
let cutWaiting = false, lookupWaiting = false, postingBusy = false;
let cutBrokenUntil = 0;
async function cutPass(settings) {
  if (!cutWaiting) return 0;
  const api = portalApi(settings);
  let done = 0;
  for (let i = 0; i < 3; i++) {
    const task = await api.cutClaim();
    if (!task) break;
    const scratch = join(dirs.scratch, `cut-${task.jobId}`);
    try {
      let binary;
      // ffmpeg could not be set up on this computer: say so for an hour, the site cuts meanwhile (as before).
      try { binary = await ffmpegBinary(here); } catch (error) { cutBrokenUntil = Date.now() + 3_600_000; throw error; }
      await mkdir(scratch, { recursive: true });
      const shots = [];
      for (const [n, shot] of task.shots.entries()) {
        let path = join(dirs.shots, `${shot.clipId}.mp4`);
        if (!(await access(path).then(() => true, () => false))) {
          if (!shot.url) throw new Error("SHOT_LINK_MISSING");
          const response = await fetch(shot.url);
          if (!response.ok) throw new Error(`SHOT_HTTP_${response.status}`);
          path = join(scratch, `shot-${n}.mp4`);
          await writeFile(path, new Uint8Array(await response.arrayBuffer()));
        }
        const media = await inspectVideo(path);
        shots.push({ ...shot, path, durationSeconds: shot.durationSeconds || media.durationSeconds, hasAudio: media.hasAudio });
      }
      const folder = join(libraryDir(), task.folder), out = join(folder, String(task.fileName).replace(/[\\/:*?"<>|]+/g, " ").slice(0, 120));
      await mkdir(folder, { recursive: true });
      stamp(`  ตัดต่อคลิปในคอม ${task.shots.length} ช็อต → ${out}`);
      const total = await cutProductClip(binary, shots, task.transitionSeconds, out);
      const bytes = await readFile(out), media = await inspectVideo(out);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const put = await fetch(task.uploadUrl, { method: "PUT", headers: { "content-type": "video/mp4", "x-upsert": "true" }, body: bytes });
      if (!put.ok) throw new Error(`STORAGE_UPLOAD_${put.status}`);
      // A clip is never held back by its sheet.
      try {
        const sheet = await clipSheet(binary, out, media.durationSeconds || total, join(scratch, "sheet.jpg"));
        // 30 Dec: kept beside the clip too, for Meta AI's check on this computer (no cloud read).
        await writeFile(sheetBeside(out), await readFile(sheet)).catch(() => {});
        if (task.sheetUrl) await fetch(task.sheetUrl, { method: "PUT", headers: { "content-type": "image/jpeg", "x-upsert": "true" }, body: await readFile(sheet) });
      } catch (error) { stamp(`  ทำภาพย่อไม่สำเร็จ: ${message(error)}`); }
      if (task.caption) await writeFile(out.replace(/\.mp4$/i, ".txt"), String(task.caption), "utf8").catch(() => {});
      await api.cutDone({ jobId: task.jobId, clipId: task.clipId, ok: true, sha256, bytes: bytes.length, durationSeconds: Math.round((media.durationSeconds || total) * 1000) / 1000,
        width: media.width, height: media.height, localPath: out });
      for (const shot of task.shots) await rm(join(dirs.shots, `${shot.clipId}.mp4`), { force: true }).catch(() => {});
      localIndexAt = 0; done++;
      stamp(`  ตัดต่อเสร็จ (${total.toFixed(1)} วิ) รอตรวจในเว็บ`);
    } catch (error) {
      stamp(`  ตัดต่อในคอมไม่สำเร็จ ให้เว็บตัดแทน: ${message(error)}`);
      await api.cutDone({ jobId: task.jobId, clipId: task.clipId, ok: false, error: message(error).slice(0, 280) }).catch(() => {});
    } finally { await rm(scratch, { recursive: true, force: true }).catch(() => {}); }
  }
  return done;
}
/** Takes nobody cut (a clip deleted, or cut by the site) leave the cache after 3 days. */
async function cleanShotCache() {
  for (const name of await readdir(dirs.shots).catch(() => [])) {
    const path = join(dirs.shots, name), info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 3 * 86_400_000) await rm(path, { force: true }).catch(() => {});
  }
}

async function lookupLoop(settings) {
  while (lookupsRunning) {
    let busy = 0;
    try { busy = await lookupPass(settings); } catch (error) { stamp(`ดึงข้อมูลสินค้าไม่สำเร็จ: ${message(error)}`); }
    if (busy) { await new Promise(done => setTimeout(done, 2_000)); continue; }
    // 24 Dec (Vercel Hobby free CPU): idle, it asked product-lookups every 2 min on every computer (half of all its calls).
    // Now it waits until the queue check (every 3-5 min) says a link waits, and looks anyway every 30 min.
    lookupWaiting = false;
    const until = Date.now() + 30 * 60_000;
    while (lookupsRunning && !lookupWaiting && Date.now() < until) await new Promise(done => setTimeout(done, 5_000));
  }
}

let lastSummary = "";

/**
 * 14 Dec (Lucky): phone mode. Android phones on USB are driven by workers/phone-usb (Python + ADB) on computers that
 * have it (D:\ViralFlowAI\workers\phone-usb, or PHONE_AGENT_DIR). The phone agent gets the web's phone state from
 * this worker's own check and runs one job batch at a time; computers without it do nothing here.
 */
const DEV_PHONE_DIR = "D:\\ViralFlowAI\\workers\\phone-usb";
let phoneDirCache = "";
const phoneDir = () => phoneDirCache || resolve(process.env.PHONE_AGENT_DIR || (process.platform === "win32" ? DEV_PHONE_DIR : join(here, "..", "phone-usb")));
/**
 * 15 Dec (Lucky: "one installer, ready to use"): a computer the installer set up gets phone mode by itself. Once per start,
 * in the background: phone_agent.py (shipped with the worker files), Google's ADB (platform-tools) and a private Python
 * with uiautomator2 (through uv), all in D:\ViralFlowPhone when there is a D: drive (C: is often full), else next to the
 * worker. Everything is free and comes from Google, GitHub and PyPI (no ViralFlow server traffic). ~120 MB once.
 */
let phoneSetupStarted = false;
/**
 * 15 Dec (Lucky: "customers can't open cmd"): what this computer's phone mode is doing, for the web page to explain in
 * plain Thai (installing, waiting for the "allow" tap on the phone, no phone found...). Sent only when it changes.
 */
const phoneStatus = { setup: "none", note: "", phones: [] };
const PHONE_FAILED = "โปรแกรมมือถือในคอมทำงานไม่สำเร็จ";
let phoneStatusSent = "", phoneSettings = null;
function setPhoneStatus(change) {
  Object.assign(phoneStatus, change);
  const body = JSON.stringify(phoneStatus);
  if (!phoneSettings || body === phoneStatusSent) return;
  portalApi(phoneSettings).phoneStatus(phoneStatus).then(() => { phoneStatusSent = body; }).catch(() => {});
}
async function ensurePhoneRuntime() {
  if (phoneSetupStarted || process.platform !== "win32" || process.env.FLOW_INSTALLED !== "1" || process.env.PHONE_AGENT_DIR) return;
  phoneSetupStarted = true;
  const exists = path => access(path).then(() => true, () => false);
  // The owner's own PC keeps its repo copy (the one calibrated by hand).
  if (await exists(join(DEV_PHONE_DIR, ".venv", "Scripts", "python.exe"))) { setPhoneStatus({ setup: "ready", note: "" }); return; }
  const dir = (await exists("D:\\")) ? "D:\\ViralFlowPhone" : join(here, "phone");
  await mkdir(join(dir, "out"), { recursive: true });
  const { spawnSync } = await import("node:child_process");
  const run = (file, args, env = {}) => {
    const r = spawnSync(file, args, { cwd: dir, windowsHide: true, encoding: "utf8", timeout: 20 * 60_000, env: { ...process.env, ...env } });
    if (r.status !== 0) throw new Error(`${file.split("\\").pop()} ${args[0]}: ${(r.stderr || r.stdout || r.error?.message || "").trim().slice(-300)}`);
  };
  const fetchZip = async (url, into) => {
    const zip = join(dir, "download.zip"), response = await fetch(url, { redirect: "follow" });
    if (!response.ok) throw new Error(`download ${response.status} ${url}`);
    await writeFile(zip, Buffer.from(await response.arrayBuffer()));
    await mkdir(into, { recursive: true });
    run(join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xf", zip, "-C", into]);
    await rm(zip, { force: true });
  };
  // The agent itself: the copy shipped with this worker, refreshed whenever it changes.
  const agent = await readFile(join(here, "phone_agent.py"), "utf8").catch(() => "");
  if (!agent) return;
  if ((await readFile(join(dir, "phone_agent.py"), "utf8").catch(() => "")) !== agent) await writeFile(join(dir, "phone_agent.py"), agent, "utf8");
  // Phone mode is chosen on the web (Affiliate: ทำงานด้วย มือถือ); the agent's own switch stays on here.
  if (!(await exists(join(dir, "work-mode.json")))) await writeFile(join(dir, "work-mode.json"), JSON.stringify({ mode: "phone" }));
  const python = join(dir, ".venv", "Scripts", "python.exe");
  if ((await exists(join(dir, "platform-tools", "adb.exe"))) && (await exists(python))) { phoneDirCache = dir; setPhoneStatus({ setup: "ready", note: "" }); return; }
  setPhoneStatus({ setup: "installing", note: "" });
  stamp(`โหมดมือถือ: กำลังติดตั้งครั้งแรก (ADB + Python) ที่ ${dir} ประมาณ 3-10 นาที`);
  if (!(await exists(join(dir, "platform-tools", "adb.exe")))) await fetchZip("https://dl.google.com/android/repository/platform-tools-latest-windows.zip", dir);
  const uv = join(dir, "uv", "uv.exe");
  if (!(await exists(uv))) await fetchZip("https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip", join(dir, "uv"));
  const uvEnv = { UV_PYTHON_INSTALL_DIR: join(dir, "python"), UV_CACHE_DIR: join(dir, "cache"), UV_NO_CONFIG: "1" };
  if (!(await exists(python))) run(uv, ["venv", "--python", "3.12", "--seed", join(dir, ".venv")], uvEnv);
  run(uv, ["pip", "install", "--python", python, "uiautomator2==3.11.1"], uvEnv);
  await rm(join(dir, "cache"), { recursive: true, force: true }).catch(() => {});
  phoneDirCache = dir;
  setPhoneStatus({ setup: "ready", note: "" });
  stamp("โหมดมือถือ: ติดตั้งเสร็จแล้ว เสียบมือถือ Android (เปิด USB debugging) แล้วเว็บจะเห็นภายใน 10 นาที");
}
/**
 * 30 Dec (the owner's PC still ran the phone program of 26 Dec while this worker told the web the newest revision, which is
 * what lets a live job through): the program that runs is always the one shipped with this worker. Another copy there is
 * kept once beside it. False: it could not be put in place, so nothing may run.
 */
export async function placePhoneAgent(dir, shippedPath = join(here, "phone_agent.py")) {
  const shipped = await readFile(shippedPath, "utf8").catch(() => "");
  if (!shipped) return false;
  const target = join(dir, "phone_agent.py"), there = await readFile(target, "utf8").catch(() => null);
  if (there === shipped) return true;
  try {
    if (there !== null) await writeFile(join(dir, "phone_agent.previous.py"), there, "utf8");
    await writeFile(`${target}.new`, shipped, "utf8");
    await rename(`${target}.new`, target);
    return true;
  } catch { return false; }
}
/**
 * The revision told to the web: the one written in the phone program that would really run here, and 0 (no phone job at
 * all) when there is none, it says nothing, or it is not the one this worker came with.
 */
export async function runningPhoneRev(dir = phoneDir()) {
  const text = await readFile(join(dir, "phone_agent.py"), "utf8").catch(() => "");
  const rev = Number(/^AGENT_REV = (\d+)\s*$/m.exec(text)?.[1] ?? 0);
  return rev === PHONE_AGENT_REV ? rev : 0;
}
/** The last line a failed run left, for the web page: no links and nothing that looks like a key. */
export const lastError = text => (String(text).split(/\r?\n/).map(line => line.trim()).filter(Boolean).pop() ?? "")
  .replace(/https?:\/\/\S+/g, "").replace(/[A-Za-z0-9_-]{24,}/g, "…").slice(0, 150);
let phoneChild = null, updateWaiting = false, phoneFailures = 0;
let phoneStarting = false;
async function phoneAgent(settings, command, state) {
  if (phoneChild || phoneStarting) return false;
  phoneStarting = true;
  try { return await startPhoneAgent(settings, command, state); } finally { phoneStarting = false; }
}
async function startPhoneAgent(settings, command, state) {
  const dir = phoneDir(), python = join(dir, ".venv", process.platform === "win32" ? "Scripts\\python.exe" : "bin/python");
  if (process.env.FLOW_INSTALLED === "1" && !process.env.PHONE_AGENT_DIR && await access(python).then(() => true, () => false) && !(await placePhoneAgent(dir))) {
    setPhoneStatus({ note: "โปรแกรมมือถือในคอมอัปเดตไม่ได้ เปิดคอมใหม่แล้วรอ 10 นาที" }); return false;
  }
  if (!(await access(join(dir, "phone_agent.py")).then(() => true, () => false)) || !(await access(python).then(() => true, () => false))) return false;
  await mkdir(join(dir, "out"), { recursive: true });
  if (state) await writeFile(join(dir, "out", "web-state.json"), JSON.stringify(state));
  const { spawn } = await import("node:child_process");
  const log = await open(join(dir, "out", "web-run.log"), "a");
  await log.write(`[${new Date().toISOString()}] ${command}\n`).catch(() => {});
  const logFrom = (await log.stat().catch(() => null))?.size ?? 0;
  phoneChildAt = Date.now(); phoneChildCmd = command;
  phoneChild = spawn(python, [join(dir, "phone_agent.py"), command], { cwd: dir, windowsHide: true, stdio: ["ignore", log.fd, log.fd],
    env: { ...process.env, VF_PORTAL: apiBase(settings.portal), VF_PORTAL_FALLBACK: otherBases(settings.portal).join(","), VF_WORKER_TOKEN: settings.token, PYTHONIOENCODING: "utf-8" } });
  const child = phoneChild, ran = command === "web-run" && !!state?.jobs?.length;
  const done = () => {
    if (phoneChild === child) phoneChild = null; void log.close().catch(() => {});
    // 28 Dec (coordinator: the order was renewed only every ~25 minutes): the web hands out one post at a time, so a run
    // that took a job asks for the next one 20 s after it ends instead of waiting for the next 3-5 minute check. A run
    // over in under a minute (no phone, nothing to do) waits for the regular check, so a failing job never loops.
    if (ran && Date.now() - phoneChildAt >= 60_000 && !updateWaiting)
      setTimeout(() => { if (!phoneChild) portalApi(settings).accounts().catch(() => {}); }, 20_000).unref();
  };
  // 30 Dec: a run that fails twice in a row says so on the web (its calls failed for two days and only the log knew).
  const heard = async code => {
    if (code === null) return; // stopped by this worker
    if (code === 0) { phoneFailures = 0; if (phoneStatus.note.startsWith(PHONE_FAILED)) setPhoneStatus({ note: "" }); return; }
    if (++phoneFailures < 2) return;
    const text = (await readFile(join(dir, "out", "web-run.log")).catch(() => Buffer.alloc(0))).subarray(logFrom).toString("utf8");
    setPhoneStatus({ note: `${PHONE_FAILED}: ${lastError(text) || `code ${code}`}` });
  };
  child.on("exit", code => { done(); void heard(code).catch(() => {}); }); child.on("error", done);
  return true;
}
/**
 * 15 Dec (Lucky: "plugging a phone in should not take 10 minutes"): every 20 s this computer asks its own ADB which
 * phones are plugged in (local only, no web call) and tells the web at once when that list changed.
 */
let phonesSeen = null, phoneLogged = null, phoneChildAt = 0, phoneChildCmd = "";
/**
 * 18 Dec (Lucky: "why does the phone keep dropping while the cable is in?"): the phone came back as "offline" or not at
 * all until someone replugged it. ADB can usually be brought back from here: "adb reconnect offline", and when that is
 * not enough, restart this computer's ADB server (only while no phone job is running, at most every 3 minutes).
 * Every change is also written to the web (phone_dumps "usb-log") so a drop can be traced to its time and kind.
 */
let phoneLastGood = 0, phoneLastKick = 0, phoneDownSince = 0;
/**
 * 26 Dec (Lucky: "it must reconnect by itself every time"): two faults kept a dropped phone away. After a restart of this
 * program nothing was tried until the phone had been seen once (11:16-12:14), so a computer that has run phone jobs now
 * counts as having a phone from the start. And a phone just coming back ("offline") was kicked again within 20 s and lost
 * (12:33, 12:39), so it now gets a minute to settle. Restarts also take turns between ADB's two ways of using USB.
 */
let phoneWatchStarted = false, phoneOfflineSince = 0, phoneKicks = 0, phoneBatteryAt = 0, phoneBatteryNote = "", phoneStayOn = false;
const phoneUsbLog = [];
async function phoneWatch(settings) {
  const dir = phoneDir(), adbs = [join(dir, "platform-tools", "adb.exe"), join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk", "platform-tools", "adb.exe")];
  let adb = "";
  for (const candidate of adbs) if (await access(candidate).then(() => true, () => false)) { adb = candidate; break; }
  if (!adb) return;
  const { execFile } = await import("node:child_process");
  const run = args => new Promise(done => execFile(adb, args, { windowsHide: true, timeout: 15_000 }, (error, stdout) => done(error ? null : String(stdout))));
  const out = await run(["devices"]);
  if (out == null) return;
  const lines = out.split(/\r?\n/).slice(1).map(line => line.trim()).filter(line => line && !line.startsWith("*"));
  const states = lines.map(line => line.split(/\s+/)[1] ?? "");
  const nowMs = Date.now();
  if (!phoneWatchStarted) {
    phoneWatchStarted = true;
    if (await access(join(dir, "out", "web-state.json")).then(() => true, () => false)) phoneLastGood = nowMs;
  }
  if (lines.length) phoneSeenThisRun = true;
  if (states.includes("device")) {
    if (phoneKicks) phoneUsbNote(settings, `back after ${phoneKicks} tries (${process.env.ADB_LIBUSB === "1" ? "libusb" : "normal"})`);
    phoneLastGood = nowMs; phoneDownSince = 0; phoneKicks = 0;
    // 26 Dec (Lucky: "the cable did not move, how can it drop?"): 20:39 ADB lost the phone while Windows still had it, and at
    // 21:34 Windows lost it too, after a whole day of posting. The phone now stays awake while on USB (a sleeping OPPO can
    // cut USB), and its battery is read every 10 minutes (local only) and noted when it changes by 10% or stops charging,
    // so a phone that ran flat or stopped charging on the notebook's port shows in the log.
    if (nowMs - phoneBatteryAt > 600_000) {
      phoneBatteryAt = nowMs;
      if (!phoneStayOn) { phoneStayOn = true; await run(["shell", "svc", "power", "stayon", "usb"]); }
      const battery = await run(["shell", "dumpsys", "battery"]);
      const level = Number((/\blevel:\s*(\d+)/.exec(battery ?? "") || [])[1]), charging = /(AC|USB) powered:\s*true/.test(battery ?? "");
      const note = Number.isFinite(level) && battery ? `battery ${Math.floor(level / 10) * 10}%+ ${charging ? "charging" : "NOT charging"}` : "";
      if (note && note !== phoneBatteryNote) { phoneBatteryNote = note; phoneUsbNote(settings, `${note} (${level}%)`); }
    }
  } else {
    phoneStayOn = false;
    if (phoneLastGood && !phoneDownSince) phoneDownSince = nowMs;
  }
  // A phone that was working is offline or gone: try to bring it back without anyone touching the cable.
  if (phoneDownSince && nowMs - phoneLastGood < 12 * 3600_000) {
    if (!states.includes("offline")) phoneOfflineSince = 0;
    else if (!phoneOfflineSince) phoneOfflineSince = nowMs;
    else if (nowMs - phoneOfflineSince > 60_000) { phoneOfflineSince = nowMs; await run(["reconnect", "offline"]); }
    if (!phoneChild && nowMs - phoneDownSince > 30_000 && nowMs - phoneLastKick > (phoneKicks < 8 ? 180_000 : 600_000)) {
      phoneLastKick = nowMs; phoneKicks += 1;
      const diag = await usbDiag();
      // Windows itself sees no phone at all: that is the cable, the port or the phone, and restarting ADB cannot help.
      if (!lines.length && diag.startsWith("usb= ")) {
        if (phoneKicks === 1) phoneUsbNote(settings, "Windows sees no phone (cable, port or phone)");
      } else {
        // process.env, so that a phone job starting ADB by itself uses the same way.
        if (phoneKicks % 2 === 0) process.env.ADB_LIBUSB = "1"; else delete process.env.ADB_LIBUSB;
        await run(["kill-server"]); await new Promise(done => setTimeout(done, 3000)); await run(["start-server"]);
        phoneOfflineSince = 0;
        phoneUsbNote(settings, `restart adb ${phoneKicks} ${process.env.ADB_LIBUSB === "1" ? "libusb" : "normal"} (${lines.join(", ") || "no phone"}) · ${diag}`);
      }
    }
  } else phoneOfflineSince = 0;
  const now = lines.sort().join("|");
  // 20 Dec: a phone job stuck for good (a dropped phone can hang one) kept every later web-sync from starting, so the
  // web never heard the phone was back. A web-sync over 2 minutes, or anything over 90 minutes, is stopped.
  if (phoneChild && nowMs - phoneChildAt > (phoneChildCmd === "web-sync" ? 300_000 : 90 * 60_000)) {
    phoneUsbNote(settings, `stopped a stuck ${phoneChildCmd}`);
    try { phoneChild.kill(); } catch { /* gone already */ }
    phoneChild = null;
  }
  if (now === phonesSeen) return;
  // Written to the web only when the list really changed (it was every 20 s while the web-sync could not start).
  if (now !== phoneLogged) { phoneLogged = now; phoneUsbNote(settings, now || "no phone"); }
  phoneSettings = settings;
  setPhoneStatus({ phones: lines.slice(0, 10).map(line => { const [serial, state] = line.split(/\s+/); return { serial: serial.slice(0, 64), state: (state ?? "").slice(0, 20) }; }) });
  if (await phoneAgent(settings, "web-sync")) { if (phonesSeen !== null || now) stamp(`โหมดมือถือ: มือถือที่เสียบเปลี่ยน (${now || "ไม่มี"}) แจ้งเว็บแล้ว`); phonesSeen = now; }
}
/** 18 Dec: Windows switches idle USB ports off to save power ("USB selective suspend"), which drops a plugged-in phone,
 * worst on a notebook running on battery. Turn that off in the active power plan (no admin needed), once per start. */
async function usbPowerSaveOff() {
  if (process.platform !== "win32") return;
  const { execFile } = await import("node:child_process");
  const pc = args => new Promise(done => execFile("powercfg", args, { windowsHide: true, timeout: 15_000 }, () => done()));
  const usb = ["SCHEME_CURRENT", "2a737441-1930-4402-8d77-b2bebba308a3", "48e6b7a6-50f5-4782-a5d4-53bb8f07e226", "0"];
  await pc(["/setacvalueindex", ...usb]); await pc(["/setdcvalueindex", ...usb]); await pc(["/setactive", "SCHEME_CURRENT"]);
}
/** 20 Dec: what Windows itself sees, to tell a cable/port problem from a software one: the phone's USB entries and
 * every adb.exe running (two different adb programs kill each other's server). */
async function usbDiag() {
  if (process.platform !== "win32") return "";
  const { execFile } = await import("node:child_process");
  const ps = "$d=Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | ? { $_.FriendlyName -match 'ADB|Android|OPPO|CPH|MTP' } | % { $_.Status+':'+$_.FriendlyName+' '+$_.Problem+' '+$_.InstanceId };" +
    "$a=Get-CimInstance Win32_Process -Filter \"name='adb.exe'\" | % { $_.ExecutablePath } | Select-Object -Unique;" +
    "'usb=' + (($d) -join ';') + ' adb=' + (($a) -join ';')";
  return new Promise(done => execFile("powershell", ["-NoProfile", "-Command", ps], { windowsHide: true, timeout: 20_000 },
    (error, stdout) => done(error ? "diag failed" : String(stdout).trim().slice(0, 300))));
}
/**
 * 28 Dec 17:02 (coordinator: Lucky's PC, which has no phone, wrote "no phone" and "Windows sees no phone" at 16:23, read
 * as a drop on the notebook): a computer that has seen no phone since this program started writes nothing, and each
 * line names its computer.
 */
let phoneSeenThisRun = false;
const computerName = (() => { try { return hostname().slice(0, 30); } catch { return "pc"; } })();
function phoneUsbNote(settings, text) {
  if (!phoneSeenThisRun) return;
  const stampText = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" }).slice(5, 19);
  phoneUsbLog.push(`${stampText} [${computerName}] ${text}`.slice(0, 420));
  if (phoneUsbLog.length > 40) phoneUsbLog.shift();
  portalApi(settings).phoneDump({ name: "usb-log", words: phoneUsbLog.join("\n"), xml: "" }).catch(() => {});
}
let phoneAccountsSeen = "";
function handPhoneState(settings, state) {
  // Python starts only for queued jobs or when the web's account lists changed, not every minute.
  const accounts = JSON.stringify((state?.devices ?? []).map(device => [device.serial, device.accounts]));
  if (!state?.jobs?.length && accounts === phoneAccountsSeen) return;
  // 23 Dec: an update waits for the running phone post; meanwhile no new post starts, so the update is not put off for hours.
  if (updateWaiting) return;
  phoneAgent(settings, "web-run", state).then(started => { if (started) phoneAccountsSeen = accounts; }).catch(error => stamp(`โหมดมือถือ: ${message(error)}`));
}
/** Sends each live step to the web page and writes a log line whenever a clip's step changes. */
function logged(progress) {
  const last = new Map();
  return (clipId, stage, detail) => {
    if (last.get(clipId) !== stage) { last.set(clipId, stage); stamp(`  ${String(clipId ?? "").slice(0, 8)} ${stage}${detail ? ` ${detail}` : ""}`); }
    return progress(clipId, stage, detail);
  };
}
async function pass(settings, dryRun) {
  const api = portalApi(settings), farmSelectors = await selectors();
  const driverConfig = { ...settings, selectors: farmSelectors, dryRun, journal, profilesDir: dirs.profiles, readyDir: dirs.ready,
    scratchDir: dirs.scratch, downloadsDir: dirs.downloads, debugDir: dirs.debug, progress: logged(api.progress) };
  // Newly linked Google accounts are signed in first, one at a time; clips only start once that is done.
  const hasProfile = account => access(join(dirs.profiles, account.id, "Default")).then(() => true, () => false);
  await runLoginPass({ api, signIn: account => signInFlowAccount(account, driverConfig), hasProfile, log: stamp });
  const summary = await runFarmPass({ api, openAccount: account => openFlowAccount(account, driverConfig), log: stamp },
    { clipGapMs: Number(process.env.FLOW_CLIP_GAP_SECONDS || 60) * 1000 });
  // An idle pass (nothing queued, or every account used up) logs only when its outcome changes.
  const line = JSON.stringify(summary);
  if (summary.made || summary.failed || line !== lastSummary) stamp(line);
  lastSummary = line;
  return summary;
}

async function main() {
  // The repo copy keeps everything on drive D; the downloaded installer (FLOW_INSTALLED=1) uses its own folder.
  if (process.platform === "win32" && process.env.FLOW_INSTALLED !== "1" && !/^D:\\/i.test(root)) throw new Error("USE_SCRIPTS_FLOW_FARM_D_PS1");
  for (const dir of Object.values(dirs)) await mkdir(dir, { recursive: true, mode: 0o700 });
  if (command === "--login") {
    if (!/^[0-9a-f-]{36}$/i.test(argument ?? "")) throw new Error("USAGE: --login <flowAccountId from the library page>");
    const settings = { flowUrl: process.env.FLOW_URL || "https://flow.google.com/", channel: process.env.FLOW_CHROME_CHANNEL || (process.platform === "win32" ? "chrome" : "") };
    console.log("ล็อกอิน Google ของบัญชี Flow นี้ในหน้าต่าง Chrome ที่เปิดขึ้น ตั้งค่าโมเดล Veo 3.1 - Lite, 9:16, x1 แล้วปิดหน้าต่าง");
    await openPlainChrome(join(dirs.profiles, argument), settings);
    return;
  }
  const settings = config();
  if (command === "--probe") {
    const accounts = await portalApi(settings).accounts();
    const targets = argument ? accounts.filter(a => a.id === argument) : accounts;
    if (!targets.length) throw new Error("FLOW_ACCOUNT_NOT_FOUND");
    for (const account of targets) {
      const session = await openFlowAccount(account, { ...settings, selectors: await selectors(), profilesDir: dirs.profiles, readyDir: dirs.ready, scratchDir: dirs.scratch, downloadsDir: dirs.downloads });
      try { console.log(JSON.stringify(await session.probe())); } finally { await session.close(); }
    }
    return;
  }
  await probeBinary();
  if (command === "--recover") {
    // A clip Flow made but the worker never saw: put the MP4 (downloaded from the Flow project) into the library.
    const [clipId, file] = process.argv.slice(3);
    if (!/^[0-9a-f-]{36}$/i.test(clipId ?? "") || !file) throw new Error("USAGE: --recover <clipId> <path-to-mp4>");
    const path = join(dirs.ready, `${clipId}.mp4`), bytes = await readFile(resolve(file));
    await writeFile(path, bytes);
    const media = await inspectVideo(path), sha256 = createHash("sha256").update(bytes).digest("hex");
    const api = portalApi(settings);
    // A clip the worker already gave up on (timed out) is reopened first; one still generating needs nothing.
    await api.reopen(clipId).catch(error => { if (!/CLIP_NOT_RECOVERABLE/.test(error.message)) throw error; });
    await api.upload({ id: clipId }, { path, sha256, media });
    console.log(`เข้าคลังแล้ว: ${clipId}`);
    return;
  }
  const lock = join(root, "farm.lock");
  let handle;
  try { handle = await open(lock, "wx"); }
  catch {
    // A lock left by a worker that was killed (restart at logon, crash) must not block the next start.
    const pid = Number(await readFile(lock, "utf8").catch(() => ""));
    let alive = false;
    try { if (pid > 0) { process.kill(pid, 0); alive = true; } } catch { alive = false; }
    if (alive) throw new Error("FARM_ALREADY_RUNNING");
    await rm(lock, { force: true });
    handle = await open(lock, "wx");
  }
  await handle.writeFile(String(process.pid));
  const release = async () => { await handle.close().catch(() => {}); await rm(lock, { force: true }); };
  process.once("SIGINT", async () => { await release(); process.exit(130); });
  try {
    if (command === "--dry-run") return void await pass(settings, true);
    if (command === "--once") { await lookupPass(settings); return void await pass(settings, false); }
    if (command === "--lookup") return void await lookupPass(settings);
    if (command === "--library") return void stamp(`เก็บคลิปลงคอมแล้ว ${await libraryPass(settings)} คลิป (${libraryDir()})`);
    if (command !== "--watch") throw new Error("USAGE: --login <id> | --probe [id] | --dry-run | --once | --watch");
    // Which files this process really loaded: on 2 Nov a worker kept behaving like the 31 Oct copy after the 1 Nov update.
    const version = await ownVersion();
    stamp(`เวอร์ชัน ${version} โฟลเดอร์ ${here}`);
    stamp(`เริ่ม pid ${process.pid} เฝ้าคิวทุก ${settings.watchSeconds} วินาที (Ctrl+C เพื่อหยุด) หน้าต่าง Flow: ${settings.windowMode}`);
    // The Chrome extension for Shopee pages (dynamic: a worker updated from an older copy may not have the file yet).
    try {
      const { writeExtension, refreshChromeExtensions } = await import("./extension.mjs");
      const own = await writeExtension(here, settings.portal);
      stamp(`ส่วนขยาย Chrome: ${own}`);
      // 22 Dec: also the ViralFlow folders Chrome really loads (unzipped by hand), which never got an update before.
      if (refreshChromeExtensions) for (const dir of await refreshChromeExtensions(settings.portal, { own })) stamp(`อัปเดตส่วนขยายที่ Chrome ใช้อยู่: ${dir}`);
    } catch (error) { stamp(`เขียนส่วนขยาย Chrome ไม่สำเร็จ: ${message(error)}`); }
    let checkedAt = 0;
    await startLocalClipServer(settings).catch(error => stamp(`คลังคลิปในคอม: ${message(error)}`));
    // Product pages are read on their own loop, so a long Flow pass never keeps a pasted link waiting.
    void lookupLoop(settings);
    // unref: the watch must never keep an old copy alive after a self-update (15 Dec: it did, and nothing restarted it).
    setInterval(() => { phoneWatch(settings).catch(() => {}); }, 20_000).unref();
    usbPowerSaveOff().catch(() => {});
    for (;;) {
      // 24 Dec (Vercel Hobby free CPU): self-update and the clip library every 20 min (was 10).
      if (Date.now() - checkedAt >= 20 * 60_000) {
        checkedAt = Date.now();
        // 22 Dec (Lucky: posts stuck "running"): a restart in the middle of a phone post killed it half way (left as
        // RUNNING, and a "continue editing?" question on the phone). Update only while no phone post is running.
        if (phoneChild && phoneChildCmd === "web-run") { checkedAt = Date.now() - 19 * 60_000; updateWaiting = true; }
        else try { updateWaiting = false; if (await selfUpdate(settings, version)) return; } catch (error) { stamp(`อัปเดตตัวเองไม่สำเร็จ: ${message(error)}`); }
        try { await libraryPass(settings); } catch (error) { stamp(`คลังคลิปในคอม: ${message(error)}`); }
        await cleanShotCache();
        // Phones plugged in or out reach the web here (the agent sends only when the list changed).
        try { await phoneAgent(settings, "web-sync"); } catch (error) { stamp(`โหมดมือถือ: ${message(error)}`); }
        phoneSettings = settings;
        if (!phoneSetupStarted) ensurePhoneRuntime().catch(error => { phoneSetupStarted = false; setPhoneStatus({ setup: "failed", note: message(error).slice(0, 180) }); stamp(`โหมดมือถือ: ติดตั้งไม่สำเร็จ ${message(error)} (ลองใหม่ใน 10 นาที)`); });
      }
      let summary = null;
      try { summary = await pass(settings, false); } catch (error) { stamp(`รอบนี้ผิดพลาด: ${message(error)}`); }
      try { await cutPass(settings); } catch (error) { stamp(`ตัดต่อในคอม: ${message(error)}`); }
      await sendPass(settings);
      // 20 Dec (Vercel Hobby free quota): nothing queued (or no Flow account) and nothing made → look again in 5 min, so a
      // newly ordered clip still starts within 5 min. Work in hand, or a cut waiting, keeps the 3-minute pace.
      // 25 Dec (Lucky: Vercel must not fill before 8 Jan): idle → 20 min (was 5). Work in hand keeps the 3-minute pace.
      const idle = summary && (summary.queueEmpty || summary.stoppedBy === "NO_FLOW_ACCOUNTS") && !summary.made && !summary.failed && !cutWaiting;
      await new Promise(done => setTimeout(done, (idle ? Math.max(postingBusy ? 300 : 1200, settings.watchSeconds) : settings.watchSeconds) * 1000));
    }
  } finally { lookupsRunning = false; await release(); }
}

if (process.argv[1] && resolve(process.argv[1]) === join(here, "farm.mjs")) {
  // A --watch run that returns (self-update) must end, so run-hidden.vbs starts the new code; nothing may keep it alive.
  main().catch(error => { console.error(message(error)); process.exitCode = 1; })
    .finally(() => { if (command === "--watch") setTimeout(() => process.exit(), 5_000).unref?.(); });
}
