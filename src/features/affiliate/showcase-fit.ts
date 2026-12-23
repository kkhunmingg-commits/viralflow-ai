/**
 * 22 Dec (Lucky: wrong baskets in the multi-account run; then "เลือกสินค้าตามโชว์เคสแต่ละบัญชี" and "แต่ไม่ลงสินค้าซ้ำกันนะ"):
 * every TikTok account has its own showcase, but the showcase ViralFlow reads comes from one account. The phone now
 * checks the picked basket product against the clip's product and stops when it is not that account's (phone_agent.py
 * verify_tiktok_product). Those stops are what ViralFlow knows about the other accounts' showcases:
 *  - a round gives an account only products not known to be missing from its showcase;
 *  - a clip stopped that way moves to another TikTok account of the phone that may have it (once per account), so the
 *    clip is not lost and the product is still posted only once.
 * Pure rules (tested in showcase-fit.test.ts).
 */

/** The phone's notes for "this product is not in this account's showcase". */
const MISSING_MARKS = ["ไม่ตรงกับคลิป", "หาปุ่มเพิ่มสินค้าในผลค้นหาไม่เจอ"];
/** 22 Dec 21:21: a blank name screen (only the navigation bar's "ย้อนกลับ" was read) is not a missing product. */
const UNREAD_MARKS = ["แต่เจอ 'ย้อนกลับ'", "แต่เจอ 'อ่านชื่อไม่ได้'"];
export const productMissingNote = (note: string | null | undefined) =>
  !!note && MISSING_MARKS.some(mark => note.includes(mark)) && !UNREAD_MARKS.some(mark => note.includes(mark));

/** How long a "not in this account's showcase" is remembered (the owner may add the product later). */
export const MISSING_DAYS = 14;

export interface TikTokPhoneJob { account: string; status: string; note: string | null; product: { tiktokId?: string } | null }

/** account handle → TikTok product ids known to be missing from its showcase. */
export function missingByAccount(jobs: TikTokPhoneJob[]) {
  const out = new Map<string, Set<string>>();
  for (const job of jobs) {
    const id = job.product?.tiktokId, account = job.account.trim().replace(/^@+/, "").toLowerCase();
    if (!id || job.status !== "FAILED" || !productMissingNote(job.note)) continue;
    if (!out.has(account)) out.set(account, new Set());
    out.get(account)!.add(id);
  }
  return out;
}

/** account handle → TikTok product ids its phone posted with a checked basket (so they are in its showcase). */
export function foundByAccount(jobs: TikTokPhoneJob[]) {
  const out = new Map<string, Set<string>>();
  for (const job of jobs) {
    const id = job.product?.tiktokId, account = job.account.trim().replace(/^@+/, "").toLowerCase();
    if (!id || job.status !== "POSTED") continue;
    if (!out.has(account)) out.set(account, new Set());
    out.get(account)!.add(id);
  }
  return out;
}

/**
 * Index of the product this account should take, or -1: the best-ranked one it is known to have (posted from it
 * before), else the best-ranked one not known to be missing from its showcase.
 * 23 Dec (Lucky: "ทำไมมันโพสอยู่แค่ช่องเดียว"): an account whose showcase lacks most products kept handing its clips on.
 */
export function firstFit<T extends { product: { product_id: string } }>(todo: T[], missing: Set<string> | undefined, found?: Set<string>) {
  const known = found ? todo.findIndex(p => found.has(p.product.product_id)) : -1;
  return known >= 0 ? known : todo.findIndex(p => !missing?.has(p.product.product_id));
}

/** The TikTok account a stopped clip moves to: the first one (in `order`) not tried for this clip and not known to miss it. */
export function nextAccount(order: string[], tried: string[], missing: Map<string, Set<string>>, productId: string) {
  const h = (v: string) => v.trim().replace(/^@+/, "").toLowerCase();
  const done = new Set(tried.map(h));
  return order.find(account => !done.has(h(account)) && !missing.get(h(account))?.has(productId)) ?? null;
}
