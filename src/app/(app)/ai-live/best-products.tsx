"use client";

/* Product photos are TikTok's own image links, not files Next can optimise. */
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Item = { id: string; title: string; image: string | null; reason: string | null };
type View = { autoPick: boolean; count: number; live: Item[]; best: Item[]; policy: string; policies: Record<string, string>; showcase?: number; pool?: number; poolShops?: number };

/**
 * 30 Nov (Lucky: "always pick the best products before every live"): what auto-pick chooses and why, with a switch to turn it
 * off (then the owner's own picks on the TikTok products page are used) and a button to pick again now.
 */
export function BestProducts() {
  const router = useRouter();
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [ver, setVer] = useState(0);
  const load = useCallback(() => setVer(v => v + 1), []);
  useEffect(() => {
    let alive = true;
    fetch("/api/praew-live/best", { cache: "no-store" }).then(r => (r.ok ? r.json() : null)).then((v: View | null) => { if (alive && v) setView(v); }).catch(() => {});
    return () => { alive = false; };
  }, [ver]);

  const setAuto = async (on: boolean) => {
    setBusy(true);
    await fetch("/api/praew-live", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "autoPick", on }) }).catch(() => null);
    setNote(on ? "เปิดแล้ว: ทุกครั้งที่กดเริ่มไลฟ์ ระบบจะเลือกสินค้าที่ดีที่สุดให้เอง" : "ปิดแล้ว: ใช้สินค้าที่คุณติ๊กเลือกเองที่หน้าสินค้า TikTok");
    load(); setBusy(false);
  };
  const setPolicy = async (policy: string) => {
    setBusy(true);
    await fetch("/api/praew-live", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "pickPolicy", policy }) }).catch(() => null);
    setNote("เปลี่ยนเกณฑ์แล้ว ใช้ตอนกดเริ่มไลฟ์ครั้งถัดไป (หรือกด เลือกใหม่ตอนนี้)");
    load(); setBusy(false);
  };
  const pickNow = async () => {
    setBusy(true); setNote("");
    const r = await fetch("/api/praew-live/best", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
    const body = r?.ok ? await r.json() as { picked: Item[] } : null;
    setNote(body ? (body.picked.length ? `เลือกแล้ว ${body.picked.length} ตัว ใส่ในไลฟ์ให้แล้ว` : "ยังไม่มีสินค้าที่ขายได้ (ดึงสินค้าในโชว์เคสก่อน)") : "เลือกไม่สำเร็จ ลองใหม่อีกครั้ง");
    load(); router.refresh(); setBusy(false);
  };

  if (!view) return null;
  const list = view.autoPick ? view.best : view.live;
  return <section className="praew-card best-products" aria-label="สินค้าที่ดีที่สุดสำหรับไลฟ์">
    <div className="best-head">
      <h3>สินค้าที่ดีที่สุดสำหรับไลฟ์</h3>
      <label className="best-auto"><input type="checkbox" checked={view.autoPick} disabled={busy} onChange={e => void setAuto(e.target.checked)} />
        เลือกให้เองทุกครั้งก่อนไลฟ์</label>
    </div>
    {view.autoPick ? <label className="best-policy">เกณฑ์ราคา
      <select value={view.policy} disabled={busy} onChange={e => void setPolicy(e.target.value)}>
        {Object.entries(view.policies).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select></label> : null}
    <p className="best-how">{view.autoPick
      ? `ตอนกด "เริ่มไลฟ์แพรว" ระบบเลือก ${view.count} ตัวตามเกณฑ์ราคาด้านบน เอาเฉพาะตัวที่อยู่ในโชว์เคส ได้ค่าคอม มีของ (สต็อก 20 ขึ้นไป) และไม่ซ้ำร้าน แพรวพูดตามลำดับนี้ ระบบเติมเข้าตะกร้า LIVE Manager และเอาตัวที่ไม่ได้เลือกออกให้เอง`
      : "ปิดการเลือกเองอยู่: ไลฟ์ใช้สินค้าที่คุณติ๊กเลือกที่หน้าสินค้า TikTok"}</p>
    {view.autoPick && view.pool != null ? <p className="best-how">{`ผ่านเกณฑ์ ${view.pool} ตัว (${view.poolShops ?? 0} ร้าน) จากโชว์เคส ${view.showcase ?? 0} ตัว · แต่ละไลฟ์หมุนสินค้า: ตัวจากไลฟ์ก่อนเก็บไว้ไม่เกิน 2 ตัว`}</p> : null}
    {view.autoPick && view.live.length ? <><h4 className="best-sub">ในไลฟ์ตอนนี้</h4><ol className="best-list">{view.live.map(p => <li key={p.id}>
      {p.image ? <img src={p.image} alt="" width={44} height={44} loading="lazy" /> : <span className="best-noimg" />}
      <div><b>{p.title}</b></div></li>)}</ol><h4 className="best-sub">ไลฟ์ถัดไป (ถ้ากดเริ่มตอนนี้)</h4></> : null}
    {list.length ? <ol className="best-list">{list.map(p => <li key={p.id}>
      {p.image ? <img src={p.image} alt="" width={44} height={44} loading="lazy" /> : <span className="best-noimg" />}
      <div><b>{p.title}</b>{p.reason ? <small>{p.reason}</small> : null}</div>
    </li>)}</ol> : <p className="best-how">ยังไม่มีสินค้าที่ขายได้ ไปที่หน้าสินค้า TikTok แล้วกด &quot;ดึงสินค้าในโชว์เคส&quot; ก่อน</p>}
    {view.autoPick ? <button type="button" className="praew-btn" disabled={busy} onClick={() => void pickNow()}>เลือกใหม่ตอนนี้</button> : null}
    {note ? <p className="best-note" role="status">{note}</p> : null}
  </section>;
}
