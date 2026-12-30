import test from "node:test";
import assert from "node:assert/strict";
import { extensionFiles } from "./extension.mjs";

const files = extensionFiles("https://viralflow.example/some/path");
const manifest = JSON.parse(files["manifest.json"]);

test("runs on the ViralFlow pages, Shopee/Lazada, and the three posting sites only", () => {
  assert.equal(manifest.manifest_version, 3);
  // 1 Dec: "scripting" only reaches the sites already listed (host_permissions): it reloads/refreshes open TikTok Shop tabs after an update
  // 13 Dec: "idle" only tells whether someone is using the computer (Meta AI tab stays in front when nobody is).
  assert.deepEqual(manifest.permissions, ["storage", "alarms", "scripting", "idle"]);
  // 13 Dec: found by what they match, not by their place in the list (scripts were added since: Shopee Affiliate, TikTok Studio).
  const script = (...matches) => manifest.content_scripts.find(s => matches.every(m => s.matches.includes(m)));
  assert.ok(script("https://viralflow.example/product-clips*"));
  assert.ok(script("https://*.shopee.co.th/*", "https://*.lazada.co.th/*"));
  assert.deepEqual(script("https://www.facebook.com/*").matches, ["https://www.facebook.com/*", "https://web.facebook.com/*", "https://www.instagram.com/*", "https://studio.youtube.com/*", "https://www.tiktok.com/tiktokstudio/*"]);
  assert.deepEqual(script("https://shop.tiktok.com/*").exclude_matches, ["https://shop.tiktok.com/streamer/*"]);
  assert.ok(script("https://shop.tiktok.com/streamer/*"));
  // 9 Dec: Meta AI clips are made on meta.ai; its videos come from Facebook's CDN (fbcdn.net).
  assert.deepEqual(script("https://www.meta.ai/*").matches, ["https://www.meta.ai/*"]);
  assert.ok(manifest.host_permissions.every(h => /^https:\/\/(viralflow\.example|(\*\.)?(shopee|lazada)\.[a-z.]+|(www|web)\.facebook\.com|www\.instagram\.com|studio\.youtube\.com|shop\.tiktok\.com|www\.tiktok\.com\/tiktokstudio|www\.meta\.ai|\*\.fbcdn\.net|\*\.(ibyteimg|byteimg|tiktokcdn|tiktokcdn-us|tiktokcdn-eu|susercontent)\.com)\/\*$/.test(h) || h === "http://127.0.0.1:47391/*"
    // 25 Dec: the second, free posting host (Render) for the posting checks.
    || h === "https://*.onrender.com/*" || h === "https://*.ts.net/*"));
});

test("12 Dec: works on both names of the live site, whichever one the worker was installed from", () => {
  for (const [from, other] of [["https://viralflow-ai-ivory.vercel.app", "https://viralflow-ai-blond.vercel.app"], ["https://viralflow-ai-blond.vercel.app/", "https://viralflow-ai-ivory.vercel.app"]]) {
    const m = JSON.parse(extensionFiles(from)["manifest.json"]);
    const self = new URL(from).origin;
    assert.deepEqual(m.content_scripts[0].matches, [`${self}/product-clips*`, `${other}/product-clips*`, "https://luck.tail831301.ts.net/product-clips*"]);
    assert.ok(m.host_permissions.includes(`${self}/*`) && m.host_permissions.includes(`${other}/*`));
    assert.ok(extensionFiles(from)["background.js"].includes(`"portal":"${self}"`));
  }
});

