import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 20 Dec (Lucky: never over the Supabase free plan again, with any number of accounts): the free plan gives 5 GB of
 * egress per billing cycle (the cycle starts on the 14th). Clip videos are the only heavy traffic, so watching and
 * downloading them from Storage gets its own cap; the rest stays for the database and the workers.
 */
export const CYCLE_START_DAY = 14;
export const VIDEO_EGRESS_CAP = 2_000_000_000;
// The cycle of 14 Dec 2026 was already over the free egress when the cap came in: only a little more video is allowed.
const CAP_OVERRIDE: Record<string, number> = { "2026-12-14": 300_000_000 };
const FALLBACK_CLIP_BYTES = 5_000_000;

export function billingPeriod(now = new Date()) {
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  const start = now.getUTCDate() >= CYCLE_START_DAY ? new Date(Date.UTC(y, m, CYCLE_START_DAY)) : new Date(Date.UTC(y, m - 1, CYCLE_START_DAY));
  return start.toISOString().slice(0, 10);
}
export const videoCap = (period: string) => CAP_OVERRIDE[period] ?? VIDEO_EGRESS_CAP;

/**
 * Counts a clip about to be read from Storage. `enforce` (browser watch/download) refuses once the cycle's cap is
 * reached; pipeline reads (posting from a phone, sending to TikTok) are counted but never refused.
 * When the budget table is missing (migration not applied) the read is allowed.
 */
export async function spendVideoEgress(admin: SupabaseClient, bytes: number | null | undefined, enforce: boolean, now = new Date()) {
  const period = billingPeriod(now);
  const { data, error } = await admin.rpc("spend_video_egress", { p_period: period, p_bytes: Math.max(0, Math.round(bytes || FALLBACK_CLIP_BYTES)), p_cap: enforce ? videoCap(period) : null });
  if (error) return true;
  return data !== false;
}
