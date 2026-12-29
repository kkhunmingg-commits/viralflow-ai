import assert from "node:assert/strict";
import { test } from "vitest";
import { webEnv } from "./web-host.mjs";

test("the website copy shows pages, on its own port and address, whatever the posting copy's settings say", () => {
  const env = webEnv({ PATH: "x" }, { VF_POSTING_ONLY: "1", PORT: "3999", HOSTNAME: "0.0.0.0", APP_URL: "https://old.example", SUPABASE_SECRET_KEY: "s" }, "https://luck.example.ts.net");
  assert.equal(env.VF_POSTING_ONLY, "0");
  assert.equal(env.PORT, "3998");
  assert.equal(env.HOSTNAME, "127.0.0.1");
  assert.equal(env.APP_URL, "https://luck.example.ts.net");
  assert.equal(env.VF_SITE_ORIGIN, "https://luck.example.ts.net");
  assert.equal(env.SUPABASE_SECRET_KEY, "s");
  assert.match(env.VF_HOST_DIR, /web$/);
});
