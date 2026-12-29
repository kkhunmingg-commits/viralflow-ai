// Runs the website itself on the owner's PC (29 Dec 2026: Vercel paused the free project). Same build as the posting copy
// (D:\vf-host\current.txt), as its own process on 127.0.0.1:3998, so the posting copy on 3999 is never touched. It starts
// the server again when it stops, and moves to a new build after update-host.mjs swapped the posting copy. See README.md.
//
// Off switch: a file named OFF in D:\vf-host\web.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const HOST = process.env.VF_MAIN_DIR || "D:\\vf-host", WEB = join(HOST, "web");
const PORT = process.env.VF_WEB_PORT || "3998";
const LOOK_MS = Number(process.env.VF_LOOK_MS || 10_000), LOG_MAX = 5e6;

/** The website copy's settings: the posting copy's own, but with pages on, its own port and the public address. */
export const webEnv = (base, secrets, site) => ({ ...base, ...secrets, VF_POSTING_ONLY: "0", HOSTNAME: "127.0.0.1", PORT,
  APP_URL: site, VF_SITE_ORIGIN: site, VF_HOST_DIR: WEB, NODE_ENV: "production" });

const sleep = ms => new Promise(done => setTimeout(done, ms));
const read = path => { try { return readFileSync(path, "utf8").trim(); } catch { return ""; } };

async function main() {
  mkdirSync(WEB, { recursive: true });
  const site = read(join(WEB, "site.txt"));
  if (!/^https:\/\/[a-z0-9.-]+$/.test(site)) throw new Error("web\\site.txt must hold the public address");
  for (;; await sleep(5000)) {
    while (existsSync(join(WEB, "OFF"))) await sleep(LOOK_MS);
    const dir = read(join(HOST, "current.txt")), cwd = join(dir, ".next", "standalone");
    if (!dir || !existsSync(join(cwd, "server.js"))) continue;
    const logFile = join(WEB, "web.log");
    try { if (statSync(logFile).size > LOG_MAX) renameSync(logFile, `${logFile}.old`); } catch { /* no log yet */ }
    const out = openSync(logFile, "a");
    const child = spawn(process.execPath, ["--import", pathToFileURL(join(HOST, "drain.mjs")).href, "server.js"],
      { cwd, windowsHide: true, stdio: ["ignore", out, out], env: webEnv(process.env, parseEnv(readFileSync(join(HOST, "post.env"), "utf8")), site) });
    let stopped = false;
    child.once("error", () => { stopped = true; }).once("exit", () => { stopped = true; });
    writeFileSync(join(WEB, "web.pid"), String(child.pid ?? ""));
    while (!stopped) {
      await sleep(LOOK_MS);
      // drain.mjs lets the server finish its open requests and their after() work first.
      const now = read(join(HOST, "current.txt"));
      if ((now && now !== dir) || existsSync(join(WEB, "OFF"))) writeFileSync(join(WEB, "drain"), String(child.pid));
    }
    rmSync(join(WEB, "drain"), { force: true });
    closeSync(out);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
