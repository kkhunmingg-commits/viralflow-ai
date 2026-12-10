"use client";

import { useState } from "react";

/**
 * 10 Dec (Lucky: prices and promotions change all the time): read the TikTok showcase again now, without queueing clips.
 * The ViralFlow extension in this Chrome does the read and reloads the page when it is done; nothing runs on the server.
 */
export function RefreshButton({ lastPull }: { lastPull: string | null }) {
  const [state, setState] = useState<"idle" | "busy" | "missing">("idle");
  const refresh = () => {
    const showcase = document.getElementById("vf-tt-showcase") as HTMLButtonElement | null;
    if (document.documentElement.dataset.vfExtension !== "1" || !showcase || showcase.disabled) { setState("missing"); return; }
    setState("busy");
    showcase.click();
  };
  return <div className="aff-refresh">
    <button type="button" className="aff-btn ghost" onClick={refresh} disabled={state === "busy"}>
      {state === "busy" ? "กำลังอ่านราคาล่าสุด… (ประมาณ 3 นาที)" : "↻ อัปเดตราคาและโปรเดี๋ยวนี้"}</button>
    <span className="aff-muted">{state === "missing" ? "ใช้ได้ใน Chrome ที่มีส่วนขยาย ViralFlow และล็อกอิน TikTok ไว้ (ลองรีเฟรชหน้านี้แล้วกดอีกครั้ง)"
      : state === "busy" ? "อย่าปิดหน้านี้ เสร็จแล้วหน้าจะโหลดใหม่เอง" : lastPull ? `ข้อมูลล่าสุด ${lastPull}` : "ยังไม่เคยอ่านโชว์เคส"}</span>
  </div>;
}
