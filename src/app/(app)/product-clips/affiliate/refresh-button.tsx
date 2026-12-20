"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 10 Dec (Lucky: prices and promotions change all the time): read the TikTok showcase again now, without queueing clips.
 * The ViralFlow extension in this Chrome does the read and reloads the page when it is done; nothing runs on the server.
 * 11 Dec (Lucky: "why doesn't the product page update by itself"): the read also starts by itself when this page is open
 * and the last read is older than AUTO_HOURS (at most once per AUTO_HOURS per browser: no loop, no polling), and a read
 * that never finishes (extension reloaded, TikTok not signed in) gives the button back instead of spinning for ever.
 */
// 15 Dec (Lucky: "every hour"): the extension opens this page hourly with ?autopull=1 (a background tab); a page opened by
// hand reads by itself after 6 hours as before.
const AUTO_HOURS = 6, HOURLY_MS = 50 * 60_000, GIVE_UP_MS = 8 * 60_000, AUTO_KEY = "vf-auto-showcase-at";

export function RefreshButton({ lastPull, lastPullAt }: { lastPull: string | null; lastPullAt?: string | null }) {
  const [state, setState] = useState<"idle" | "busy" | "missing" | "stuck">("idle");
  const [progress, setProgress] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const timer = useRef<number | null>(null);

  const refresh = useCallback((byItself = false) => {
    const showcase = document.getElementById("vf-tt-showcase") as HTMLButtonElement | null;
    if (document.documentElement.dataset.vfExtension !== "1" || !showcase || showcase.disabled) { if (!byItself) setState("missing"); return false; }
    setState("busy"); setAuto(byItself); setProgress(null);
    showcase.click();
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("stuck"), GIVE_UP_MS);
    return true;
  }, []);

  // What the extension reports (pages read, products saved) shows under the button.
  useEffect(() => {
    const el = document.getElementById("vf-tt-status");
    if (!el) return;
    const watch = new MutationObserver(() => { const text = el.textContent?.trim(); if (text) setProgress(text); });
    watch.observe(el, { childList: true, characterData: true, subtree: true });
    return () => { watch.disconnect(); if (timer.current) window.clearTimeout(timer.current); };
  }, []);

  // 17 Dec (Lucky): no reading by itself any more (no hourly, no on page open): Start reads the products before each new run.
  void lastPullAt; void AUTO_HOURS; void HOURLY_MS;
  // 20 Dec (Lucky: "ค้นหาใหม่ก่อนเริ่มแต่ละรอบ"): the extension opens this page with ?autopull=1 before a round of the
  // multi-account auto-post; it reads once (the reload after the read does not start another).
  useEffect(() => {
    if (new URLSearchParams(location.search).get("autopull") !== "1" || sessionStorage.getItem(AUTO_KEY)) return;
    let tries = 0;
    const id = window.setInterval(() => {
      if (refresh(true) || ++tries > 15) { window.clearInterval(id); if (tries <= 15) sessionStorage.setItem(AUTO_KEY, String(Date.now())); }
    }, 1000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const note = state === "missing" ? "ใช้ได้ใน Chrome ที่มีส่วนขยาย ViralFlow และล็อกอิน TikTok ไว้ (ลองรีเฟรชหน้านี้แล้วกดอีกครั้ง)"
    : state === "stuck" ? "อ่านไม่เสร็จใน 8 นาที: รีเฟรชหน้านี้แล้วกดใหม่ (ถ้าเพิ่งอัปเดตส่วนขยาย ต้องรีเฟรชหน้าก่อน) และเช็กว่าล็อกอิน TikTok ใน Chrome นี้"
    : state === "busy" ? `${auto ? "อ่านสินค้าใหม่ก่อนรอบโพสต์ออโต้ · " : ""}${progress ?? "อย่าปิดหน้านี้ เสร็จแล้วหน้าจะโหลดใหม่เอง"}`
    : lastPull ? `ข้อมูลล่าสุด ${lastPull} · อัปเดตเองทุกครั้งที่กดเริ่มทำคลิปใหม่` : "ยังไม่เคยอ่านโชว์เคส";
  return <div className="aff-refresh">
    <button type="button" className="aff-btn ghost" onClick={() => refresh()} disabled={state === "busy"}>
      {state === "busy" ? "กำลังอ่านราคาล่าสุด… (ประมาณ 3 นาที)" : "↻ อัปเดตราคาและโปรเดี๋ยวนี้"}</button>
    <span className="aff-muted">{note}</span>
  </div>;
}
