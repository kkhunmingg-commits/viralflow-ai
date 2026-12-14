import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clipSignedUrl } from "@/features/flow-farm/service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Short-lived private link to a library clip, for preview or download. Owner only. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return Response.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return Response.json({ error: "ไม่พบคลิปนี้" }, { status: 404 });
  try {
    const download = new URL(request.url).searchParams.get("download") === "1";
    const location = await clipSignedUrl(createAdminClient(), data.user.id, id, download);
    // 14 Dec (Vercel Hobby free quota): every page re-render asked again for each clip (~70 calls/h). The preview link lasts
    // 4 h, so the browser may reuse this answer for 1 h; downloads (10-minute link) still ask each time.
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": download ? "no-store" : "private, max-age=3600" } });
  } catch {
    return Response.json({ error: "ไม่พบคลิปนี้ในคลัง" }, { status: 404 });
  }
}
