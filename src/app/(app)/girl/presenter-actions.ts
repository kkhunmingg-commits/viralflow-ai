"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enforceOwnerMutationRateLimit } from "@/lib/security/rate-limit";
import { AGES, HAIR_COLORS, HAIR_STYLES, MAX_CUSTOM_PRESENTERS, MAX_SAMPLE_ATTEMPTS, PRESENTER_TYPES, SKIN_TONES } from "@/features/custom-presenters/plan";
import { confirmPresenter, createCustomPresenter, deleteCustomPresenter, rejectSample, remakeSample } from "@/features/custom-presenters/service";

/** 24 Dec (Lucky): "สร้างพรีเซนเตอร์" on the AI-girl page. Every button comes back to the presenter list. */
const HOME = "/post";
async function owner() {
  const client = await createClient(), { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${HOME}`);
  await enforceOwnerMutationRateLimit("custom-presenter", data.user.id);
  return data.user.id;
}
function done(message: string, anchor = "presenters"): never {
  revalidatePath(HOME);
  revalidatePath("/product-clips/affiliate");
  redirect(`${HOME}?msg=${encodeURIComponent(message)}#${anchor}`);
}
const KNOWN: Record<string, string> = {
  account_not_found: "ต้องเชื่อมบัญชี TikTok อย่างน้อย 1 บัญชีก่อน",
  flow_clips_not_queued: "ส่งเข้าคิวทำคลิปไม่ได้ ลองใหม่อีกครั้ง",
  presenter_not_saved: "บันทึกไม่ได้ ลองใหม่อีกครั้ง",
  PRESENTER_NOT_FOUND: "ไม่พบพรีเซนเตอร์นี้",
  TOO_MANY_PRESENTERS: `สร้างได้สูงสุด ${MAX_CUSTOM_PRESENTERS} คน ลบคนที่ไม่ใช้ก่อน`,
  SAMPLES_BUSY: "กำลังทำคลิปตัวอย่างอยู่ 2 คน รอให้เสร็จก่อนแล้วค่อยสร้างคนใหม่ (ไม่ให้เครดิตหมดไว)",
  SAMPLE_IN_PROGRESS: "คลิปตัวอย่างของคนนี้กำลังทำอยู่ รอให้เสร็จก่อน",
  TOO_MANY_SAMPLES: `ทำคลิปตัวอย่างคนนี้ครบ ${MAX_SAMPLE_ATTEMPTS} ครั้งแล้ว ลองสร้างคนใหม่ด้วยลุคอื่น`,
  SAMPLE_NOT_READY: "คลิปตัวอย่างยังไม่ผ่าน หรือยังทำไม่เสร็จ",
  NO_ACCOUNT: "เลือกบัญชีที่จะใช้คนนี้อย่างน้อย 1 บัญชี",
};
function fail(error: unknown): never {
  const message = KNOWN[error instanceof Error ? error.message : ""];
  if (message) done(message);
  throw error;
}

const ids = <T extends { id: string }>(list: readonly T[]) => list.map(item => item.id) as [T["id"], ...T["id"][]];
const createSchema = z.object({
  name: z.string().trim().min(1).max(40),
  type: z.enum(ids(PRESENTER_TYPES)), hair: z.enum(ids(HAIR_COLORS)), style: z.enum(ids(HAIR_STYLES)), skin: z.enum(ids(SKIN_TONES)),
  age: z.coerce.number().int().refine(v => (AGES as readonly number[]).includes(v)),
});
export async function createPresenterAction(formData: FormData) {
  const parsed = createSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) done("เลือกประเภท สีผม ทรงผม สีผิว อายุ และใส่ชื่อก่อน", "presenter-new");
  const ownerId = await owner();
  const { name, ...look } = parsed.data;
  try { await createCustomPresenter(createAdminClient(), ownerId, { name, look }); }
  catch (error) { fail(error); }
  done(`ส่งไปทำคลิปตัวอย่างของ “${name}” แล้ว ตัวสร้างคลิปที่เลือกไว้ด้านบนจะทำให้ (ประมาณ 2-5 นาที) รีเฟรชหน้านี้เพื่อดูผล`);
}

const idSchema = z.object({ id: z.uuid() });
export async function remakeSampleAction(formData: FormData) {
  const parsed = idSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) done("ไม่พบพรีเซนเตอร์นี้");
  const ownerId = await owner();
  try { await remakeSample(createAdminClient(), ownerId, parsed.data.id); }
  catch (error) { fail(error); }
  done("ส่งไปทำคลิปตัวอย่างใหม่แล้ว (คนเดิม ฉากเปลี่ยนนิดหน่อย)");
}
export async function rejectSampleAction(formData: FormData) {
  const parsed = idSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) done("ไม่พบพรีเซนเตอร์นี้");
  const ownerId = await owner();
  try { await rejectSample(createAdminClient(), ownerId, parsed.data.id); }
  catch (error) { fail(error); }
  done("บันทึกว่าไม่ผ่าน ลบคลิปตัวอย่างแล้ว กด “ทำคลิปตัวอย่างใหม่” หรือสร้างคนใหม่ได้เลย");
}
export async function deletePresenterAction(formData: FormData) {
  const parsed = idSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) done("ไม่พบพรีเซนเตอร์นี้");
  const ownerId = await owner();
  try { await deleteCustomPresenter(createAdminClient(), ownerId, parsed.data.id); }
  catch (error) { fail(error); }
  done("ลบพรีเซนเตอร์แล้ว บัญชีที่เคยใช้คนนี้กลับไปใช้คนเดิมของบัญชี");
}

export async function confirmPresenterAction(formData: FormData) {
  const parsed = z.object({ id: z.uuid(), accounts: z.array(z.uuid()).min(1).max(50) }).safeParse({ id: formData.get("id"), accounts: formData.getAll("accounts") });
  if (!parsed.success) done("เลือกบัญชีที่จะใช้คนนี้อย่างน้อย 1 บัญชี");
  const ownerId = await owner();
  let result = { accounts: 0, switched: 0 };
  try { result = await confirmPresenter(createAdminClient(), ownerId, parsed.data.id, parsed.data.accounts); }
  catch (error) { fail(error); }
  done(`ยืนยันแล้ว ใช้คนนี้กับ ${result.accounts} บัญชี คลิปสินค้าใหม่ของบัญชีเหล่านี้จะเป็นคนนี้ทุกคลิป${result.switched ? ` (เปลี่ยนคลิปที่รอคิวอยู่ ${result.switched} คลิปให้แล้ว)` : ""} ไปกดทำคลิปที่แท็บ Affiliate ออโต้ได้เลย`);
}
