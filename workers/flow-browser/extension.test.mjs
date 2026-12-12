import test from "node:test";
import assert from "node:assert/strict";
import { extensionFiles } from "./extension.mjs";

const files = extensionFiles("https://viralflow.example/some/path");
const manifest = JSON.parse(files["manifest.json"]);

test("runs on the ViralFlow pages, Shopee/Lazada, and the three posting sites only", () => {
  assert.equal(manifest.manifest_version, 3);
  // 1 Dec: "scripting" only reaches the sites already listed (host_permissions): it reloads/refreshes open TikTok Shop tabs after an update
  assert.deepEqual(manifest.permissions, ["storage", "alarms", "scripting"]);
  assert.deepEqual(manifest.content_scripts[0].matches, ["https://viralflow.example/product-clips*"]);
  assert.ok(manifest.content_scripts[1].matches.includes("https://*.shopee.co.th/*"));
  assert.ok(manifest.content_scripts[1].matches.includes("https://*.lazada.co.th/*"));
  assert.deepEqual(manifest.content_scripts[2].matches, ["https://www.facebook.com/*", "https://web.facebook.com/*", "https://www.instagram.com/*", "https://studio.youtube.com/*"]);
  assert.deepEqual(manifest.content_scripts[3].matches, ["https://shop.tiktok.com/*"]);
  assert.deepEqual(manifest.content_scripts[3].exclude_matches, ["https://shop.tiktok.com/streamer/*"]);
  assert.deepEqual(manifest.content_scripts[4].matches, ["https://shop.tiktok.com/streamer/*"]);
  // 9 Dec: Meta AI clips are made on meta.ai; its videos come from Facebook's CDN (fbcdn.net).
  assert.deepEqual(manifest.content_scripts[5].matches, ["https://www.meta.ai/*"]);
  assert.ok(manifest.host_permissions.every(h => /^https:\/\/(viralflow\.example|(\*\.)?(shopee|lazada)\.[a-z.]+|(www|web)\.facebook\.com|www\.instagram\.com|studio\.youtube\.com|shop\.tiktok\.com|www\.meta\.ai|\*\.fbcdn\.net)\/\*$/.test(h)));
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
  // 12 Dec: a clip that finished fine also rests 1-2 minutes before the next (it used to start 6 seconds later).
  const done = files["background.js"].split('action: "complete"')[1].split('return { ok: true }')[0];
  assert.ok(done.includes("await metaRest()") && !done.includes("setTimeout(poll"));
});
