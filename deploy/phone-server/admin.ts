import { createClient } from "@supabase/supabase-js";
/** Supabase gives a function its own address and key; nothing is typed in or kept in the repo. Takes the place of src/lib/supabase/admin.ts. */
export function createAdminClient() {
  let key = "";
  try { key = (JSON.parse(process.env.SUPABASE_SECRET_KEYS ?? "{}") as { default?: string }).default ?? ""; } catch { /* the older name */ }
  key ||= process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!process.env.SUPABASE_URL || !key) throw new Error("server_not_ready");
  return createClient(process.env.SUPABASE_URL, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
