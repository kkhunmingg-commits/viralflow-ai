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

/**
 * 30 Dec (the clip check on Meta AI): a short signed link to one small picture (a clip sheet, a listing photo) that the
 * owner's Chrome downloads once. Its real size is counted first; a bigger file than maxBytes, or one past the cycle's cap,
 * gets no link (null).
 */
export async function countedSignedLink(admin: SupabaseClient, bucket: string, path: string, maxBytes = 1_500_000, seconds = 900) {
  const slash = path.lastIndexOf("/");
  const listed = await admin.storage.from(bucket).list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 1 });
  const file = listed.data?.find(f => f.name === path.slice(slash + 1));
  if (listed.error || !file) return null;
  const size = Number((file.metadata as { size?: number } | null)?.size ?? 0);
  if (!size || size > maxBytes) return null;
  if (!(await spendVideoEgress(admin, size, true).catch(() => false))) return null;
  const signed = await admin.storage.from(bucket).createSignedUrl(path, seconds);
  return signed.data?.signedUrl ?? null;
}
