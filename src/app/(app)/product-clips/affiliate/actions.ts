"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enforceOwnerMutationRateLimit } from "@/lib/security/rate-limit";
import { clipEngine, setWorkDevice } from "@/features/flow-farm/meta-ai";
import { DEFAULT_CLIP_ENGINE } from "@/features/flow-farm/meta-ai-contracts";
import { MAX_PER_RUN, startAffiliateRun } from "@/features/affiliate/auto";
import { startMessage } from "@/features/affiliate/make-run";
import { CLOUD_STOP_BYTES, storageUsedBytes } from "@/features/affiliate/library";
import { CLIP_LENGTHS, lengthsFor, PRESENTERS, SHOT_SECONDS, type ClipLength } from "@/features/product-links/script";
import { setAccountPresenter } from "@/features/product-links/presenter-choice";
import { customIdOf } from "@/features/custom-presenters/plan";
import { pickCustomForAccount } from "@/features/custom-presenters/service";
import { recastWaitingClips } from "@/features/product-links/service";
import { pickTikTokProducts, setTikTokLive } from "@/features/tiktok-shop/catalog";
import { SOCIAL_PLATFORMS } from "@/features/social-publish/config";
import { startRotation, startSocialPlan, stopRotation, stopSocialPlan, tickRotation, updateSocialPlan } from "@/features/affiliate/rotation";
import { ROTATION_MAX_ACCOUNTS, ROTATION_MAX_GAP_HOURS, ROTATION_MAX_ROUNDS, ROTATION_MIN_GAP_HOURS, SOCIAL_PLAN_MAX_CAP, SOCIAL_PLAN_MAX_GAP_HOURS, SOCIAL_PLAN_MIN_GAP_HOURS } from "@/features/affiliate/rotation-plan";

const HOME = "/product-clips/affiliate";
function done(message: string, warn = false): never {
  revalidatePath(HOME);
  revalidatePath("/product-clips");
  revalidatePath("/ai-live");
  redirect(`${HOME}?msg=${encodeURIComponent(message)}${warn ? "&tone=warn" : ""}`);
}

/** 14 Dec (Lucky): pick the computer or the phone once, at the top of the page. */
export async function setWorkDeviceAction(formData: FormData) {
  const device = formData.get("device") === "PHONE" ? "PHONE" : "PC";
  const client = await createClient();
  const { data } = await client.auth.getUser();
  if (!data.user) redirect(`/login?next=${HOME}`);
  await enforceOwnerMutationRateLimit("affiliate-device", data.user.id);
  await setWorkDevice(createAdminClient(), data.user.id, device);
  revalidatePath(HOME);
  redirect(HOME);
}

/** "RANDOM", a built-in presenter's number, or "C:<id>" for a presenter the owner made on the AI-girl page (24 Dec). */
const presenterValue = z.union([z.literal("RANDOM"), z.string().regex(/^C:[0-9a-f-]{36}$/i), z.coerce.number().int().min(0).max(PRESENTERS.length - 1)]);
/** Saves the account's presenter and switches its untouched queued clips to that person. */
async function applyPresenter(admin: ReturnType<typeof createAdminClient>, owner: string, accountId: string, value: z.infer<typeof presenterValue>) {
  const custom = typeof value === "string" ? customIdOf(value) : null;
  if (custom) {
    const words = await pickCustomForAccount(admin, owner, accountId, custom);
    await recastWaitingClips(admin, owner, accountId, null, words).catch(() => 0);
    return;
  }
  const index = value === "RANDOM" || typeof value === "string" ? null : value;
  await setAccountPresenter(admin, owner, accountId, index);
  await recastWaitingClips(admin, owner, accountId, index).catch(() => 0);
}

const schema = z.object({
  tiktokAccountId: z.uuid(),
  count: z.coerce.number().int().min(1).max(MAX_PER_RUN),
  lengthSeconds: z.coerce.number().int(),
  presenter: presenterValue.optional(),
});

