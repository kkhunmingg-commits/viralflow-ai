/**
 * The address the person's browser sees. On Vercel that is the request's own address. The copy of the website on the
 * owner's PC (29 Dec 2026, deploy/posting-host/README.md) sits behind Tailscale Funnel, where Next only knows
 * http://localhost:3998, so origin checks and redirects use VF_SITE_ORIGIN there.
 */
export function siteOrigin(request: { url: string }) {
  const own = process.env.VF_SITE_ORIGIN;
  return own ? new URL(own).origin : new URL(request.url).origin;
}
