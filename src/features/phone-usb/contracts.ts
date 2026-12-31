import { z } from "zod";

/** Phone mode: Android phones on USB, driven by the owner's PC worker (workers/phone-usb). */
export const PHONE_PLATFORMS = ["tiktok", "facebook", "instagram", "shopee", "youtube"] as const;
export type PhonePlatform = (typeof PHONE_PLATFORMS)[number];
export const phonePlatformLabels: Record<PhonePlatform, string> = { tiktok: "TikTok", facebook: "Facebook", instagram: "Instagram", shopee: "Shopee Video", youtube: "YouTube Shorts" };

export type PhoneJobStatus = "QUEUED" | "RUNNING" | "DRY_RUN_OK" | "POSTED" | "FAILED" | "CANCELLED";
export const phoneJobStatusLabels: Record<PhoneJobStatus, string> = {
  QUEUED: "รอคอม/มือถือ", RUNNING: "มือถือกำลังทำ", DRY_RUN_OK: "ซ้อมผ่าน (ยังไม่โพสต์จริง)", POSTED: "โพสต์แล้ว",
  FAILED: "ไม่สำเร็จ", CANCELLED: "ยกเลิกแล้ว",
};
/** Jobs a single owner may have waiting at once; the phones post slowly on purpose. */
export const MAX_QUEUED_PHONE_JOBS = 20;

const account = z.string().trim().min(1).max(80).transform(value => value.replace(/^@/, ""));
const accountList = z.array(account).max(10);
export const phoneAccountsSchema = z.object({ tiktok: accountList.optional(), facebook: accountList.optional(), instagram: accountList.optional(), shopee: accountList.optional(), youtube: accountList.optional() });
export type PhoneAccounts = z.infer<typeof phoneAccountsSchema>;

/** What the worker reports about the phones it can see (sent only when something changed, or every 30 minutes). */
/** 15 Dec: what the computer's phone mode is doing (sent by the worker only when it changes). */
/** 26 Dec (Lucky): every Shopee post carries the AI label. A computer whose phone program cannot turn it on yet (before
 * rev 109, and the strict product check of rev 112) is not given Shopee posts; they wait in the queue until it has updated itself. */
export const SHOPEE_AI_LABEL_REV = 123;
/** 27 Dec (18:00: the Shopee search text went into a private Instagram chat Lucky had open): no phone job at all goes to a
 * computer before rev 137, which stops when another app is in front. Posting resumes by itself once it has updated. */
export const PHONE_FRONT_REV = 137;
/** 27 Dec: TikTok posts wait for the agent that refuses a look-alike basket and a product TikTok will not sell (rev 144). */
export const TIKTOK_PIN_REV = 144;
/** 28 Dec 13:42 (TIME PHORIA c3eaae39: the phone refused the right item, its sales text after "|" spoiled the
 * comparison): Shopee posts the phone stopped as "can't confirm" (saved as CANCELLED "ข้าม Shopee") that are posted once more on rev 168, in their own place,
 * with no new clip and no used try. */
export const POST_AGAIN = ["c3eaae39"];
/** 28 Dec 16:05: the agent that takes TikTok's name box, cut at 30 letters, as the clip's own title (raw_cut). */
export const RAW_CUT_REV = 173;
/** 28 Dec: from this rev the PC asks again 20 s after a phone run that took a job, so the web hands out one post at a time. */
export const ONE_AT_A_TIME_REV = 174;
/** 30 Dec: a live TikTok post goes only to an agent with the refusal and basket guards (rev 189: no tap on an unreadable
 * box, a shop page is a refusal, the basket chip read on both layouts, no red-button press off the post screen; rev 201: the showcase add only for a search result that is the clip's
 * product, never a wrong product added or its tick trusted; rev 202: no tap on a button under the keyboard; rev 203: an unreadable screen is never another product; rev 205: the gallery pick is not lost under a floating banner; rev 206: never the top bar's เลือก switch, and the post page is reached either way). */
// 30 Dec 20:20: every live post needs 204 too, so no computer posts with a program whose looks can report its post missing.
export const TIKTOK_SAFE_REV = 206;
/** 30 Dec: TikTok looks, profile checks and deletions go only to an agent whose grid walk never opens Lucky's scheduled
 * clips (they fill the first tiles of lunarissie and rosierachel._ and shifted the count of places), and Shopee looks to
 * one that goes on down until the videos are older than the post (clips not in our records sit on top); rev 208: TikTok
 * walks by the age each post shows too. */