test("ships scripts that parse and carry the ViralFlow origin", () => {
  for (const name of ["background.js", "viralflow.js", "shop.js", "social.js", "tiktok.js", "live-manager.js", "meta.js"]) assert.doesNotThrow(() => new Function(files[name]));
  assert.ok(files["background.js"].includes('"portal":"https://viralflow.example"'));
  assert.ok(files["background.js"].includes("/api/social-post/browser"));
  assert.ok(files["viralflow.js"].includes("/api/product-capture/auto"));
  assert.doesNotMatch(files["shop.js"], /document\.cookie|localStorage/);
  assert.doesNotMatch(files["tiktok.js"], /document\.cookie|localStorage|password/i);
  assert.ok(files["viralflow.js"].includes("/api/tiktok-shop/import"));
  // LIVE Manager: asks ViralFlow for the basket through the background (the owner's sign-in), adds and pins only.
  assert.ok(files["background.js"].includes("/api/tiktok-shop/live-basket"));
  assert.match(files["live-manager.js"], /vf-basket/);
  assert.doesNotMatch(files["live-manager.js"], /document\.cookie|localStorage|password|Delete|End LIVE/i);
  // The posting script only acts in a tab the extension opened for a post, and never touches sign-ins.
  assert.match(files["social.js"], /vf-task/);
  assert.doesNotMatch(files["social.js"], /document\.cookie|localStorage|password/i);
  // Meta AI: only in a tab the extension opened for a clip; the claim rides on the regular post check (?meta=1).
  assert.match(files["meta.js"], /vf-meta-task/);
  assert.doesNotMatch(files["meta.js"], /document\.cookie|localStorage|password/i);
  assert.ok(files["background.js"].includes('"meta=1&check=1&have=" + have.join(".") : "meta=1"'));
});

