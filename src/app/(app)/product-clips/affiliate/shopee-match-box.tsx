"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ShopeeMatch } from "@/features/product-links/shopee-match";
import { saveShopeeMatchAction } from "../actions";

/**
 * 10 Dec (Lucky: "use the TikTok product of a finished clip, find the same one in Shopee, check it really pays a
 * commission, and take its link to Facebook / Instagram / YouTube"): asks the ViralFlow extension in this Chrome to
 * search Shopee Affiliate, and shows which offer was matched so the owner can see it before posting.
 */
const WHY: Record<string, string> = {
  EXTENSION: "ไม่พบส่วนขยาย ViralFlow ใน Chrome นี้ (เปิดหน้านี้ใน Chrome ที่ติดตั้งส่วนขยาย แล้วรอส่วนขยายอัปเดตสักครู่)",
  BUSY: "กำลังค้นสินค้าอื่นอยู่ รอ 1–2 นาทีแล้วกดใหม่",
  LOGIN: "ยังไม่ได้ล็อกอิน Shopee Affiliate ใน Chrome นี้ เปิด affiliate.shopee.co.th ล็อกอินแล้วกดใหม่",
  NO_MATCH: "ไม่พบสินค้าตัวเดียวกันที่มีค่าคอมใน Shopee (ชื่อ สเปก หรือราคาไม่ใกล้พอ) จึงไม่ใส่ลิงก์ เพื่อไม่ให้ลิงก์ผิดสินค้า",
  TIMEOUT: "Shopee ไม่ตอบภายใน 2 นาที ลองกดใหม่อีกครั้ง",
};
const baht = (n: number | null | undefined) => n === null || n === undefined ? "–" : `฿${n.toLocaleString("th-TH")}`;

export function ShopeeMatchBox({ jobId, query, title, price, match }: { jobId: string; query: string; title: string; price: number | null; match: ShopeeMatch | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [note, setNote] = useState<string | null>(null), [, start] = useTransition();
  const timer = useRef<number | null>(null);
  useEffect(() => {
    const onResult = (event: Event) => {
      let answer: { job?: string; result?: { ok?: boolean; error?: string; match?: unknown; seen?: number; paying?: number } } = {};
      try { answer = JSON.parse(String((event as CustomEvent).detail ?? "{}")); } catch { return; }
      if (answer.job !== jobId) return;
      if (timer.current) window.clearTimeout(timer.current);
      const result = answer.result ?? {};
      if (!result.ok) {
        setBusy(false);
        const code = String(result.error ?? "");
        setNote((WHY[code] ?? `Shopee Affiliate เปิดไม่สำเร็จ (${code.slice(0, 80) || "ไม่ทราบสาเหตุ"})`) + (code === "NO_MATCH" && result.seen !== undefined ? ` · ดูแล้ว ${result.seen} รายการ มีค่าคอม ${result.paying ?? 0}` : ""));
        return;
      }
      start(async () => {
        const saved = await saveShopeeMatchAction(jobId, result.match);
        setBusy(false);
        setNote(saved.ok ? null : saved.message);
        if (saved.ok) router.refresh();
      });
    };
    window.addEventListener("vf-shopee-result", onResult);
    return () => { window.removeEventListener("vf-shopee-result", onResult); if (timer.current) window.clearTimeout(timer.current); };
  }, [jobId, router]);

  // 16 Dec (Lucky: the Shopee link must already be there when the phone posts): an approved clip with no link looks
  // itself up once per browser session, one clip at a time, in the extension's background Shopee Affiliate tab.
  useEffect(() => {
    if (match) return;
    const key = `vf-shopee-auto:${jobId}`;
    let cancelled = false;
    const wait = window.setTimeout(() => {
      if (cancelled || document.documentElement.dataset.vfExtension !== "1" || sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
      const w = window as unknown as { __vfShopeeQueue?: Promise<void> };
      w.__vfShopeeQueue = (w.__vfShopeeQueue ?? Promise.resolve()).then(() => new Promise<void>(done => {
        if (cancelled) return done();
        const finish = (event: Event) => {
          try { if (JSON.parse(String((event as CustomEvent).detail ?? "{}")).job !== jobId) return; } catch { return; }
          window.removeEventListener("vf-shopee-result", finish); window.clearTimeout(limit); done();
        };
        const limit = window.setTimeout(() => { window.removeEventListener("vf-shopee-result", finish); done(); }, 150_000);
        window.addEventListener("vf-shopee-result", finish);
        search();
      }));
    }, 2500);
    return () => { cancelled = true; window.clearTimeout(wait); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, match]);

  function search() {
    setNote(null);
    if (document.documentElement.dataset.vfExtension !== "1") { setNote(WHY.EXTENSION); return; }
    setBusy(true);
    timer.current = window.setTimeout(() => { setBusy(false); setNote(WHY.TIMEOUT); }, 150_000);
    window.dispatchEvent(new CustomEvent("vf-shopee-search", { detail: JSON.stringify({ job: jobId, query, title, price }) }));
  }

  return <section className="aff-shopee" aria-label="ลิงก์ค่าคอม Shopee">
    <header><b>Shopee · ลิงก์ค่าคอมสำหรับ Facebook / Instagram / YouTube</b>
      <button type="button" className="aff-btn ghost" onClick={search} disabled={busy}>{busy ? "กำลังค้นใน Shopee Affiliate…" : match ? "↻ ตรวจใหม่" : "🔎 หาสินค้าเดียวกันใน Shopee"}</button></header>
    {match ? <div className="aff-shopee-match">
      {match.image && <img src={match.image} alt="" width={56} height={56} loading="lazy" referrerPolicy="no-referrer" />}
      <div>
        <p className="aff-shopee-title">{match.title}</p>
        <ul className="aff-facts">
          <li><b>ค่าคอม {match.rate}%</b></li>
          <li>Shopee {baht(match.price)}{price ? ` · TikTok ${baht(price)}` : ""}</li>
          <li>ชื่อตรง {match.nameMatch}%{match.priceMatch !== null ? ` · ราคาใกล้ ${match.priceMatch}%` : ""}</li>
          {match.sold && <li>{match.sold}</li>}
          <li><a href={match.link} target="_blank" rel="noreferrer noopener">{match.link.replace("https://", "")} ↗</a></li>
        </ul>
        <p className="aff-hint">ระบบเลือกตัวที่ชื่อและราคาใกล้สุดที่ Shopee แสดงค่าคอม ดูให้แน่ใจว่าเป็นสินค้าตัวเดียวกันก่อนกดโพสต์ ถ้าไม่ใช่ให้เอาติ๊กแพลตฟอร์มด้านล่างออก</p>
      </div>
    </div> : !note && <p className="aff-hint">กดปุ่มเพื่อให้ระบบค้นสินค้าตัวนี้ใน Shopee Affiliate (แท็บใหม่ในเบราว์เซอร์นี้) ตรวจว่ามีค่าคอมจริง แล้วดึงลิงก์มาใช้โพสต์</p>}
    {note && <p className="aff-warn" role="status">{note}</p>}
  </section>;
}
