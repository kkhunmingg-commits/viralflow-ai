import { test } from "node:test";
import assert from "node:assert/strict";
import { apiBase, portalApi, setPostHost } from "./farm.mjs";

const PORTAL = "https://viralflow-ai-ivory.vercel.app", HOST = "https://viralflow-post.onrender.com";
const ok = body => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

test("no posting host: every call goes to the site", async () => {
  setPostHost("");
  const seen = [];
  await portalApi({ portal: PORTAL, token: "t".repeat(40) }, async url => { seen.push(url); return ok({ accounts: [] }); }).accounts();
  assert.deepEqual(seen, [`${PORTAL}/api/flow-worker/accounts`]);
});

test("a posting host takes the calls, and one that fails sends them back to the site for 10 minutes", async () => {
  setPostHost(HOST);
  assert.equal(apiBase(PORTAL), HOST);
  const seen = [];
  const api = portalApi({ portal: PORTAL, token: "t".repeat(40) }, async url => {
    seen.push(url);
    if (url.startsWith(HOST)) return new Response("asleep", { status: 503 });
    return ok({ accounts: [] });
  });
  await api.accounts();
  assert.deepEqual(seen, [`${HOST}/api/flow-worker/accounts`, `${PORTAL}/api/flow-worker/accounts`]);
  assert.equal(apiBase(PORTAL), PORTAL);
  await api.accounts();
  assert.equal(seen.at(-1), `${PORTAL}/api/flow-worker/accounts`);
  assert.equal(seen.length, 3);
  setPostHost("");
});

test("only an https origin is taken as a posting host", () => {
  for (const bad of ["http://x.onrender.com", "https://u:p@x.onrender.com", "https://x.onrender.com/path", "nonsense"]) {
    setPostHost(bad);
    assert.equal(apiBase(PORTAL), PORTAL, bad);
  }
});

test("the GitHub file names the posting host; anything but a Render https origin counts as none", async () => {
  const { postHostFromFile } = await import("./farm.mjs");
  const file = body => async () => new Response(JSON.stringify(body), { status: 200 });
  assert.equal(await postHostFromFile(file({ postHost: HOST })), HOST);
  assert.equal(await postHostFromFile(file({ postHost: "" })), "");
  assert.equal(await postHostFromFile(file({ postHost: "https://luck.tail1234.ts.net" })), "https://luck.tail1234.ts.net");
  assert.equal(await postHostFromFile(file({ postHost: "https://evil.example.com" })), "");
  assert.equal(await postHostFromFile(async () => { throw new Error("offline"); }), "");
});

test("a host that refuses the token (401) or never answers sends calls back to the site", async () => {
  for (const answer of [() => new Response("{}", { status: 401 }), () => { throw new Error("timeout"); }]) {
    setPostHost(HOST);
    const seen = [];
    const api = portalApi({ portal: PORTAL, token: "t".repeat(40) }, async url => { seen.push(url); return url.startsWith(HOST) ? answer() : ok({ accounts: [] }); });
    await api.accounts();
    assert.deepEqual(seen, [`${HOST}/api/flow-worker/accounts`, `${PORTAL}/api/flow-worker/accounts`]);
    assert.equal(apiBase(PORTAL), PORTAL);
    setPostHost("");
  }
});
