import "server-only";
import posting from "../../deploy/posting-host/host.json";

/**
 * 28 Dec (Lucky's PC takes fixes without a Vercel deploy, so Vercel's copy can be some hours older): the background round
 * work of the owner whose PC is the posting host runs on that PC, with its newer rules. Vercel only asks the PC to do it,
 * and does it itself when the PC does not answer. True when the PC took it.
 */
export async function tickedOnPc(owner: string, fetchImpl: typeof fetch = fetch, host: string = posting.postHost) {
  const clean = (value: string | undefined) => (value ?? "").replace(/^\uFEFF/, "").trim();
  const token = clean(process.env.FLOW_WORKER_TOKEN);
  if (process.env.VF_POSTING_ONLY === "1" || !host.startsWith("https://") || token.length < 32 || owner !== clean(process.env.FLOW_WORKER_OWNER_ID)) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    // Swapping in a new version takes the PC about a second; asked again after that.
    if (attempt) await new Promise(done => setTimeout(done, 4000));
    const response = await fetchImpl(`${host}/api/flow-worker/tick`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (response?.ok) return ((await response.json().catch(() => null)) as { ticked?: boolean } | null)?.ticked === true;
  }
  return false;
}
