import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";

const publicPaths = new Set(["/", "/login", "/terms", "/privacy", "/review-guide", "/product-guide", "/support", "/tiktokjKFfcToXhtvp5qMnaP1tS1Uaj2Ydn9Aj.txt", "/manifest.webmanifest", "/sw.js", "/offline.html"]);
// A hidden menu is not access control. These internal pages need a trusted
// server-managed role in app_metadata, never user_metadata.
const diagnosticPages = [
  "/analytics", "/auto/runs",
];
/**
 * 30 Dec (Lucky: the phone's "รายได้" tab opened the home page): every owner's own income page and the report upload it
 * links to. Both read and write only the signed-in owner's rows (owner_id = the user); the rest of /analytics stays internal.
 */
const ownerAnalyticsPages = new Set(["/analytics/finance", "/analytics/import"]);
export function isDiagnosticPage(pathname: string) {
  if (ownerAnalyticsPages.has(pathname.replace(/\/+$/, ""))) return false;
  return diagnosticPages.some((route) => pathname === route || pathname.startsWith(`${route}/`));
}

export async function updateSession(request: NextRequest) {
  // Skip cookie auth for these routes; the handler checks a server-only bearer secret.
  if (["/api/operations/recovery", "/api/multi-account/tick"].includes(request.nextUrl.pathname)
    || request.nextUrl.pathname.startsWith("/api/flow-worker/")) return NextResponse.next({ request });
  // The "ส่งเข้า ViralFlow" bookmark posts from a shop's page (no sign-in cookie); the handler checks origin and sign-in itself.
  if (request.nextUrl.pathname === "/api/product-capture" && request.method === "POST") return NextResponse.next({ request });
  // OBS on the home PC loads the live overlay with no sign-in; its handlers check the secret in the link.
  if (request.nextUrl.pathname === "/live-overlay" || request.nextUrl.pathname.startsWith("/live-overlay/")) return NextResponse.next({ request });
  // Install files must load signed out and fast (the phone fetches them before login).
  if (["/manifest.webmanifest", "/sw.js", "/offline.html"].includes(request.nextUrl.pathname)) return NextResponse.next({ request });
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet, headersToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
          Object.entries(headersToSet).forEach(([key, value]) =>
            response.headers.set(key, value),
          );
        },
      },
    },
  );

  const { data } = await supabase.auth.getClaims();
  const pathname = request.nextUrl.pathname;
  const isPublic = publicPaths.has(pathname) || pathname.startsWith("/auth/");

  if (!data?.claims && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  if (data?.claims && pathname === "/login") {
    return NextResponse.redirect(new URL("/auto", request.url));
  }

  if (data?.claims && isDiagnosticPage(pathname)) {
    const metadata = (data.claims as { app_metadata?: { viralflow_role?: unknown } }).app_metadata;
    if (metadata?.viralflow_role !== "admin" && metadata?.viralflow_role !== "developer") {
      return NextResponse.redirect(new URL("/auto", request.url));
    }
  }

  return response;
}

