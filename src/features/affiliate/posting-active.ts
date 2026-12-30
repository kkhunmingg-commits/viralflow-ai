import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 25 Dec (Lucky: "งานโพสต้องใช้งานได้ทุกระบบเพราะใช้หาเงิน"; Vercel Hobby free CPU): the PC worker and the Chrome extension
 * check every 20 min when idle. Posting must not wait for that: while this owner has an auto-post run going, a scheduled
 * post due within 25 min, or phone posts queued, they keep the fast pace. Kept 60 s per owner (one answer for all checks).
 */
const cache = new Map<string, { busy: boolean; until: number }>();

export async function postingActive(admin: SupabaseClient, owner: string, now = new Date()) {
  const hit = cache.get(owner);
  if (hit && hit.until > now.getTime()) return hit.busy;
  const soon = new Date(now.getTime() + 25 * 60_000).toISOString();
  const [rotation, scheduled, phone, app] = await Promise.all([
    import("./rotation").then(m => m.readRotation(admin, owner)).then(async plan => (await import("./rotation-plan")).planRunning(plan)).catch(() => false),
    admin.from("product_link_clips").select("id", { count: "exact", head: true }).eq("owner_id", owner).eq("status", "APPROVED")
      .lte("script->schedule->>at", soon).then(r => (r.count ?? 0) > 0, () => false),
    admin.from("phone_post_jobs").select("id", { count: "exact", head: true }).eq("owner_id", owner).in("status", ["QUEUED", "RUNNING"])
      .then(r => (r.count ?? 0) > 0, () => false),
    // 31 Dec: a phone's plan whose clips this owner's computer makes.
    import("@/features/phone-usb/app-plan").then(m => m.computerWorks(admin, owner)).catch(() => false),
  ]);
  const busy = Boolean(rotation || scheduled || phone || app);
  if (cache.size > 1000) cache.clear();
  cache.set(owner, { busy, until: now.getTime() + 60_000 });
  return busy;
}