/** 9 Dec (Lucky): "เริ่ม" — rank the commission products and queue clips from the best down. */
export async function startAffiliateAction(formData: FormData) {
  const parsed = schema.safeParse({ tiktokAccountId: formData.get("tiktokAccountId"), count: formData.get("count") ?? 1, lengthSeconds: formData.get("lengthSeconds") ?? 0,
    presenter: formData.get("presenter") ?? undefined });
  if (!parsed.success) done("ต้องเลือกบัญชี TikTok จำนวนคลิป และความยาวคลิป");
  const client = await createClient(), { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${HOME}`);
  await enforceOwnerMutationRateLimit("affiliate-start", data.user.id);
  const admin = createAdminClient();
  // Supabase Free has 1 GB of files: never queue clips that could fill it.
  const used = await storageUsedBytes(admin);
  if (used !== null && used > CLOUD_STOP_BYTES) done(`พื้นที่คลาวด์ใช้ไป ${Math.round(used / 1e6)} MB จาก 1,000 MB (ฟรี) ระบบหยุดทำคลิปใหม่ไว้ก่อน เปิดคอมไว้ให้เก็บคลิปลง D: (เกิน 90% ระบบย้ายคลิปไปเก็บในคอมเอง) พื้นที่จะคืนเอง`);
  // 10 Dec (Lucky): the account's own presenter (or random), remembered for every later clip of the account.
  if (parsed.data.presenter !== undefined) await applyPresenter(admin, data.user.id, parsed.data.tiktokAccountId, parsed.data.presenter).catch(() => {});
  const { engine } = await clipEngine(admin, data.user.id).catch(() => ({ engine: DEFAULT_CLIP_ENGINE }));
  const shotSeconds = engine === "META" ? SHOT_SECONDS.META : SHOT_SECONDS.GOOGLE;
  const lengths = lengthsFor(shotSeconds);
  // The maker changed since the page loaded: take the nearest length it can make. 14 Dec (Lucky): no length given = one take.
  const lengthSeconds = (lengths.includes(parsed.data.lengthSeconds as ClipLength) ? parsed.data.lengthSeconds
    : parsed.data.lengthSeconds ? lengths.reduce((best, l) => Math.abs(l - parsed.data.lengthSeconds) < Math.abs(best - parsed.data.lengthSeconds) ? l : best, lengths[0]) : lengths[0]) as ClipLength;
  const result = await startAffiliateRun(admin, data.user.id, { tiktokAccountId: parsed.data.tiktokAccountId, count: parsed.data.count, lengthSeconds, shotSeconds });
  if (!result.ranked) done("ยังไม่มีสินค้าที่ได้ค่าคอม กด “เริ่ม” ใน Chrome ที่มีส่วนขยาย ViralFlow และล็อกอิน TikTok ไว้ ระบบจะอ่านโชว์เคสให้ก่อน");
  const note = startMessage({ made: result.made, asked: result.asked, titles: result.titles, failed: result.failed, skippedNoSize: result.skippedNoSize,
    detail: `${lengthSeconds} วิ = ${result.scenes} ซีน × ${shotSeconds} วิ` });
  done(note.text, note.warn);
}

async function ownerFor(bucket: string) {
  const client = await createClient(), { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${HOME}`);
  await enforceOwnerMutationRateLimit(bucket, data.user.id);
  return data.user.id;
}

const pickSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(20),
  tiktokAccountId: z.uuid(),
  lengthSeconds: z.coerce.number().refine((v): v is ClipLength => (CLIP_LENGTHS as readonly number[]).includes(v)),
  makeClips: z.boolean(),
});

