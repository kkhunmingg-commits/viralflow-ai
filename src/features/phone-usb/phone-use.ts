import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { oneAtATime } from "@/lib/pc-lock";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";

/**
 * 31 Dec 2026 (Lucky: "ห้ามยุ่งกับมือถือ คนละเครื่องกัน", then "ให้ถามก่อน"): a computer sends a phone it has not seen before nothing
 * at all until the owner presses "ใช้เครื่องนี้" on the phones page. No answer means no. One small file per owner. A phone used
 * before that day counts as allowed: the computer says it has used it, or it is on the owner's list already.
 */
export interface PhoneUse { use?: boolean; model?: string; /** When it was answered, or first asked about. */ at: string }
export type PhoneUses = Record<string, PhoneUse>;
/** Left alone by Lucky's word on 31 Dec, wherever it is plugged in; only a press on the page changes that. */
export const NEVER = ["3eee07a4307584b4da99fb01"];
const MAX_KEPT = 100, serialOk = /^[A-Za-z0-9._:-]{3,64}$/;
const never = (serial: string) => NEVER.includes(createHash("sha256").update(serial).digest("hex").slice(0, 24));
const filePath = (owner: string) => { if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER"); return `owner/${owner}/phone-use.json`; };
export const readPhoneUses = async (admin: SupabaseClient, owner: string): Promise<PhoneUses> => (await readStateFile<{ phones: PhoneUses }>(admin, filePath(owner)))?.phones ?? {};
const save = (admin: SupabaseClient, owner: string, phones: PhoneUses) => saveStateFile(admin, filePath(owner), { phones }, "phone_use_not_saved");

export interface AskedPhone { serial: string; model?: string | null; /** This computer worked with it before it had to ask. */ used?: boolean; /** On this computer's own list of phones to leave alone. */ alone?: boolean }
/** A computer asks about the phones on its cables. A phone without an answer is not in the reply; it is shown on the page. */
export async function askPhoneUse(admin: SupabaseClient, owner: string, asked: AskedPhone[], now = new Date()) {
  let phones = await readPhoneUses(admin, owner);
  const open = (all: PhoneUses) => asked.filter(p => serialOk.test(p.serial) && all[p.serial]?.use === undefined && (!all[p.serial] || p.used || p.alone));
  if (open(phones).length) phones = await oneAtATime(filePath(owner), async () => {
    const all = await readPhoneUses(admin, owner), left = open(all), at = now.toISOString();
    if (!left.length) return all;
    const listed = await admin.from("phone_devices").select("serial").eq("owner_id", owner).in("serial", left.map(p => p.serial));
    if (listed.error) throw new Error("phones_unavailable");
    const known = new Set(((listed.data ?? []) as { serial: string }[]).map(r => r.serial));
    for (const p of left) {
      const use = never(p.serial) || p.alone ? false : p.used || known.has(p.serial) ? true : undefined;
      all[p.serial] = { ...(use === undefined ? {} : { use }), ...(p.model ? { model: p.model } : {}), at };
    }
    // Unanswered ones go first when there are too many.
    const kept = Object.fromEntries(Object.entries(all).sort(([, a], [, b]) => Number(b.use !== undefined) - Number(a.use !== undefined) || b.at.localeCompare(a.at)).slice(0, MAX_KEPT));
    await save(admin, owner, kept);
    return kept;
  });
  return answers(phones);
}
/** What was answered so far, without the phones still waiting: goes with a computer's regular check too. */
export const answers = (phones: PhoneUses) => Object.fromEntries(Object.entries(phones).flatMap(([serial, p]) => p.use === undefined ? [] : [[serial, { use: p.use, at: p.at }]])) as Record<string, { use: boolean; at: string }>;

/** The owner's press on the phones page. */
export async function setPhoneUse(admin: SupabaseClient, owner: string, serial: string, use: boolean, now = new Date()) {
  if (!serialOk.test(serial)) throw new Error("INVALID_PHONE");
  await oneAtATime(filePath(owner), async () => {
    const all = await readPhoneUses(admin, owner);
    all[serial] = { ...all[serial], use, at: now.toISOString() };
    await save(admin, owner, all);
  });
}