test("13 Dec: Meta AI makes one clip at a time and keeps it across an update or a Chrome restart", () => {
  const bg = files["background.js"];
  assert.match(bg, /const store = chrome\.storage\.local;/);
  assert.match(bg, /if \(polling\) \{ again = true; return polling; \}/);
  // A "look now" during a running check is kept (one more check right after); a hung check lets go after 90 s.
  assert.match(bg, /Promise\.race\(\[pollOnce\(\), new Promise\(r => setTimeout\(r, 90_000\)\)\]\)/);
  assert.match(bg, /if \(again\) \{ again = false; poll\(\); \}/);
  assert.match(bg, /running\.clip\.id !== clip\.id\) return;/);
  assert.match(bg, /onInstalled\.addListener\(\(\) => metaResume\(\)/);
  assert.match(bg, /alarm\.name !== "vf-live-tick"\) return;\s*metaWatch\(\)/);
});
test("13 Dec: old ViralFlow tabs on meta.ai close by themselves, the owner's own Meta AI tabs never", () => {
  const bg = files["background.js"];
  assert.match(bg, /async function metaSweep\(\)/);
  assert.match(bg, /if \(job && t\.id === job\.tabId\) continue;/);
  assert.match(bg, /ViralFlow กำลังทำคลิปด้วย Meta AI/);
  assert.match(bg, /await metaSweep\(\)\.catch\(\(\) => \{\}\);[\s\S]{0,900}?const tab = await chrome\.tabs\.create/);
  assert.match(files["meta.js"], /ViralFlow กำลังทำคลิปด้วย Meta AI/);
});
test("13 Dec: the Meta AI tab closes only after ViralFlow confirmed the clip; a failed upload is tried again first", () => {
  const bg = files["background.js"];
  const deliver = bg.slice(bg.indexOf("async function metaDeliver"), bg.indexOf("let polling = null, again"));
  assert.match(deliver, /\[5000, 15000\]\[i\]/);
  // The close comes after "complete" (success) and after "fail" is recorded (failure).
  assert.ok(deliver.indexOf('action: "complete"') < deliver.indexOf("chrome.tabs.remove(tabId)"));
  const failure = deliver.slice(deliver.indexOf('action: "fail"'));
  assert.ok(failure.indexOf("chrome.tabs.remove(tabId)") > 0);
});
test("13 Dec: TikTok Shop tabs the extension opened close when their job is over; a live LIVE Manager never", () => {
  const bg = files["background.js"];
  assert.match(bg, /await trackTab\(tab\.id, "tt"\)/);
  assert.match(bg, /await trackTab\(shop\.id, "shop"\)/);
  assert.match(bg, /tabSweep\(\)\.catch/);
  assert.match(bg, /streamer\\\/live\\\//);
  // A product page closes only 1 minute after its details went to ViralFlow (or 6 minutes after it opened).
  assert.match(bg, /t\.done && now - t\.done > 60_000\) \|\| now - t\.at > 6 \* 60_000/);
});
test("13 Dec: a TikTok post with no basket step says which step and what the page showed", () => {
  const social = files["social.js"];
  assert.match(social, /noLink\("no Add link row"\)/);
  assert.match(social, /noLink\("no link type step"\)/);
  assert.match(social, /noLink\("no product list"\)/);
  assert.match(social, /fail\(typeof code === "function" \? code\(\) : code\)/);
});
test("13 Dec: the TikTok basket's link-type step is found in Thai Studio (ประเภทของลิงก์)", () => {
  const social = files["social.js"];
  const re = /const TYPE = (\/.*\/i);/.exec(social);
  assert.ok(re);
  const TYPE = eval(re[1]);
  for (const text of ["ประเภทของลิงก์", "ประเภทลิงก์", "Link type"]) assert.ok(TYPE.test(text), text);
});
test("13 Dec: the LIVE helper box starts only on a LIVE page, never on the showcase read tab", () => {
  const live = files["live-manager.js"];
  assert.match(live, /const onLive = \(\) => \/\\\/streamer\\\/live\\\/\/\.test\(location\.pathname\);/);
  assert.match(live, /if \(onLive\(\)\) \{ automate\(\); return; \}/);
  assert.doesNotMatch(live, /return; \}\r?\n\s*automate\(\);\r?\n\s*\}\);/);
});
test("13 Dec (Lucky): the extension leaves TikTok's AI label switch alone (TikTok sets it itself)", () => {
  const social = files["social.js"];
  assert.doesNotMatch(social, /AI-generated content|aiWarning|AI_LABEL/);
  assert.match(social, /return \{ ok: true, url: null \};/);
});
test("19 Dec (Lucky): finished ViralFlow fetch and Shopee Affiliate tabs close by themselves; older ones close before a new one", async () => {
  const site = "https://viralflow-ai-ivory.vercel.app";
  const bg = extensionFiles(site)["background.js"];
  const data = {}, listeners = {}, removed = [], tabs = new Map();
  let clock = 1_000_000, nextId = 100;
  const on = name => ({ addListener: fn => { (listeners[name] ||= []).push(fn); } });
  const chrome = {
    storage: { local: { get: async k => ({ [k]: data[k] }), set: async o => { Object.assign(data, o); }, remove: async k => { delete data[k]; } } },
    alarms: { get: async () => ({ periodInMinutes: 1 }), create() {}, clear: async () => {}, onAlarm: on("alarm") },
    runtime: { onStartup: on("startup"), onInstalled: on("installed"), onMessage: on("message"), getManifest: () => ({ version: "x" }), getURL: u => u },
    idle: { queryState: async () => "active" },
    scripting: { executeScript: async () => [] },
    tabs: {
      onRemoved: on("removed"), onUpdated: on("updated"), onCreated: on("created"),
      get: async id => { if (!tabs.has(id)) throw new Error("gone"); return tabs.get(id); },
      query: async () => [], update: async () => ({}), sendMessage: async () => ({}), reload: async () => {},
      create: async ({ url }) => { const tab = { id: nextId++, url }; tabs.set(tab.id, tab); return tab; },
      remove: async id => { removed.push(id); tabs.delete(id); for (const fn of listeners.removed || []) await fn(id); },
    },
  };
  const RealDate = Date;
  globalThis.Date = class extends RealDate { static now() { return clock; } };
  globalThis.chrome = chrome;
  globalThis.fetch = async () => ({ json: async () => ({}) });
  try {
    new Function(bg)();
    const open = async (id, url) => { tabs.set(id, { id, url }); for (const fn of listeners.updated) await fn(id, { url }, tabs.get(id)); };
    const tick = async () => { for (const fn of listeners.alarm) await fn({ name: "vf-live-tick" }); await new Promise(r => setTimeout(r, 20)); };
    await open(1, `${site}/product-clips/fetch?job=a&auto=1`);
    await open(9, `${site}/product-clips`); // the owner's own ViralFlow tab: never on the list
    clock += 60_000;
    await open(2, `${site}/product-clips/fetch?job=a&auto=1`); // same product again: the old tab closes first
    assert.deepEqual(removed, [1]);
    clock += 2 * 60_000; await tick();
    assert.deepEqual(removed, [1]); // 2 minutes old: still working
    clock += 2 * 60_000 + 1; await tick();
    assert.deepEqual(removed, [1, 2]); // past 4 minutes: closed
    // A Shopee Affiliate lookup that never answers: its tab closes after 5 minutes and the next lookup may start.
    for (const fn of listeners.message) fn({ type: "vf-saff-search", job: "j", query: "q" }, { tab: { id: 9 } }, () => {});
    await new Promise(r => setTimeout(r, 20));
    const saff = data.saff.tabId;
    clock += 4 * 60_000; await tick();
    assert.ok(!removed.includes(saff));
    clock += 60_000 + 1; await tick();
    assert.ok(removed.includes(saff));
    assert.equal(data.saff, undefined);
    assert.ok(!removed.includes(9));
  } finally { globalThis.Date = RealDate; delete globalThis.chrome; }
});