/** Picked by hand (merged in from the old TikTok tab): make a clip of each and put them in Praew's TikTok LIVE list. */
export async function pickTikTokProductsAction(formData: FormData) {
  const parsed = pickSchema.safeParse({ ids: formData.getAll("id").map(String), tiktokAccountId: formData.get("tiktokAccountId"),
    lengthSeconds: formData.get("lengthSeconds"), makeClips: formData.get("makeClips") === "on" });
  if (!parsed.success) done(formData.getAll("id").length ? "เลือกได้ครั้งละไม่เกิน 20 สินค้า และต้องเลือกบัญชี TikTok" : "ยังไม่ได้ติ๊กเลือกสินค้า");
  const ownerId = await ownerFor("tiktok-shop-pick");
  const result = await pickTikTokProducts(createAdminClient(), ownerId, { ids: parsed.data.ids, tiktokAccountId: parsed.data.tiktokAccountId,
    lengthSeconds: parsed.data.lengthSeconds as ClipLength, makeClips: parsed.data.makeClips });
  done([`ใส่ในไลฟ์แพรวแล้ว ${result.picked} สินค้า`, result.made ? `เข้าคิวทำคลิป ${result.made} คลิป` : "",
    result.failed.length ? `ทำคลิปไม่ได้ ${result.failed.length} ตัว (เหตุผลอยู่ในวงเล็บ): ${result.failed.join(", ")}` : ""].filter(Boolean).join(" · "));
}

export async function setLiveAction(formData: FormData) {
  const parsed = z.object({ id: z.uuid(), live: z.enum(["on", "off"]) }).safeParse({ id: formData.get("id"), live: formData.get("live") });
  if (!parsed.success) done("คำขอไม่ถูกต้อง");
  const ownerId = await ownerFor("tiktok-shop-pick");
  await setTikTokLive(createAdminClient(), ownerId, [parsed.data.id], parsed.data.live === "on");
  done(parsed.data.live === "on" ? "ใส่ในไลฟ์แพรวแล้ว" : "เอาออกจากไลฟ์แพรวแล้ว");
}

const rotationSchema = z.object({
  accounts: z.array(z.uuid()).min(1).max(ROTATION_MAX_ACCOUNTS),
  rounds: z.coerce.number().int().min(1).max(ROTATION_MAX_ROUNDS),
  gapHours: z.coerce.number().min(ROTATION_MIN_GAP_HOURS).max(ROTATION_MAX_GAP_HOURS),
  lengthSeconds: z.coerce.number().int(),
  socials: z.array(z.string().max(120)).max(8),
  socialsEveryClip: z.boolean(),
  socialCaps: z.record(z.string(), z.number().int().min(0).max(1000)),
});

/**
 * 20 Dec (Lucky): "โพสต์ออโต้วนหลายบัญชี" — every round one clip per ticked TikTok account (different products), posted in
 * the accounts' order with no review, then the next round N hours later.
 */
