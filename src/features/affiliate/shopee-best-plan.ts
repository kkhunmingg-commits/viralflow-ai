/**
 * 29 Dec 19:50 (Lucky: "tiktok ก็หาสินค้าขายดีของ tiktok shopee ก็ดึงสินค้าขายดี shopee ทำ tiktok ก่อนเสร็จแล้วก็มาทำ shopee",
 * stage 1 of the split): Shopee's own best sellers, read look-only from the Shopee app (workers/phone-usb/shopee_offers.py),
 * fill the Shopee places a TikTok product cannot fill, at most BEST_PER_DAY clips a Bangkok day, and only once the day's
 * TikTok set is made. Each pick is looked up first in Shopee Affiliate (the extension's lookup) for its full name, link
 * and photo; it is used only when that item is the very row the phone read (same name start, same price), sells one
 * piece, and is not refused. Pure rules here; shopee-best.ts does the reading and writing.
 */
import { packCountOf } from "@/features/product-links/shopee-match";

/** The one place to change how many best-seller clips a day may be made (stage 1: about 5). */
export const BEST_PER_DAY = 5;
/** Lookups of picks: one at a time, at least this far apart (3 in 10 minutes), at most two tries for each pick. */
export const BEST_LOOKUP_GAP_MS = 3 * 60_000;
export const BEST_PENDING_MS = 10 * 60_000;
export const BEST_TRIES = 2;

/** A pick as shopee_offers.py writes it (the name may be cut by the screen). */
export interface OfferPick { title: string; rateUpTo: number; price: number; priceHigh?: number | null; sold: number | null; soldText?: string }
export interface OfferMatch { itemId: string; title: string; price: number | null; rate: number; link: string; image?: string | null }
export interface OfferItem extends OfferPick { key: string; tries: number; at?: string; error?: string; match?: OfferMatch; usedBy?: string }
export interface OffersState { date: string; items: OfferItem[]; pending?: { id: string; key: string; at: string }; lastAt?: string; stopUntil?: string }

const norm = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[\s\[\]【】()（）|,，.\-–—!！*]+/g, "");
export const offerKey = (title: string) => norm(title).slice(0, 40);

/** The date of the newest offers file to use, as YYYY-MM-DD (Bangkok), today first, else yesterday. */
export function bangkokDay(now: number, back = 0) {
  return new Date(now + 7 * 3_600_000 - back * 86_400_000).toISOString().slice(0, 10);
}
export function nextBangkokMidnight(now: number) {
  return new Date(Math.floor((now + 7 * 3_600_000) / 86_400_000) * 86_400_000 + 86_400_000 - 7 * 3_600_000).toISOString();
}

/** A new day's state from its picks: single-piece ones first, then by the file's own order (commission x sales). */
export function seedState(date: string, picks: OfferPick[]): OffersState {
  const seen = new Set<string>();
  const items = picks.filter(p => p?.title && p.price > 0).map(p => ({ ...p, key: offerKey(p.title), tries: 0 }))
    .filter(p => !seen.has(p.key) && !!seen.add(p.key));
  const one = (p: OfferItem) => ((packCountOf(p.title) ?? 1) > 1 ? 1 : 0);
  return { date, items: items.map((p, i) => ({ p, i })).sort((a, b) => one(a.p) - one(b.p) || a.i - b.i).map(x => x.p) };
}

/** The next pick to look up, or null (one waits, too soon, stopped, or none left). */
export function nextToLookUp(state: OffersState, now: number): OfferItem | null {
  if (state.stopUntil && Date.parse(state.stopUntil) > now) return null;
  if (state.pending && now - Date.parse(state.pending.at) < BEST_PENDING_MS) return null;
  if (state.lastAt && now - Date.parse(state.lastAt) < BEST_LOOKUP_GAP_MS) return null;
  return state.items.find(p => !p.match && p.tries < BEST_TRIES && !p.usedBy && !(p.error && !p.error.startsWith("UI:"))) ?? null;
}

/** The item Shopee Affiliate returned is the row the phone read: its name starts the same (as far as the cut name goes,
 * at least 20 letters) and its price is the row's (within 0.5 baht, or inside the row's range). */
export function offerMatches(pick: OfferPick, match: OfferMatch) {
  const a = norm(pick.title).replace(/…$/, ""), b = norm(match.title);
  const n = Math.min(a.length, b.length);
  if (n < 20 || a.slice(0, n) !== b.slice(0, n)) return false;
  if (match.price === null) return false;
  const high = pick.priceHigh ?? pick.price;
  return match.price >= pick.price - 0.5 && match.price <= high + 0.5;
}

/** Why a looked-up pick is not used (null: it may be used). */
export function offerRefusedWhy(pick: OfferPick, match: OfferMatch, refused: (m: OfferMatch) => string | null) {
  if (!offerMatches(pick, match)) return "not the row the phone read (name or price)";
  const pieces = packCountOf(match.title);
  if (pieces !== null && pieces > 1) return `sells ${pieces} pieces`;
  return refused(match);
}

/** A best-seller clip may be made now: the day's TikTok set is made (no round left to start, no TikTok clip of the run
 * still being made) and fewer than BEST_PER_DAY were made today. */
export function bestAllowed(input: { roundsStarted: number; rounds: number; tiktokMaking: number; madeToday: number; limit?: number }) {
  return input.roundsStarted >= input.rounds && input.tiktokMaking === 0 && input.madeToday < (input.limit ?? BEST_PER_DAY);
}

/** A lookup error that means the page asked for a person (captcha, a check): no more lookups of picks today. */
export const lookupBlocked = (error: string | undefined) => !!error && /captcha|verify|ยืนยันตัวตน|robot|traffic|blocked/i.test(error);