test("21 Dec (Lucky): only the main ViralFlow page stays open; other idle ViralFlow tabs close, other sites never", async () => {
  const site = "https://viralflow-ai-ivory.vercel.app";
  const bg = extensionFiles(site)["background.js"];
  const data = {}, listeners = {}, removed = [];
  let clock = 10_000_000;
  const tabs = new Map([
    [1, { id: 1, url: `${site}/product-clips/affiliate`, active: true, lastAccessed: clock }],          // main, in front
    [2, { id: 2, url: `${site}/product-clips/fetch?manual=1`, active: false, lastAccessed: clock - 10 * 60_000 }],
    [3, { id: 3, url: `${site}/dashboard`, active: false, lastAccessed: clock - 60_000 }],             // looked at 1 min ago
    [4, { id: 4, url: "https://shopee.co.th/x-i.1.2", active: false, lastAccessed: clock - 60 * 60_000 }], // owner's own shop tab
    [5, { id: 5, url: `${site}/product-clips/affiliate?autopull=1`, active: false, lastAccessed: clock - 60 * 60_000 }],
  ]);
  data.openTabs = [{ id: 5, kind: "pull", at: clock }]; // a job tab: its own rule, not this one
  const on = name => ({ addListener: fn => { (listeners[name] ||= []).push(fn); } });
  globalThis.chrome = {
    storage: { local: { get: async k => ({ [k]: data[k] }), set: async o => { Object.assign(data, o); }, remove: async k => { delete data[k]; } } },
    alarms: { get: async () => ({ periodInMinutes: 1 }), create() {}, clear: async () => {}, onAlarm: on("alarm") },
    runtime: { onStartup: on("startup"), onInstalled: on("installed"), onMessage: on("message"), getManifest: () => ({ version: "x" }), getURL: u => u },
    idle: { queryState: async () => "active" }, scripting: { executeScript: async () => [] },
    tabs: {
      onRemoved: on("removed"), onUpdated: on("updated"), onCreated: on("created"),
      get: async id => { if (!tabs.has(id)) throw new Error("gone"); return tabs.get(id); },
      query: async q => [...tabs.values()].filter(t => q.active ? t.active : !q.url || q.url.some(p => t.url.startsWith(p.slice(0, -1)))),
      update: async () => ({}), sendMessage: async () => ({}), reload: async () => {},
      remove: async id => { removed.push(id); tabs.delete(id); for (const fn of listeners.removed || []) await fn(id); },
    },
  };
  const RealDate = Date;
  globalThis.Date = class extends RealDate { static now() { return clock; } };
  globalThis.fetch = async () => ({ json: async () => ({}) });
  try {
    new Function(bg)();
    for (const fn of listeners.alarm) await fn({ name: "vf-live-tick" });
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(removed, [2]);
    clock += 3 * 60_000;
    for (const fn of listeners.alarm) await fn({ name: "vf-live-tick" });
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(removed, [2, 3]);
    assert.ok(tabs.has(1) && tabs.has(4));
  } finally { globalThis.Date = RealDate; delete globalThis.chrome; }
});

