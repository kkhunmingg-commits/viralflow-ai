import { phoneApp } from "@/features/phone-usb/phone-route";

/**
 * 2 Jan 2027: the phone calls of /api/flow-worker as a Supabase Edge Function, for phones while the PC is off. The same code as on
 * the PC (phone-route.ts); build.mjs makes one file of it. Address: <project>/functions/v1/phone/api/flow-worker/<call>.
 * It takes phone tokens (vfp_...) only: no computer, no website, no clip files.
 */
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const known = new Set(["PHONE_JOB_NOT_FOUND", "CLIP_NOT_IN_LIBRARY", "VIDEO_UNAVAILABLE", "PHONE_NOT_PAIRED", "PHONE_LIVE", "PHONE_ACCOUNT_UNKNOWN", "PLAN_RUNNING", "PLAN_LIVE_CHANGED", "BUSY_TRY_AGAIN"]);
const CALLS = new Set(["phone-pair", "phone-state", "phone-devices", "phone-job", "phone-clip", "phone-hold", "phone-check", "phone-dump", "phone-file", "phone-plan"]);
const home = (owner: string) => { const only = (process.env.POSTING_HOST_OWNERS ?? "").split(",").filter(Boolean); return !only.length || only.includes(owner) ? process.env.POSTING_HOST ?? "" : ""; };

export async function handle(request: Request): Promise<Response> {
  const call = /\/api\/flow-worker\/([a-z-]{1,40})$/.exec(new URL(request.url).pathname)?.[1] ?? "";
  // 404: this address does not serve it, the app asks its next one.
  if (!CALLS.has(call) || !["GET", "POST"].includes(request.method)) return Response.json({ error: "not_found" }, { status: 404, headers });
  return await phoneApp(request, call, { headers, known, home, gone: 410 }) ?? Response.json({ error: "unauthorized" }, { status: 401, headers });
}
const deno = (globalThis as { Deno?: { serve(options: object, handler: typeof handle): unknown } }).Deno;
deno?.serve(process.env.PHONE_SERVER_PORT ? { port: Number(process.env.PHONE_SERVER_PORT) } : {}, handle);
