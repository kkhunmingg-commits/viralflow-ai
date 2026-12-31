import type { PhoneUses } from "@/features/phone-usb/phone-use";
import { phoneUseAction } from "./actions";

/** 31 Dec: phones a computer has seen on its cable and may not touch: not answered yet, or answered with no. */
export function PhoneUseCards({ uses, names }: { uses: PhoneUses; names: Record<string, string> }) {
  const list = Object.entries(uses).filter(([, p]) => p.use !== true).sort(([, a], [, b]) => Number(a.use === false) - Number(b.use === false) || b.at.localeCompare(a.at));
  return <>{list.map(([serial, p]) => <form key={serial} action={phoneUseAction} className="phones-ask">
    <input type="hidden" name="serial" value={serial} />
    <h3>{p.use === undefined ? "พบมือถือเครื่องใหม่ ให้ ViralFlow ใช้เครื่องนี้ไหม" : "มือถือที่ตั้งไว้ว่าไม่ต้องยุ่ง"}</h3>
    <p><strong>{names[serial] || p.model || "มือถือ Android"}</strong> · {serial}</p>
    <p className="manual-muted">{p.use === undefined
      ? "ตอนนี้ยังไม่ได้แตะอะไรในเครื่องนี้ ถ้ากดใช้ คอมจะลงตัวช่วยเล็กๆ ในมือถือ ตั้งภาษาแอปที่ใช้โพสต์เป็นไทย ตั้งให้จอไม่ดับตอนเสียบสาย และเปิดแอปเพื่ออ่านชื่อบัญชี ถ้าไม่ตอบ จะไม่แตะเครื่องนี้"
      : "คอมจะไม่เปิดแอป ไม่ตั้งค่า และไม่โพสต์จากเครื่องนี้"}</p>
    <div><button className={p.use === undefined ? "manual-primary" : "manual-secondary"} type="submit" name="use" value="1">ใช้เครื่องนี้</button>
      {p.use === undefined && <button className="manual-secondary" type="submit" name="use" value="0">ไม่ต้องยุ่ง</button>}</div>
  </form>)}</>;
}
