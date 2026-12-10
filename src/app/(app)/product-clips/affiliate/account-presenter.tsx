"use client";
import { useState } from "react";
import { PRESENTER_LABELS } from "@/features/product-links/presenters";

/**
 * 10 Dec (Lucky): the account and its presenter side by side. "สุ่ม" = a different person per product; a person = that
 * same person in every clip of the account (one-host channels). The choice is saved when "เริ่ม" is pressed.
 */
export function AccountPresenterFields({ accounts, saved }: { accounts: Array<{ id: string; label: string }>; saved: Record<string, number> }) {
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const value = account in saved ? String(saved[account]) : "RANDOM";
  return <>
    <label className="aff-select"><span className="aff-label">บัญชี TikTok</span>
      <select name="tiktokAccountId" value={account} onChange={e => setAccount(e.target.value)}>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
    <label className="aff-select"><span className="aff-label">ตัวละครในคลิป</span>
      <select key={account} name="presenter" defaultValue={value}>
        <option value="RANDOM">สุ่มคนใหม่ทุกสินค้า</option>
        {PRESENTER_LABELS.map((label, i) => <option key={label} value={i}>คนเดิมทุกคลิป: {label}</option>)}</select></label>
  </>;
}
