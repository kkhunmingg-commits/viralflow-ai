"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enforceOwnerMutationRateLimit } from "@/lib/security/rate-limit";
import { PHONE_PLATFORMS, parseAccountField, queuePhoneJobSchema } from "@/features/phone-usb/contracts";
import { cancelPhoneJob, queuePhoneJob, removePhoneDevice, setPhoneDevice } from "@/features/phone-usb/service";

async function owner() {
  const client = await createClient(), { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect("/login?next=/phones");
  await enforceOwnerMutationRateLimit("phones", data.user.id);
  return data.user.id;
}
/** 14 Dec: the Affiliate page sends phone jobs too; it gets the answer back on itself. */
const AFFILIATE_BACK = "/product-clips/affiliate?post=phone#aff-post";
function done(message: string, formData?: FormData): never {
  revalidatePath("/phones");
  revalidatePath("/product-clips/affiliate");
  if (formData?.get("back") === AFFILIATE_BACK) redirect(`/product-clips/affiliate?post=phone&msg=${encodeURIComponent(message)}#aff-post`);
  redirect(`/phones?msg=${encodeURIComponent(message)}`);
}

const id = (formData: FormData) => z.uuid().parse(formData.get("id"));

/** Name the phone and list the accounts it is signed in to on each platform. */
export async function savePhoneAction(formData: FormData) {
  const ownerId = await owner();
  const label = String(formData.get("label") ?? "").trim().slice(0, 60) || null;
  const accounts = Object.fromEntries(PHONE_PLATFORMS.map(platform => [platform, parseAccountField(formData.get(platform))]));
  try { await setPhoneDevice(createAdminClient(), ownerId, id(formData), { label, accounts }); }
  catch { done("บันทึกมือถือไม่สำเร็จ ลองใหม่อีกครั้ง", formData); }
  done("บันทึกมือถือแล้ว คอมจะได้รายชื่อบัญชีใหม่ภายในไม่กี่นาที", formData);
}

export async function removePhoneAction(formData: FormData) {
  const ownerId = await owner();
  try { await removePhoneDevice(createAdminClient(), ownerId, id(formData)); }
  catch { done("ลบมือถือไม่สำเร็จ", formData); }
  done("ลบมือถือออกจากรายการแล้ว (เสียบใหม่เมื่อไหร่ ระบบจะเพิ่มกลับให้เอง)", formData);
}

/** A practice run: the phone fills in the post up to the Post button, then backs out. Nothing is posted. */
export async function queuePhoneJobAction(formData: FormData) {
  const parsed = queuePhoneJobSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) done("เลือกคลิปและบัญชีบนมือถือก่อน", formData);
  const ownerId = await owner();
  try { await queuePhoneJob(createAdminClient(), ownerId, parsed.data); }
  catch (error) {
    const code = error instanceof Error ? error.message : "";
    done(code === "PHONE_QUEUE_FULL" ? "คิวมือถือเต็ม (20 งาน) รอให้มือถือทำงานเก่าก่อน"
      : code === "CLIP_NOT_IN_LIBRARY" ? "คลิปนี้ไม่อยู่ในคลังแล้ว"
      : code === "PHONE_ACCOUNT_UNKNOWN" ? "ไม่พบบัญชีนี้บนมือถือ ใส่ชื่อบัญชีในการ์ดมือถือก่อน" : "ส่งงานไปมือถือไม่สำเร็จ", formData);
  }
  done("ส่งงานซ้อมไปมือถือแล้ว คอมจะเริ่มภายในประมาณ 3–5 นาที (ยังไม่โพสต์จริง)", formData);
}

export async function cancelPhoneJobAction(formData: FormData) {
  const ownerId = await owner();
  try { await cancelPhoneJob(createAdminClient(), ownerId, id(formData)); }
  catch { done("ยกเลิกไม่สำเร็จ", formData); }
  done("ยกเลิกงานแล้ว", formData);
}
