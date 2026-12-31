import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const { lastError, leaveAlone, PHONE_AGENT_REV, PHONE_NEVER, phonesUse, placePhoneAgent, pluggedPhones, portalApi, runningPhoneRev, takePhoneAnswers } = await import("./farm.mjs");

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

test("31 Dec: a new phone is used only after a yes on the web; phones already set up here keep working", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vf-use-")), file = join(dir, "phones-use.json");
  assert.equal(await phonesUse(join(dir, "missing"), "t"), null); // cannot be kept: no phone is touched
  await mkdir(join(dir, "out"));
  PHONE_NEVER.push(createHash("sha256").update("LEFT9").digest("hex").slice(0, 24));
  await writeFile(join(dir, "out", "devices.json"), JSON.stringify({ OPPO1: { apps: { tiktok: "x" } }, SEEN2: { model: "x" }, LEFT9: { apps: { tiktok: "x" } } }));
  assert.deepEqual(await phonesUse(dir, "t"), { OPPO1: true });
  assert.ok(!(await readFile(file, "utf8")).includes('"t"'));
  await takePhoneAnswers(dir, "t", { NEW3: { use: true, at: "2026-12-31T00:00:00Z" }, OPPO1: { use: false, at: "2026-12-31T00:00:00Z" } });
  assert.deepEqual(await phonesUse(dir, "t"), { OPPO1: false, NEW3: true });
  // Left alone on this computer: an older yes changes nothing, a later press on the page does.
  await writeFile(join(dir, "leave-alone.json"), '["TECNO2"]');
  await takePhoneAnswers(dir, "t", { TECNO2: { use: true, at: "2020-01-01T00:00:00Z" } });
  assert.deepEqual(await leaveAlone(dir), ["TECNO2"]);
  await takePhoneAnswers(dir, "t", { TECNO2: { use: true, at: "2099-01-01T00:00:00Z" } });
  assert.deepEqual(await leaveAlone(dir), []);
  // Another account, or a file that cannot be read: nothing is allowed until the web answers.
  assert.deepEqual(await phonesUse(dir, "other"), {});
  await writeFile(file, "oops"); assert.deepEqual(await phonesUse(dir, "t"), {});
  assert.deepEqual(pluggedPhones("List of devices attached\r\nABC1   device product:x model:TECNO_LI6 device:y transport_id:1\r\nDEF2\tunauthorized transport_id:2\r\n\r\n"),
    [{ serial: "ABC1", state: "device", model: "TECNO LI6" }, { serial: "DEF2", state: "unauthorized", model: "" }]);
});