test("22 Dec: the worker also refreshes the ViralFlow folders Chrome really loads (unzipped by hand), nothing else", async () => {
  const { mkdtemp, mkdir: md, writeFile: wf, readFile: rf } = await import("node:fs/promises");
  const { join: j } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { chromeExtensionFolders, refreshChromeExtensions, EXTENSION_VERSION } = await import("./extension.mjs");
  const local = await mkdtemp(j(tmpdir(), "vf-local-"));
  const vf = j(local, "Downloads", "ViralFlow-extension"), other = j(local, "other-ext");
  await md(vf, { recursive: true }); await md(other, { recursive: true });
  await wf(j(vf, "manifest.json"), JSON.stringify({ name: "ViralFlow", version: "1.7.0" }));
  await wf(j(other, "manifest.json"), JSON.stringify({ name: "Something else", version: "1.0" }));
  const profile = j(local, "Google", "Chrome", "User Data", "Profile 3");
  await md(profile, { recursive: true });
  await wf(j(profile, "Secure Preferences"), JSON.stringify({ extensions: { settings: { a: { location: 4, path: vf }, b: { location: 4, path: other }, c: { location: 1, path: "x" } } } }));
  const folders = await chromeExtensionFolders({ LOCALAPPDATA: local });
  assert.deepEqual(folders, [vf]);
  assert.deepEqual(await refreshChromeExtensions("https://viralflow-ai-ivory.vercel.app", { folders }), [vf]);
  assert.equal(JSON.parse(await rf(j(vf, "manifest.json"), "utf8")).version, EXTENSION_VERSION);
  assert.ok((await rf(j(vf, "background.js"), "utf8")).includes("oneMainPage"));
  assert.equal(JSON.parse(await rf(j(other, "manifest.json"), "utf8")).version, "1.0");
  assert.deepEqual(await refreshChromeExtensions("https://viralflow-ai-ivory.vercel.app", { folders }), []); // already current
});

test("22 Dec (Lucky): tabs a job tab opens by itself (Shopee sign-in / app pages) close with it", async () => {
  const site = "https://viralflow-ai-ivory.vercel.app";
  const bg = extensionFiles(site)["background.js"];
  const data = {}, listeners = {}, removed = [], tabs = new Map();
  let clock = 1_000_000, nextId = 100;
  const on = name => ({ addListener: fn => { (listeners[name] ||= []).push(fn); } });
  globalThis.chrome = {
    storage: { local: { get: async k => ({ [k]: data[k] }), set: async o => { Object.assign(data, o); }, remove: async k => { delete data[k]; } } },
    alarms: { get: async () => ({ periodInMinutes: 1 }), create() {}, clear: async () => {}, onAlarm: on("alarm") },
    runtime: { onStartup: on("startup"), onInstalled: on("installed"), onMessage: on("message"), getManifest: () => ({ version: "x" }), getURL: u => u },
    idle: { queryState: async () => "active" }, scripting: { executeScript: async () => [] },
    tabs: {
      onRemoved: on("removed"), onUpdated: on("updated"), onCreated: on("created"),
      get: async id => { if (!tabs.has(id)) throw new Error("gone"); return tabs.get(id); },
      query: async () => [], update: async () => ({}), sendMessage: async () => ({}), reload: async () => {},
      create: async ({ url }) => { const tab = { id: nextId++, url }; tabs.set(tab.id, tab); return tab; },
      remove: async id => { removed.push(id); tabs.delete(id); for (const fn of listeners.removed || []) await fn(id); },
    },
  };
  const RealDate = Date;
  globalThis.Date = class extends RealDate { static now() { return clock; } };
  globalThis.fetch = async () => ({ json: async () => ({}) });
  const tick = async () => { for (const fn of listeners.alarm) await fn({ name: "vf-live-tick" }); await new Promise(r => setTimeout(r, 20)); };
  try {
    new Function(bg)();
    tabs.set(9, { id: 9, url: `${site}/product-clips/fetch?job=a` });
    let answer;
    for (const fn of listeners.message) fn({ type: "vf-open", link: "https://shopee.co.th/x-i.1.2", job: "a" }, { tab: { id: 9 } }, a => { answer = a; });
    await new Promise(r => setTimeout(r, 20));
    const shop = answer.tab;
    const child = { id: 50, url: "https://shopee.co.th/buyer/login", openerTabId: shop };
    tabs.set(50, child); for (const fn of listeners.created) await fn(child);
    const own = { id: 51, url: "https://shopee.co.th/", openerTabId: 9 }; // opened from a page that is not a job tab
    tabs.set(51, own); for (const fn of listeners.created) await fn(own);
    await tick();
    assert.deepEqual(removed, []);
    await chrome.tabs.remove(shop); await tick();
    assert.deepEqual(removed, [shop, 50]);
    assert.ok(tabs.has(51));
  } finally { globalThis.Date = RealDate; delete globalThis.chrome; }
});

