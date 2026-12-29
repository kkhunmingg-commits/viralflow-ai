import assert from "node:assert/strict";
import http from "node:http";
import { test } from "vitest";
import { door, homeAddress, isHome, portFor, sameNet } from "./lan-door.mjs";

const SITE = "luck.example.ts.net";
const listen = server => new Promise(done => server.listen(0, "127.0.0.1", () => done(server.address().port)));

test("the posting calls go to the posting copy, the rest to the website", () => {
  assert.equal(portFor("/api/flow-worker/tick"), 3999);
  assert.equal(portFor("/api/social-post/browser?x=1"), 3999);
  for (const url of ["/", "/login", "/api/flow-workers", "/api/flow-installer?os=win"]) assert.equal(portFor(url), 3998);
});
test("only this home network", () => {
  assert.ok(isHome("192.168.1.33") && !isHome("0.0.0.0") && !isHome("100.74.151.75") && !isHome(""));
  assert.ok(sameNet("::ffff:192.168.1.40", "192.168.1.33"));
  for (const ip of ["192.168.2.40", "8.8.8.8", undefined]) assert.ok(!sameNet(ip, "192.168.1.33"));
});
test("the home address is read from the named network card, never from another one", () => {
  const all = { Ethernet: [{ family: "IPv6", address: "fe80::1" }, { family: "IPv4", address: "192.168.1.40" }], Tailscale: [{ family: "IPv4", address: "100.74.151.75" }] };
  assert.equal(homeAddress("Ethernet", all), "192.168.1.40");
  for (const card of ["Tailscale", "Wi-Fi", ""]) assert.equal(homeAddress(card, all), "");
});
test("passes a request on with the site's own address, and turns away others", async () => {
  let seen;
  const copy = http.createServer((q, r) => { let body = ""; q.on("data", d => body += d).on("end", () => { seen = { url: q.url, headers: q.headers, body }; r.writeHead(303, { location: "/next", "set-cookie": ["a=1", "b=2"] }); r.end("ok"); }); });
  const target = await listen(copy);
  const handle = door({ site: SITE, own: "192.168.1.33", target: () => target });
  let from = "192.168.1.40";
  const front = http.createServer((q, r) => { Object.defineProperty(q.socket, "remoteAddress", { value: from, configurable: true }); handle(q, r); });
  const port = await listen(front);
  const ask = (host, headers = {}) => new Promise((done, fail) => { const q = http.request({ host: "127.0.0.1", port, method: "POST", path: "/login?a=1", headers: { host, ...headers }, agent: false }, r => { r.resume(); r.on("end", () => done(r)); }); q.on("error", fail); q.end("hello"); });
  const answer = await ask(SITE, { "x-forwarded-host": "evil.example" });
  assert.equal(answer.statusCode, 303);
  assert.equal(answer.headers.location, "/next");
  assert.deepEqual(answer.headers["set-cookie"], ["a=1", "b=2"]);
  assert.equal(seen.body, "hello");
  assert.equal(seen.url, "/login?a=1");
  assert.equal(seen.headers["x-forwarded-host"], SITE);
  assert.equal(seen.headers["x-forwarded-for"], "192.168.1.40");
  assert.equal((await ask("evil.example")).statusCode, 421);
  from = "8.8.8.8";
  assert.equal((await ask(SITE)).statusCode, 403);
  copy.close(); copy.closeAllConnections();
  assert.equal((from = "192.168.1.40", await ask(SITE)).statusCode, 502);
  front.close();
});
