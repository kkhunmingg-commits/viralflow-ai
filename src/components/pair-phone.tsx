"use client";
import { useActionState } from "react";
import { pairPhoneAction } from "@/app/(app)/phones/actions";

/** Shows a one-time code and QR for the ViralFlow app on a phone. */
export function PairPhone() {
  const [made, make, busy] = useActionState(pairPhoneAction, {});
  return <form action={make} className="phones-pair">
    {made.code && <div role="status">
      {/* eslint-disable-next-line @next/next/no-img-element -- a data: picture made for this one view */}
      <img src={made.qr} alt="QR สำหรับจับคู่มือถือ" width={240} height={240} />
      <p>หรือพิมพ์รหัสนี้ในแอป: <strong className="phones-code">{made.code.slice(0, 4)}-{made.code.slice(4)}</strong></p>
      {made.account && <p>จะจับคู่กับบัญชี <strong>{made.account}</strong></p>}
      <a className="manual-secondary" href={made.link}>เปิดในแอป</a>
      <p className="manual-muted">ใช้ได้ 1 เครื่อง ภายใน 10 นาที อย่าส่งรหัสให้คนอื่น</p>
    </div>}
    {made.error && <p role="alert">{made.error}</p>}
    <button className="manual-secondary" type="submit" disabled={busy}>{busy ? "กำลังสร้างรหัส" : made.code ? "สร้างรหัสใหม่" : "จับคู่มือถือที่ใช้แอป ViralFlow"}</button>
  </form>;
}
