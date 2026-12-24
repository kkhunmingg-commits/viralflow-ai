// 20 Dec (Supabase free egress): the PC worker's minute check and the Chrome extension's idle check each started every
// background tick (drama, product clips, presenters, AI girl), so with several accounts the same empty queries ran
// many times a minute. A warm server now starts each periodic tick at most once per interval and owner; ticks that a
// finished clip triggers are not throttled.
const last = new Map<string, number>();

/** True when `name` for `owner` may run now (and records the run); false while it ran less than `ms` ago. */
export function tickDue(name: string, owner: string, ms: number, now = Date.now()) {
  const key = `${name}:${owner}`, at = last.get(key);
  if (at !== undefined && now - at < ms) return false;
  last.set(key, now);
  if (last.size > 5000) last.clear();
  return true;
}

// 20 Dec (Vercel Hobby free CPU): drama 5 min (was 2); product clips stay at 2 min (customers wait on them).
export const TICK_MS = { drama: 5 * 60_000, productClips: 2 * 60_000, presenters: 5 * 60_000, girl: 5 * 60_000 } as const;

/**
 * 25 Dec (Lucky: "งานอื่นพักได้พวกซีรีย์ ไลฟ์"; Vercel Hobby free CPU until the heavy days of 9-14 Dec leave the 30-day
 * window): drama series and the TikTok stats sync are paused until 9 Jan (Bangkok); posting is untouched.
 */
export const SECONDARY_PAUSED_UNTIL = Date.parse("2027-01-09T00:00:00+07:00");
export const secondaryPaused = (now = Date.now()) => now < SECONDARY_PAUSED_UNTIL;
