import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { readDesired } from "@/features/praew-live/service";
import { autoPickLive, freshnessFor, liveTikTokPicks, pickHistory, sellableShowcase } from "@/features/tiktok-shop/catalog";
import { BEST_PICK_COUNT, DEFAULT_PICK_POLICY, PICK_POLICIES, PICK_POLICY_TH, chooseBest, smartPool, type BestPick } from "@/features/tiktok-shop/best-picks";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 30 Nov: the AI LIVE page's "best products" panel. GET = what is in the live now, what each price policy would choose and
 * why, the chosen policy, and whether auto-pick runs on every start. POST = pick now with the chosen policy.
 */
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
async function signedIn() {
  // 1 Dec: verified sign-in token, like the site's pages (see tiktok-shop/live-basket)
  const { data, error } = await (await createClient()).auth.getClaims();
  return !error && typeof data?.claims?.sub === "string" ? data.claims.sub : null;
}
const view = (p: BestPick) => ({ id: p.product.id, title: p.product.title.slice(0, 160), image: p.product.image_url, reason: p.reason,
  price: p.product.price, commission: p.product.commission });

export async function GET() {
  const owner = await signedIn();
  if (!owner) return reply({ error: "unauthorized" }, 401);
  const admin = createAdminClient();
  const [desired, live, products, history] = await Promise.all([
    readDesired(admin, owner), liveTikTokPicks(admin, owner, 20).catch(() => []), sellableShowcase(admin, owner).catch(() => []),
    pickHistory(admin, owner).catch(() => ({ runs: [] })),
  ]);
  const policy = desired.settings.pickPolicy ?? DEFAULT_PICK_POLICY;
  // 1 Dec: the smart pick rotates (see best-picks.ts); this preview uses the same inputs as the next start in this hour
  const fresh = freshnessFor(history);
  const previews = Object.fromEntries(PICK_POLICIES.map(p => [p, chooseBest(products, BEST_PICK_COUNT, p, p === "smart" ? fresh : undefined).map(view)]));
  const pool = smartPool(products);
  const why = new Map(previews[policy].map(b => [b.id, b.reason]));
  return reply({
    autoPick: desired.settings.autoPick !== false, count: BEST_PICK_COUNT, policy, policies: PICK_POLICY_TH, showcase: products.length,
    pool: pool.length, poolShops: new Set(pool.map(p => (p.shop_name ?? "").trim().toLowerCase()).filter(Boolean)).size,
    runs: history.runs.slice(0, 3).map(r => ({ at: r.at, ids: r.ids })),
    live: live.map(p => ({ id: p.id, title: p.title.slice(0, 160), image: p.image_url, reason: why.get(p.id) ?? null })),
    best: previews[policy], previews,
  });
}

export async function POST(request: Request) {
  const owner = await signedIn();
  if (!owner) return reply({ error: "unauthorized" }, 401);
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return reply({ error: "json_only" }, 415);
  try {
    const admin = createAdminClient();
    const policy = (await readDesired(admin, owner)).settings.pickPolicy;
    const picks = await autoPickLive(admin, owner, undefined, policy, new Date(), true);   // ahead of the live: the next start uses it
    return reply({ ok: true, picked: picks.map(view) });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "failed" }, 500);
  }
}
