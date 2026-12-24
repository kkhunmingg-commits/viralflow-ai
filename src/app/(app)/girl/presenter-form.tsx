"use client";
import { useState } from "react";
import { AGES, describePresenter, HAIR_COLORS, HAIR_STYLES, PRESENTER_TYPES, SKIN_TONES, type PresenterLook } from "@/features/custom-presenters/plan";
import { createPresenterAction } from "./presenter-actions";

/** One row of choices, as big tappable chips (radio buttons, so the form works without JavaScript too). */
function Chips<T extends string | number>({ name, label, options, value, onChange }: {
  name: string; label: string; options: ReadonlyArray<{ id: T; label: string }>; value: T; onChange: (v: T) => void;
}) {
  return <fieldset className="pb-field"><legend>{label}</legend>
    <div className="pb-chips">{options.map(o => <label key={String(o.id)} className={o.id === value ? "pb-chip on" : "pb-chip"}>
      <input type="radio" name={name} value={String(o.id)} checked={o.id === value} onChange={() => onChange(o.id)} />{o.label}</label>)}</div>
  </fieldset>;
}

/**
 * 24 Dec (Lucky): pick the presenter's type, hair colour, hair style, skin tone and age; the page shows the words the
 * clip maker gets (the same words go into every product clip later) and sends her sample to be made.
 */
export function PresenterForm({ defaultName, disabled }: { defaultName: string; disabled: string | null }) {
  const [name, setName] = useState(defaultName);
  const [look, setLook] = useState<PresenterLook>({ type: "THAI", hair: "BLACK", style: "LONG_STRAIGHT", skin: "LIGHT", age: 24 });
  const set = <K extends keyof PresenterLook>(key: K) => (value: PresenterLook[K]) => setLook(l => ({ ...l, [key]: value }));
  return <form action={createPresenterAction} className="pb-form" id="presenter-new">
    <Chips name="type" label="ประเภท" options={PRESENTER_TYPES} value={look.type} onChange={set("type")} />
    <Chips name="hair" label="สีผม" options={HAIR_COLORS} value={look.hair} onChange={set("hair")} />
    <Chips name="style" label="ทรงผม" options={HAIR_STYLES} value={look.style} onChange={set("style")} />
    <Chips name="skin" label="สีผิว" options={SKIN_TONES} value={look.skin} onChange={set("skin")} />
    <Chips name="age" label="อายุ" options={AGES.map(a => ({ id: a, label: `${a} ปี` }))} value={look.age} onChange={set("age")} />
    <label className="pb-name">ชื่อพรีเซนเตอร์ (ไว้เรียกในระบบ)<input name="name" required maxLength={40} value={name} onChange={e => setName(e.target.value)} /></label>
    <details className="pb-prompt"><summary>ดู prompt ที่ระบบเจนให้</summary><code>{describePresenter(look, name)}</code>
      <small>คำนี้ใช้ทั้งในคลิปตัวอย่างและทุกคลิปสินค้าของบัญชีที่เลือก คำเดิมทุกครั้ง หน้าจึงเป็นคนเดิม</small></details>
    <button type="submit" className="girl-button" disabled={!!disabled}>สร้างพรีเซนเตอร์ + ทำคลิปตัวอย่าง</button>
    {disabled ? <p className="girl-note">{disabled}</p> : <p className="girl-note">ใช้ตัวสร้างคลิปที่เลือกไว้ด้านบน (Meta AI / Google Flow) ทำคลิปตัวอย่าง 1 คลิป ประมาณ 8 วินาที
      เป็นหน้าคนใหม่ที่ AI สร้าง ไม่ลอกหน้าคนจริงหรือดาราคนไหน</p>}
  </form>;
}
