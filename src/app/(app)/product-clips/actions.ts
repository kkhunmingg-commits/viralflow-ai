"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enforceOwnerMutationRateLimit } from "@/lib/security/rate-limit";
import { linkErrorLabel, parseProductLink } from "@/features/product-links/link";
import { factCandidates, lookupProduct, type ProductDetails } from "@/features/product-links/source";
import { retryProductShot, autoFacts, createProductClip, deleteProductClip, markProductClipPosted, postProductClipToTikTok, queueProductLookup, remakeProductClip, reviewProductClip, saveShopeeMatch, scheduleProductClips, unscheduleProductClip } from "@/features/product-links/service";
import { shopeeMatchSchema } from "@/features/product-links/shopee-match";
import { SOCIAL_LABEL, SOCIAL_PLATFORMS, type SocialPlatform } from "@/features/social-publish/config";

const HOME = "/product-clips/affiliate";
async function owner() {
  const client = await createClient(), { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${HOME}`);
  await enforceOwnerMutationRateLimit("product-clips", data.user.id);
  return data.user.id;
}
/** 9 Dec: the clip cards are also on the Affiliate ออโต้ page; a card's forms say where to go back to. */
const AFFILIATE = "/product-clips/affiliate";
const backOf = (formData: FormData) => formData.get("back") === AFFILIATE ? AFFILIATE : HOME;
function done(message: string, back: string = HOME): never {
  revalidatePath(HOME);
  revalidatePath(AFFILIATE);
  redirect(`${back}?msg=${encodeURIComponent(message)}`);
}
const KNOWN: Record<string, string> = {
  ...linkErrorLabel,
  account_not_found: "ไม่พบบัญชี TikTok นี้",
  NO_USABLE_IMAGE: "ไม่มีรูปสินค้าที่ใช้ได้ เลือกรูปจากหน้าร้าน หรืออัปโหลดรูป JPG/PNG/WebP อย่างน้อย 1 รูป",
  FURNITURE_SIZE_MISSING: "สินค้าเฟอร์นิเจอร์ต้องบอกขนาด กว้าง × ยาว × สูง ให้ชัด (กันโดนละเมิด) แต่ข้อมูลสินค้าไม่มีขนาด: พิมพ์เพิ่มในช่องรายละเอียด เช่น “กว้าง 100 ยาว 200 สูง 70 ซม.” แล้วลองใหม่",
  SCRIPT_REJECTED: "ข้อความมีคำกล่าวอ้างที่ห้ามใช้ ลบข้อมูลที่อ้างสรรพคุณ/การรักษา/รับประกันผลออกแล้วลองใหม่",
  NOT_TIKTOK_PRODUCT: "คลิปนี้ไม่ได้มาจากสินค้าในโชว์เคส TikTok จึงปักตะกร้าออโต้ไม่ได้", SHOPEE_OTHER_MODEL: "สินค้า Shopee ตัวนี้เป็นคนละรุ่นกับในคลิป จึงไม่บันทึก", CLIP_FILE_GONE: "ไฟล์คลิปบนคลาวด์ถูกลบไปแล้ว ใช้ไฟล์ในคอม (D:) โพสต์จากมือถือแทน",
  NO_SHOPEE_MATCH: "คลิปนี้ยังไม่มีลิงก์ค่าคอม Shopee กด “หาใน Shopee” ก่อน แล้วค่อยโพสต์ Facebook / Instagram / YouTube", ALREADY_POSTED: "คลิปนี้โพสต์ครบทุกที่ที่เลือกแล้ว",
  SCHEDULE_HOURS_INVALID: "ชั่วโมงไม่ถูกต้อง (เริ่มได้ 0–336 ชม. เว้นระยะ 0.25–72 ชม.)", NOTHING_TO_SCHEDULE: "ยังไม่ได้ติ๊กคลิปที่จะตั้งเวลา",
  NOT_WAITING_FOR_REVIEW: "คลิปนี้ไม่ได้รอตรวจแล้ว", PRODUCT_CLIP_NOT_FOUND: "ไม่พบคลิปนี้", STILL_IN_PROGRESS: "คลิปนี้กำลังทำงานอยู่ รอให้เสร็จก่อน", NOT_APPROVED: "คลิปนี้ยังไม่ได้กดผ่าน",
  product_clip_not_saved: "บันทึกไม่ได้ (ฐานข้อมูลอาจยังไม่ได้เพิ่มตาราง product_link_clips)", flow_clips_not_queued: "เข้าคิว Flow ไม่ได้ (ฐานข้อมูลอาจยังไม่อัปเดต)",
};
const label = (error: unknown) => { const code = error instanceof Error ? error.message : ""; return KNOWN[code] ?? null; };

export type PreviewResult = { ok: true; details: ProductDetails; facts: string[] } | { ok: false; message: string };

/** Step 1: read the pasted link. Returns what the product page gave; the owner checks and completes it in the form. */
export async function previewLinkAction(link: string): Promise<PreviewResult> {
  await owner();
  try { parseProductLink(String(link ?? "").slice(0, 1500)); } catch (error) { return { ok: false, message: label(error) ?? "ลิงก์นี้ใช้ไม่ได้" }; }
  const details = await lookupProduct(String(link).slice(0, 1500));
  return { ok: true, details, facts: factCandidates(details.description, 8, details.title) };
}

const createSchema = z.object({
  tiktokAccountId: z.uuid(),
  link: z.string().trim().min(8).max(1500),
  productUrl: z.string().trim().max(2000).optional().default(""),
  externalId: z.string().trim().max(80).optional().default(""),
  title: z.string().trim().min(2).max(300),
  facts: z.string().max(4000).optional().default(""),
  lengthSeconds: z.coerce.number().pipe(z.union([z.literal(8), z.literal(16), z.literal(24), z.literal(32), z.literal(40)])),
  rights: z.literal("on"),
});

/** Step 2: save the photos, write the script, queue the Flow takes. */
export async function createProductClipAction(formData: FormData) {
  const parsed = createSchema.safeParse({
    tiktokAccountId: formData.get("tiktokAccountId"), link: formData.get("link"), productUrl: formData.get("productUrl") ?? "", externalId: formData.get("externalId") ?? "",
    title: formData.get("title"), facts: formData.get("facts") ?? "", lengthSeconds: formData.get("lengthSeconds"), rights: formData.get("rights"),
  });
  if (!parsed.success) done("กรอกให้ครบ: ลิงก์ ชื่อสินค้า ความยาวคลิป และติ๊กยืนยันสิทธิ์ใช้รูป");
  const ownerId = await owner();
  let platform;
  try { platform = parseProductLink(parsed.data.link).platform; } catch (error) { done(label(error) ?? "ลิงก์นี้ใช้ไม่ได้"); }
  const imageUrls = formData.getAll("imageUrl").map(String).filter(Boolean).slice(0, 4);
  const uploads: Uint8Array[] = [];
  for (const file of formData.getAll("upload")) {
    if (file instanceof File && file.size > 0 && file.size <= 2_000_000) uploads.push(new Uint8Array(await file.arrayBuffer()));
  }
  const productUrl = /^https:\/\//.test(parsed.data.productUrl) ? parsed.data.productUrl : null;
  const facts = parsed.data.facts.split(/\r?\n/).map(f => f.trim()).filter(Boolean).slice(0, 12);
  try {
    const { script } = await createProductClip(createAdminClient(), ownerId, { tiktokAccountId: parsed.data.tiktokAccountId, platform, source: "MANUAL_LINK",
      link: parseProductLink(parsed.data.link).link, productUrl, externalId: parsed.data.externalId || null, title: parsed.data.title, facts,
      lengthSeconds: parsed.data.lengthSeconds, imageUrls, uploads: uploads.slice(0, 4) });
    const dropped = script.dropped.length ? ` · ตัดข้อความเสี่ยงออก ${script.dropped.length} ข้อ` : "";
    done(`เข้าคิวแล้ว ${script.shots.length} ช็อต (${parsed.data.lengthSeconds} วิ) เครื่องสร้างคลิปจะเริ่มทำเอง เสร็จแล้วคลิปจะมารอตรวจด้านล่าง${dropped}`);
  } catch (error) {
    const message = label(error);
    if (message) done(message);
    throw error;
  }
}

const startSchema = z.object({
  tiktokAccountId: z.uuid(),
  link: z.string().trim().min(8).max(1500),
  lengthSeconds: z.coerce.number().pipe(z.union([z.literal(8), z.literal(16), z.literal(24), z.literal(32), z.literal(40)])),
  rights: z.literal("on"),
});

/**
 * One step: paste the link, pick the length, done. The server tries to read the product page itself; Shopee and
 * Lazada usually refuse it, so the owner's own computer (the Flow worker's Chrome) opens the page instead, and the
 * title, photos and seller's feature lines it finds become the script and the takes without anything typed by hand.
 */
export async function startProductClipAction(formData: FormData) {
  const parsed = startSchema.safeParse({ tiktokAccountId: formData.get("tiktokAccountId"), link: formData.get("link"), lengthSeconds: formData.get("lengthSeconds"), rights: formData.get("rights") });
  if (!parsed.success) done("วางลิงก์ เลือกความยาวคลิป และติ๊กยืนยันก่อน");
  const ownerId = await owner();
  let link;
  try { link = parseProductLink(parsed.data.link); } catch (error) { done(label(error) ?? "ลิงก์นี้ใช้ไม่ได้"); }
  const admin = createAdminClient();
  let made: { shortName: string; shots: number } | null = null, refused = false;
  try {
    const details = await lookupProduct(link.link);
    if (details.title && details.images.length) {
      const { script } = await createProductClip(admin, ownerId, { tiktokAccountId: parsed.data.tiktokAccountId, platform: link.platform, source: details.source,
        link: link.link, productUrl: details.productUrl, externalId: details.externalId, title: details.title, facts: autoFacts(details.description, details.title),
        lengthSeconds: parsed.data.lengthSeconds, imageUrls: details.images.slice(0, 4), uploads: [] });
      made = { shortName: script.shortName, shots: script.shots.length };
    }
  } catch (error) {
    // The server read the page but could not keep the photos: the computer's Chrome tries instead. Refused words stop here.
    refused = error instanceof Error && error.message === "SCRIPT_REJECTED";
  }
  if (refused) done(KNOWN.SCRIPT_REJECTED);
  if (made) done(`ดึงข้อมูล “${made.shortName}” แล้ว เขียนสคริปต์ ${made.shots} ช็อต เข้าคิวสร้างคลิปแล้ว`);
  try {
    await queueProductLookup(admin, ownerId, { tiktokAccountId: parsed.data.tiktokAccountId, platform: link.platform, link: link.link, externalId: link.externalId,
      lengthSeconds: parsed.data.lengthSeconds });
  } catch (error) { const message = label(error); if (message) done(message); throw error; }
  done("รับลิงก์แล้ว เครื่องสร้างคลิปในคอมจะเปิดหน้าสินค้า ดึงชื่อ รูป และรายละเอียดเอง แล้วเขียนสคริปต์และสร้างคลิปต่อทันที (ดูความคืบหน้าในหัวข้อ “กำลังทำ”)");
}

const reviewSchema = z.object({ id: z.uuid(), decision: z.enum(["APPROVE", "REJECT"]) });
export async function reviewProductClipAction(formData: FormData) {
  const back = backOf(formData);
  const parsed = reviewSchema.safeParse({ id: formData.get("id"), decision: formData.get("decision") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง", back);
  const ownerId = await owner();
  const targets = formData.getAll("target").map(String).filter((t): t is SocialPlatform => (SOCIAL_PLATFORMS as string[]).includes(t));
  try {
    // 10 Nov (owner): "ไม่ผ่าน" deletes the clip and its files outright; nothing is remade (the owner starts a new one).
    if (parsed.data.decision === "REJECT") {
      await deleteProductClip(createAdminClient(), ownerId, parsed.data.id);
      done("ไม่ผ่าน: ลบคลิปนี้ทิ้งแล้ว ไม่มีการสร้างใหม่ วางลิงก์ใหม่เมื่อต้องการทำอีกครั้ง", back);
    }
    const { posting, browser } = await reviewProductClip(createAdminClient(), ownerId, parsed.data.id, { approved: parsed.data.decision === "APPROVE", targets });
    done(posting.length ? `อนุมัติแล้ว กำลังโพสต์ไป ${posting.map(p => SOCIAL_LABEL[p]).join(", ")}${browser.length
      ? " · ส่วนขยาย ViralFlow ใน Chrome จะเปิดแท็บโพสต์ให้เอง (เปิด Chrome ทิ้งไว้ อย่าปิดแท็บที่มันเปิด)" : " พร้อมคอมเมนต์ลิงก์ (ใช้เวลา 1–5 นาที)"}`
      : "อนุมัติแล้ว ไม่ได้เลือกแพลตฟอร์ม ดาวน์โหลดหรือแชร์ไปโพสต์เองได้", back);
  } catch (error) { const message = label(error); if (message) done(message, back); throw error; }
}

const refSchema = z.object({ id: z.uuid() });
export async function remakeProductClipAction(formData: FormData) {
  const back = backOf(formData);
  const parsed = refSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง", back);
  const ownerId = await owner();
  try {
    const made = await remakeProductClip(createAdminClient(), ownerId, parsed.data.id);
    const { script } = made;
    if ("recut" in made) done("กำลังตัดต่อใหม่จากช็อตเดิม (ไม่ใช้เครดิต Flow) รอ 1–3 นาที", back);
    done(script ? `ทำใหม่แล้ว ${script.shots.length} ช็อต ฉาก “${script.setTh}”` : "ส่งให้เครื่องสร้างคลิปเปิดหน้าสินค้าอีกครั้งแล้ว", back);
  }
  catch (error) { const message = label(error); if (message) done(message, back); throw error; }
}
export async function retryProductShotAction(formData: FormData) {
  const back = backOf(formData);
  const parsed = refSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง", back);
  const ownerId = await owner();
  try { done(await retryProductShot(createAdminClient(), ownerId, parsed.data.id) ? "สั่งทำช็อตที่ขาดอีกครั้งแล้ว" : "ช็อตนี้ไม่ได้รออยู่แล้ว", back); }
  catch (error) { const message = label(error); if (message) done(message, back); throw error; }
}
export async function deleteProductClipAction(formData: FormData) {
  const back = backOf(formData);
  const parsed = refSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง", back);
  const ownerId = await owner();
  try { await deleteProductClip(createAdminClient(), ownerId, parsed.data.id); done("ลบแล้ว", back); }
  catch (error) { const message = label(error); if (message) done(message, back); throw error; }
}
/** 10 Dec (Lucky): post an approved TikTok Shop clip from the owner's Chrome with the same product pinned as the basket. */
export async function postTikTokAction(formData: FormData) {
  // 18 Dec: hours typed in the "post later" box win, whichever button was pressed.
  if (laterHours(formData) !== null) return scheduleClipsAction(formData);
  const back = backOf(formData);
  const parsed = refSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง", back);
  const ownerId = await owner();
  const socials = formData.getAll("target").map(String).filter((t): t is SocialPlatform => (SOCIAL_PLATFORMS as string[]).includes(t));
  try {
    const { targets } = await postProductClipToTikTok(createAdminClient(), ownerId, parsed.data.id, socials);
    const also = targets.filter(t => t !== "TIKTOK").map(t => SOCIAL_LABEL[t]).join(" · ");
    done(`เข้าคิวโพสต์ TikTok แล้ว ภายใน 2 นาที Chrome ที่มีส่วนขยาย ViralFlow จะเปิดแท็บ TikTok Studio อัปโหลดคลิป ปักตะกร้าสินค้าตัวนี้ แล้วกดโพสต์ให้ (ต้องล็อกอิน TikTok ใน Chrome นั้น อย่าปิดแท็บ)${
      also ? ` จากนั้นโพสต์ ${also} ต่อด้วยลิงก์ค่าคอม Shopee ทีละที่` : ""}`, back);
  } catch (error) { const message = label(error); if (message) done(message, back); throw error; }
}
/** 10 Dec (Lucky): the owner's Chrome found the clip's product in Shopee Affiliate; keep the offer only if it passes every check. */
export async function saveShopeeMatchAction(id: string, match: unknown): Promise<{ ok: boolean; message: string }> {
  const ref = refSchema.safeParse({ id }), parsed = shopeeMatchSchema.safeParse(match);
  if (!ref.success) return { ok: false, message: "คำขอไม่ถูกต้อง" };
  const ownerId = await owner();
  if (!parsed.success) return { ok: false, message: "ผลจาก Shopee ไม่ผ่านการตรวจ (ต้องมีค่าคอม ชื่อและราคาใกล้กัน และเป็นลิงก์สั้นของ Shopee) จึงไม่บันทึก" };
  try { await saveShopeeMatch(createAdminClient(), ownerId, ref.data.id, parsed.data); }
  catch (error) { const message = label(error); if (message) return { ok: false, message }; throw error; }
  revalidatePath(AFFILIATE);
  return { ok: true, message: "บันทึกลิงก์ค่าคอม Shopee แล้ว" };
}
/** 9 Dec: the owner posted an approved clip from the phone (TikTok basket / Shopee Video): the cloud copy can go. */
export async function markProductClipPostedAction(formData: FormData) {
  const back = backOf(formData);
  const parsed = refSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง", back);
  const ownerId = await owner();
  try { await markProductClipPosted(createAdminClient(), ownerId, parsed.data.id); done("บันทึกว่าโพสต์แล้ว คลิปยังอยู่ในคลังในคอม (D:) ไฟล์บนคลาวด์จะลบเองเพื่อไม่ให้พื้นที่เต็ม", back); }
  catch (error) { const message = label(error); if (message) done(message, back); throw error; }
}

/**
 * 16 Dec (Lucky): post later by itself. One clip: "in N hours". Several ticked clips: the first in N hours, then one
 * every M hours. On the computer it is TikTok with the basket plus the ticked platforms; in phone mode, the phone.
 */
const hours = (value: FormDataEntryValue | null, fallback: number) => { const n = Number(String(value ?? "").replace(",", ".")); return Number.isFinite(n) && String(value ?? "").trim() !== "" ? n : fallback; };
const timeTh = (at: Date) => new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);
/** The hours typed in a clip's own "post later" box, or null when it was left empty. */
function laterHours(formData: FormData) {
  if (formData.get("one") !== "1") return null; // only the one-clip box
  const raw = String(formData.get("startHours") ?? "").trim();
  return raw === "" ? null : hours(raw, 0);
}
export async function scheduleClipsAction(formData: FormData) {
  const back = backOf(formData);
  if (formData.get("one") === "1" && String(formData.get("startHours") ?? "").trim() === "") done("ใส่ก่อนว่าจะให้โพสต์ในอีกกี่ชั่วโมง (เช่น 2)", back);
  const ids = formData.getAll("id").map(String).filter(id => z.uuid().safeParse(id).success);
  const ownerId = await owner();
  const device = formData.get("device") === "PHONE" ? "PHONE" as const : "PC" as const;
  const socials = formData.getAll("target").map(String).filter((t): t is SocialPlatform => (SOCIAL_PLATFORMS as string[]).includes(t));
  const phoneTargets = [...formData.getAll("phoneTarget"), ...(device === "PHONE" ? formData.getAll("target") : [])].map(String).filter(t => /^(tiktok|facebook|instagram|shopee|youtube):.{1,80}$/.test(t));
  if (device === "PHONE" && !phoneTargets.length) done("ติ๊กบัญชีบนมือถืออย่างน้อย 1 บัญชีก่อน", back);
  try {
    const times = await scheduleProductClips(createAdminClient(), ownerId, ids, hours(formData.get("startHours"), 1), hours(formData.get("gapHours"), 1), { device, socials, phoneTargets });
    done(times.length === 1 ? `ตั้งเวลาแล้ว โพสต์เอง ${timeTh(times[0])} น.${device === "PHONE" ? " ผ่านมือถือ" : " (เปิดคอมและ Chrome ไว้)"}`
      : `ตั้งเวลารวม ${times.length} คลิปแล้ว: คลิปแรก ${timeTh(times[0])} น. คลิปสุดท้าย ${timeTh(times[times.length - 1])} น.${device === "PHONE" ? " ผ่านมือถือ" : " (เปิดคอมและ Chrome ไว้)"}`, back);
  } catch (error) { const message = label(error); if (message) done(message, back); throw error; }
}
export async function unscheduleClipAction(formData: FormData) {
  const back = backOf(formData);
  const parsed = refSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง", back);
  const ownerId = await owner();
  try { await unscheduleProductClip(createAdminClient(), ownerId, parsed.data.id); }
  catch (error) { const message = label(error); if (message) done(message, back); throw error; }
  done("ยกเลิกเวลาโพสต์แล้ว", back);
}
