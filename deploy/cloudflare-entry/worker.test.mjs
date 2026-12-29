import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./worker.mjs";

const run = async (path, init = {}, fail = false) => {
  const seen = [];
  const to = name => ({ fetch: async (url, options) => { if (fail) throw new Error("tunnel down"); seen.push({ name, url, options }); return new Response("ok", { status: 200 }); } });
  const response = await worker.fetch(new Request(`https://viralflow.someone.workers.dev${path}`, init), { POSTING: to("posting"), WEBSITE: to("website") });
  return { response, seen };
};

test("posting calls go to the posting copy, the rest to the website", async () => {
  for (const [path, name] of [["/api/flow-worker/accounts", "posting"], ["/api/social-post/browser?x=1", "posting"], ["/login", "website"], ["/api/flow-workers", "website"], ["/api/flow-installer", "website"]]) {
    const { seen } = await run(path);
    assert.equal(seen[0].name, name, path);
    assert.equal(seen[0].url, `http://127.0.0.1:${name === "posting" ? 3999 : 3998}${path}`);
    assert.equal(seen[0].options.redirect, "manual");
  }
});
test("the visitor cannot choose the forwarded address", async () => {
  const { seen } = await run("/login", { headers: { "x-forwarded-host": "evil.example", "x-forwarded-for": "1.2.3.4", authorization: "Bearer abc" } });
  assert.equal(seen[0].options.headers.get("x-forwarded-host"), "viralflow.someone.workers.dev");
  assert.equal(seen[0].options.headers.get("x-forwarded-for"), "");
  assert.equal(seen[0].options.headers.get("authorization"), "Bearer abc");
});
test("a PC that is off answers 503, so computers try the next address", async () => {
  assert.equal((await run("/api/flow-worker/accounts", {}, true)).response.status, 503);
});
