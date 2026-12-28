// Keeps the posting copy on the owner's PC on the same version as Vercel (28 Dec 2026). A Windows scheduled task runs it
// every 5 minutes from D:\vf-host. It asks GitHub for the branch's newest commit; when that moved, it builds the commit in
// its own permanent folder, tests it on another port, waits for phone jobs and the server's own work to finish, and only
// then swaps. When anything fails, the running copy stays or comes back. It never calls Vercel. See README.md ("On the owner's PC").
//
// Off switch: a file named OFF in D:\vf-host.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const REPO = "https://github.com/kkhunmingg-commits/viralflow-ai";
/** Fixes go here first; Vercel builds only claude/project-thread-s1uqs1-web (see README.md, "Branches"). */
const BRANCH = "claude/pc-live";
const HOST = "D:\\vf-host", BUILDS = "D:\\vf-builds", CACHE = "D:\\vf-post-cache";
const LIVE = "http://127.0.0.1:3999", TEST = "http://127.0.0.1:4000";
const PNPM = "pnpm@11.19.0", TASK = "ViralFlow Post Host";
const MAX_TRIES = 3, JOB_WAIT_MS = 45 * 60_000, DRAIN_MS = 20 * 60_000, LOCK_STALE_MS = 3 * 3600_000;

const sleep = ms => new Promise(done => setTimeout(done, ms));

/** The branch's newest commit in `git ls-remote` output, or "". */
export const headFrom = text => String(text).match(new RegExp(`^([0-9a-f]{40})\\s+refs/heads/${BRANCH}$`, "m"))?.[1] ?? "";
/** Build folders that can go: not the live one, not the newest other finished one (the rollback). Only commit-named folders. */
export function oldBuilds(builds, live) {
  const own = builds.filter(b => /^[0-9a-f]{7,40}$/.test(b.name) && b.name !== live);
  const rollback = own.filter(b => b.good).sort((a, b) => b.at - a.at)[0]?.name;
  return own.filter(b => b.name !== rollback).map(b => b.name);
}
/** Whether this commit may be built now: a commit that failed MAX_TRIES times waits for the next push. */
export const mayTry = (state, head) => state.done !== head && !(state.failed === head && (state.tries ?? 0) >= MAX_TRIES);

function log(text) { appendFileSync(join(HOST, "update.log"), `[${new Date().toISOString()}] ${text}\n`); }
const readState = () => { try { return JSON.parse(readFileSync(join(HOST, "update-state.json"), "utf8")); } catch { return {}; } };
const saveState = state => writeFileSync(join(HOST, "update-state.json"), JSON.stringify(state));
const livePath = () => readFileSync(join(HOST, "current.txt"), "utf8").trim();
function setLive(path) {
  writeFileSync(join(HOST, "current.next"), path, "ascii");
  renameSync(join(HOST, "current.next"), join(HOST, "current.txt"));
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 15 * 60_000, maxBuffer: 64e6, ...options });
  if (result.status !== 0) throw new Error(`${basename(command)} ${args[0]}: ${(result.error?.message ?? `${result.stderr}\n${result.stdout}`).trim().slice(-600)}`);
  return result.stdout;
}

function build(head, secrets) {
  const dir = join(BUILDS, head.slice(0, 7));
  if (existsSync(join(dir, ".vf-good"))) return dir;
  if (dir === livePath()) throw new Error("the live folder is never rebuilt");
  rmSync(dir, { recursive: true, force: true });
  // Only what a build needs: the server's secret key and worker token never reach install scripts or the build.
  const env = { ...process.env, npm_config_cache: join(CACHE, "npm"), PNPM_HOME: join(CACHE, "pnpm"), TEMP: join(CACHE, "tmp"), TMP: join(CACHE, "tmp"),
    VF_STANDALONE: "1", APP_ENV: "production", APP_URL: secrets.APP_URL, NEXT_PUBLIC_SUPABASE_URL: secrets.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secrets.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, NEXT_TELEMETRY_DISABLED: "1" };
  delete env.NODE_OPTIONS;
  run("git", ["clone", "--quiet", "-c", "core.autocrlf=false", "--depth", "30", "--branch", BRANCH, REPO, dir], { env });
  run("git", ["checkout", "--quiet", head], { cwd: dir, env });
  // Next only loads proxy.ts beside src/app; without it the posting-only copy would serve the web pages.
  if (!existsSync(join(dir, "src", "proxy.ts"))) copyFileSync(join(dir, "proxy.ts"), join(dir, "src", "proxy.ts"));
  const npx = join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
  const pnpm = args => run(process.execPath, [npx, "-y", PNPM, ...args], { cwd: dir, env });
  pnpm(["install", "--frozen-lockfile", "--store-dir", join(CACHE, "pnpm-store")]);
  pnpm(["exec", "next", "build"]);
  const standalone = join(dir, ".next", "standalone");
  cpSync(join(dir, ".next", "static"), join(standalone, ".next", "static"), { recursive: true });
  cpSync(join(dir, "public"), join(standalone, "public"), { recursive: true });
  return dir;
}

/** "" when the server at `base` answers as a posting-only host should, otherwise what is wrong. */
export async function problem(base, token, fetchImpl = fetch) {
  const status = (path, headers = {}) => fetchImpl(base + path, { headers, redirect: "manual", signal: AbortSignal.timeout(20_000) }).then(r => r.status, () => 0);
  // worker-files, not accounts: accounts also starts the background round ticks.
  const files = "/api/flow-worker/worker-files?have=none";
  for (const [path, headers, wanted] of [[files, { authorization: `Bearer ${token}` }, 200], [files, {}, 401], ["/", {}, 404], ["/login", {}, 404]]) {
    const got = await status(path, headers);
    if (got !== wanted) return `${path.split("?")[0]} ${headers.authorization ? "with" : "without"} token: ${got}, wanted ${wanted}`;
  }
  return "";
}
const running = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
/**
 * Lets the live server finish and stop by itself (drain.mjs): work after a reply, such as a round's replacement clip, was
 * cut off by a swap on 28 Dec 05:42. False when it did not get there in time; then it is asked no more and keeps serving.
 */
