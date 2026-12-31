import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const { lastError, leaveAlone, PHONE_AGENT_REV, placePhoneAgent, portalApi, runningPhoneRev } = await import("./farm.mjs");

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
test("the web hears the revision of the program that really runs, 0 when it is another one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vf-rev-")), there = join(dir, "phone_agent.py");
  assert.equal(await runningPhoneRev(dir), 0);
  await writeFile(there, "# the copy of 26 Dec, without a number"); assert.equal(await runningPhoneRev(dir), 0);
  await writeFile(there, `AGENT_REV = ${PHONE_AGENT_REV - 1}\n`); assert.equal(await runningPhoneRev(dir), 0);
  await writeFile(there, await readFile(new URL("../phone-usb/phone_agent.py", import.meta.url), "utf8"));
  assert.equal(await runningPhoneRev(dir), PHONE_AGENT_REV); // also: both numbers are raised together
  process.env.PHONE_AGENT_DIR = dir;
  const sent = [];
  const api = portalApi({ portal: "https://site.test", token: "t".repeat(40) }, async (_, init) => { sent.push(init.headers["x-phone-agent"]); return new Response("{}", { status: 200 }); });
  await api.accounts(); await writeFile(there, "old"); await api.accounts();
  assert.deepEqual(sent, [String(PHONE_AGENT_REV), "0"]);
  delete process.env.PHONE_AGENT_DIR;
});
test("30 Dec: the newest clips on this computer, by the date their file names start with", async () => {
  const { newestClipIds } = await import("./farm.mjs");
  assert.deepEqual(newestClipIds(new Map([["aaaaaaaa", "D:/x/2026-12-27 A aaaaaaaa.mp4"], ["bbbbbbbb", "D:/x/2026-12-30 B bbbbbbbb.mp4"], ["cccccccc", "D:/x/2026-12-28 C cccccccc.mp4"]]), 2), ["bbbbbbbb", "cccccccc"]);
});
test("31 Dec: the phones to leave alone; a list that cannot be read leaves every phone alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vf-alone-")), file = join(dir, "leave-alone.json");
  assert.deepEqual(await leaveAlone(dir), []);
  await writeFile(file, '\uFEFF["TECNO2"]'); assert.deepEqual(await leaveAlone(dir), ["TECNO2"]);
  await writeFile(file, "oops"); assert.equal(await leaveAlone(dir), null);
});
