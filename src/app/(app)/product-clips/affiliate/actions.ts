"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enforceOwnerMutationRateLimit } from "@/lib/security/rate-limit";
import { clipEngine } from "@/features/flow-farm/meta-ai";
import { MAX_PER_RUN, startAffiliateRun } from "@/features/affiliate/auto";
import { CLOUD_STOP_BYTES, storageUsedBytes } from "@/features/affiliate/library";
import { lengthsFor, SHOT_SECONDS, type ClipLength } from "@/features/product-links/script";

const HOME = "/product-clips/affiliate";
function done(message: string): never {
  revalidatePath(HOME);
  revalidatePath("/product-clips");
  redirect(`${HOME}?msg=${encodeURIComponent(message)}`);
}

const schema = z.object({
  tiktokAccountId: z.uuid(),
  count: z.coerce.number().int().min(1).max(MAX_PER_RUN),
  lengthSeconds: z.coerce.number().int(),
});

/** 9 Dec (Lucky): "เริ่ม" — rank the commission products and queue clips from the best down. */
export async function startAffiliateAction(formData: FormData) {
  const parsed = schema.safeParse({ tiktokAccountId: formData.get("tiktokAccountId"), count: formData.get("count"), lengthSeconds: formData.get("lengthSeconds") });
  if (!parsed.success) done("ต้องเลือกบัญชี TikTok จำนวนคลิป และความยาวคลิป");
  const client = await createClient(), { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${HOME}`);
  await enforceOwnerMutationRateLimit("affiliate-start", data.user.id);
  const admin = createAdminClient();
  // Supabase Free has 1 GB of files: never queue clips that could fill it.
  const used = await storageUsedBytes(admin);
  if (used !== null && used > CLOUD_STOP_BYTES) done(`พื้นที่คลาวด์ใช้ไป ${Math.round(used / 1e6)} MB จาก 1,000 MB (ฟรี) ระบบหยุดทำคลิปใหม่ไว้ก่อน เปิดคอมให้เครื่องสร้างคลิปเก็บคลิปลง D: แล้วกด “โพสต์แล้ว” หรือ “ไม่ผ่าน” ที่คลิปเก่า พื้นที่จะคืนเอง`);
  const { engine } = await clipEngine(admin, data.user.id).catch(() => ({ engine: "GOOGLE" as const }));
  const shotSeconds = engine === "META" ? SHOT_SECONDS.META : SHOT_SECONDS.GOOGLE;
  const lengths = lengthsFor(shotSeconds);
  // The maker changed since the page loaded: take the nearest length it can make.
  const lengthSeconds = (lengths.includes(parsed.data.lengthSeconds as ClipLength) ? parsed.data.lengthSeconds
    : lengths.reduce((best, l) => Math.abs(l - parsed.data.lengthSeconds) < Math.abs(best - parsed.data.lengthSeconds) ? l : best, lengths[lengths.length - 1])) as ClipLength;
  const result = await startAffiliateRun(admin, data.user.id, { tiktokAccountId: parsed.data.tiktokAccountId, count: parsed.data.count, lengthSeconds, shotSeconds });
  if (!result.ranked) done("ยังไม่มีสินค้าที่ได้ค่าคอม กด “เริ่ม” ใน Chrome ที่มีส่วนขยาย ViralFlow และล็อกอิน TikTok ไว้ ระบบจะอ่านโชว์เคสให้ก่อน");
  done([
    result.made ? `เข้าคิวทำคลิปแล้ว ${result.made} คลิป (${lengthSeconds} วิ = ${result.scenes} ซีน × ${shotSeconds} วิ): ${result.titles.join(", ")}` : "สินค้าอันดับต้นๆ มีคลิปครบแล้ว",
    result.failed.length ? `ทำไม่ได้ ${result.failed.length} ตัว (รูปสินค้าโหลดไม่ได้): ${result.failed.join(", ")}` : "",
  ].filter(Boolean).join(" · "));
}
