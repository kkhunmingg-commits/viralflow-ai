import { itemRefused } from "@/features/product-links/shopee-match";
/**
 * 27 Dec (3 rounds gave 2 Shopee posts: 3 of 4 misses were products the phone could not find on Shopee): before a round
 * picks its products, the extension's regular Shopee Affiliate lookup also confirms the next few ranked products. A
 * round then takes products Shopee is known to have first, and their clip is made with the Shopee product already set,
 * so the phone searches its exact Shopee name. A product with no answer yet, or none found, is still used for TikTok.
 */
export interface PrecheckMatch { itemId: string; title: string; link: string; [key: string]: unknown }
export interface PrecheckItem { at: string; ok: boolean; match?: PrecheckMatch; error?: string }
export interface Precheck { pending?: { id: string; productId: string; title: string; at: string; query?: string }; idleUntil?: string; deeper?: string; again?: string[]; items: Record<string, PrecheckItem> }
/** 28 Dec: how many more ranked products are looked up while a Shopee place waits for a confirmed one. */
export const PRECHECK_DEEPER = 10;

/** How many of the products a round would take next are confirmed ahead. */
export const PRECHECK_AHEAD = 6;
/** A product Shopee did not have is looked up again after this; a found one is trusted this long. */
export const PRECHECK_NOT_FOUND_MS = 3 * 86_400_000, PRECHECK_FOUND_MS = 3 * 86_400_000;
/** A lookup that never answered is given up after this. */
export const PRECHECK_PENDING_MS = 6 * 60_000;
/** With every product ahead answered, the regular check skips the ranking for this long. */
export const PRECHECK_IDLE_MS = 60 * 60_000;

export function precheckFresh(item: PrecheckItem | undefined, now: number) {
  if (!item) return false;
  return now - Date.parse(item.at) < (item.ok ? PRECHECK_FOUND_MS : PRECHECK_NOT_FOUND_MS);
}

/** The first of the next products with no fresh answer, or null. */
export function nextToCheck<T extends { product: { product_id: string } }>(todo: T[], state: Precheck, now: number, ahead = PRECHECK_AHEAD): T | null {
  return todo.slice(0, ahead).find(p => !precheckFresh(state.items[p.product.product_id], now)) ?? null;
}

/** Shopee-confirmed products first, then not looked up yet, then ones Shopee did not have; rank order within each. */
export function preferOnShopee<T extends { product: { product_id: string } }>(todo: T[], state: Precheck | null, now: number): T[] {
  if (!state) return todo;
  const tier = (p: T) => { const item = state.items[p.product.product_id]; return !precheckFresh(item, now) ? 1 : item!.ok ? 0 : 2; };
  return todo.map((p, i) => ({ p, i, t: tier(p) })).sort((a, b) => a.t - b.t || a.i - b.i).map(x => x.p);
}

/** The confirmed Shopee product of this product, if fresh. */
export function confirmedMatch(state: Precheck | null, productId: string, now: number): PrecheckMatch | null {
  const item = state?.items[productId];
  return item?.ok && item.match && precheckFresh(item, now) && !itemRefused(item.match.itemId) ? item.match : null;
}

/** Keeps the file small: the newest answers only. */
export function pruneItems(items: Record<string, PrecheckItem>, keep = 80) {
  return Object.fromEntries(Object.entries(items).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, keep));
}