export const LOOK_WALK_REV = 208;
/** 30 Dec: a live Instagram, Facebook, YouTube or Shopee post goes only to an agent that reads the signed-in account on the
 * app's profile screen first, switches to the job's account or stops, and checks it again on the post screen (rev 192:
 * Instagram on the OPPO was on another account than the job's; rev 193: an Instagram Reel whose link Story fails still
 * counts as posted, so it is never posted twice; rev 198: all of 30 Dec's fixes, Facebook's Home tab, Shopee's account id,
 * YouTube's discard, visibility, audience, AI use and daily-limit check; rev 199: an error before the final button backs
 * out like a normal stop, on every app, TikTok included; rev 200: YouTube reads its choices back where the label is now,
 * and a refused tap while leaving falls back to Back; rev 202: no tap on a final button under the keyboard). */
export const ACCOUNT_SAFE_REV = 204;
/** 31 Dec (a practice at 01:30: the add-to-showcase step aimed at "ซื้อเลย ฿1,770" on a page without the affiliate panel): a
 * computer gets no TikTok or Shopee post, real or practice, before its phone program has the guard against buy buttons.
 * They wait in line. The phone's own app has its own guard. */
export const COMPUTER_POST_REV = 214;
export const WAITS_FOR_AGENT_NOTE = `ยังไม่ส่งให้คอมโพสต์: รอโปรแกรมมือถือในคอมอัปเดตเป็นรุ่น ${COMPUTER_POST_REV} ก่อน (อัปเดตเองเมื่อเปิดคอม)`;
/** 30 Dec: YouTube's own words on a clip it refused for the account's daily upload limit (the phone's note carries them). */
export const YT_DAILY_LIMIT = "อัปโหลดวิดีโอครบจำนวนที่จำกัดต่อวันแล้ว";
/** 28 Dec 17:40: the phone tells a shop's other listing of the same name apart (product.twins). */
export const TWIN_LISTING_REV = 178;
export const PIN_NAME_REV = 168;
/** 29 Dec (coordinator: nine of 28 Dec's Shopee posts stayed on the caption page after Post and never showed on the
 * profile): Post was tapped but the caption page did not go. Such a job is never posted again or replaced by itself and
 * does not count as posted (phone_agent.py SHOPEE_UNCONFIRMED_NOTE says the same words). */
export const UNCONFIRMED_POST_NOTE = "กดโพสต์แล้วแต่ยังค้างหน้าแคปชัน";
export const unconfirmedPost = (note: string | null | undefined) => !!note?.includes(UNCONFIRMED_POST_NOTE);
/** 29 Dec 22:15 (PUMA 62321dcf): the caption page had no add-product row, even after waiting and opening it again.
 * Two of these (or not-confirmed posts) in a row pause Shopee until midnight, like shopeeWallToday says. */
export const NO_ADD_ROW_NOTE = "หน้าแคปชัน Shopee ไม่มีแถวเพิ่มสินค้า";
export const noAddRow = (note: string | null | undefined) => !!note?.includes(NO_ADD_ROW_NOTE);
/** 29 Dec 18:35 (coordinator): two not-confirmed Shopee posts in a row today (a confirmed one in between resets it)
 * pause Shopee posts until midnight Thai time. `results` are today's Shopee post results, newest first. */
export function shopeeWallToday(results: { status: string; note: string | null }[]) {
  const counted = results.filter(r => r.status === "POSTED" || (r.status === "FAILED" && (unconfirmedPost(r.note) || noAddRow(r.note)))).slice(0, 2);
  return counted.length === 2 && counted.every(r => r.status === "FAILED");
}
/** Midnight Thai time (UTC+7, no daylight saving) before `now`. */
export const thaiMidnight = (now: Date) => new Date(Math.floor((now.getTime() + 7 * 3_600_000) / 86_400_000) * 86_400_000 - 7 * 3_600_000);
/** The look-only runs that go out only when nothing else waits or runs: the list survey and the best-seller read. */
export const quietLook = (p: PhoneJobProduct | null | undefined) => !!(p?.surveyVideos || p?.shopeeOffers);
export const UNSURE_PIN_NOTE = "ยืนยันไม่ได้ว่าสินค้าที่เพิ่มเป็นรุ่นเดียวกับคลิป";
export const phoneAgentCan = (platform: string, agentRev: number) => agentRev >= PHONE_FRONT_REV && (platform !== "shopee" || agentRev >= SHOPEE_AI_LABEL_REV)
  && (platform !== "tiktok" || agentRev >= TIKTOK_PIN_REV);

