"use client";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { detectPlatform } from "@/components/pwa/install-app-button";

const noop = () => () => {};
const currentPlatform = () => detectPlatform(navigator.userAgent, false);
const serverPlatform = () => null;

/**
 * Top-bar shortcut to the /post page's Windows installer download (same POST /api/flow-installer). Each download issues
 * a new computer token for this account and stops the clip maker on the computer installed before, so it asks first.
 * Shown on computers only: phones cannot run the installer.
 */
export function WindowsInstallerButton() {
  const platform = useSyncExternalStore(noop, currentPlatform, serverPlatform);
  const [step, setStep] = useState<"closed" | "confirm" | "busy" | "done">("closed");
  const [error, setError] = useState("");
  if (platform !== "desktop") return null;
  const close = () => { setStep("closed"); setError(""); };

  // 12 Dec: a plain form here never downloaded (the dialog re-rendered and removed the form before the browser sent it),
  // so fetch the zip and save it, and say so in the dialog when it fails.
  async function download() {
    setStep("busy"); setError("");
    try {
      const response = await fetch("/api/flow-installer", { method: "POST", credentials: "same-origin" });
      if (!response.ok || !(response.headers.get("content-type") ?? "").includes("application/zip")) {
        throw new Error(response.status === 429 ? "กดถี่เกินไป รอสักครู่แล้วลองใหม่"
          : response.redirected || response.status === 401 ? "หมดเวลาล็อกอิน รีเฟรชหน้าแล้วล็อกอินใหม่ก่อน" : `เซิร์ฟเวอร์ตอบกลับ ${response.status}`);
      }
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement("a"), { href: url, download: "ViralFlow-Setup.zip" });
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setStep("done");
    } catch (e) {
      setError(`ดาวน์โหลดไม่สำเร็จ: ${e instanceof Error && e.message !== "Failed to fetch" ? e.message : "เชื่อมต่อเว็บไม่ได้ ลองใหม่อีกครั้ง"}`);
      setStep("confirm");
    }
  }

  return <>
    <button type="button" className="install-app-button windows-installer-button" onClick={() => setStep("confirm")}>
      <span aria-hidden="true">⤓</span> ตัวติดตั้ง Windows
    </button>
    {step !== "closed" && createPortal(<div className="install-sheet-backdrop" role="presentation" onClick={close}>
      <div className="install-sheet" role="dialog" aria-modal="true" aria-labelledby="win-installer-title" onClick={e => e.stopPropagation()}>
        {step !== "done" ? <>
          <h2 id="win-installer-title">ดาวน์โหลดตัวติดตั้งสำหรับเครื่องนี้?</h2>
          <p>ไฟล์เดียวจบ: ลง Chrome (ถ้ายังไม่มี), เครื่องสร้างคลิป, ส่วนขยาย Chrome และทางลัด ViralFlow ให้ครบ ลงไดรฟ์ D: ถ้ามี</p>
          <p className="install-sheet-warning">ใช้ได้ทีละเครื่องต่อบัญชี: เครื่องเดิมที่ลงไว้ด้วยบัญชีนี้จะหยุดสร้างคลิป</p>
          {error && <p className="install-sheet-error" role="alert">{error}</p>}
          <button type="button" className="manual-primary" onClick={download} disabled={step === "busy"}>
            {step === "busy" ? "กำลังเตรียมไฟล์ ..." : "ดาวน์โหลด"}</button>
          <button type="button" className="install-sheet-cancel" onClick={close}>ยกเลิก</button>
        </> : <>
          <h2 id="win-installer-title">กำลังดาวน์โหลด ViralFlow-Setup.zip</h2>
          <ol>
            <li>เปิดไฟล์ zip แล้วดับเบิลคลิกไฟล์เดียวที่อยู่ข้างใน (ถ้าขึ้นจอสีน้ำเงิน กด “ข้อมูลเพิ่มเติม” แล้ว “เรียกใช้”)</li>
            <li>รอ 2-5 นาทีจนขึ้นว่าติดตั้งเสร็จ</li>
            <li>ส่วนขยาย Chrome: ในหน้าที่เปิดให้ เปิด <b>โหมดนักพัฒนาซอฟต์แวร์</b> &gt; กด <b>โหลดส่วนขยายที่แยกไว้</b> &gt; กด <b>Ctrl+V</b> แล้ว <b>เลือกโฟลเดอร์</b></li>
          </ol>
          <button type="button" className="manual-primary" onClick={close}>เข้าใจแล้ว</button>
        </>}
      </div>
    </div>, document.body)}
  </>;
}