test("23 Dec (Lucky): idle Shopee Affiliate tabs close even when they are on no job list; the running lookup and the tab in front never", async () => {
  const site = "https://viralflow-ai-ivory.vercel.app";
  const bg = extensionFiles(site)["background.js"];
  const data = {}, listeners = {}, removed = [];
  let clock = 50_000_000;
  const aff = "https://affiliate.shopee.co.th/offer/product_offer";
  const tabs = new Map([
    [1, { id: 1, url: aff, active: false, lastAccessed: clock - 10 * 60_000 }], // left over: closes
    [2, { id: 2, url: aff, active: false, lastAccessed: clock - 10 * 60_000 }], // the lookup running now: stays
    [3, { id: 3, url: aff, active: true, lastAccessed: clock - 10 * 60_000 }],  // in front: stays
    [4, { id: 4, url: aff, active: false }],                                     // no time from Chrome: 5 minutes from now
    [5, { id: 5, url: "https://shopee.co.th/", active: false, lastAccessed: 0 }], // another Shopee page: not this rule
  ]);
  data.saff = { tabId: 2, at: clock, auto: true };
  const on = name => ({ addListener: fn => { (listeners[name] ||= []).push(fn); } });
  globalThis.chrome = {
    storage: { local: { get: async k => ({ [k]: data[k] }), set: async o => { Object.assign(data, o); }, remove: async k => { delete data[k]; } } },
    alarms: { get: async () => ({ periodInMinutes: 1 }), create() {}, clear: async () => {}, onAlarm: on("alarm") },
    runtime: { onStartup: on("startup"), onInstalled: on("installed"), onMessage: on("message"), getManifest: () => ({ version: "x" }), getURL: u => u },
    idle: { queryState: async () => "active" }, scripting: { executeScript: async () => [] },
    tabs: {
      onRemoved: on("removed"), onUpdated: on("updated"), onCreated: on("created"),
      get: async id => { if (!tabs.has(id)) throw new Error("gone"); return tabs.get(id); },
      query: async q => [...tabs.values()].filter(t => q.active ? t.active : typeof q.url === "string" ? t.url.startsWith(q.url.slice(0, -1)) : false),
      update: async () => ({}), sendMessage: async () => ({}), reload: async () => {},
      remove: async id => { removed.push(id); tabs.delete(id); for (const fn of listeners.removed || []) await fn(id); },
    },
  };
  const RealDate = Date;
  globalThis.Date = class extends RealDate { static now() { return clock; } };
  globalThis.fetch = async () => ({ json: async () => ({}) });
  const tick = async () => { for (const fn of listeners.alarm) await fn({ name: "vf-live-tick" }); await new Promise(r => setTimeout(r, 20)); };
  try {
    new Function(bg)();
    await tick();
    assert.deepEqual(removed, [1]);
    clock += 4 * 60_000; await tick();
    assert.deepEqual(removed, [1]);
    clock += 60_000 + 1; await tick();
    assert.deepEqual(removed, [1, 4]);
    assert.ok(tabs.has(2) && tabs.has(3) && tabs.has(5));
  } finally { globalThis.Date = RealDate; delete globalThis.chrome; }
});