export async function startRotationAction(formData: FormData) {
  const parsed = rotationSchema.safeParse({ accounts: formData.getAll("account").map(String), rounds: formData.get("rounds"), gapHours: formData.get("gapHours"),
    lengthSeconds: formData.get("lengthSeconds") ?? 0, socials: formData.getAll("social").map(String), socialsEveryClip: formData.get("socialsEveryClip") === "on",
    socialCaps: Object.fromEntries(["FACEBOOK", "INSTAGRAM", "YOUTUBE", "SHOPEE"].map(p => [p, Math.max(0, Math.min(1000, Math.floor(Number(formData.get(`cap:${p}`) ?? (p === "SHOPEE" ? 70 : 10)) || 0)))])) });
  if (!parsed.success) done(`ติ๊กบัญชี TikTok อย่างน้อย 1 บัญชี · จำนวนรอบ 1–${ROTATION_MAX_ROUNDS} · เว้นรอบละ ${ROTATION_MIN_GAP_HOURS}–${ROTATION_MAX_GAP_HOURS} ชั่วโมง`);
  const owner = await ownerFor("affiliate-rotation");
  const admin = createAdminClient();
  const used = await storageUsedBytes(admin);
  if (used !== null && used > CLOUD_STOP_BYTES) done("พื้นที่คลาวด์ฟรีใกล้เต็ม ยังเริ่มโพสต์ออโต้ไม่ได้ เปิดคอมไว้ให้ย้ายคลิปลง D: ก่อน");
  // Only the owner's own, visible accounts, in the order they were ticked.
  const mine = ((await admin.from("tiktok_accounts").select("id").eq("owner_id", owner).is("hidden_at", null).in("id", parsed.data.accounts)).data ?? []) as Array<{ id: string }>;
  const accounts = parsed.data.accounts.filter(id => mine.some(a => a.id === id));
  if (!accounts.length) done("ไม่พบบัญชี TikTok ที่เลือก");
  const { engine, device } = await clipEngine(admin, owner).catch(() => ({ engine: DEFAULT_CLIP_ENGINE, device: "PC" as const }));
  const shotSeconds = engine === "META" ? SHOT_SECONDS.META : SHOT_SECONDS.GOOGLE;
  const lengths = lengthsFor(shotSeconds);
  const lengthSeconds = lengths.includes(parsed.data.lengthSeconds as ClipLength) ? parsed.data.lengthSeconds : lengths[0];
  // 25 Dec (Lucky): the main auto-post is TikTok + Shopee; Facebook / Instagram / YouTube have their own plan (startSocialPlanAction).
  const socials = device === "PHONE" ? parsed.data.socials.filter(s => /^shopee:/.test(s)) : [];
  await startRotation(admin, owner, { accounts, rounds: parsed.data.rounds, gapHours: parsed.data.gapHours, lengthSeconds, shotSeconds, device: device === "PHONE" ? "PHONE" : "PC",
    socials, socialsEveryClip: parsed.data.socialsEveryClip, socialCaps: parsed.data.socialCaps });
  // The first round starts now, after the answer (making the clips takes a few seconds per product).
  after(() => import("@/lib/pc-ticks").then(async m => { if (!(await m.tickedOnPc(owner))) await tickRotation(admin, owner); }).catch(error => console.error("[affiliate] rotation start failed", error)));
  done(`เริ่มโพสต์ออโต้แล้ว ${accounts.length} บัญชี × ${parsed.data.rounds} รอบ = ${accounts.length * parsed.data.rounds} คลิป · ทุก ${parsed.data.gapHours} ชั่วโมง · อ่านสินค้าล่าสุดจากโชว์เคสก่อน แล้วเริ่มรอบแรก`);
}

const socialPlanSchema = z.object({
  targets: z.array(z.string().max(120)).min(1).max(8),
  gapHours: z.coerce.number().min(SOCIAL_PLAN_MIN_GAP_HOURS).max(SOCIAL_PLAN_MAX_GAP_HOURS),
  dailyCap: z.coerce.number().int().min(1).max(SOCIAL_PLAN_MAX_CAP),
});

/**
 * 25 Dec (Lucky: "fb ig reel tube ให้แยกการทำงานออกมาให้กดลงแยก ... ตั้งเวลา 3 ชั่วโมง 1 คลิป"): its own start button. Every
 * N hours one clip of the auto-post also goes to each ticked place, at most the cap a day per place.
 */
export async function startSocialPlanAction(formData: FormData) {
  const parsed = socialPlanSchema.safeParse({ targets: formData.getAll("target").map(String), gapHours: formData.get("gapHours"), dailyCap: formData.get("dailyCap") });
  if (!parsed.success) done(`ติ๊กอย่างน้อย 1 ช่องทาง · ทุก ${SOCIAL_PLAN_MIN_GAP_HOURS}–${SOCIAL_PLAN_MAX_GAP_HOURS} ชั่วโมง · วันละ 1–${SOCIAL_PLAN_MAX_CAP} คลิป`);
  const owner = await ownerFor("affiliate-rotation");
  const admin = createAdminClient();
  const { device } = await clipEngine(admin, owner).catch(() => ({ device: "PC" as const }));
  const targets = device === "PHONE" ? parsed.data.targets.filter(s => /^(facebook|instagram|youtube):/.test(s))
    : parsed.data.targets.filter(s => (SOCIAL_PLATFORMS as string[]).includes(s));
  if (!targets.length) done("ติ๊กอย่างน้อย 1 ช่องทาง (Facebook / Instagram / YouTube)");
  await startSocialPlan(admin, owner, { device: device === "PHONE" ? "PHONE" : "PC", targets, gapHours: parsed.data.gapHours, dailyCap: parsed.data.dailyCap });
  done(`เริ่มโพสต์ FB · IG · YouTube แล้ว ${targets.length} ช่องทาง · ทุก ${parsed.data.gapHours} ชั่วโมง 1 คลิป · วันละไม่เกิน ${parsed.data.dailyCap} คลิปต่อช่องทาง`);
}

