"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Refresh read-only server data while this Control Center tab is visible. */
export function AutoRefresh() {
  const router = useRouter();

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    // 30 Dec (Supabase free log allowance; every refresh reads the whole page's data again): every 3 minutes, and only
    // while this window is the one in use. Coming back to the tab still refreshes at once.
    const timer = window.setInterval(() => { if (document.hasFocus()) refresh(); }, 180_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  return null;
}
