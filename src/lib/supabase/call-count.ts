/**
 * 30 Dec: what fills Supabase's log allowance (1 GB a month) is the number of calls, and reading its logs to count them
 * uses another allowance. So the owner's PC counts its own calls: how many, and to what kind of place, never ids, filters
 * or keys. One line in the server's own log every 10 minutes ("[supabase-calls]"); nothing is sent or read anywhere.
 * Only on the PC (VF_POSTING_ONLY is set there, "1" or "0"); elsewhere fetch is untouched.
 */
const EVERY_MS = 10 * 60_000, KINDS = 60;
let counts = new Map<string, number>(), since = 0;

/** "GET rest/flow_clips", "POST rpc/spend_video_egress", "GET storage/object": the table or service only. */
export function callKind(method: string, url: string) {
  const parts = new URL(url).pathname.split("/").filter(Boolean), service = parts[0] ?? "";
  // State files: which kind (rotation.json, phone-status.json), with everything that looks like an id or a time taken out.
  const bucket = parts.indexOf("flow-farm-state");
  if (service === "storage" && bucket > 0) return `${method.toUpperCase()} state/${parts[3] === "info" ? "info/" : ""}${parts.slice(bucket + 1).filter(p => !/[0-9a-f]{8}-[0-9a-f]{4}|^app-/.test(p) || /\.json$/.test(p)).slice(-2).map(p => /^[a-z.-]{1,40}$/.test(p) ? p : "*").join("/")}`;
  const where = service === "rest" ? parts[2] === "rpc" ? `rpc/${parts[3]}` : `rest/${parts[2]}`
    : service === "storage" ? `storage/${[parts[2], parts[3]].filter(p => /^(object|sign|list|info|upload|authenticated|public|flow-farm-state|video-assets)$/.test(p ?? "")).join("/")}`
      : `${service}/${parts[2] ?? ""}`;
  return `${method.toUpperCase()} ${where}`;
}

export function noteCall(kind: string, now = Date.now(), log: (line: string) => void = console.log) {
  if (since && now - since >= EVERY_MS) {
    log(`[supabase-calls] ${JSON.stringify({ from: new Date(since).toISOString(), to: new Date(now).toISOString(),
      total: [...counts.values()].reduce((a, b) => a + b, 0), kinds: Object.fromEntries([...counts].sort((a, b) => b[1] - a[1])) })}`);
    counts = new Map(); since = 0;
  }
  since ||= now;
  const key = counts.has(kind) || counts.size < KINDS ? kind : "other";
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export const countedFetch: typeof fetch = (input, init) => {
  try {
    const request = input instanceof Request ? input : null;
    noteCall(callKind(init?.method ?? request?.method ?? "GET", request ? request.url : String(input)));
  } catch { /* counting never stops a call */ }
  return fetch(input, init);
};
/** For createClient's options: nothing at all outside the PC. */
export const countingOptions = () => process.env.VF_POSTING_ONLY === undefined ? {} : { global: { fetch: countedFetch } };
