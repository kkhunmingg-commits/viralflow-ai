import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { PhoneAccounts } from "./contracts";
import { oneAtATime } from "@/lib/pc-lock";
import { changesOf, phoneChanged, phoneKey, phoneMemory, tokenKeepMs, type OnePost } from "./phone-memory";
import { claimStateFile, readStateFile, removeStateFile, saveStateFile } from "@/features/flow-farm/service";

/**
 * 30 Dec 2026: ViralFlow Phone (the Android app that posts by itself) signs in with a token of its own, one per phone, next
 * to the computer's (flow-farm/worker-auth.ts, one per account). It starts with vfp_, so nothing that takes a computer's
 * token accepts it. The owner makes a one-time code on /phones; the app trades it for the token (phone-pair).
 * Private state bucket: phone-pair/<code hash>.json, phone-tokens/<token hash>.json, owner/<id>/phone-tokens.json.
 */
const TOKEN = /^vfp_[A-Za-z0-9_-]{43}$/, OWNER = /^[0-9a-f-]{36}$/i;
/** No 0/O, 1/I/L: read from a screen and typed on a phone. */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAIR_MS = 10 * 60_000, PHONE_SEEN_MS = 30 * 60_000;
const MAX_PHONES = 20;
/** The id the app makes once: never the serial of a phone that a computer reports over USB. */
export const appSerial = z.string().regex(/^app-[A-Za-z0-9-]{8,56}$/);
export const phonePairSchema = z.object({ code: z.string().max(20), serial: appSerial, model: z.string().max(60).optional() });
/** live: may get real posts (phone-live.ts). Set only by the owner on /phones (setPhoneAppLive), never by pairing (and dropped when paired again), so an app phone is practice only by default. */
export type PairedPhone = { hash: string; model: string | null; pairedAt: string; live?: boolean; /** Kept while real posts are off, put back when they are on again. */ accounts?: PhoneAccounts; once?: OnePost };

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const codePath = (code: string, used = false) => `phone-pair/${hashOf(code)}${used ? ".used" : ""}.json`;
const tokenPath = (hash: string) => `phone-tokens/${hash}.json`;
const listPath = (owner: string) => { if (!OWNER.test(owner)) throw new Error("INVALID_OWNER"); return `owner/${owner}/phone-tokens.json`; };
const cache = phoneMemory.tokens;

/** The phone token of a request, as it is stored. */
export const phoneHash = (request: Request) => { const token = /^Bearer (vfp_.*)$/.exec(request.headers.get("authorization") ?? "")?.[1]?.trim(); return token && TOKEN.test(token) ? hashOf(token) : null; };

export const pairedPhones = async (admin: SupabaseClient, owner: string) => await readStateFile<Record<string, PairedPhone>>(admin, listPath(owner)) ?? {};

/** The website and the posting copy both change this list: one at a time, so a switch turned off never comes back. */
const changeList = (admin: SupabaseClient, owner: string, change: (list: Record<string, PairedPhone>) => Record<string, PairedPhone> | null) => oneAtATime(listPath(owner), async () => {
  const next = change(await pairedPhones(admin, owner));
  if (next) await saveStateFile(admin, listPath(owner), next, "phone_token_not_saved");
});

/** Real posts by the app on this phone, on or off. Off by default; only the owner's own press on /phones calls this. */
export async function setPhoneAppLive(admin: SupabaseClient, owner: string, serial: string, live: boolean) {
  await changeList(admin, owner, list => {
    const phone = list[serial];
    if (!phone) throw new Error("PHONE_NOT_PAIRED");
    const { live: _was, once: _one, ...rest } = phone; void _was; void _one;
    return { ...list, [serial]: live ? { ...rest, live: true } : rest };
  });
  await phoneChanged(owner, serial);
  // While off, its accounts leave the phone list, so nothing is planned for a phone that will not post; they come back with it.
  const row = (await admin.from("phone_devices").select("accounts").eq("owner_id", owner).eq("serial", serial).maybeSingle()).data as { accounts: PhoneAccounts | null } | null;
  const any = (accounts: PhoneAccounts | null | undefined) => Object.values(accounts ?? {}).some(list => list?.length), set = async (accounts: PhoneAccounts) => {
    if ((await admin.from("phone_devices").update({ accounts }).eq("owner_id", owner).eq("serial", serial)).error) throw new Error("phone_not_saved");
  };
  if (!live && any(row?.accounts)) {
    await changeList(admin, owner, list => list[serial] ? { ...list, [serial]: { ...list[serial], accounts: row!.accounts! } } : null);
    await set({});
  } else if (live && !any(row?.accounts)) {
    const before = (await pairedPhones(admin, owner))[serial]?.accounts;
    if (any(before)) await set(before!);
  }
}

