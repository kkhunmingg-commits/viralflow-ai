import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sharedState } from "@/lib/shared-state";

/**
 * 30 Dec (Supabase free log allowance: every call to it writes log lines): the owner's PC answers a phone app's empty check
 * from its own memory. Two copies of the server run there: the website (127.0.0.1:3998), where jobs are queued and phones
 * taken off, and the posting copy (3999). A phone away from home asks 3999, one at home 3998 (31 Dec: a plan started on 3999
 * waited because 3998 still remembered "nothing"), so a change on either drops the phone's memory in both.
 * Kept on globalThis: pages and routes may load their own copy of a module.
 */
/** One real post the owner sent to one phone (phone-live.ts postOnce): that job alone, for a few hours, whatever the switch says. */
export type OnePost = { postId: string; until: number };
export type KnownPhone = { owner: string; serial: string; live: boolean; once?: OnePost; until: number };
type Memory = { tokens: Map<string, KnownPhone>; quiet: Map<string, number>; seen: Map<string, number>; changes: Map<string, number> };
const store = globalThis as typeof globalThis & { __vfPhones?: Memory };
export const phoneMemory: Memory = store.__vfPhones ??= { tokens: new Map(), quiet: new Map(), seen: new Map(), changes: new Map() };
export const phoneKey = (owner: string, serial: string) => `${owner}|${serial}`;
/** On the PC every change reaches the memory, so it lasts; elsewhere another server may have made the change. */
const onPc = () => process.env.VF_POSTING_ONLY !== undefined;
export const tokenKeepMs = () => onPc() && !sharedState() ? 60 * 60_000 : 2 * 60_000;
export const quietKeepMs = (live: boolean) => onPc() && !live ? 2 * 3600_000 : 60_000;
/** Read before asking the database, compared before remembering: an answer older than a change is never kept. */
export const changesOf = (key: string) => phoneMemory.changes.get(key) ?? 0;

/** Forgets a phone in this copy only. */
export function forgetPhone(owner: string, serial: string) {
  const key = phoneKey(owner, serial);
  if (phoneMemory.changes.size > 5000) phoneMemory.changes.clear();
  phoneMemory.changes.set(key, Date.now() + Math.random());
  phoneMemory.quiet.delete(key);
  for (const [hash, known] of phoneMemory.tokens) if (known.owner === owner && known.serial === serial) phoneMemory.tokens.delete(hash);
}

/**
 * 2 Jan 2027: with more than one server (lib/shared-state.ts) "nothing new" is kept in the database. An idle check is then one
 * small call instead of the plan and job files (about 31 KB each time).
 */
export type Gate = { hash: string; at: string };
export const gateKeepMs = (live: boolean) => live ? 30 * 60_000 : 2 * 3600_000;
export async function askGate(admin: SupabaseClient, hash: string): Promise<{ quiet: true; live: boolean } | { quiet: false; gate: Gate | null }> {
  const { data, error } = await admin.rpc("phone_gate_ask", { p_hash: hash }), said = data as { quiet?: boolean; live?: boolean; at?: string } | null;
  if (!error && said?.quiet) return { quiet: true, live: said.live === true };
  return { quiet: false, gate: !error && said?.at ? { hash, at: said.at } : null };
}
export async function restGate(admin: SupabaseClient, gate: Gate, phone: { owner: string; serial: string; live: boolean }, until: number) {
  await admin.rpc("phone_gate_rest", { p_hash: gate.hash, p_owner: phone.owner, p_serial: phone.serial, p_live: phone.live, p_until: new Date(until).toISOString(), p_at: gate.at });
}
async function openGate(owner: string, serial: string) {
  const admin = (await import("@/lib/supabase/admin")).createAdminClient();
  for (let attempt = 0; attempt < 3; attempt++) if (!(await admin.rpc("phone_gate_open", { p_owner: owner, p_serial: serial })).error) return;
  console.error("[phone] the gate was not opened; the phone asks again by itself within 2 hours");
}

/** A job was queued, or the phone was changed or taken off: the next check asks the database again. */
export async function phoneChanged(owner: string, serial: string, fetchImpl: typeof fetch = fetch) {
  forgetPhone(owner, serial);
  if (sharedState()) await openGate(owner, serial);
  const token = (process.env.FLOW_WORKER_TOKEN ?? "").replace(/^\uFEFF/, "").trim();
  const copy = process.env.VF_POSTING_ONLY;
  if ((copy !== "0" && copy !== "1") || token.length < 32) return;
  const told = tellOther(copy === "0" ? 3999 : 3998, token, owner, serial, fetchImpl);
  // The posting copy never waits for the website: posts go on while that one is swapped or down.
  if (copy === "0") await told;
}
async function tellOther(port: number, token: string, owner: string, serial: string, fetchImpl: typeof fetch) {
  for (let attempt = 0; attempt < 3; attempt++) {
    // Swapping in a new version takes about a second; the new copy starts with an empty memory anyway.
    if (attempt) await new Promise(done => setTimeout(done, 1500));
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/flow-worker/phone-changed`, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ owner, serial }) }).catch(() => null);
    if (response?.ok) return;
  }
  console.error("[phone] the other copy was not told about a change; it asks again by itself within 2 hours");
}