export async function updateSocialPlanAction(formData: FormData) {
  const parsed = socialPlanSchema.pick({ gapHours: true, dailyCap: true }).safeParse({ gapHours: formData.get("gapHours"), dailyCap: formData.get("dailyCap") });
  if (!parsed.success) done(`ทุก ${SOCIAL_PLAN_MIN_GAP_HOURS}–${SOCIAL_PLAN_MAX_GAP_HOURS} ชั่วโมง · วันละ 1–${SOCIAL_PLAN_MAX_CAP} คลิป`);
  const owner = await ownerFor("affiliate-rotation");
  await updateSocialPlan(createAdminClient(), owner, parsed.data);
  done(`บันทึกแล้ว: FB · IG · YouTube ลง 1 คลิปทุก ${parsed.data.gapHours} ชั่วโมง · วันละไม่เกิน ${parsed.data.dailyCap} คลิปต่อช่องทาง`);
}

export async function stopSocialPlanAction() {
  const owner = await ownerFor("affiliate-rotation");
  await stopSocialPlan(createAdminClient(), owner);
  done("หยุดโพสต์ FB · IG · YouTube แล้ว โพสต์ออโต้หลัก TikTok + Shopee ยังทำงานต่อ");
}

const appPlanSchema = z.object({
  serial: z.string().regex(/^app-[A-Za-z0-9-]{8,56}$/), accounts: z.array(z.uuid()).min(1).max(20), socials: z.array(z.string().regex(/^(shopee|facebook|instagram|youtube):.{1,80}$/)).max(12),
  rounds: z.coerce.number().int().min(1).max(ROTATION_MAX_ROUNDS), gapHours: z.coerce.number().min(ROTATION_MIN_GAP_HOURS).max(ROTATION_MAX_GAP_HOURS),
  dailyCap: z.coerce.number().int().min(1).max(70), socialGapHours: z.coerce.number().min(1).max(24), first: z.string().max(40), makes: z.enum(["phone", "computer"]),
});
/** 31 Dec: a plan done by a phone with the app alone (phone-usb/app-plan.ts). Practice or live by that phone's own switch, fixed here. */
export async function startAppPlanAction(formData: FormData) {
  const parsed = appPlanSchema.safeParse({ serial: formData.get("serial"), accounts: formData.getAll("account").map(String), socials: formData.getAll("social").map(String), rounds: formData.get("rounds"), gapHours: formData.get("gapHours"),
    dailyCap: formData.get("dailyCap") ?? 10, socialGapHours: formData.get("socialGapHours") ?? 3, first: formData.get("first") ?? "", makes: formData.get("makes") ?? "phone" });
  if (!parsed.success) done("ติ๊กบัญชี TikTok อย่างน้อย 1 บัญชี และเช็กจำนวนรอบกับชั่วโมงอีกครั้ง");
  const owner = await ownerFor("affiliate-rotation"), admin = createAdminClient(), input = parsed.data;
  const { appPhones, startAppPlan } = await import("@/features/phone-usb/app-plan"), { handle } = await import("@/features/affiliate/rotation-plan");
  const phone = (await appPhones(admin, owner)).find(p => p.serial === input.serial);
  if (!phone) done("ไม่พบมือถือเครื่องนี้");
  const rows = ((await admin.from("tiktok_accounts").select("id,username,display_name").eq("owner_id", owner).is("hidden_at", null).in("id", input.accounts)).data ?? []) as { id: string; username: string | null; display_name: string | null }[];
  // The name as the phone itself knows it.
  const accounts = input.accounts.flatMap(id => { const row = rows.find(r => r.id === id), name = row && (phone.accounts.tiktok ?? []).find(n => [row.username, row.display_name].some(x => x && handle(x) === handle(n))); return name ? [{ id, name }] : []; });
  if (!accounts.length) done("มือถือเครื่องนี้ไม่มีบัญชี TikTok ที่เลือก");
  const socials = input.socials.filter(s => { const [platform, ...rest] = s.split(":"); return (phone.accounts as Record<string, string[] | undefined>)[platform]?.includes(rest.join(":")); });
  let plan;
  try { plan = await startAppPlan(admin, owner, { serial: input.serial, accounts, socials, rounds: input.rounds, gapHours: input.gapHours, dailyCap: input.dailyCap, socialGapHours: input.socialGapHours, ...(input.first ? { first: [input.first] } : {}), ...(input.makes === "computer" ? { makes: "computer" as const } : {}) }); }
  catch (error) { done(error instanceof Error && error.message === "PLAN_RUNNING" ? "มือถือนี้มีแผนทำงานอยู่แล้ว หยุดแผนเดิมก่อน" : "เริ่มแผนไม่สำเร็จ ลองใหม่อีกครั้ง"); }
  done(`${plan.live ? "เริ่มแผนโพสต์จริงในมือถือแล้ว" : "เริ่มแผนซ้อมในมือถือแล้ว (ไม่โพสต์จริง)"} ${accounts.length} บัญชี × ${input.rounds} รอบ · ${input.makes === "computer" ? "เปิดคอมที่ทำคลิปและ Chrome ค้างไว้" : "มือถือจะเริ่มทำคลิปแรกภายในประมาณ 5 นาที"}`);
}
export async function stopAppPlanAction(formData: FormData) {
  const serial = String(formData.get("serial") ?? ""), owner = await ownerFor("affiliate-rotation");
  try { await (await import("@/features/phone-usb/app-plan")).stopAppPlan(createAdminClient(), owner, serial); }
  catch { done("หยุดแผนไม่สำเร็จ กดอีกครั้ง"); }
  done("หยุดแผนในมือถือแล้ว งานที่ยังไม่เริ่มถูกยกเลิก และจะไม่มีโพสต์ใหม่");
}

