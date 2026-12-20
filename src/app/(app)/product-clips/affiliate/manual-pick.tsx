import Link from "next/link";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listTikTokProducts, type TikTokShopProduct } from "@/features/tiktok-shop/catalog";
import { TIKTOK_CATEGORY_TH } from "@/features/tiktok-shop/categories";
import { fmtCount } from "@/features/tiktok-shop/items";
import { pickTikTokProductsAction, setLiveAction } from "./actions";

const CLIP_STATUS: Record<string, string> = { PRODUCING: "กำลังทำคลิป", ASSEMBLING: "กำลังตัดต่อ", REVIEW: "คลิปรอตรวจ", APPROVED: "คลิปพร้อมโพสต์", PUBLISHING: "กำลังโพสต์",
  PUBLISHED: "โพสต์แล้ว", REJECTED: "คลิปไม่ผ่าน", FAILED: "ทำคลิปไม่สำเร็จ" };

export type PickFilter = { cat?: string; q?: string; sort?: string; all?: string; pick?: string };
type Account = { id: string; display_name: string; username: string | null };

/**
 * 9 Dec (Lucky: merge pages that overlap): the old “สินค้าขายดี TikTok” tab now lives here.
 * Pick products by hand, pull store-front sales, and choose what Praew sells in the TikTok LIVE.
 */
