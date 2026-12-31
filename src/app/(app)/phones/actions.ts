"use server";
import { clipEngine, setPhoneLive } from "@/features/flow-farm/meta-ai";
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
const AFFILIATE_BACK = "/product-clips/affiliate#aff-post";
function done(message: string, formData?: FormData): never {
  revalidatePath("/phones");
  revalidatePath("/product-clips/affiliate");
  if (formData?.get("back") === AFFILIATE_BACK) redirect(`/product-clips/affiliate?msg=${encodeURIComponent(message)}#aff-post`);
  redirect(`/phones?${formData?.get("app") === "1" ? "app=1&" : ""}msg=${encodeURIComponent(message)}`);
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

/** 31 Dec: whether the owner's computers may work with a phone plugged into them (phone-usb/phone-use.ts). */
export async function phoneUseAction(formData: FormData) {
  const ownerId = await owner(), use = formData.get("use") === "1";
  try { await (await import("@/features/phone-usb/phone-use")).setPhoneUse(createAdminClient(), ownerId, String(formData.get("serial") ?? ""), use); }
  catch { done("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", formData); }
  done(use ? "ให้ใช้เครื่องนี้แล้ว เสียบสายไว้ คอมจะเริ่มตั้งค่าให้เองภายใน 20 นาที" : "ตั้งเป็นไม่ต้องยุ่งแล้ว คอมจะเลิกแตะเครื่องนี้ภายใน 20 นาที ถ้าต้องการให้หยุดทันที ให้ถอดสาย", formData);
}

export async function removePhoneAction(formData: FormData) {
  const ownerId = await owner();
  try {
    // 30 Dec: a phone running the app also loses its sign-in, before it leaves the list.
    const admin = createAdminClient(), phone = (await admin.from("phone_devices").select("serial").eq("owner_id", ownerId).eq("id", id(formData)).maybeSingle()).data as { serial: string } | null;
    if (phone?.serial.startsWith("app-")) await (await import("@/features/phone-usb/phone-auth")).unpairPhone(admin, ownerId, phone.serial);
    await removePhoneDevice(admin, ownerId, id(formData));
  }
  catch { done("ลบมือถือไม่สำเร็จ", formData); }
  done("ลบมือถือออกจากรายการแล้ว (เสียบใหม่เมื่อไหร่ ระบบจะเพิ่มกลับให้เอง)", formData);
}

/**
 * 16 Dec (Lucky pressed the auto-post on a clip in phone mode and nothing reached the phone): one clip to every ticked
 * phone account at once. Practice runs only until Lucky says real posting may start.
 */
export async function sendClipToPhonesAction(formData: FormData) {
  // 18 Dec (Lucky: set 2 h / 3 h, pressed post, it went out at once): hours typed in the clip's "post later" box win.
  if (formData.get("one") === "1" && String(formData.get("startHours") ?? "").trim() !== "") {
    const { scheduleClipsAction } = await import("@/app/(app)/product-clips/actions");
    return scheduleClipsAction(formData);
  }
  const clipId = z.uuid().safeParse(formData.get("clipId"));
  const caption = String(formData.get("caption") ?? "").slice(0, 2200);
  const targets = [...new Set(formData.getAll("target").map(String))].filter(t => queuePhoneJobSchema.shape.target.safeParse(t).success).slice(0, 8);
  if (!clipId.success || targets.length === 0) done("ติ๊กบัญชีบนมือถืออย่างน้อย 1 บัญชีก่อน", formData);
  const ownerId = await owner(), admin = createAdminClient(), failed: string[] = [];
  const live = (await clipEngine(admin, ownerId).catch(() => null))?.phoneLive === true;
  for (const target of targets) {
    try { await queuePhoneJob(admin, ownerId, { clipId: clipId.data, target, caption }); }
    catch (error) { failed.push(`${target.split(":")[0]}: ${error instanceof Error && error.message === "CLIP_NOT_IN_LIBRARY" ? "คลิปไม่อยู่ในคลังแล้ว" : error instanceof Error && error.message === "PHONE_QUEUE_FULL" ? "คิวมือถือเต็ม" : "ส่งไม่สำเร็จ"}`); }
  }
  if (failed.length === targets.length) done(`ส่งเข้ามือถือไม่สำเร็จ (${failed.join(" · ")})`, formData);
  done(`ส่งเข้ามือถือแล้ว ${targets.length - failed.length} บัญชี มือถือจะเริ่มทำภายใน 1–3 นาที ${live ? "(โพสต์จริง)" : "(โหมดซ้อม ยังไม่โพสต์จริง)"}${failed.length ? ` · ไม่สำเร็จ: ${failed.join(" · ")}` : ""}`, formData);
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
  const live = (await clipEngine(createAdminClient(), ownerId).catch(() => null))?.phoneLive === true;
  done(live ? "ส่งงานโพสต์จริงไปมือถือแล้ว คอมจะเริ่มภายในประมาณ 3–5 นาที" : "ส่งงานซ้อมไปมือถือแล้ว คอมจะเริ่มภายในประมาณ 3–5 นาที (ยังไม่โพสต์จริง)", formData);
}

/** 16 Dec (Lucky: "ถ้าผ่าน เปลี่ยนปุ่มเป็นโพสต์จริง"): phone jobs post for real, or go back to practice runs. */
export async function setPhoneLiveAction(formData: FormData) {
  const live = formData.get("live") === "1";
  try { await setPhoneLive(createAdminClient(), await owner(), live); }
  catch { done("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", formData); }
  done(live ? "เปิดโพสต์จริงผ่านมือถือแล้ว งานที่ส่งจากนี้ มือถือจะกดโพสต์จริง" : "กลับเป็นโหมดซ้อมแล้ว มือถือจะทำถึงปุ่มโพสต์แล้วถอยออก", formData);
}

export async function cancelPhoneJobAction(formData: FormData) {
  const ownerId = await owner();
  try { await cancelPhoneJob(createAdminClient(), ownerId, id(formData)); }
  catch { done("ยกเลิกไม่สำเร็จ", formData); }
  done("ยกเลิกงานแล้ว", formData);
}

/** 30 Dec: a one-time code (and QR) that signs one phone running the ViralFlow app in to this account. */
export async function pairPhoneAction(): Promise<{ code?: string; qr?: string; link?: string; account?: string; error?: string }> {
  const ownerId = await owner();
  try {
    const { makePairCode } = await import("@/features/phone-usb/phone-auth");
    const { siteOrigin } = await import("@/lib/site-origin");
    const { headers } = await import("next/headers");
    const { default: QRCode } = await import("qrcode");
    const from = await headers(), host = from.get("x-forwarded-host") ?? from.get("host") ?? "";
    const address = siteOrigin(new Request(`${from.get("x-forwarded-proto") ?? "http"}://${host}/`, { headers: { host, "x-forwarded-host": host } }));
    const code = await makePairCode(createAdminClient(), ownerId);
    const link = `viralflow://pair?code=${code}&a=${encodeURIComponent(address)}`;
    const account = (await (await createClient()).auth.getUser()).data.user?.email;
    return { code, link, account, qr: await QRCode.toDataURL(link, { margin: 2, width: 240 }) };
  } catch { return { error: "สร้างรหัสไม่สำเร็จ ลองใหม่อีกครั้ง" }; }
}

/** 30 Dec: one practice job for one phone running the app. It is kept apart from the real queue (phone-practice.ts). */
export async function practicePhoneAction(formData: FormData) {
  const ownerId = await owner(), admin = createAdminClient();
  // "phone:<job>": the clip this phone made and kept itself.
  const picked = String(formData.get("clipId") ?? ""), kept = picked.startsWith("phone:");
  const clipId = z.uuid().safeParse(kept ? picked.slice(6) : picked), account = parseAccountField(formData.get("account"))[0];
  const making = formData.get("kind") === "metaClip", platform = PHONE_PLATFORMS.find(p => p === formData.get("platform")) ?? "tiktok";
  if (!clipId.success || (!account && !making)) done("เลือกคลิปและใส่ชื่อบัญชีก่อน", formData);
  try {
    const phone = (await admin.from("phone_devices").select("serial").eq("owner_id", ownerId).eq("id", id(formData)).maybeSingle()).data as { serial: string } | null;
    if (!phone) throw new Error("PHONE_NOT_PAIRED");
    const practice = await import("@/features/phone-usb/phone-practice"), to = { owner: ownerId, serial: phone.serial };
    if (making) await practice.queuePracticeClip(admin, to, { clipId: clipId.data });
    else await practice.queuePractice(admin, to, { ...(kept ? { clipJob: clipId.data } : { clipId: clipId.data }), account, platform });
  } catch (error) {
    if ((error as Error).message === "SHOPEE_NOT_CONFIRMED") done("คลิปนี้ยังไม่มีสินค้าที่ยืนยันแล้วใน Shopee เลือกคลิปอื่น", formData);
    if ((error as Error).message === "PRACTICE_FULL") done("มีงานซ้อมรออยู่ครบ 3 งานแล้ว รอให้เสร็จหรือเอาออกก่อน", formData);
    done("ส่งงานซ้อมไม่สำเร็จ ลองเลือกคลิปอื่น", formData);
  }
  done(making ? "ส่งงานซ้อมทำคลิปแล้ว มือถือจะทำ 1 คลิปและไม่โพสต์" : "ส่งงานซ้อมแล้ว มือถือจะไม่กดโพสต์", formData);
}

/** 30 Dec: takes one waiting practice job off a phone's list. */
export async function removePracticeAction(formData: FormData) {
  const ownerId = await owner(), admin = createAdminClient(), jobId = z.uuid().safeParse(formData.get("jobId"));
  const phone = (await admin.from("phone_devices").select("serial").eq("owner_id", ownerId).eq("id", id(formData)).maybeSingle()).data as { serial: string } | null;
  const removed = phone && jobId.success && await import("@/features/phone-usb/phone-practice").then(m => m.removePractice(admin, { owner: ownerId, serial: phone.serial }, jobId.data)).catch(() => false);
  done(removed ? "เอางานซ้อมออกแล้ว" : "เอาออกไม่ได้ งานนี้เริ่มทำไปแล้ว", formData);
}

/** 30 Dec: the app on this phone may post for real, or not. Off by default; the owner's own press only. */
export async function setPhoneAppLiveAction(formData: FormData) {
  const ownerId = await owner(), admin = createAdminClient(), live = formData.get("live") === "1";
  if (live && formData.get("sure") !== "1") done("ติ๊กยืนยันก่อนเปิดโพสต์จริง", formData);
  try {
    const phone = (await admin.from("phone_devices").select("serial").eq("owner_id", ownerId).eq("id", id(formData)).maybeSingle()).data as { serial: string } | null;
    if (!phone?.serial.startsWith("app-")) throw new Error("PHONE_NOT_PAIRED");
    await (await import("@/features/phone-usb/phone-auth")).setPhoneAppLive(admin, ownerId, phone.serial, live);
  } catch { done(live ? "เปิดไม่สำเร็จ ลองใหม่อีกครั้ง" : "ปิดไม่สำเร็จ กดปิดอีกครั้ง", formData); }
  done(live ? "เปิดโพสต์จริงจากแอปเครื่องนี้แล้ว" : "ปิดโพสต์จริงจากแอปเครื่องนี้แล้ว", formData);
}

/** 30 Dec: the product check once more on a clip the phone kept; the clip is not made again. */
export async function recheckClipAction(formData: FormData) {
  const ownerId = await owner(), admin = createAdminClient(), clipJob = z.uuid().safeParse(formData.get("clipJob"));
  if (!clipJob.success) done("เลือกคลิปก่อน", formData);
  try {
    const phone = (await admin.from("phone_devices").select("serial").eq("owner_id", ownerId).eq("id", id(formData)).maybeSingle()).data as { serial: string } | null;
    if (!phone?.serial.startsWith("app-")) throw new Error("PHONE_NOT_PAIRED");
    await (await import("@/features/phone-usb/phone-practice")).queuePracticeCheck(admin, { owner: ownerId, serial: phone.serial }, clipJob.data);
  } catch (error) { done((error as Error).message === "PRACTICE_FULL" ? "มีงานซ้อมรออยู่ครบ 3 งานแล้ว รอให้เสร็จหรือเอาออกก่อน" : "ส่งไปตรวจซ้ำไม่สำเร็จ มือถืออาจไม่มีคลิปนี้แล้ว", formData); }
  done("ส่งไปตรวจซ้ำแล้ว มือถือจะตรวจคลิปเดิม ไม่ทำคลิปใหม่", formData);
}

/** 30 Dec: practice for deletions: find one posted TikTok or Shopee clip (and open its menu). Nothing is deleted. */
export async function practiceLookAction(formData: FormData) {
  const ownerId = await owner(), admin = createAdminClient(), postId = z.uuid().safeParse(formData.get("postId"));
  if (!postId.success) done("เลือกโพสต์ก่อน", formData);
  try {
    const phone = (await admin.from("phone_devices").select("serial").eq("owner_id", ownerId).eq("id", id(formData)).maybeSingle()).data as { serial: string } | null;
    if (!phone) throw new Error("PHONE_NOT_PAIRED");
    await (await import("@/features/phone-usb/phone-practice")).queuePracticeLook(admin, { owner: ownerId, serial: phone.serial }, { postId: postId.data, menuOnly: formData.get("menuOnly") === "1" });
  } catch (error) { done((error as Error).message === "PRACTICE_FULL" ? "มีงานซ้อมรออยู่ครบ 3 งานแล้ว รอให้เสร็จหรือเอาออกก่อน" : "ส่งงานซ้อมไม่สำเร็จ ลองเลือกโพสต์อื่น", formData); }
  done("ส่งงานซ้อมแล้ว มือถือจะแค่ดู ไม่ลบอะไร", formData);
}

/** 30 Dec: one real TikTok post of one clip this phone made and kept. The owner's own press, after watching the clip. */
export async function postOnceAction(formData: FormData) {
  const ownerId = await owner(), admin = createAdminClient(), clipJob = z.uuid().safeParse(formData.get("clipJob")), account = parseAccountField(formData.get("account"))[0];
  if (!clipJob.success || !account || formData.get("sure") !== "1") done("เลือกคลิป ใส่ชื่อบัญชี และติ๊กยืนยันก่อน", formData);
  try {
    const phone = (await admin.from("phone_devices").select("serial").eq("owner_id", ownerId).eq("id", id(formData)).maybeSingle()).data as { serial: string } | null;
    if (!phone?.serial.startsWith("app-")) throw new Error("PHONE_NOT_PAIRED");
    await (await import("@/features/phone-usb/phone-live")).postOnce(admin, { owner: ownerId, serial: phone.serial }, { clipJob: clipJob.data, account });
  } catch (error) {
    const code = (error as Error).message;
    done(code === "ALREADY_SENT" ? "คลิปนี้ส่งโพสต์จริงไปแล้ว หรือยังมีโพสต์จริงของแอปค้างอยู่" : code === "CLIP_DIFFERENT" ? "คลิปนี้ยังไม่ผ่านการตรวจว่าสินค้าตรง 2 ครั้งติดกัน จึงไม่ส่ง กดตรวจคลิปอีกครั้งหรือเลือกคลิปอื่น" : code === "CLIP_NOT_KEPT" ? "มือถือไม่มีไฟล์คลิปนี้แล้ว" : code === "PRODUCT_NOT_SURE" ? "ข้อมูลสินค้าของคลิปนี้ไม่ครบ จึงไม่ส่ง" : "ส่งไม่สำเร็จ ยังไม่มีอะไรถูกโพสต์", formData);
  }
  done("ส่งโพสต์จริง 1 คลิปให้แอปแล้ว ยกเลิกได้ในรายการงานจนกว่ามือถือจะเริ่ม", formData);
}
