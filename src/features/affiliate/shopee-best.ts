import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { bangkokDay, bestAllowed, lookupBlocked, nextBangkokMidnight, nextToLookUp, offerRefusedWhy, seedState, BEST_TRIES,
  type OfferMatch, type OfferPick, type OffersState } from "./shopee-best-plan";

/** See shopee-best-plan.ts. The list comes from the laptop as owner/<owner>/shopee-offers/<date>.json (phone-usb service). */
const dir = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/shopee-offers`;
};
const statePath = (owner: string) => `${dir(owner)}/state.json`;
let pendingId: string | null = null; // the lookup handed out, so other reports need no read

/** Today's state; a newer offers file (today's, else yesterday's) starts it again. */
export async function readOffers(admin: SupabaseClient, owner: string, now = Date.now()): Promise<OffersState | null> {
  const state = await readStateFile<OffersState>(admin, statePath(owner));
  for (const back of [0, 1]) {
    const date = bangkokDay(now, back);
    if (state?.date === date) return state;
    if (state && state.date > date) return state;
    const file = await readStateFile<{ picks?: OfferPick[] }>(admin, `${dir(owner)}/${date}.json`).catch(() => null);
    if (file?.picks?.length) {
      const fresh = seedState(date, file.picks);
      await saveStateFile(admin, statePath(owner), fresh, "offers_not_saved");
      return fresh;
    }
  }
  return state;
}

/** The extension's lookup of the next pick ({ job, query, title, price }, like a clip's), or null. */
export async function claimOfferLookup(admin: SupabaseClient, owner: string, now = new Date()) {
  const state = await readOffers(admin, owner, now.getTime());
  if (!state) return null;
  const item = nextToLookUp(state, now.getTime());
  if (!item) return null;
  const id = crypto.randomUUID();
  item.tries += 1;
  state.pending = { id, key: item.key, at: now.toISOString() };
  state.lastAt = now.toISOString();
  await saveStateFile(admin, statePath(owner), state, "offers_not_saved");
  pendingId = id;
  return { job: id, query: item.title.replace(/…$/, "").slice(0, 80), title: item.title, price: item.price };
}

/** The lookup's answer for a pick; null when the id is not the pick waiting for one. */
export async function reportOfferLookup(admin: SupabaseClient, owner: string, id: string, result: { ok?: boolean; error?: string; match?: unknown }, now = new Date()) {
  if (pendingId !== null && pendingId !== id) return null;
  const state = await readStateFile<OffersState>(admin, statePath(owner));
  if (!state?.pending || state.pending.id !== id) return null;
  pendingId = null;
  const item = state.items.find(p => p.key === state.pending!.key);
  state.pending = undefined;
  if (item) {
    const { shopeeMatchSchema, itemRefused, REFUSED_ITEMS } = await import("@/features/product-links/shopee-match");
    const { intimateProduct } = await import("./shape-risk");
    const parsed = result.ok ? shopeeMatchSchema.safeParse(result.match) : null;
    item.at = now.toISOString();
    if (parsed?.success) {
      const m = parsed.data as OfferMatch;
      // Lucky's lists: refused items, intimate products, and products not to be posted (RIFOAM, vibration plates).
      const why = offerRefusedWhy(item, m, x => (itemRefused(x.itemId) ? REFUSED_ITEMS[x.itemId] : intimateProduct(x.title) ? "intimate product"
        : /rifoam|ไรโฟม|เครื่องสั่น|vibrat/i.test(x.title) ? "not to be posted" : null));
      if (why) item.error = `REFUSED: ${why}`.slice(0, 120);
      else { item.match = m; item.error = undefined; }
    } else {
      item.error = String(result.error ?? "BAD_MATCH").slice(0, 80);
      if (lookupBlocked(result.error)) state.stopUntil = nextBangkokMidnight(now.getTime());
      if (item.error.startsWith("UI:") && item.tries >= BEST_TRIES) item.error = `GAVE_UP ${item.error}`;
    }
  }
  await saveStateFile(admin, statePath(owner), state, "offers_not_saved");
  return !!item?.match;
}

/** A confirmed pick for a best-seller clip now, or null (the TikTok set is not made yet, today's limit is reached, none). */
export async function bestSellerFor(admin: SupabaseClient, owner: string, plan: { id: string; rounds: number; roundsStarted: number }, now = new Date()) {
  const since = new Date(Date.parse(`${bangkokDay(now.getTime())}T00:00:00+07:00`)).toISOString();
  const [making, made] = await Promise.all([
    admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("script->rotation->>plan", plan.id)
      .is("script->rotation->shopeeOnly", null).in("status", ["PRODUCING", "ASSEMBLING"]).is("script->rotation->>error", null),
    admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("script->rotation->>bestSeller", "true").gte("created_at", since)]);
  if (making.error || made.error) return null;
  if (!bestAllowed({ roundsStarted: plan.roundsStarted, rounds: plan.rounds, tiktokMaking: making.count ?? 1, madeToday: made.count ?? Infinity })) return null;
  const state = await readOffers(admin, owner, now.getTime());
  const item = state?.items.find(p => p.match && !p.usedBy);
  return item && state ? { state, item, match: item.match! } : null;
}

/** Marks a pick used by the clip made from it, so it is never made twice. */
export async function markOfferUsed(admin: SupabaseClient, owner: string, state: OffersState, key: string, clipId: string) {
  const item = state.items.find(p => p.key === key);
  if (!item) return;
  item.usedBy = clipId;
  await saveStateFile(admin, statePath(owner), state, "offers_not_saved");
}
