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
  assert.ok(manifest.host_permissions.every(h => /^https:\/\/(viralflow\.example|(\*\.)?(shopee|lazada)\.[a-z.]+|(www|web)\.facebook\.com|www\.instagram\.com|studio\.youtube\.com|shop\.tiktok\.com|www\.tiktok\.com\/tiktokstudio|www\.meta\.ai|\*\.fbcdn\.net)\/\*$/.test(h)));
});

test("12 Dec: works on both names of the live site, whichever one the worker was installed from", () => {
  for (const [from, other] of [["https://viralflow-ai-ivory.vercel.app", "https://viralflow-ai-blond.vercel.app"], ["https://viralflow-ai-blond.vercel.app/", "https://viralflow-ai-ivory.vercel.app"]]) {
    const m = JSON.parse(extensionFiles(from)["manifest.json"]);
    const self = new URL(from).origin;
    assert.deepEqual(m.content_scripts[0].matches, [`${self}/product-clips*`, `${other}/product-clips*`]);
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
  assert.ok(files["background.js"].includes('"?meta=1"'));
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
  assert.match(bg, /await metaSweep\(\)\.catch\(\(\) => \{\}\);\s*const tab = await chrome\.tabs\.create/);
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
test("13 Dec: every TikTok post turns on the AI label; if it cannot, the post still goes up with a warning", () => {
  const social = files["social.js"], bg = files["background.js"];
  assert.match(social, /WARN_TIKTOK_AI_LABEL: \$\{ai \? "no switch next to the label" : "label not found"\}/);
  assert.match(social, /return \{ ok: true, url: null, \.\.\.\(aiWarning \? \{ warning: aiWarning \} : \{\}\) \};/);
  assert.match(bg, /\/\^WARN_\/\.test\(String\(result\.warning/);
});