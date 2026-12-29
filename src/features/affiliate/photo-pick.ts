import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/**
 * 30 Dec (Lucky: clips must match the real product; the 43 clips of 29 Dec: 40 of 43 listing covers were banners, the 3
 * plain ones all came out right): a plan clip is made from one photo, the showcase cover. While the owner's Chrome has
 * nothing to make, it opens a ranked product's TikTok Shop page (one at a time, a background tab), reads its listing
 * photos, and Meta AI picks the one that shows only this product, in the variant and piece count of its name, with the
 * least text. NONE keeps the cover. No cropping. The next clip of that product is made from the picked photo, the cover
 * second. Nothing is read from Supabase Storage: the photos come from the shop.
 *
 * Off until it is proven on the products that came out wrong (remade, not posted, judged by eye and by the check).
 */
export const PHOTO_PICK = false;
let enabled: boolean = PHOTO_PICK;
/** Tests only: the switch on or off. */
export const setPhotoPickForTest = (on: boolean) => { enabled = on; };
/** Ranked products looked at ahead, at most. */
const AHEAD = 20;
/** Pages opened a Bangkok day, at most, for one owner (TikTok sees a person browsing, not a crawler). */
const PAGES_A_DAY = 30;
/** A page or a pick handed out and not answered is handed out again after this (once). */
const CLAIM_MS = 10 * 60_000;
/** A sign-in or a check on TikTok's page stops all page opening for this long. */
const WALL_PAUSE_MS = 24 * 60 * 60_000;
/** A pick is used for this long; then the product's page is read again. */
const KEEP_MS = 14 * 24 * 60 * 60_000;
/** At most this many photos go to Meta AI. */
export const MAX_PICK_PHOTOS = 5;

export interface PhotoPickEntry { state: "PAGE" | "PICK" | "DONE" | "FAILED"; at: string; claimedAt?: string; tries?: number; title?: string;
  urls?: string[]; url?: string | null; why?: string }
interface PickFile { products: Record<string, PhotoPickEntry>; pausedUntil?: string; pages?: Record<string, number> }