/** The one real post of a phone that is otherwise practice only (phone-live.ts postOnce). */
export async function setPhoneOnce(admin: SupabaseClient, owner: string, serial: string, once: OnePost) {
  await changeList(admin, owner, list => { if (!list[serial]) throw new Error("PHONE_NOT_PAIRED"); return { ...list, [serial]: { ...list[serial], once } }; });
  await phoneChanged(owner, serial);
}

export async function makePairCode(admin: SupabaseClient, owner: string, now = Date.now()) {
  if (!OWNER.test(owner)) throw new Error("INVALID_OWNER");
  const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  await saveStateFile(admin, codePath(code), { owner, until: now + PAIR_MS }, "pair_code_not_saved");
  return code;
}

/** The app's half: null for a wrong, old or used code (never which of them). Pairing the same phone again replaces its token. */
export async function pairPhone(admin: SupabaseClient, input: z.infer<typeof phonePairSchema>, now = Date.now()) {
  const code = input.code.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== 8 || [...code].some(letter => !LETTERS.includes(letter))) return null;
  const entry = await readStateFile<{ owner: string; until: number }>(admin, codePath(code));
  if (!entry || !OWNER.test(entry.owner) || !(entry.until > now)) return null;
  const phones = await pairedPhones(admin, entry.owner);
  if (!phones[input.serial] && Object.keys(phones).length >= MAX_PHONES) return null;
  // Only one call can create this file, so a code works once even when two phones send it together.
  if (!await claimStateFile(admin, codePath(code, true), { at: now })) return null;
  await removeStateFile(admin, codePath(code)).catch(() => {});
  const token = `vfp_${randomBytes(32).toString("base64url")}`, hash = hashOf(token), before = phones[input.serial]?.hash;
  await saveStateFile(admin, tokenPath(hash), { owner: entry.owner, serial: input.serial }, "phone_token_not_saved");
  await changeList(admin, entry.owner, list => ({ ...list, [input.serial]: { hash, model: input.model ?? null, pairedAt: new Date(now).toISOString() } }));
  await phoneChanged(entry.owner, input.serial);
  if (before) { cache.delete(before); await removeStateFile(admin, tokenPath(before)).catch(() => {}); }
  return { owner: entry.owner, token };
}

/** Which phone is calling. undefined: not a phone token (a computer's, or none). null: a phone token that no longer works. */
export async function authorizePhone(request: Request, admin: () => SupabaseClient, now = Date.now()) {
  const token = /^Bearer (vfp_.*)$/.exec(request.headers.get("authorization") ?? "")?.[1]?.trim();
  if (!token) return undefined;
  if (!TOKEN.test(token)) return null;
  const hash = hashOf(token), known = cache.get(hash);
  if (known && known.until > now) return { owner: known.owner, serial: known.serial, live: known.live, ...(known.once ? { once: known.once } : {}) };
  cache.delete(hash);
  const client = admin(), entry = await readStateFile<{ owner: string; serial: string }>(client, tokenPath(hash));
  const changes = entry ? changesOf(phoneKey(entry.owner, entry.serial)) : 0;
  const paired = entry && OWNER.test(entry.owner) ? (await pairedPhones(client, entry.owner))[entry.serial] : undefined;
  if (!entry || paired?.hash !== hash) return null;
  const live = paired.live === true, more = paired.once && paired.once.until > now ? { once: paired.once } : {};
  if (cache.size > 2000) cache.clear();
  if (changesOf(phoneKey(entry.owner, entry.serial)) === changes) cache.set(hash, { owner: entry.owner, serial: entry.serial, live, ...more, until: now + tokenKeepMs() });
  return { owner: entry.owner, serial: entry.serial, live, ...more };
}

/** Taken off on the web: this phone's token stops working (on another server than the PC within 2 minutes). */
export async function unpairPhone(admin: SupabaseClient, owner: string, serial: string) {
  let gone: PairedPhone | undefined;
  await changeList(admin, owner, ({ [serial]: found, ...rest }) => (gone = found) ? rest : null);
  if (!gone) return;
  cache.delete(gone.hash);
  await removeStateFile(admin, tokenPath(gone.hash)).catch(() => {});
  await phoneChanged(owner, serial);
}
