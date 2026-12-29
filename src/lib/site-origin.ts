/**
 * The address the person's browser sees. On Vercel that is the request's own address. The copy of the website on the
 * owner's PC (29 Dec 2026, deploy/posting-host/README.md) sits behind Tailscale Funnel, where Next only knows
 * http://localhost:3998, so origin checks and redirects use VF_SITE_ORIGIN there.
 *
 * 30 Dec: a phone on the USB cable (or the PC itself) opens that copy as http://localhost:3000 (the one Supabase already
 * accepts after sign-in) or :3998. The request's host headers tell which; only this list is taken, so a made-up Host never
 * becomes a redirect target.
 */
const ON_THE_PC = ["localhost:3000", "localhost:3998"];
export function siteOrigin(request: { url: string; headers?: { get(name: string): string | null } }) {
  const own = process.env.VF_SITE_ORIGIN;
  if (!own) return new URL(request.url).origin;
  // A proxy in front (the Funnel) names the address it was asked for in X-Forwarded-Host.
  const host = request.headers?.get("x-forwarded-host") ?? request.headers?.get("host");
  return host && ON_THE_PC.includes(host) ? `http://${host}` : new URL(own).origin;
}
