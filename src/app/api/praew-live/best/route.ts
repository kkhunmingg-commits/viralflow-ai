import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { readDesired } from "@/features/praew-live/service";
import { autoPickLive, listTikTokProducts, liveTikTokPicks } from "@/features/tiktok-shop/catalog";
import { BEST_PICK_COUNT, chooseBest } from "@/features/tiktok-shop/best-picks";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 30 Nov: the AI LIVE page's "best products" panel. GET = what is in the live now, what auto-pick would choose and why,
 * and whether auto-pick runs on every start. POST = pick now (same as what "start" does).
 */
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
async function signedIn() {
  const { data } = await (await createClient()).auth.getUser();
  return data.user?.id ?? null;
}
const view = (p: { product: { id: string; title: string; image_url: string | null }; reason: string }) =>
  ({ id: p.product.id, title: p.product.title.slice(0, 160), image: p.product.image_url, reason: p.reason });

export async function GET() {
  const owner = await signedIn();
  if (!owner) return reply({ error: "unauthorized" }, 401);
  const admin = createAdminClient();
  const [desired, live, { products }] = await Promise.all([
    readDesired(admin, owner), liveTikTokPicks(admin, owner, 20).catch(() => []),
    listTikTokProducts(admin, owner, 1000, { sort: "commission", commissionOnly: true }).catch(() => ({ products: [] })),
  ]);
  const best = chooseBest(products, BEST_PICK_COUNT);
  const why = new Map(best.map(b => [b.product.id, b.reason]));
  return reply({
    autoPick: desired.settings.autoPick !== false, count: BEST_PICK_COUNT,
    live: live.map(p => ({ id: p.id, title: p.title.slice(0, 160), image: p.image_url, reason: why.get(p.id) ?? null })),
    best: best.map(view),
  });
}

export async function POST(request: Request) {
  const owner = await signedIn();
  if (!owner) return reply({ error: "unauthorized" }, 401);
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return reply({ error: "json_only" }, 415);
  try {
    const picks = await autoPickLive(createAdminClient(), owner);
    return reply({ ok: true, picked: picks.map(view) });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "failed" }, 500);
  }
}
