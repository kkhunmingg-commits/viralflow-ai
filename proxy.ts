import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // 4 Dec (Vercel Hobby free quota): every request this matches is one more function call. Static files, the PC
    // workers' bearer-token APIs, the OBS overlay and the routes polled all day (they read the sign-in cookie themselves)
    // skip it.
    "/((?!_next/static|_next/image|favicon\\.ico|sw\\.js|manifest\\.webmanifest|offline\\.html|live-overlay|api/live-worker|api/flow-worker|api/multi-account/tick|api/operations/recovery|api/live/version|api/praew-live|api/social-post/browser|api/tiktok-shop/live-basket|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|mp4|js|css|txt|woff|woff2|zip)$).*)",
  ],
};

