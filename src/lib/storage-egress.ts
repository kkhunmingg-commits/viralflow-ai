import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { spendVideoEgress } from "@/features/flow-farm/egress-budget";

/**
 * 23 Dec (Lucky: "never over the free plan again"): the one way server code reads a file out of Supabase Storage.
 * Every read is counted toward the billing cycle's egress budget (egress_budget table), so the total is known and the
 * page-side players can stop before the cycle runs out. Pipeline reads (cutting, posting) are never refused.
 * src/storage-egress-guard.test.ts fails when new code calls storage .download() / createSignedUrl() directly.
 */
export async function countedDownload(admin: SupabaseClient, bucket: string, path: string) {
  const file = await admin.storage.from(bucket).download(path);
  if (!file.error && file.data) await spendVideoEgress(admin, file.data.size, false).catch(() => true);
  return file;
}