async function drainLive() {
  let pid = 0;
  try { pid = Number(readFileSync(join(HOST, "drain.ready"), "utf8")); } catch { /* started without drain.mjs */ }
  if (!pid || !running(pid)) { log("the live copy cannot drain, waiting 5 minutes instead"); await sleep(5 * 60_000); return true; }
  const file = join(HOST, "drain");
  writeFileSync(file, String(pid));
  log(`asked the live copy (pid ${pid}) to finish and stop`);
  for (const end = Date.now() + DRAIN_MS; Date.now() < end; await sleep(200)) if (!running(pid)) { rmSync(file, { force: true }); return true; }
  rmSync(file, { force: true });
  return false;
}
async function healthy(base, token, ms) {
  let last = "";
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) if (!(last = await problem(base, token))) return "";
  return last || "no answer";
}

async function testBuild(dir, token) {
  const out = openSync(join(HOST, "update-test.log"), "w");
  // Variables already set win over --env-file, so only the port differs from the live copy.
  const child = spawn(process.execPath, [`--env-file=${join(HOST, "post.env")}`, "server.js"],
    { cwd: join(dir, ".next", "standalone"), windowsHide: true, stdio: ["ignore", out, out], env: { ...process.env, PORT: "4000" } });
  try {
    const wrong = await healthy(TEST, token, 60_000);
    if (child.exitCode !== null) throw new Error(`test copy stopped (exit ${child.exitCode}), see update-test.log`);
    if (wrong) throw new Error(`test copy: ${wrong}`);
  } finally { child.kill(); }
}

/** True while a phone is posting. One tiny read, only while a finished build waits to go live. */
async function phoneBusy(secrets) {
  const response = await fetch(`${secrets.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/phone_post_jobs?select=id&status=eq.RUNNING&limit=1`,
    { headers: { apikey: secrets.SUPABASE_SECRET_KEY }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  return response?.ok ? (await response.json()).length > 0 : true; // unknown counts as busy
}

/** Stops the runner loop and its server (matched by their own command lines), then starts the runner again. */
function restartLive() {
  const script = `$p = Get-CimInstance Win32_Process; $p | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*D:\\vf-host\\start-post.cmd*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force };`
    + ` $p | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*--env-file=D:\\vf-host\\post.env*server.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
  try { run("schtasks.exe", ["/run", "/tn", TASK]); } catch (error) {
    log(`the runner's task did not start, starting it directly: ${error.message}`);
    spawn("wscript.exe", [join(HOST, "run-post-hidden.vbs")], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  }
}

function cleanUp() {
  const live = basename(livePath());
  const builds = readdirSync(BUILDS, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => {
    const good = join(BUILDS, e.name, ".vf-good");
    return { name: e.name, good: existsSync(good), at: existsSync(good) ? statSync(good).mtimeMs : 0 };
  });
  for (const name of oldBuilds(builds, live)) rmSync(join(BUILDS, name), { recursive: true, force: true });
}

async function main() {
  if (existsSync(join(HOST, "OFF"))) return;
  const lock = join(HOST, "update.lock");
  if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { force: true });
  try { writeFileSync(lock, String(process.pid), { flag: "wx" }); } catch { return; } // another run is at work
  try {
    const head = headFrom(run("git", ["ls-remote", REPO, `refs/heads/${BRANCH}`], { timeout: 60_000 }));
    const state = readState();
    if (!head || !mayTry(state, head)) return;
    const before = livePath();
    if (before === join(BUILDS, head.slice(0, 7))) { writeFileSync(join(before, ".vf-good"), head); saveState({ done: head }); return; }
    const secrets = parseEnv(readFileSync(join(HOST, "post.env"), "utf8")), token = secrets.FLOW_WORKER_TOKEN;
    try {
      log(`new version ${head.slice(0, 7)}, live is ${basename(before)}`);
      const dir = build(head, secrets);
      await testBuild(dir, token);
      writeFileSync(join(dir, ".vf-good"), head);
      log("built and tested, waiting for phone jobs");
      for (const end = Date.now() + JOB_WAIT_MS; Date.now() < end && await phoneBusy(secrets);) await sleep(20_000);
      if (existsSync(join(HOST, "OFF"))) { log("switched off before the swap"); return; }
      let wrong = "";
      if (!await drainLive()) { log("the live copy was never quiet, trying again at the next check"); return; }
      try { setLive(dir); restartLive(); wrong = await healthy(LIVE, token, 60_000); } catch (error) { wrong = error.message; }
      if (wrong) {
        setLive(before);
        restartLive();
        throw new Error(`after the swap: ${wrong}; back on ${basename(before)} (${await healthy(LIVE, token, 60_000) || "it answers"})`);
      }
      writeFileSync(join(before, ".vf-good"), "was live");
      saveState({ done: head });
      log(`live: ${head.slice(0, 7)}`);
    } catch (error) {
      saveState({ ...state, failed: head, tries: state.failed === head ? (state.tries ?? 0) + 1 : 1 });
      log(`FAILED ${head.slice(0, 7)}: ${error.message}`);
      return;
    }
    try { cleanUp(); } catch (error) { log(`old builds not removed: ${error.message}`); }
  } finally { rmSync(lock, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main().catch(error => { log(`FAILED: ${error.message}`); process.exitCode = 1; });