const pickPath = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/photo-picks.json`;
};
const day = (now: Date) => new Date(now.getTime() + 7 * 60 * 60_000).toISOString().slice(0, 10);
async function readFile(admin: SupabaseClient, owner: string): Promise<PickFile> {
  const { readStateFile } = await import("@/features/flow-farm/service");
  const file = await readStateFile<PickFile>(admin, pickPath(owner)).catch(() => null);
  return { products: file?.products ?? {}, ...(file?.pausedUntil ? { pausedUntil: file.pausedUntil } : {}), pages: file?.pages ?? {} };
}
async function writeFile(admin: SupabaseClient, owner: string, file: PickFile, now: Date) {
  const { saveStateFile } = await import("@/features/flow-farm/service");
  // Old entries go, so the file stays small.
  const keep = Object.entries(file.products).filter(([, e]) => now.getTime() - Date.parse(e.at) < KEEP_MS).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 300);
  const today = day(now);
  await saveStateFile(admin, pickPath(owner), { ...file, products: Object.fromEntries(keep), pages: { [today]: file.pages?.[today] ?? 0 } }, "photo_picks_not_saved");
}

/** The shop image hosts the extension may download from (as the clip check). */
const SHOP_IMAGE = /^https:\/\/[^/?#]*(?:^|\.)(?:ibyteimg\.com|byteimg\.com|tiktokcdn\.com|tiktokcdn-(?:us|eu)\.com)\//i;
export const shopImage = (url: string) => SHOP_IMAGE.test(url) && !/[\s"'<>]/.test(url);

export function pickQuestion(title: string, count: number) {
  const name = title.replace(/["\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  return `Pictures 1 to ${count} are photos from one shop listing. Listing name: "${name}". Which ONE picture shows only this product, ` +
    "exactly the variant and the number of pieces this listing sells, clearly and whole, with the least text, banners, extra items " +
    "or people? If none shows it clearly, answer NONE. Reply PHOTO- and the picture's number, or PHOTO-NONE. Do not make a picture or a video.";
}
/** Meta AI's answer: the picked photo's index (0-based), or null for NONE or no clear answer. */
export function pickVerdict(reply: string, count: number): number | null {
  const found = [...String(reply ?? "").toUpperCase().matchAll(/PHOTO-\s*\**\s*(NONE|\d{1,2})/g)].map(m => m[1]);
  const last = found[found.length - 1];
  if (!last || last === "NONE") return null;
  const n = Number(last);
  return n >= 1 && n <= count ? n - 1 : null;
}

/** For making a clip: the picked photo first, the cover second (or only the cover). */
export async function pickedPhotos(admin: SupabaseClient, owner: string, productId: string, cover: string | null, now = new Date()) {
  const base = cover ? [cover] : [];
  if (!enabled) return base;
  const entry = (await readFile(admin, owner).catch(() => null))?.products[productId];
  if (!entry || entry.state !== "DONE" || !entry.url || now.getTime() - Date.parse(entry.at) > KEEP_MS) return base;
  return [entry.url, ...base.filter(u => u !== entry.url)];
}

/**
 * Work for an idle Chrome (nothing to make, nothing to check): a pick whose photos are read, else the next ranked
 * product's page. Asked on the extension's regular check; at most one at a time.
 */
export async function claimPhotoWork(admin: SupabaseClient, owner: string, now = new Date()) {
  if (!enabled) return null;
  const file = await readFile(admin, owner);
  if (file.pausedUntil && Date.parse(file.pausedUntil) > now.getTime()) return null;
  const open = (e: PhotoPickEntry) => !e.claimedAt || now.getTime() - Date.parse(e.claimedAt) > CLAIM_MS;
  const busy = Object.values(file.products).some(e => (e.state === "PAGE" || e.state === "PICK") && !open(e));
  if (busy) return null;
  const pick = Object.entries(file.products).find(([, e]) => e.state === "PICK" && open(e));
  if (pick) {
    const [productId, e] = pick;
    if ((e.tries ?? 0) >= 2) { file.products[productId] = { ...e, state: "FAILED", why: "no answer", claimedAt: undefined }; await writeFile(admin, owner, file, now); return null; }
    file.products[productId] = { ...e, claimedAt: now.toISOString(), tries: (e.tries ?? 0) + 1 };
    await writeFile(admin, owner, file, now);
    return { kind: "pick" as const, productId, question: pickQuestion(e.title ?? "", e.urls!.length), urls: e.urls! };
  }
  if ((file.pages?.[day(now)] ?? 0) >= PAGES_A_DAY) return null;
  const { affiliateRanking, needsClip } = await import("./auto");
  const ranked = (await affiliateRanking(admin, owner, now).catch(() => [])).filter(needsClip).slice(0, AHEAD);
  const next = ranked.map(r => r.product).find(p => {
    const e = file.products[p.product_id];
    return !!p.product_url && !!p.image_url && (!e || (e.state === "PAGE" && open(e) && (e.tries ?? 0) < 2));
  });
  if (!next) return null;
  const before = file.products[next.product_id];
  file.products[next.product_id] = { state: "PAGE", at: now.toISOString(), claimedAt: now.toISOString(), tries: (before?.tries ?? 0) + 1, title: next.title.slice(0, 200), urls: [next.image_url!] };
  file.pages = { [day(now)]: (file.pages?.[day(now)] ?? 0) + 1 };
  await writeFile(admin, owner, file, now);
  return { kind: "page" as const, productId: next.product_id, url: next.product_url };
}

export const photoReportSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("page"), productId: z.string().min(1).max(40), images: z.array(z.string().max(2000)).max(40).optional(), wall: z.boolean().optional(), error: z.string().max(200).optional() }),
  z.object({ kind: z.literal("pick"), productId: z.string().min(1).max(40), reply: z.string().max(4000).optional(), error: z.string().max(200).optional() }),
]);

/** What the owner's Chrome read on the page, or Meta AI's pick. */
export async function reportPhotoWork(admin: SupabaseClient, owner: string, input: z.infer<typeof photoReportSchema>, now = new Date()) {
  const file = await readFile(admin, owner);
  const e = file.products[input.productId];
  if (!e || !e.claimedAt) return { ok: false };
  if (input.kind === "page") {
    if (e.state !== "PAGE") return { ok: false };
    if (input.wall) {
      // TikTok asked for a sign-in or a check: no page is opened again for a day; this product keeps its cover.
      file.pausedUntil = new Date(now.getTime() + WALL_PAUSE_MS).toISOString();
      file.products[input.productId] = { ...e, state: "FAILED", claimedAt: undefined, why: "sign-in or check page" };
    } else {
      const cover = e.urls?.[0] ?? null;
      const found = [...new Set([cover, ...(input.images ?? []).map(u => u.split("#")[0])].filter((u): u is string => !!u && shopImage(u)))].slice(0, MAX_PICK_PHOTOS);
      file.products[input.productId] = found.length >= 2 ? { ...e, state: "PICK", urls: found, claimedAt: undefined, tries: 0 }
        : input.error && (e.tries ?? 0) < 2 ? { ...e, claimedAt: undefined, why: input.error.slice(0, 160) }
        : { ...e, state: "DONE", url: null, claimedAt: undefined, why: found.length ? "one photo only" : (input.error ?? "no photos").slice(0, 160) };
    }
  } else {
    if (e.state !== "PICK" || !e.urls) return { ok: false };
    if (!input.reply?.trim()) file.products[input.productId] = { ...e, claimedAt: undefined, why: (input.error ?? "no answer").slice(0, 160) };
    else {
      const index = pickVerdict(input.reply, e.urls.length);
      file.products[input.productId] = { ...e, state: "DONE", at: now.toISOString(), claimedAt: undefined, url: index === null ? null : e.urls[index],
        why: index === null ? "Meta AI: NONE (the cover stays)" : `Meta AI: photo ${index + 1} of ${e.urls.length}` };
    }
  }
  await writeFile(admin, owner, file, now);
  return { ok: true };
}
