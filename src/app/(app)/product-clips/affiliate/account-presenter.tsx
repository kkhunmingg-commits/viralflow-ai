"use client";
import { useState } from "react";
import { PRESENTER_LABELS, presenterChoiceFor } from "@/features/product-links/presenters";
import { customChoice, NO_MADE, presenterValueFor, type MadePresenters } from "@/features/custom-presenters/plan";

/**
 * 23 Dec (Lucky): an account with nothing saved shows its own fixed person (never a new one per product by itself).
 * 10 Dec (Lucky): the account and its presenter side by side. "สุ่ม" = a different person per product; a person = that
 * same person in every clip of the account (one-host channels). The choice is saved when "เริ่ม" is pressed.
 */
export function AccountPresenterFields({ accounts, saved, made = NO_MADE }: { accounts: Array<{ id: string; label: string }>; saved: Record<string, number | null>; made?: MadePresenters }) {
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const value = presenterValueFor(made, account, presenterChoiceFor(saved, account));
  // 30 Dec (Lucky: text cut off on the phone): the menu shows one line, so phones also get the chosen presenter in full.
  const [picked, setPicked] = useState<string | null>(null);
  const current = picked ?? value;
  const chosen = current === "RANDOM" ? "สุ่มคนใหม่ทุกสินค้า"
    : made.list.find(p => customChoice(p.id) === current)?.name ?? PRESENTER_LABELS[Number(current)] ?? "";
  return <>
    <label className="aff-select"><span className="aff-label">บัญชี TikTok</span>
      <select name="tiktokAccountId" value={account} onChange={e => { setAccount(e.target.value); setPicked(null); }}>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
    <label className="aff-select"><span className="aff-label">ตัวละครในคลิป</span>
      <select key={account} name="presenter" defaultValue={value} onChange={e => setPicked(e.target.value)}>
        <option value="RANDOM">สุ่มคนใหม่ทุกสินค้า</option>
        {made.list.map(p => <option key={p.id} value={customChoice(p.id)}>พรีเซนเตอร์ที่สร้างเอง: {p.name}</option>)}
        {PRESENTER_LABELS.map((label, i) => <option key={label} value={i}>คนเดิมทุกคลิป: {label}</option>)}</select>
      {chosen && <small className="aff-presenter-full">{chosen}</small>}</label>
  </>;
}
