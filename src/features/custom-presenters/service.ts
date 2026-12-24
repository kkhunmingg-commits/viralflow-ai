import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { accountCustomPresenters, dropCustomPresenter, setAccountsCustomPresenter } from "@/features/product-links/presenter-choice";
import {
  describePresenter, emptyFile, MAX_CUSTOM_PRESENTERS, MAX_SAMPLE_ATTEMPTS, samplePrompt, sampleVerdict, type CustomPresenter, type CustomPresenterFile,
  type PresenterLook,
} from "./plan";

/**
 * 24 Dec (Lucky): presenters the owner makes on the AI-girl page. One small JSON file per owner (no migration). The
 * sample is one flow_clips row of kind PRESENTER_CLIP (kept out of the clip library and the post queues), made by
 * whichever clip maker the owner picked. Nothing here runs in the background: a sample's state is read from its clip
 * row when the owner opens the page (one small query), so no polling, cron or extra function is added.
 */
const BUCKET = "video-assets";
/** Samples being made at one time (each costs a take of credits on Google Flow). */
const MAX_MAKING = 2;
const isUuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
function filePath(owner: string) {
  if (!isUuid(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/custom-presenters.json`;
}
async function readFile(admin: SupabaseClient, owner: string): Promise<CustomPresenterFile> {
  const file = await readStateFile<CustomPresenterFile>(admin, filePath(owner)).catch(() => null);
  return file?.version === 1 && Array.isArray(file.presenters) ? file : emptyFile();
}
async function saveFile(admin: SupabaseClient, owner: string, file: CustomPresenterFile) {
  await saveStateFile(admin, filePath(owner), file, "presenter_not_saved");
}

async function ownAccounts(admin: SupabaseClient, owner: string) {
  const result = await admin.from("tiktok_accounts").select("id,display_name,username,is_mock,authorization_status").eq("owner_id", owner).is("hidden_at", null).order("created_at");
  return ((result.data ?? []) as Array<{ id: string; display_name: string; username: string | null; is_mock: boolean | null; authorization_status: string | null }>)
    .filter(a => process.env.NODE_ENV !== "production" || !a.is_mock);
}

/** The sample take: filed under the owner's first account (every clip maker serves every account). */
async function queueSample(admin: SupabaseClient, owner: string, presenter: CustomPresenter, now: Date) {
  const accounts = await ownAccounts(admin, owner);
  const account = accounts.find(a => a.authorization_status === "authorized") ?? accounts[0];
  if (!account) throw new Error("account_not_found");
  const clipId = crypto.randomUUID();
  const insert = await admin.from("flow_clips").insert({
    id: clipId, owner_id: owner, tiktok_account_id: account.id, batch_id: presenter.id, product_id: null, kind: "PRESENTER_CLIP",
    created_at: now.toISOString(), title: `พรีเซนเตอร์ ${presenter.name} · คลิปตัวอย่าง`.slice(0, 200),
    prompt: samplePrompt(presenter.description, presenter.attempts).slice(0, 12000), caption: `พรีเซนเตอร์ ${presenter.name}`.slice(0, 2200),
    hashtags: [], reference_image_path: null,
  });
  if (insert.error) throw new Error("flow_clips_not_queued");
  return { ...presenter, clipId, attempts: presenter.attempts + 1, status: "MAKING" as const, note: null, confirmed: false, updatedAt: now.toISOString() };
}

/** The old sample's file goes and its row leaves every list (a new sample replaces it, or the presenter is deleted). */
async function dropSample(admin: SupabaseClient, owner: string, clipId: string | null, now: Date) {
  if (!clipId) return;
  const row = await admin.from("flow_clips").select("status,storage_path").eq("owner_id", owner).eq("id", clipId).maybeSingle();
  const clip = row.data as { status: string; storage_path: string | null } | null;
  if (!clip) return;
  if (clip.storage_path) await admin.storage.from(BUCKET).remove([clip.storage_path]).catch(() => {});
  if (clip.status !== "DISCARDED") await admin.from("flow_clips").update({ status: "DISCARDED", storage_path: null, file_deleted_at: now.toISOString(), lease_until: null,
    updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", clipId).neq("status", "GENERATING");
}

export interface PresenterView extends CustomPresenter { accounts: string[] }
/**
 * The page's list: samples still being made are looked up in one query; a finished one is checked from its row and
 * saved, so the next visit reads nothing more. Accounts that use each presenter come from the account-choice file.
 */
export async function listCustomPresenters(admin: SupabaseClient, owner: string, now = new Date()) {
  const file = await readFile(admin, owner);
  const making = file.presenters.filter(p => p.status === "MAKING" && p.clipId).map(p => p.clipId!);
  /** Presenter id → the sample clip that was looked at. */
  const looked = new Map<string, string>();
  if (making.length) {
    const rows = await admin.from("flow_clips").select("id,status,error,storage_path,width,height,duration_seconds").eq("owner_id", owner).in("id", making);
    if (!rows.error) {
      const byId = new Map(((rows.data ?? []) as Array<Parameters<typeof sampleVerdict>[0] & { id: string }>).map(r => [r.id, r]));
      for (const [i, p] of file.presenters.entries()) {
        if (p.status !== "MAKING" || !p.clipId) continue;
        const verdict = sampleVerdict(byId.get(p.clipId));
        if (verdict.status === "MAKING") continue;
        // A made sample that failed the check is not kept (its file would only take up the free storage).
        if (verdict.status === "FAILED") await dropSample(admin, owner, p.clipId, now);
        looked.set(p.id, p.clipId);
        file.presenters[i] = { ...p, status: verdict.status, note: verdict.note, clipId: verdict.status === "FAILED" ? null : p.clipId, updatedAt: now.toISOString() };
      }
    }
  }
  if (looked.size) {
    // Re-read before saving: the owner may have pressed something meanwhile; only the samples looked at change.
    const latest = await readFile(admin, owner);
    const updated = new Map(file.presenters.map(p => [p.id, p]));
    await saveFile(admin, owner, { ...latest, presenters: latest.presenters.map(p => p.status === "MAKING" && p.clipId && looked.get(p.id) === p.clipId ? updated.get(p.id)! : p) })
      .catch(() => {});
  }
  const used = await accountCustomPresenters(admin, owner).catch(() => ({} as Record<string, { id: string }>));
  return file.presenters.map(p => ({ ...p, accounts: Object.entries(used).filter(([, c]) => c.id === p.id).map(([id]) => id) })) as PresenterView[];
}

/** A new presenter from the owner's picks: her fixed words, and her sample queued for the clip maker. */
export async function createCustomPresenter(admin: SupabaseClient, owner: string, input: { name: string; look: PresenterLook }, now = new Date()) {
  const file = await readFile(admin, owner);
  if (file.presenters.length >= MAX_CUSTOM_PRESENTERS) throw new Error("TOO_MANY_PRESENTERS");
  if (file.presenters.filter(p => p.status === "MAKING").length >= MAX_MAKING) throw new Error("SAMPLES_BUSY");
  await import("@/features/flow-farm/service").then(m => m.shareFlowAccounts(admin, owner)).catch(() => {});
  const id = crypto.randomUUID();
  const base: CustomPresenter = { id, name: input.name, look: input.look, description: describePresenter(input.look, input.name), clipId: null, attempts: 0, status: "MAKING",
    note: null, confirmed: false, createdAt: now.toISOString(), updatedAt: now.toISOString() };
  const queued = await queueSample(admin, owner, base, now);
  await saveFile(admin, owner, { ...file, presenters: [...file.presenters, queued] });
  return queued;
}

async function findPresenter(admin: SupabaseClient, owner: string, id: string) {
  const file = await readFile(admin, owner);
  const index = file.presenters.findIndex(p => p.id === id);
  if (index < 0) throw new Error("PRESENTER_NOT_FOUND");
  return { file, index, presenter: file.presenters[index] };
}

/** A new sample for the same presenter (same words, a slightly reworded scene). */
export async function remakeSample(admin: SupabaseClient, owner: string, id: string, now = new Date()) {
  const { file, index, presenter } = await findPresenter(admin, owner, id);
  if (presenter.status === "MAKING") throw new Error("SAMPLE_IN_PROGRESS");
  if (presenter.attempts >= MAX_SAMPLE_ATTEMPTS) throw new Error("TOO_MANY_SAMPLES");
  if (file.presenters.filter(p => p.status === "MAKING").length >= MAX_MAKING) throw new Error("SAMPLES_BUSY");
  await dropSample(admin, owner, presenter.clipId, now);
  file.presenters[index] = await queueSample(admin, owner, { ...presenter, clipId: null }, now);
  await saveFile(admin, owner, file);
}

/** The owner watched the sample and it is not right: the file goes, she can be remade or deleted. */
export async function rejectSample(admin: SupabaseClient, owner: string, id: string, now = new Date()) {
  const { file, index, presenter } = await findPresenter(admin, owner, id);
  if (presenter.status !== "PASSED") throw new Error("SAMPLE_NOT_READY");
  await dropSample(admin, owner, presenter.clipId, now);
  file.presenters[index] = { ...presenter, clipId: null, status: "FAILED", note: "คุณกดไม่ผ่าน", confirmed: false, updatedAt: now.toISOString() };
  await saveFile(admin, owner, file);
  await dropCustomPresenter(admin, owner, id).catch(() => []);
}

/**
 * The sample passed and the owner confirmed her for these accounts: every later product clip of each account shows her,
 * and the account's clips that wait in the queue untouched switch to her too (as with a built-in presenter).
 */
export async function confirmPresenter(admin: SupabaseClient, owner: string, id: string, accountIds: string[], now = new Date()) {
  const { file, index, presenter } = await findPresenter(admin, owner, id);
  if (presenter.status !== "PASSED") throw new Error("SAMPLE_NOT_READY");
  const own = new Set((await ownAccounts(admin, owner)).map(a => a.id));
  const chosen = [...new Set(accountIds)].filter(a => own.has(a));
  if (!chosen.length) throw new Error("NO_ACCOUNT");
  await setAccountsCustomPresenter(admin, owner, chosen, { id: presenter.id, name: presenter.name, description: presenter.description });
  file.presenters[index] = { ...presenter, confirmed: true, updatedAt: now.toISOString() };
  await saveFile(admin, owner, file);
  const { recastWaitingClips } = await import("@/features/product-links/service");
  let switched = 0;
  for (const account of chosen) switched += await recastWaitingClips(admin, owner, account, null, presenter.description).catch(() => 0);
  return { accounts: chosen.length, switched };
}

/** Deletes a presenter: her sample file, and every account that used her goes back to its own built-in person. */
export async function deleteCustomPresenter(admin: SupabaseClient, owner: string, id: string, now = new Date()) {
  const { file, presenter } = await findPresenter(admin, owner, id);
  await dropSample(admin, owner, presenter.clipId, now);
  await dropCustomPresenter(admin, owner, id);
  await saveFile(admin, owner, { ...file, presenters: file.presenters.filter(p => p.id !== id) });
}

/** The passed sample clip of a made presenter (its id), for showing her to Meta AI at the start of a new chat. */
export async function presenterSampleClip(admin: SupabaseClient, owner: string, presenterId: string) {
  const presenter = (await readFile(admin, owner)).presenters.find(p => p.id === presenterId);
  return presenter?.status === "PASSED" && presenter.clipId ? presenter.clipId : null;
}

/** Made presenters the owner confirmed (offered on the product-clip page). */
export async function confirmedPresenters(admin: SupabaseClient, owner: string) {
  return (await readFile(admin, owner)).presenters.filter(p => p.confirmed && p.status === "PASSED").map(p => ({ id: p.id, name: p.name, description: p.description, look: p.look }));
}

/** The product-clip page picked a made presenter for one account (she must be confirmed). Returns her words. */
export async function pickCustomForAccount(admin: SupabaseClient, owner: string, accountId: string, presenterId: string) {
  const presenter = (await confirmedPresenters(admin, owner)).find(p => p.id === presenterId);
  if (!presenter) throw new Error("PRESENTER_NOT_FOUND");
  await setAccountsCustomPresenter(admin, owner, [accountId], { id: presenter.id, name: presenter.name, description: presenter.description });
  return presenter.description;
}