export async function ManualPick({ client, owner, filter, accounts, lengths }: {
  client: SupabaseClient; owner: string; filter: PickFilter; accounts: Account[]; lengths: readonly number[];
}) {
  const sort = filter.sort === "sold" ? "sold" : "commission";
  const commissionOnly = filter.all !== "1";
  const filtered = Boolean(filter.cat || filter.q || filter.sort || filter.all);
  // 20 Dec (Supabase free egress): the list is up to 1,000 products (~0.8 MB) and the page re-renders often. It is read
  // only once the owner opens this fold (or filters it), not on every visit.
  const opened = filtered || filter.pick === "1";
  const { products } = opened ? await listTikTokProducts(client, owner, 1000, { sort, commissionOnly }).catch(() => ({ products: [] as TikTokShopProduct[] }))
    : { products: [] as TikTokShopProduct[] };
  const live = (await listTikTokProducts(client, owner, 50, { sort }).catch(() => ({ products: [] as TikTokShopProduct[] }))).products.filter(p => p.live);
  const clipIds = [...products, ...live].map(p => p.clip_id).filter((v): v is string => !!v);
  const clips = clipIds.length ? await client.from("product_link_clips").select("id,status").eq("owner_id", owner).in("id", clipIds) : { data: [] };
  const clipStatus = new Map(((clips.data ?? []) as Array<{ id: string; status: string }>).map(c => [c.id, c.status]));
  const category = z.string().regex(/^[a-z0-9-]{2,60}$/).safeParse(filter.cat).success ? filter.cat! : "";
  const query = (filter.q ?? "").trim().slice(0, 60).toLowerCase();
  const listed = products.filter(p => !p.live && (!category || p.category === category) && (!query || p.title.toLowerCase().includes(query))).slice(0, 120);
  const categories = [...new Set(products.map(p => p.category).filter((c): c is string => !!c))];

  return <>
    {!opened ? <details className="aff-section aff-fold" id="aff-pick">
      <summary><span className="aff-kicker">เลือกเอง</span> ติ๊กเลือกสินค้าทีละตัว</summary>
      <p className="aff-muted"><Link href="?pick=1#aff-pick">เปิดรายการสินค้า →</Link></p>
    </details> :
    <details className="aff-section aff-fold" id="aff-pick" open>
      <summary><span className="aff-kicker">เลือกเอง</span> ติ๊กเลือกสินค้าทีละตัว ({products.length})</summary>
      <div className="aff-fold-tools">
        <button id="vf-tt-pull" className="aff-btn ghost" type="button" disabled>ดึงยอดขายจากหน้าร้าน TikTok Shop</button>
        <a className="aff-btn ghost" href="https://shop.tiktok.com/th" target="_blank" rel="noreferrer noopener">เปิด TikTok Shop ↗</a>
        <span className="aff-muted">ยอดขายหน้าร้านช่วยจัดอันดับ · หรือกดปุ่ม ⚡ มุมขวาล่างในหน้า TikTok Shop เพื่อส่งสินค้าหน้านั้นเข้ามา</span>
      </div>
      <form className="aff-filter" method="get" action="#aff-pick">
        <label className="aff-select"><span className="aff-label">เรียงตาม</span><select name="sort" defaultValue={sort}><option value="commission">ค่าคอมสูงสุด</option><option value="sold">ยอดขายสูงสุด</option></select></label>
        <label className="aff-select"><span className="aff-label">หมวด</span><select name="cat" defaultValue={category}><option value="">ทุกหมวด</option>
          {categories.map(c => <option key={c} value={c}>{TIKTOK_CATEGORY_TH.get(c) ?? c}</option>)}</select></label>
        <label className="aff-select"><span className="aff-label">ค้นชื่อ</span><input name="q" defaultValue={filter.q ?? ""} maxLength={60} /></label>
        <label className="aff-check"><input type="checkbox" name="all" value="1" defaultChecked={!commissionOnly} /> รวมตัวที่ไม่ได้ค่าคอม</label>
        <button className="aff-btn ghost" type="submit">กรอง</button>
      </form>
      {listed.length ? <form action={pickTikTokProductsAction}>
        <div className="aff-pick-list">{listed.map(p => <label key={p.id} className="aff-pick">
          <input type="checkbox" name="id" value={p.id} />
          <ProductLine p={p} clip={p.clip_id ? clipStatus.get(p.clip_id) : undefined} />
        </label>)}</div>
        <div className="aff-filter aff-pick-submit">
          {accounts.length ? <label className="aff-select"><span className="aff-label">บัญชี TikTok</span><select name="tiktokAccountId" defaultValue={accounts[0].id}>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.username ? `@${a.username}` : a.display_name}</option>)}</select></label>
            : <p className="aff-warn">ต้องมีบัญชี TikTok ก่อน <Link href="/accounts">เชื่อมบัญชี →</Link></p>}
          <label className="aff-select"><span className="aff-label">ความยาวคลิป</span><select name="lengthSeconds" defaultValue={String(lengths[0])}>
            {lengths.map(l => <option key={l} value={l}>{l} วิ</option>)}</select></label>
          <label className="aff-check"><input type="checkbox" name="makeClips" defaultChecked /> ทำคลิปให้ด้วย</label>
          <button className="aff-btn primary" type="submit" disabled={!accounts.length}>ทำคลิป + ใส่ในไลฟ์แพรว (ครั้งละ 20)</button>
        </div>
      </form> : <p className="aff-muted">{products.length ? "ไม่มีสินค้าตามที่กรอง" : "ยังไม่มีสินค้า กด “เริ่ม” ด้านบนเพื่ออ่านโชว์เคสก่อน"}</p>}
    </details>}

    <details className="aff-section aff-fold" id="aff-live">
      <summary><span className="aff-kicker">ไลฟ์แพรว</span> สินค้าในไลฟ์ ({live.length})</summary>
      {live.length ? <div className="aff-pick-list">{live.map(p => <div key={p.id} className="aff-pick">
        <ProductLine p={p} clip={p.clip_id ? clipStatus.get(p.clip_id) : undefined} />
        <form action={setLiveAction}><input type="hidden" name="id" value={p.id} /><input type="hidden" name="live" value="off" />
          <button className="aff-link danger" type="submit">เอาออก</button></form>
      </div>)}</div> : <p className="aff-muted">ยังไม่มีสินค้าในไลฟ์ ติ๊กเลือกจาก “เลือกเอง” ด้านบน</p>}
      <p className="aff-muted">เปิด <a href="https://shop.tiktok.com/streamer/live/product/dashboard?region=th" target="_blank" rel="noreferrer">LIVE Manager</a> ใน Chrome ที่มีส่วนขยาย ViralFlow ทิ้งแท็บไว้ ระบบเพิ่มสินค้าเข้าตะกร้าไลฟ์และปักทีละตัวให้เอง · <Link href="/ai-live">ไปหน้า AI LIVE</Link></p>
    </details>
  </>;
}

function ProductLine({ p, clip }: { p: TikTokShopProduct; clip?: string }) {
  return <div className="aff-pick-body">
    {p.image_url ? <img src={p.image_url} alt="" width={56} height={56} loading="lazy" referrerPolicy="no-referrer" /> : <span className="aff-pick-ph" aria-hidden="true">🛍️</span>}
    <div><strong>{p.title}</strong>
      <p className="aff-meta">{p.commission !== null && p.in_showcase ? <b className="aff-good">ค่าคอม ฿{p.commission.toLocaleString("th-TH")}</b> : !p.in_showcase ? "ไม่อยู่ในโชว์เคส" : ""}
        {p.sold_count !== null ? ` · ขายแล้ว ${fmtCount(p.sold_count)}` : ""}{p.price !== null ? ` · ฿${p.price.toLocaleString("th-TH")}` : ""}
        {p.rating ? ` · ★ ${p.rating}` : ""}{p.category ? ` · ${TIKTOK_CATEGORY_TH.get(p.category) ?? p.category}` : ""}
        {clip ? ` · ${CLIP_STATUS[clip] ?? clip}` : ""} · <a href={p.product_url} target="_blank" rel="noreferrer noopener">ดูสินค้า ↗</a></p></div>
  </div>;
}
