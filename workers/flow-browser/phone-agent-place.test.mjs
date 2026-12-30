import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const { lastError, placePhoneAgent } = await import("./farm.mjs");

test("30 Dec: the phone program that runs is the one shipped with the worker, an older one is kept beside it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vf-agent-")), shipped = join(dir, "shipped.py"), there = join(dir, "phone_agent.py");
  await writeFile(shipped, "new"); await writeFile(there, "26 Dec");
  assert.equal(await placePhoneAgent(dir, shipped), true);
  assert.equal(await readFile(there, "utf8"), "new");
  assert.equal(await readFile(join(dir, "phone_agent.previous.py"), "utf8"), "26 Dec");
  assert.equal(await placePhoneAgent(dir, shipped), true);
  assert.equal(await readFile(join(dir, "phone_agent.previous.py"), "utf8"), "26 Dec");
  assert.ok(!(await readdir(dir)).includes("phone_agent.py.new"));
  // Nothing shipped, or no way to write it: nothing may run.
  assert.equal(await placePhoneAgent(dir, join(dir, "none.py")), false);
  assert.equal(await placePhoneAgent(join(dir, "missing"), shipped), false);
});
test("the reason shown on the web has no links or keys", () => {
  assert.equal(lastError("Traceback\nurllib.error.URLError: certificate has expired https://x.y/z vfw_abcdefghijklmnopqrstuvwxyz123\n\n"), "urllib.error.URLError: certificate has expired  …");
});
