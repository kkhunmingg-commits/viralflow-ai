"use client";
import { useEffect, useRef, useState } from "react";

/** The most clips Meta AI in the phone's app made in about 24 hours before it stopped (31 Dec 2026, until 2 Jan). Seen once, not a known limit. */
export const PHONE_CLIPS_SEEN = 15;
export function needText(accounts: number, rounds: number, makes: string, quotaDay?: string) {
  const need = accounts * rounds;
  if (!need) return { text: "ติ๊กบัญชีและใส่จำนวนรอบก่อน จะบอกว่าต้องใช้กี่คลิป", warn: false };
  const count = `แผนนี้ต้องใช้ ${need} คลิป (${accounts} บัญชี × ${rounds} รอบ) และอาจถึง ${need * 3} คลิปถ้าคลิปไม่ตรงสินค้าต้องทำใหม่ · ตรวจคลิปละ 2 ครั้ง`;
  if (makes === "phone" && quotaDay) return { text: `${count} · ⚠️ Meta AI ในมือถือหมดโควตาทำคลิปถึง ${quotaDay} แผนจะรอจนถึงวันนั้น แนะนำให้คอมทำคลิป`, warn: true };
  if (makes === "phone" && need * 3 > PHONE_CLIPS_SEEN) return { text: `${count} · ⚠️ Meta AI ในมือถือเคยหมดโควตาหลังทำ ${PHONE_CLIPS_SEEN} คลิปในราว 24 ชั่วโมง และต้องรอ 2 วัน แผนนี้อาจทำไม่ครบ แนะนำให้คอมทำคลิป`, warn: true };
  return { text: count, warn: false };
}
/** How many clips the choices in this form ask for, before the plan is started. */
export function PlanNeed({ quotaDay }: { quotaDay?: string }) {
  const box = useRef<HTMLParagraphElement>(null), [need, setNeed] = useState(needText(0, 0, "computer"));
  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    const count = () => { const data = new FormData(form); setNeed(needText(data.getAll("account").length, Math.max(0, Math.floor(Number(data.get("rounds")) || 0)), String(data.get("makes") ?? ""), quotaDay)); };
    count(); form.addEventListener("input", count);
    return () => form.removeEventListener("input", count);
  }, [quotaDay]);
  return <p ref={box} className={need.warn ? "aff-warn" : "aff-muted"} role="status">{need.text}</p>;
}