export const phoneStatusSchema = z.object({
  setup: z.enum(["none", "installing", "ready", "failed"]),
  note: z.string().max(200).default(""),
  phones: z.array(z.object({ serial: z.string().max(64), state: z.string().max(20) })).max(10).default([]),
});
/** The phones on a computer's cables, by serial and the model name ADB already has: nothing was sent to them for this (phone-use.ts). */
export const phoneUseSchema = z.object({ phones: z.array(z.object({ serial: z.string().regex(/^[A-Za-z0-9._:-]{3,64}$/), model: z.string().max(60).nullish(), used: z.boolean().optional(), alone: z.boolean().optional() })).min(1).max(10) });
export type PhoneStatus = z.infer<typeof phoneStatusSchema> & { at: string };

export const phoneDevicesSchema = z.object({
  devices: z.array(z.object({
    serial: z.string().regex(/^[A-Za-z0-9._:-]{3,64}$/),
    brand: z.string().max(40).nullish(), model: z.string().max(60).nullish(),
    apps: z.record(z.string().max(20), z.boolean()).optional(),
    accounts: phoneAccountsSchema.optional(),
    /** Accounts just seen on the phone itself: added to its saved list, never replacing it. */
    foundAccounts: phoneAccountsSchema.optional(),
    connected: z.boolean(),
  })).max(50),
});

export const phoneJobUpdateSchema = z.object({
  jobId: z.uuid(),
  status: z.enum(["RUNNING", "QUEUED", "DRY_RUN_OK", "POSTED", "FAILED"]), // QUEUED: the phone dropped off USB before the post began
  note: z.string().max(300).optional(),
});
export const phoneJobRefSchema = z.object({ jobId: z.uuid() });
/** 16 Dec: what the phone's screen showed at a step, so the web side can see the phone (kept: the newest 60). */
export const phoneDumpSchema = z.object({ name: z.string().max(80), words: z.string().max(4000).default(""), xml: z.string().max(120000).default("") });
/** The product a phone post carries: TikTok basket, Shopee Video product tag, link in Facebook / Instagram / YouTube. */
export interface PhoneJobProduct { /** 31 Dec: a post of a plan the phone does by itself (app-plan.ts), the plan's id. */ appPlan?: string; /** The library clip the phone's file is a copy of, when a computer made it. */ fromClip?: string; /** 30 Dec: only in the answer to an app phone, never saved: this clip has a product check that counts (phone-live.ts). */ checkPassed?: boolean; checkBy?: "pc" | "phone" | "owner"; /** 30 Dec: the clip is the one the phone made itself (its clip job) and still has. */ phoneClip?: { jobId: string; sha256: string; bytes: number }; minRev?: number; /** 28 Dec 19:50: the saved Shopee item's commission (%), to know it in the phone's list. */ shopeeRate?: number; /** 28 Dec 17:40: other showcase listings whose names begin alike once slogan words are left out (first 100 letters each), and when they were read. */ twins?: string[]; twinsAt?: string; /** 28 Dec 18:00: 3 = twins read the wider way (same 20 letters, all the brand's names, full names). */ twinsV?: number; againOf?: string; /** 28 Dec 15:17: a TikTok post stopped by the typing guard, queued once more (guardAgain on the stopped one). */ guardAgainOf?: string; guardAgain?: string; /** 28 Dec 16:05: other showcase names that start like this one (sharedStart: not known). */ sharedStart?: boolean; otherStarts?: string[]; postedAgain?: string; tiktokId?: string; tiktokUrl?: string; title?: string; query?: string; shopeeItemId?: string; shopeeTitle?: string; shopeeLink?: string; /** 27 Dec: the confirmed Shopee item's price, so the phone picks that listing among look-alikes. */ shopeePrice?: number; price?: number; image?: string;
  /** 26 Dec: the name the phone read on its screen (never the web's match), and whether it is the clip's product. */
  pinnedTitle?: string; pinCheck?: "right" | "wrong" | "unknown" | "deleted"; pinCheckedAt?: string; basketMisses?: number; inUse?: number;
  /** A look-only check or a deletion of the post made by job checkOf. */
  /** 29 Dec 18:25 (coordinator): look-only pass over the own Shopee list, videos `from` to `to` (0 = newest): number, caption and age of each, nothing tapped but the video and "ดูเพิ่มเติม". */
  surveyVideos?: { from: number; to: number };
  /** 29 Dec 19:45 (Lucky: Shopee clips from Shopee's own best sellers): look-only read of the add-product page's "สินค้าขายดี" list (shopee_offers.py). */
  shopeeOffers?: { screens: number };
  checkOf?: string; checkVideo?: { has: string[]; hasNot: string[]; basket: string; reach?: number; at?: number; /** 30 Dec: the post's time, so the look goes on until older videos. */ postedAt?: string }; deleteVideo?: { has: string[]; hasNot: string[]; onVideo: string[]; postedAt?: string; allowDays?: boolean; noBasket?: boolean; at?: number; reach?: number };
  /** 27 Dec: delete one wrong TikTok post (phone agent rev 146): its caption phrases and basket words; look = only find it. */
  deleteTikTok?: { has: string[]; basket: string[]; newer?: number; near?: string[]; look?: boolean; menuOnly?: boolean; menuRun?: number; rowTap?: boolean; checkFirst?: boolean; /** 30 Dec: the post's time, to walk by age. */ postedAt?: string }; deleted?: boolean;
  /** 26 Dec: a TikTok post seen on its profile ("up"), not yet ("pending") or still missing after two looks; checkPost is the look-only job. */
  postCheck?: "up" | "pending" | "missing" | "unknown"; postLooks?: number; postFar?: number; postCheckedAt?: string; checkPost?: { of: string; has: string[]; newer?: number; near?: string[]; postedAt?: string } }