export async function stopRotationAction() {
  const owner = await ownerFor("affiliate-rotation");
  await stopRotation(createAdminClient(), owner);
  done("หยุดโพสต์ออโต้แล้ว คลิปที่ทำค้างอยู่จะไปรอตรวจในขั้นที่ 4 ตามปกติ");
}

/** 20 Dec: one account's presenter, saved straight away from the auto-post card (no clip is made). */
export async function savePresenterAction(accountId: string, value: string): Promise<{ ok: boolean }> {
  const parsed = z.object({ accountId: z.uuid(), value: presenterValue }).safeParse({ accountId, value });
  if (!parsed.success) return { ok: false };
  const client = await createClient(), { data } = await client.auth.getUser();
  if (!data.user) return { ok: false };
  await enforceOwnerMutationRateLimit("affiliate-presenter", data.user.id);
  const admin = createAdminClient();
  const mine = (await admin.from("tiktok_accounts").select("id").eq("owner_id", data.user.id).eq("id", parsed.data.accountId).maybeSingle()).data;
  if (!mine) return { ok: false };
  // 23 Dec (Lucky): clips of this account not started yet switch to the new person too.
  try { await applyPresenter(admin, data.user.id, parsed.data.accountId, parsed.data.value); }
  catch { return { ok: false }; }
  return { ok: true };
}
