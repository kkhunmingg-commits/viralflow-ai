"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";

/** 25 Dec (Lucky: the cable is in but the page keeps saying it is not): reads the page's data again, only when pressed. */
export function RecheckButton({ className = "aff-btn ghost" }: { className?: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return <button type="button" className={className} disabled={busy} onClick={() => start(() => router.refresh())}>{busy ? "กำลังเช็ค…" : "↻ เช็คการเชื่อมต่ออีกครั้ง"}</button>;
}
