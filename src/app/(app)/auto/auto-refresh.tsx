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
    const timer = window.setInterval(refresh, 60_000); // 4 Dec: slower polling keeps Vercel Hobby inside its free quota.
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  return null;
}
