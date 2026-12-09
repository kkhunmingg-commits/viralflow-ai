"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enforceOwnerMutationRateLimit } from "@/lib/security/rate-limit";
import { CLIP_ENGINES, clipEngineLabels } from "@/features/flow-farm/meta-ai-contracts";
import { setClipEngine, setMetaLogin } from "@/features/flow-farm/meta-ai";

/** Pages that show the clip-maker choice; the form says which one to go back to. */
const BACK = ["/post", "/product-clips", "/drama", "/ai-live", "/product-clips/affiliate"] as const;
const schema = z.object({ engine: z.enum(CLIP_ENGINES).optional(), retry: z.literal("1").optional(), back: z.enum(BACK).default("/post") });

/** 9 Dec (Lucky): pick the clip maker (Google Flow, Meta AI or both), or let Meta AI try again after signing in. */
export async function clipEngineAction(formData: FormData) {
  const parsed = schema.safeParse(Object.fromEntries(formData));
  const back = parsed.success ? parsed.data.back : "/post";
  const client = await createClient(), { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${back}`);
  await enforceOwnerMutationRateLimit("clip-engine", data.user.id);
  let message = "คำสั่งไม่ถูกต้อง";
  if (parsed.success && parsed.data.retry) {
    await setMetaLogin(createAdminClient(), data.user.id, null);
    message = "ให้ Meta AI ลองใหม่แล้ว ส่วนขยายใน Chrome จะรับคลิปถัดไปภายใน 2 นาที (เปิด Chrome ที่ล็อกอิน meta.ai ไว้)";
  } else if (parsed.success && parsed.data.engine) {
    await setClipEngine(createAdminClient(), data.user.id, parsed.data.engine);
    message = `ทำคลิปด้วย: ${clipEngineLabels[parsed.data.engine]}`;
  }
  for (const path of BACK) revalidatePath(path);
  redirect(`${back}?msg=${encodeURIComponent(message)}`);
}
