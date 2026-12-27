// Loaded into the posting copy on the owner's PC (node --import, see README.md). Windows cannot ask a process to finish
// and stop, so a swap used to cut off whatever the server was doing. When D:\vf-host\drain names this process, it waits for
// a quiet minute and then runs Next's own shutdown, which finishes open requests and their after() work before it exits.
import diagnostics from "node:diagnostics_channel";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HOST = process.env.VF_HOST_DIR || "D:\\vf-host";
const CHECK_MS = 2000, QUIET_MS = Number(process.env.VF_QUIET_MS || 60_000);
/** After this long without a quiet minute, a short pause is enough: Next's shutdown still finishes the work itself. */
const PATIENT_MS = Number(process.env.VF_PATIENT_MS || 30 * 60_000);

let open = 0, last = Date.now(), askedAt = 0;
const touch = () => { last = Date.now(); };
diagnostics.subscribe("http.server.request.start", ({ response }) => { open++; touch(); response.once("close", () => { open--; touch(); }); });
// Work after a reply (after()) shows as calls to the database and storage.
for (const name of ["create", "trailers", "error"]) diagnostics.subscribe(`undici:request:${name}`, touch);

const asked = () => { try { return readFileSync(join(HOST, "drain"), "utf8").trim() === String(process.pid); } catch { return false; } };
const timer = setInterval(() => {
  if (!asked()) { askedAt = 0; return; }
  askedAt ||= Date.now();
  if (open > 0 || Date.now() - last < (Date.now() - askedAt > PATIENT_MS ? Math.min(5000, QUIET_MS) : QUIET_MS)) return;
  clearInterval(timer);
  console.log(`[drain] quiet, finishing and stopping (pid ${process.pid})`);
  process.emit("SIGTERM", "SIGTERM");
}, Math.min(CHECK_MS, QUIET_MS));
timer.unref();

// Tells update-host.mjs that this process understands the drain file.
try { writeFileSync(join(HOST, "drain.ready"), String(process.pid)); rmSync(join(HOST, "drain"), { force: true }); } catch (error) { console.error("[drain]", error); }
