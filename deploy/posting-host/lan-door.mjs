// A way in from the owner's own home network, straight to this PC (30 Dec 2026: the public Funnel addresses stopped
// answering, and the owner wants no other service in between). Same address and same split as the Funnel:
// https://luck.tail831301.ts.net, with the certificate Tailscale already issues for this PC. A computer at home reaches it
// because its hosts file points that name at this PC's home address; the certificate proves that it is this PC.
// It answers only on the home address of the network card named in D:\vf-host\lan\lan.txt (such as "Ethernet"), and only
// to devices on that network. See README.md.
//
// Off switch: a file named OFF in D:\vf-host\lan.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const HOST = process.env.VF_MAIN_DIR || "D:\\vf-host", LAN = join(HOST, "lan");
const TAILSCALE = process.env.VF_TAILSCALE || "C:\\Program Files\\Tailscale\\tailscale.exe";
const POSTING = /^\/api\/(flow-worker|social-post\/browser)([/?]|$)/;
const read = path => { try { return readFileSync(path, "utf8").trim(); } catch { return ""; } };
const log = text => console.log(`${new Date().toISOString()} ${text}`);

/** Which copy answers: the posting calls 3999, everything else the website on 3998 (as the Funnel does). */
export const portFor = url => POSTING.test(url) ? 3999 : 3998;
/** Only a home address, and only visitors from the same /24. */
export const isHome = ip => /^(192\.168\.\d{1,3}|10\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3})\.\d{1,3}$/.test(ip);
export const sameNet = (visitor, own) => { const ip = String(visitor).replace(/^::ffff:/, ""); return isHome(ip) && ip.split(".").slice(0, 3).join() === own.split(".").slice(0, 3).join(); };

/** This PC's address on that card now: the router gives it and can change it. */
export const homeAddress = (card, all = networkInterfaces()) => (all[card] ?? []).find(a => a.family === "IPv4" && isHome(a.address))?.address ?? "";

export function door({ site, own, target = portFor }) {
  return (request, response) => {
    const no = (status, text) => { response.writeHead(status, { "content-type": "text/plain", "cache-control": "no-store" }); response.end(text); };
    if (!sameNet(request.socket.remoteAddress, own)) return no(403, "home network only");
    if (String(request.headers.host).replace(/:443$/, "") !== site) return no(421, "wrong address");
    const headers = { ...request.headers, "x-forwarded-host": site, "x-forwarded-proto": "https", "x-forwarded-for": String(request.socket.remoteAddress).replace(/^::ffff:/, "") };
    const onward = http.request({ host: "127.0.0.1", port: target(request.url), method: request.method, path: request.url, headers }, answer => {
      response.writeHead(answer.statusCode, answer.rawHeaders);
      answer.pipe(response);
      answer.once("error", () => response.destroy());
    });
    onward.once("error", () => response.headersSent ? response.destroy() : no(502, "the ViralFlow copy on this PC does not answer"));
    response.once("close", () => { if (!response.writableFinished) onward.destroy(); });
    request.pipe(onward);
  };
}

async function main() {
  const card = read(join(LAN, "lan.txt")), own = homeAddress(card), site = new URL(read(join(HOST, "web", "site.txt"))).host;
  if (!own) throw new Error(`no home address on the network card "${card}" (lan\\lan.txt)`);
  const cert = join(LAN, "site.crt"), key = join(LAN, "site.key");
  // Tailscale answers from its own store and renews the certificate itself when it gets old.
  const renew = () => promisify(execFile)(TAILSCALE, ["cert", "--cert-file", cert, "--key-file", key, site], { windowsHide: true, timeout: 120_000 });
  await renew().catch(error => { if (!existsSync(cert)) throw error; log("certificate not renewed, using the one here"); });
  const secure = () => ({ cert: readFileSync(cert), key: readFileSync(key) });
  const server = https.createServer(secure(), door({ site, own }));
  setInterval(() => renew().then(() => server.setSecureContext(secure())).catch(() => log("certificate not renewed, trying again tomorrow")), 24 * 3600_000).unref();
  // The task starts it again after the address changed, the network came back, or OFF was taken away.
  server.once("error", error => { log(`stopped: ${error.code ?? error.message}`); process.exit(1); });
  setInterval(() => { if (existsSync(join(LAN, "OFF"))) { log("OFF"); process.exit(0); }
    if (homeAddress(card) !== own) { log("the home address changed, starting again"); process.exit(1); } }, 10_000);
  if (existsSync(join(LAN, "OFF"))) process.exit(0);
  server.listen(443, own, () => log(`open at https://${site} on ${own}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
