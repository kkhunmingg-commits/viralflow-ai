"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

// 4 Dec (Vercel Hobby free quota): every check is a paid function call; 4 s polling alone used ~15 calls/min per open tab.
// 14 Dec: 60 s (a re-render of a heavy page costs far more than the check itself).
const FAST_MS = 60000, SLOW_MS = 60000;

/**
 * Keeps signed-in pages current without a manual reload where it is cheap: checks a tiny fingerprint of the owner's data
 * when the page opens and whenever the tab or window comes back to the front (or the network returns), and re-renders
 * the server parts only if it changed. Since 20 Dec there is no timed check (Vercel Hobby free quota).
 */
export function LiveRefresh() {
  const router = useRouter();
  const version = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false, timer: ReturnType<typeof setTimeout> | undefined, failures = 0, inFlight = false, checkedAt = 0;
    const schedule = (ms: number) => { clearTimeout(timer); if (!cancelled) timer = setTimeout(check, ms); };
    async function check() {
      if (cancelled) return;
      // 20 Dec (Vercel Hobby free quota): only while someone is looking at this window. A tab left open in a window behind
      // others counts as "visible" and kept re-rendering heavy pages all day.
      // 20 Dec, later (Lucky: no self-updating pages until the PC programs stop going through Vercel): no timer at all.
      // A page checks once when it opens and again whenever its tab or window comes back to the front.
      if (document.visibilityState !== "visible" || !document.hasFocus() || inFlight) return;
      // 25 Dec (Vercel Hobby free CPU): windows switching back and forth (tabs the extension opens) checked every few
      // seconds; a check within a minute of the last good one is skipped.
      // 25 Dec, later: 3 min (71 checks in 6 h during auto-post).
      if (!failures && Date.now() - checkedAt < 180_000) return;
      inFlight = true;
      try {
        const response = await fetch("/api/live/version", { cache: "no-store" });
        if (!response.ok) throw new Error(String(response.status));
        const { version: next } = await response.json() as { version?: string };
        failures = 0; checkedAt = Date.now();
        if (next && version.current !== null && next !== version.current) router.refresh();
        if (next) version.current = next;
      } catch { failures++; }
      finally { inFlight = false; }
      // Only a failed check is tried again (once a minute while the window stays in front).
      if (failures) schedule(Math.max(FAST_MS, SLOW_MS));
    }
    const resume = (event?: Event) => {
      if (document.visibilityState !== "visible") return;
      // pageshow also fires on the first load; only a page restored from the back/forward cache is stale.
      if (event instanceof PageTransitionEvent) { if (!event.persisted) return; router.refresh(); }
      // 20 Dec: coming back to the tab or window checks the fingerprint at once and re-renders only if something changed
      // (a re-render on every window switch cost more than the check).
      schedule(0);
    };
    schedule(0);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);
    return () => {
      cancelled = true; clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
    };
  }, [router]);

  return null;
}
