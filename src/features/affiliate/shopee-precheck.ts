import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { nextToCheck, pruneItems, PRECHECK_AHEAD, PRECHECK_DEEPER, PRECHECK_IDLE_MS, PRECHECK_PENDING_MS, type Precheck } from "./shopee-precheck-plan";

const path = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/shopee-precheck.json`;
};
export async function readPrecheck(admin: SupabaseClient, owner: string) {
  return readStateFile<Precheck>(admin, path(owner));
}

const AGAIN_NAMES = [/VILILY/i, /Madame\s*Fin/i, /Q\s*RUSS/i];
const AGAIN_BEFORE = "2026-12-28T03:20:00Z";
/** See shopee-precheck-plan.ts. Called by the extension's regular check only when no made clip needs a lookup. */
export async function claimPrecheck(admin: SupabaseClient, owner: string, now = new Date()) {
  const { readRotation } = await import("./rotation");
  const { planRunning } = await import("./rotation-plan");
  const plan = await readRotation(admin, owner).catch(() => null);
  if (!planRunning(plan) || plan.device !== "PHONE" || !plan.socials.some(s => s.startsWith("shopee"))) return null;
  const state: Precheck = (await readPrecheck(admin, owner)) ?? { items: {} };
  if (state.pending && now.getTime() - Date.parse(state.pending.at) < PRECHECK_PENDING_MS) return null;
  const deeper = !!state.deeper && Date.parse(state.deeper) > now.getTime();
  if (!deeper && state.idleUntil && Date.parse(state.idleUntil) > now.getTime()) return null;
  const { affiliateRanking, needsClip } = await import("./auto");
  const { furnitureNeedsSize } = await import("@/features/product-links/service");
  // 28 Dec 16:22: while places wait, past the top 30: the next 120 showcase products with no fresh answer (resting and
  // intimate ones are left out by the board), in the usual order.
  const { precheckFresh } = await import("./shopee-precheck-plan");
  let room = 120;
  const ranking = deeper
    ? await affiliateRanking(admin, owner, now, id => !precheckFresh(state.items[id], now.getTime()) && room-- > 0)
    : await affiliateRanking(admin, owner, now);
  // 28 Dec 09:39 (a turn went to the held Navis backpack): only products a pick could still take: free in this run (not
  // taken or held), not several colours, not a luxury look-alike.
  const { takenProducts, takenLines } = await import("./rotation");
  const { manyVariants, preferSafeShapes } = await import("./shape-risk");
  const [taken, lines] = await Promise.all([takenProducts(admin, owner, plan.id, now).catch(() => new Set<string>()), takenLines(admin, owner, plan.id).catch(() => () => [] as unknown[])]);
  // 28 Dec 16:22 (coordinator: 27 of 69 confirmed, all used or resting; 2 of the last 8 searches confirmed): a search goes
  // only to a product a make-up could take once confirmed: a name the match can prove (a brand or a model; one with
  // neither is always refused), not of a line already in this run; names with a brand and a model or line name first.
  const { nameUnprovable, brandOfTitle, modelCodesOf, lineNames } = await import("@/features/product-links/shopee-match");
  const clear = (t: string) => !!brandOfTitle(t) && (modelCodesOf(t).length > 0 || lineNames(t).length > 0) ? 0 : 1;
  const todo = preferSafeShapes(ranking.filter(p => needsClip(p) && !furnitureNeedsSize(p.product.title, p.product.category) && !taken.has(p.product.product_id) && !manyVariants(p.product.title)
    && !nameUnprovable(p.product.title) && !lines(p.product.title).length))
    .map((p, i) => ({ p, i, c: clear(p.product.title) })).sort((a, b) => a.c - b.c || a.i - b.i).map(x => x.p);
  // 28 Dec 10:20 (coordinator): VILILY, Madame Fin and Q RUSS were looked up ahead with the old words (filler, a page
  // error); each is due once more with the new ones.
  for (const p of todo) {
    const item = state.items[p.product.product_id];
    if (!item || item.ok || Date.parse(item.at) > Date.parse(AGAIN_BEFORE) || (state.again ?? []).includes(p.product.product_id) || !AGAIN_NAMES.some(re => re.test(p.product.title))) continue;
    delete state.items[p.product.product_id];
    state.again = [...(state.again ?? []), p.product.product_id];
  }
  // 28 Dec 12:39: a confirmed item that was refused since (REFUSED_ITEMS) is no longer confirmed; the search goes on.
  const { itemRefused, REFUSED_ITEMS } = await import("@/features/product-links/shopee-match");
  for (const [id, item] of Object.entries(state.items)) if (item.ok && item.match && itemRefused(item.match.itemId))
    state.items[id] = { at: item.at, ok: false, error: "SHOPEE_OTHER_MODEL", refused: { title: item.match.title.slice(0, 200), price: item.match.price, itemId: item.match.itemId, why: REFUSED_ITEMS[item.match.itemId], ...(item.match.image ? { image: item.match.image } : {}) } } as typeof item;
  // 28 Dec 16:22: while places wait, the search goes on down the whole list of such products (one at a time, same pace).
  const next = nextToCheck(todo, state, now.getTime(), deeper ? Math.max(PRECHECK_AHEAD + PRECHECK_DEEPER, todo.length) : PRECHECK_AHEAD);
  if (!next) {
    await saveStateFile(admin, path(owner), { ...state, pending: undefined, idleUntil: new Date(now.getTime() + PRECHECK_IDLE_MS).toISOString() }, "precheck_not_saved");
    return null;
  }
  const p = next.product;
  const { shopeeQuery } = await import("@/features/product-links/shopee-match");
  const query = shopeeQuery(p.title);
  await saveStateFile(admin, path(owner), { ...state, idleUntil: undefined, pending: { id: p.id, productId: p.product_id, title: p.title.slice(0, 300), at: now.toISOString(), query } }, "precheck_not_saved");
  return { job: p.id, query, title: p.title, price: p.price === null || p.price === undefined ? null : Number(p.price) };
}

/** The lookup's answer for a product confirmed ahead; false when the id is not the pending one. */
export async function reportPrecheck(admin: SupabaseClient, owner: string, id: string, result: { ok?: boolean; error?: string; match?: unknown }, now = new Date()) {
  const state = await readPrecheck(admin, owner);
  if (!state?.pending || state.pending.id !== id) return null;
  const { shopeeMatchSchema, modelClashWhy, itemRefused, REFUSED_ITEMS } = await import("@/features/product-links/shopee-match");
  const parsed = result.ok ? shopeeMatchSchema.safeParse(result.match) : null;
  const why = parsed?.success ? (itemRefused(parsed.data.itemId) ? REFUSED_ITEMS[parsed.data.itemId] : modelClashWhy(state.pending.title, parsed.data.title)) : null;
  // 28 Dec: a refused item is kept with the rule that refused it, so it can be read later.
  const query = (state.pending as { query?: string }).query;
  const item = parsed?.success && !why ? { at: now.toISOString(), ok: true, match: parsed.data, ...(query ? { query } : {}) }
    : { at: now.toISOString(), ok: false, ...(query ? { query } : {}), error: (why ? "SHOPEE_OTHER_MODEL" : String(result.error ?? "BAD_MATCH")).slice(0, 80),
      ...(why && parsed?.success ? { refused: { title: parsed.data.title.slice(0, 200), price: parsed.data.price, itemId: parsed.data.itemId, why: why.slice(0, 120), ...(parsed.data.image ? { image: parsed.data.image } : {}) } } : {}) };
  await saveStateFile(admin, path(owner), { items: pruneItems({ ...state.items, [state.pending.productId]: item }), ...(state.deeper ? { deeper: state.deeper } : {}), ...(state.again ? { again: state.again } : {}) }, "precheck_not_saved");
  return item.ok;
}

/** 28 Dec: a Shopee place waits for a confirmed product: for 30 minutes the lookup also checks the next PRECHECK_DEEPER
 * ranked products, one at a time at its normal pace. */
export async function askDeeperPrecheck(admin: SupabaseClient, owner: string, now = new Date()) {
  const state: Precheck = (await readPrecheck(admin, owner)) ?? { items: {} };
  if (state.deeper && Date.parse(state.deeper) > now.getTime() + 20 * 60_000) return;
  await saveStateFile(admin, path(owner), { ...state, idleUntil: undefined, deeper: new Date(now.getTime() + 30 * 60_000).toISOString() }, "precheck_not_saved");
}

/** True while a Shopee place waits for a confirmed product (askDeeperPrecheck). */
export async function deeperWanted(admin: SupabaseClient, owner: string, now = new Date()) {
  const state = await readPrecheck(admin, owner);
  return !!state?.deeper && Date.parse(state.deeper) > now.getTime();
}
