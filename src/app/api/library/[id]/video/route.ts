import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clipSignedUrl } from "@/features/flow-farm/service";
import { localClipUrl } from "@/features/affiliate/local-clip";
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
    const admin = createAdminClient();
    let location: string;
    try { location = await clipSignedUrl(admin, data.user.id, id, download, !download); }
    catch (error) {
      if (!(error instanceof Error) || error.message !== "VIDEO_BUDGET_REACHED") throw error;
      // 20 Dec: this cycle's Storage video budget is used up (Supabase free plan). Only watching in the page stops:
      // downloading (customers' work) is counted but never refused. A clip kept on the computer that made it
      // still plays there; otherwise the page says when watching comes back.
      const local = await admin.from("flow_clips").select("local_path,local_removed_at").eq("owner_id", data.user.id).eq("id", id).maybeSingle();
      const row = local.data as { local_path?: string | null; local_removed_at?: string | null } | null;
      if (row?.local_path && !row.local_removed_at) return new Response(null, { status: 302, headers: { Location: `${localClipUrl(id)}${download ? "?download=1" : ""}`, "Cache-Control": "no-store" } });
      return Response.json({ error: "งดเล่นวิดีโอจากคลาวด์ชั่วคราว เพื่อไม่ให้เกินโควตาฟรีของ Supabase (เปิดอีกครั้งรอบบิลใหม่วันที่ 14) · เปิดดูในคอมที่ทำคลิปได้" }, { status: 429, headers: { "Cache-Control": "no-store" } });
    }
    // 14 Dec (Vercel Hobby free quota): every page re-render asked again for each clip (~70 calls/h). The preview link lasts
    // 4 h, so the browser may reuse this answer for 1 h; downloads (10-minute link) still ask each time.
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": download ? "no-store" : "private, max-age=3600" } });
  } catch {
    return Response.json({ error: "ไม่พบคลิปนี้ในคลัง" }, { status: 404 });
  }
}
