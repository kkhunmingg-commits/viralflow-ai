"use client";

import { useEffect, useRef, useState } from "react";

const FLAG = "vf-affiliate-start";
/**
 * 17 Dec (Lucky: "update the products every time a clip is started, except when making clips back to back; no hourly
 * update"): Start reads the showcase again unless it was read in the last 30 minutes (a run straight after another).
 */
const STALE_MS = 30 * 60_000;

/**
 * 9 Dec (Lucky: press Start and it runs): the big "เริ่ม" button. With the ViralFlow extension in this Chrome and an old
 * showcase read, it first has the extension read the TikTok showcase (commissions, stock; the extension reloads the page
 * when it is done), then submits the ranking + clip queue form by itself. Without the extension it ranks what is saved.
 */
export function StartButton({ formId, lastPull }: { formId: string; lastPull: string | null }) {
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const submit = () => (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit();
  // Back from the showcase read (the extension reloaded the page): rank and queue now.
  useEffect(() => {
    if (started.current || sessionStorage.getItem(FLAG) !== "1") return;
    started.current = true;
    sessionStorage.removeItem(FLAG);
    const form = document.getElementById(formId) as HTMLFormElement | null;
    // 14 Dec: the reload brings the form back on its defaults (10 s, 1 clip): put back what the owner had chosen.
    try {
      const chosen = JSON.parse(sessionStorage.getItem(`${FLAG}:form`) ?? "{}") as Record<string, string>;
      for (const [name, value] of Object.entries(chosen)) { const field = form?.elements.namedItem(name); if (field instanceof HTMLSelectElement) field.value = value; }
    } catch { /* nothing saved */ }
    sessionStorage.removeItem(`${FLAG}:form`);
    if (form) { form.requestSubmit(); queueMicrotask(() => setBusy(true)); }
  }, [formId]);
  const start = () => {
    setBusy(true);
    const extension = document.documentElement.dataset.vfExtension === "1";
    const showcase = document.getElementById("vf-tt-showcase") as HTMLButtonElement | null;
    const stale = !lastPull || Date.now() - Date.parse(lastPull) > STALE_MS;
    if (extension && showcase && !showcase.disabled && stale) {
      sessionStorage.setItem(FLAG, "1");
      const form = document.getElementById(formId) as HTMLFormElement | null;
      if (form) sessionStorage.setItem(`${FLAG}:form`, JSON.stringify(Object.fromEntries([...form.querySelectorAll("select")].map(s => [s.name, s.value]))));
      showcase.click();
      return;
    }
    submit();
  };
  return <>
    <button type="button" className={busy ? "aff-go busy" : "aff-go"} onClick={start} disabled={busy} aria-live="polite">
      <span aria-hidden="true">{busy ? "" : "▶"}</span><span>{busy ? "กำลังทำงาน" : "เริ่ม"}</span>
    </button>
    {busy && <p className="aff-muted">กำลังอ่านสินค้าและเข้าคิวทำคลิป อย่าปิดหน้านี้</p>}
  </>;
}
