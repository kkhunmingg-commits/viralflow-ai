import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { presenterIndexOk } from "./presenters";

/**
 * 10 Dec (Lucky: "ใช้ตัวละครเดิมได้ในแต่ละแอคเค้า เผื่อต้องการช่องแบบคนเดียวทำ"): an account can keep one presenter in
 * every product clip, like a channel with one host. The choice per account is one small private file (no new table).
 */
interface PresenterFile { accounts: Record<string, number> }
const choicePath = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/product-presenters.json`;
};

export async function accountPresenters(admin: SupabaseClient, owner: string): Promise<Record<string, number>> {
  const file = await readStateFile<PresenterFile>(admin, choicePath(owner)).catch(() => null);
  return Object.fromEntries(Object.entries(file?.accounts ?? {}).filter(([id, i]) => /^[0-9a-f-]{36}$/i.test(id) && presenterIndexOk(i)));
}
/** The account's own presenter, or null: a different person per product. */
export async function accountPresenter(admin: SupabaseClient, owner: string, accountId: string) {
  return (await accountPresenters(admin, owner))[accountId] ?? null;
}
export async function setAccountPresenter(admin: SupabaseClient, owner: string, accountId: string, index: number | null) {
  const accounts = await accountPresenters(admin, owner);
  if (index === null) delete accounts[accountId];
  else if (presenterIndexOk(index)) accounts[accountId] = index;
  else throw new Error("INVALID_PRESENTER");
  await saveStateFile(admin, choicePath(owner), { accounts }, "presenter_not_saved");
}
