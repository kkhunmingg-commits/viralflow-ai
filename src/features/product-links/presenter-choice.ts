import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readStateFile, saveStateFile } from "@/features/flow-farm/service";
import { presenterChoiceFor, presenterIndexOk } from "./presenters";

/**
 * 10 Dec (Lucky: "ใช้ตัวละครเดิมได้ในแต่ละแอคเค้า เผื่อต้องการช่องแบบคนเดียวทำ"): an account can keep one presenter in
 * every product clip, like a channel with one host. The choice per account is one small private file (no new table).
 * 24 Dec (Lucky: "สร้างพรีเซนเตอร์"): an account can instead use a presenter the owner made on the AI-girl page; her
 * fixed words are kept here too, so a product clip reads this one file and nothing more.
 */
export interface CustomPick { id: string; name: string; description: string }
interface PresenterFile { accounts: Record<string, number | null>; custom?: Record<string, CustomPick> }
const choicePath = (owner: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(owner)) throw new Error("INVALID_OWNER");
  return `owner/${owner}/product-presenters.json`;
};
const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
async function readChoices(admin: SupabaseClient, owner: string): Promise<Required<PresenterFile>> {
  const file = await readStateFile<PresenterFile>(admin, choicePath(owner)).catch(() => null);
  const accounts = Object.fromEntries(Object.entries(file?.accounts ?? {}).filter(([id, i]) => isId(id) && (i === null || presenterIndexOk(i))));
  const custom = Object.fromEntries(Object.entries(file?.custom ?? {}).filter(([id, c]) => isId(id) && c && isId(c.id) && typeof c.description === "string" && c.description.length > 0));
  return { accounts, custom };
}

/** The saved choices: a person's index, or null when the owner chose "a new person per product". Unsaved accounts are absent. */
export async function accountPresenters(admin: SupabaseClient, owner: string): Promise<Record<string, number | null>> {
  return (await readChoices(admin, owner)).accounts;
}
/** Accounts that use a presenter the owner made (account id → her id, name and words). */
export async function accountCustomPresenters(admin: SupabaseClient, owner: string): Promise<Record<string, CustomPick>> {
  return (await readChoices(admin, owner)).custom;
}
/** The account's presenter: its saved person, null when "a new person per product" was chosen, else its own fixed person. */
export async function accountPresenter(admin: SupabaseClient, owner: string, accountId: string) {
  return presenterChoiceFor(await accountPresenters(admin, owner), accountId);
}
/** The account's own made presenter, when it uses one (wins over the built-in choice). */
export async function accountCustomPresenter(admin: SupabaseClient, owner: string, accountId: string) {
  return (await accountCustomPresenters(admin, owner))[accountId] ?? null;
}
/** A built-in presenter (or "a new person per product") for the account; it stops using a made presenter. */
export async function setAccountPresenter(admin: SupabaseClient, owner: string, accountId: string, index: number | null) {
  const { accounts, custom } = await readChoices(admin, owner);
  if (index !== null && !presenterIndexOk(index)) throw new Error("INVALID_PRESENTER");
  accounts[accountId] = index;
  delete custom[accountId];
  await saveStateFile(admin, choicePath(owner), { accounts, custom }, "presenter_not_saved");
}
/** A made presenter for each of these accounts (one write for all of them). */
export async function setAccountsCustomPresenter(admin: SupabaseClient, owner: string, accountIds: string[], pick: CustomPick) {
  const { accounts, custom } = await readChoices(admin, owner);
  for (const id of accountIds) if (isId(id)) custom[id] = { id: pick.id, name: pick.name.slice(0, 40), description: pick.description.slice(0, 300) };
  await saveStateFile(admin, choicePath(owner), { accounts, custom }, "presenter_not_saved");
}
/** A deleted made presenter leaves every account that used her (they go back to their own built-in person). Returns the accounts freed. */
export async function dropCustomPresenter(admin: SupabaseClient, owner: string, presenterId: string) {
  const { accounts, custom } = await readChoices(admin, owner);
  const freed = Object.entries(custom).filter(([, c]) => c.id === presenterId).map(([id]) => id);
  if (!freed.length) return freed;
  for (const id of freed) delete custom[id];
  await saveStateFile(admin, choicePath(owner), { accounts, custom }, "presenter_not_saved");
  return freed;
}