test("24 Dec: product takes of one account and presenter go on in one Meta AI chat, the presenter shown first", async () => {
  // uses the module-level files
  const bg = files["background.js"], meta = files["meta.js"];
  assert.match(bg, /metaThreads/);
  assert.match(bg, /vf-meta-thread/);
  assert.match(bg, /action: "presenter-face"/);
  assert.match(meta, /async function introduce\(thread\)/);
  assert.match(meta, /if \(thread && !thread\.url\) await introduce\(thread\)/);
  assert.match(meta, /the same presenter shown at the start of this chat/);
  assert.match(meta, /DOCUMENT_POSITION_FOLLOWING/);
  assert.doesNotThrow(() => new Function(meta));
});
test("26 Dec: Meta AI is never told to animate the banner, takes the product only from this message's photo, in one colour", () => {
  const meta = files["meta.js"];
  assert.doesNotMatch(meta, /Animate this image/);
  assert.match(meta, /the photo only shows the product's look/);
  assert.match(meta, /only the person comes from earlier: the product is only the one in this message's photo/);
  assert.match(meta, /show only the main product in one colour/);
});
test("26 Dec: the Shopee match never takes another รุ่น of the same brand", () => {
  const page = files["shopee-affiliate.js"] || Object.values(files).find(f => /AffiliateItemCard/.test(f));
  assert.match(page, /otherModel = !!ma && !!mb/);
  assert.match(page, /const other = tierOff \|\| numberOff \|\| otherModel \|\|/);
});
test("27 Dec: a model number on one side only, or another one, is never the Shopee product", () => {
  const page = files["shopee-affiliate.js"] || Object.values(files).find(f => /AffiliateItemCard/.test(f));
  assert.match(page, /numberOff = threadOff \|\| \(na\.size > 0\) !== \(nb\.size > 0\)/);
  assert.match(page, /สำหรับมืออาชีพ/);
});

test("Meta AI never takes the chat's earlier video (with a new link signature) for the new take", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("./extension.mjs", import.meta.url), "utf8");
  assert.match(src, /const srcKey = src => String\(src\)\.split\(\/\[\?#\]\/\)\[0\]/);
  assert.match(src, /!oldOnes\.has\(v\)/);
  assert.doesNotMatch(src, /v === lastOld \|\|/);
});

test("30 Dec: Meta AI checks a finished clip in a new chat and sends its whole answer back; a check never fails a clip being made", () => {
  const background = files["background.js"], meta = files["meta.js"];
  assert.match(background, /have\.length \? "meta=1&check=1&have=" \+ have\.join\("\."\) : "meta=1"/);
  // the sheet only from the clip maker on this computer, the photo only from the shop: no Supabase address in a check
  assert.match(background, /imageData\("http:\/\/127\.0\.0\.1:47391\/sheet\/" \+ clip\.id/);
  assert.match(background, /error: "NOT_HERE: no sheet on this computer"/);
  assert.match(background, /body\.check\.jobId\) await checkStart\(body\.check\)/);
  // a check that got no answer reports on the check, never with the clip-making "fail" action
  assert.match(background, /if \(job\.clip && job\.clip\.check\) \{\s*checkPictures = null;[\s\S]{0,200}await metaCall0\(job\.clip\.check\.kind === "pick" \? \{ photo:[\s\S]{0,200}: \{ check:/);
  assert.match(meta, /if \(clip\.check\) \{ await checkClip\(clip\.check\); return; \}/);
  assert.match(meta, /type: "vf-meta-answer", reply/);
  // the overlay keeps the title the tab sweep looks for
  assert.match(meta, /ViralFlow กำลังทำคลิปด้วย Meta AI/);
});

test("30 Dec: the clip maker serves a clip's sheet to the extension only, from this drive (saved at the cut, or made from the clip)", async () => {
  const { readFile } = await import("node:fs/promises");
  const farm = await readFile(new URL("./farm.mjs", import.meta.url), "utf8");
  assert.match(farm, /const sheetGet = url\.pathname\.match\(\/\^\\\/sheet\\\/\(\[0-9a-f-\]\{36\}\)\$\/i\);/);
  assert.match(farm, /if \(req\.headers\["x-vf-extension"\] !== "1"\) \{ res\.writeHead\(403, head\); return res\.end\(\); \}\s*const sheet = await localSheet/);
  assert.match(farm, /await writeFile\(sheetBeside\(out\), await readFile\(sheet\)\)/);
  const local = farm.slice(farm.indexOf("async function localSheet"), farm.indexOf("let localSettings"));
  assert.doesNotMatch(local, /fetch\(|supabase|signed/i);
});

test("30 Dec: listing photos are read from the product page in one background tab, and Meta picks one in a new chat", () => {
  const background = files["background.js"], meta = files["meta.js"];
  assert.match(background, /photoIdle \? "&photo=1" : ""/);
  assert.match(background, /if \(await get\("photoTab"\)\) return;/); // one page at a time
  assert.match(background, /chrome\.tabs\.create\(\{ url, active: false \}\)/);
  assert.match(background, /Date\.now\(\) - job\.at > 45_000\) await photoPageEnd\(job\.tabId, null\)/);
  assert.match(background, /photo: \{ kind: "pick", productId: job\.clip\.check\.productId, reply/);
  assert.match(meta, /check\.kind === "pick" \? \/PHOTO-/);
});
