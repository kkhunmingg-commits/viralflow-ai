"use client";
import { useEffect, useState } from "react";

/**
 * 22 Dec (Lucky: Chrome kept every finished tab open): the Chrome on the owner's computers ran ViralFlow 1.7.0 / 1.11.0
 * from a folder unzipped by hand, so no update since then reached it (the one that closes finished tabs is 1.11.33).
 * The clip maker now refreshes that folder too; an extension that cannot reload itself picks it up when Chrome restarts.
 * Until then, this says so on the ViralFlow page (the extension marks the page with its version).
 */
const NEEDED = [1, 11, 33];
const older = (version: string) => {
  const parts = version.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((parts[i] ?? 0) !== NEEDED[i]) return (parts[i] ?? 0) < NEEDED[i];
  return false;
};

export function ExtensionUpdateNotice() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const root = document.documentElement.dataset;
      if (root.vfExtension === "1" && older(root.vfVersion ?? "1.0.0")) setVersion(root.vfVersion ?? "?");
    }, 4000);
    return () => clearTimeout(timer);
  }, []);
  if (!version) return null;
  return <p className="manual-warning" role="status" style={{ margin: "0 0 12px" }}>
    ส่วนขยาย ViralFlow ใน Chrome นี้ยังเป็นรุ่นเก่า ({version}) จึงยังไม่ปิดแท็บที่ทำงานเสร็จเอง: ปิด Chrome ทุกหน้าต่างแล้วเปิดใหม่ 1 ครั้ง
    (เครื่องที่ติดตั้งโปรแกรมสร้างคลิปไว้ ระบบอัปเดตไฟล์ให้แล้ว) ถ้ายังขึ้นข้อความนี้ เปิด <code>chrome://extensions</code> แล้วกดปุ่มรีโหลด ⟳ ที่ ViralFlow
  </p>;
}
