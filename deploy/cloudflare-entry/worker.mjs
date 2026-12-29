/**
 * 30 Dec 2026: a second way in to the copies on the owner's PC, next to Tailscale Funnel (whose public addresses did not
 * open from the owner's home internet). https://viralflow.<account>.workers.dev passes each request through a Cloudflare
 * Tunnel to the PC: the posting calls to 127.0.0.1:3999, everything else to the website on 127.0.0.1:3998, the same split
 * as the Funnel. It keeps nothing and decides nothing; sign-in and the worker token are checked on the PC as before.
 */
const POSTING = /^\/api\/(flow-worker|social-post\/browser)(\/|$)/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url), posting = POSTING.test(url.pathname);
    const headers = new Headers(request.headers);
    // The app tells from these which of its own addresses it was opened on (src/lib/site-origin.ts). Set here, never taken
    // from the visitor.
    headers.set("x-forwarded-host", url.host);
    headers.set("x-forwarded-proto", "https");
    headers.set("x-forwarded-for", request.headers.get("cf-connecting-ip") ?? "");
    try {
      return await (posting ? env.POSTING : env.WEBSITE).fetch(`http://127.0.0.1:${posting ? 3999 : 3998}${url.pathname}${url.search}`,
        { method: request.method, headers, body: request.body, redirect: "manual" });
    } catch {
      return new Response("The ViralFlow PC does not answer right now.", { status: 503, headers: { "cache-control": "no-store", "retry-after": "30" } });
    }
  },
};
