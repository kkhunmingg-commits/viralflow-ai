// Loaded into the posting copy on the owner's PC (node --import, see README.md). Windows cannot ask a process to finish
// and stop, so a swap used to cut off whatever the server was doing. When D:\vf-host\drain names this process, it runs
// Next's own shutdown, which takes no new requests, finishes the open ones and their after() work, and only then exits.
// That is what protects the work. The short pause before it only keeps the time without a server short.
import diagnostics from "node:diagnostics_channel";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HOST = process.env.VF_HOST_DIR || "D:\\vf-host";
const CHECK_MS = 1000;
/** 28 Dec: was a whole quiet minute, which a busy night did not give for half an hour. */
const QUIET_MS = Number(process.env.VF_QUIET_MS || 5000);
/** After this long without such a pause it stops anyway: Next's shutdown finishes what is still going on. */
const PATIENT_MS = Number(process.env.VF_PATIENT_MS || 5 * 60_000);

let open = 0, last = Date.now(), askedAt = 0;
const touch = () => { last = Date.now(); };
diagnostics.subscribe("http.server.request.start", ({ response }) => { open++; touch(); response.once("close", () => { open--; touch(); }); });
// Work after a reply (after()) shows as calls to the database and storage.
for (const name of ["create", "trailers", "error"]) diagnostics.subscribe(`undici:request:${name}`, touch);

const asked = () => { try { return readFileSync(join(HOST, "drain"), "utf8").trim() === String(process.pid); } catch { return false; } };
const timer = setInterval(() => {
  if (!asked()) { askedAt = 0; return; }
  askedAt ||= Date.now();
  const quiet = open === 0 && Date.now() - last >= QUIET_MS;
  if (!quiet && Date.now() - askedAt < PATIENT_MS) return;
  clearInterval(timer);
  console.log(`[drain] ${new Date().toISOString()} ${quiet ? "quiet" : `still busy (${open} open)`}, finishing and stopping (pid ${process.pid})`);
  process.emit("SIGTERM", "SIGTERM");
}, CHECK_MS);
timer.unref();

// Tells update-host.mjs that this process understands the drain file.
try { writeFileSync(join(HOST, "drain.ready"), String(process.pid)); rmSync(join(HOST, "drain"), { force: true }); } catch (error) { console.error("[drain]", error); }
