"use client";
import { useState, useTransition } from "react";
import { PRESENTER_LABELS } from "@/features/product-links/presenters";
import { customChoice, NO_MADE, presenterValueFor, type MadePresenters } from "@/features/custom-presenters/plan";
import { savePresenterAction } from "./actions";

/**
 * 20 Dec (Lucky: "เอาแบบเซ็ตแยกตั้งแต่แรก แล้วจำไปทุกครั้งเลย"): each account's presenter, beside it on the auto-post card.
 * Saved the moment it is picked (no clip is made) and used for every later clip of that account.
 */
export function PresenterPick({ accountId, saved, made = NO_MADE }: { accountId: string; saved: number | null; made?: MadePresenters }) {
  const [value, setValue] = useState(presenterValueFor(made, accountId, saved));
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  // 30 Dec (Lucky: text cut off on the phone): a menu shows one line only, so phones also get the chosen presenter in full.
  const chosen = value === "RANDOM" ? "สุ่มคนใหม่ทุกสินค้า"
    : made.list.find(p => customChoice(p.id) === value)?.name ?? PRESENTER_LABELS[Number(value)] ?? "";
  return <span className="aff-presenter-pick">
    <select aria-label="ตัวละครของบัญชีนี้" value={value} disabled={busy} onChange={e => {
      const next = e.target.value;
      setValue(next); setNote(null);
      start(async () => { const r = await savePresenterAction(accountId, next); setNote(r.ok ? "✓ จำแล้ว" : "บันทึกไม่สำเร็จ"); });
    }}>
      <option value="RANDOM">สุ่มคนใหม่ทุกสินค้า</option>
      {made.list.map(p => <option key={p.id} value={customChoice(p.id)}>สร้างเอง: {p.name}</option>)}
      {PRESENTER_LABELS.map((label, i) => <option key={label} value={i}>คนเดิมทุกคลิป: {label}</option>)}
    </select>
    {chosen && <small className="aff-presenter-full">{chosen}</small>}
    {note && <small className="aff-muted">{note}</small>}
  </span>;
}
