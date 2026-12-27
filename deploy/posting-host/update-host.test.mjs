import assert from "node:assert/strict";
import { test } from "vitest";
import { headFrom, mayTry, oldBuilds, problem } from "./update-host.mjs";

const SHA = "a".repeat(40);
test("only the production branch's commit counts", () => {
  assert.equal(headFrom(`${SHA}\trefs/heads/claude/project-thread-s1uqs1-web\n`), SHA);
  assert.equal(headFrom(`${SHA}\trefs/heads/claude/project-thread-s1uqs1-web-2\n`), "");
  assert.equal(headFrom(""), "");
});
test("the live build and the newest other good one stay; folders not named after a commit are never touched", () => {
  const builds = [{ name: "aaaaaaa", good: true, at: 3 }, { name: "bbbbbbb", good: true, at: 2 }, { name: "ccccccc", good: true, at: 1 }, { name: "ddddddd", good: false, at: 0 }, { name: "notes", good: false, at: 0 }];
  assert.deepEqual(oldBuilds(builds, "aaaaaaa"), ["ccccccc", "ddddddd"]);
});
test("a commit that failed three times waits for the next push", () => {
  assert.equal(mayTry({ done: SHA }, SHA), false);
  assert.equal(mayTry({ failed: SHA, tries: 2 }, SHA), true);
  assert.equal(mayTry({ failed: SHA, tries: 3 }, SHA), false);
  assert.equal(mayTry({ failed: SHA, tries: 3 }, "b".repeat(40)), true);
});
test("a copy that serves pages or needs no token is refused", async () => {
  const host = (page, open) => async (url, { headers }) => ({ status: !url.includes("/api/") ? page : headers.authorization === "Bearer t" || open ? 200 : 401 });
  assert.equal(await problem("http://x", "t", host(404, false)), "");
  assert.match(await problem("http://x", "t", host(200, false)), /wanted 404/);
  assert.match(await problem("http://x", "t", host(404, true)), /wanted 401/);
  assert.match(await problem("http://x", "t", async () => { throw new Error("down"); }), /: 0, wanted 200/);
});
