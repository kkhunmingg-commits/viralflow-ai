import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { sharedState } from "@/lib/shared-state";
import { createAdminClient } from "@/lib/supabase/admin";
import { askGate } from "./phone-memory";

/** The phone server that runs without the PC (deploy/phone-server), when there is one: a phone is given its address first. */
const phoneServer = () => { try { const url = new URL(process.env.PHONE_SERVER_URL ?? ""); return url.protocol === "https:" ? url.href.replace(/\/$/, "") : ""; } catch { return ""; } };

/**
 * 30 Dec: ViralFlow Phone, the app that posts from the phone itself. phone-pair trades a code from /phones for the phone's own
 * token; with that token only the calls in phone-app.ts work. null: a computer is calling, go on as before.
 */
export async function phoneApp(request: Request, action: string, { headers, known, home, gone = 404 }: { headers: Record<string, string>; known: ReadonlySet<string>; /** An owner's posting host. */ home: (owner: string) => string; /** On the phone server a 404 makes the app ask the next address, so it says 410. */ gone?: 404 | 410 }) {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  const pairing = request.method === "POST" && action === "phone-pair";
  if (!pairing && !(request.headers.get("authorization") ?? "").startsWith("Bearer vfp_")) return null;
  try {
    const { authorizePhone, pairPhone, phoneHash, phonePairSchema } = await import("@/features/phone-usb/phone-auth");
    if (pairing) {
      const { enforceRateLimit } = await import("@/lib/security/rate-limit");
      const from = createHash("sha256").update((request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim()).digest("hex");
      await enforceRateLimit({ scope: "phone-pair", keyHash: from, limit: 10, windowSeconds: 60 });
      const input = phonePairSchema.parse(await request.json().catch(() => null)), admin = createAdminClient();
      const paired = await pairPhone(admin, input);
      if (!paired) return reply({ error: "code_not_valid" }, gone);
      // On the /phones list at once, where the owner fills in its accounts or takes it off again.
      const { syncPhoneDevices } = await import("@/features/phone-usb/service");
      await syncPhoneDevices(admin, paired.owner, [{ serial: input.serial, model: input.model ?? null, connected: true }], new Date(), input.serial);
      const { siteOrigin } = await import("@/lib/site-origin");
      // The app shows which account it was paired with. Only a caller that held a working code gets here.
      const account = (await admin.auth.admin.getUserById(paired.owner).catch(() => null))?.data.user?.email ?? null;
      return reply({ token: paired.token, account, addresses: [...new Set([phoneServer(), home(paired.owner), siteOrigin(request)].filter(address => address.startsWith("https:")))] });
    }
    // 2 Jan: with several servers, "nothing new" is one small database call (phone-memory.ts).
    const hash = sharedState() && request.method === "GET" && action === "phone-state" ? phoneHash(request) : null;
    const asked = hash ? await askGate(createAdminClient(), hash) : null;
    if (asked?.quiet) return reply({ phoneLive: asked.live, jobs: [] });
    const phone = await authorizePhone(request, createAdminClient);
    if (!phone) return reply({ error: "unauthorized" }, 401);
    // 31 Dec: a clip a computer made for this phone's plan, from the PC's own disk (phone-files.ts).
    if (request.method === "GET" && action === "phone-file") {
      const jobId = z.uuid().parse(new URL(request.url).searchParams.get("jobId"));
      const file = await (await import("@/features/phone-usb/phone-practice")).keepClipFile(createAdminClient(), phone, jobId);
      return file ? new Response(new Uint8Array(file), { headers: { ...headers, "Content-Type": "video/mp4", "Content-Length": String(file.byteLength) } }) : reply({ error: "not_found" }, gone);
    }
    if (action === "phone-plan") {
      const { ownPlan, ownPlanSchema, changeOwnPlan } = await import("@/features/phone-usb/own-plan"), admin = createAdminClient();
      return reply(request.method === "POST" ? await changeOwnPlan(admin, phone, ownPlanSchema.parse(await request.json().catch(() => null))) : await ownPlan(admin, phone));
    }
    const { phoneAppCall, phoneAppState } = await import("@/features/phone-usb/phone-app");
    const answer = request.method === "GET"
      ? action === "phone-state" ? await phoneAppState(createAdminClient(), phone, Number(request.headers.get("x-phone-agent")) || 0, Date.now(), /\bmetaCheck\b/.test(request.headers.get("x-phone-kinds") ?? ""), /\bkeepClip\b/.test(request.headers.get("x-phone-kinds") ?? ""), sharedState() ? asked?.gate ?? null : undefined) : { body: { error: "forbidden" }, status: 403 }
      : await phoneAppCall(createAdminClient(), phone, action, await request.json().catch(() => ({})));
    return reply(answer.body, answer.status);
  } catch (error) {
    if (error && typeof error === "object" && "issues" in error) return reply({ error: "invalid_request" }, 400);
    if (error instanceof Error && error.name === "RequestSecurityError") return reply({ error: "too_many" }, 429);
    const code = error instanceof Error ? error.message : "";
    if (known.has(code)) return reply({ error: code }, 409);
    console.error("[phone] call failed", action, error);
    return reply({ error: "server_error" }, 500);
  }
}