export const queuePhoneJobSchema = z.object({
  clipId: z.uuid(),
  target: z.string().regex(/^(tiktok|facebook|instagram|shopee|youtube):.{1,80}$/),
  caption: z.string().max(2200).default(""),
});

/** "tiktok, @a, b" → ["a","b"] for the phone page's account fields. */
export function parseAccountField(value: FormDataEntryValue | null): string[] {
  return String(value ?? "").split(/[,\n]/).map(part => part.trim().replace(/^@/, "")).filter(Boolean).slice(0, 10);
}

/** The name used when an app is logged in but its account name cannot be read. */
export const UNREAD_ACCOUNT = "บัญชีในมือถือ";
/** 25 Dec: adds the accounts a phone found by itself to its saved list; a real name replaces the "cannot read" one. */
export function addFoundAccounts(saved: PhoneAccounts, found: PhoneAccounts): PhoneAccounts {
  const next: PhoneAccounts = { ...saved };
  for (const platform of PHONE_PLATFORMS) {
    if (!found[platform]?.length) continue;
    const all = [...new Set([...(saved[platform] ?? []), ...found[platform]])];
    const named = all.filter(name => name !== UNREAD_ACCOUNT);
    next[platform] = (named.length ? named : all).slice(0, 10);
  }
  return next;
}

/** Posts whose account is only on phones that are not plugged in, while another phone is: they wait without holding the rest. */
export function onUnpluggedPhone(job: { platform: string; account: string }, devices: { accounts: PhoneAccounts; connected: boolean }[]) {
  // 30 Dec: a phone app that is practice only has no account here, so it is no "other phone" that could post.
  if (!devices.some(device => device.connected && Object.values(device.accounts ?? {}).some(list => list?.length))) return false;
  const holders = devices.filter(device => device.accounts?.[job.platform as PhonePlatform]?.includes(job.account));
  return holders.length > 0 && holders.every(device => !device.connected);
}

/** 25 Dec (Lucky: "งานเก่าเคลียร์ทิ้งเลยวันต่อวัน"): a post still waiting from an earlier Bangkok day is dropped, never posted
 * late. One queued just before midnight still gets two hours. */
export function leftFromEarlierDay(createdAt: string, now: Date) {
  const day = (at: Date) => at.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
  const created = new Date(createdAt);
  return day(created) < day(now) && now.getTime() - created.getTime() > 2 * 3600_000;
}
