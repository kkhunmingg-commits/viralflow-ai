import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ROTATION_MAX_GAP_HOURS, ROTATION_MAX_ROUNDS, ROTATION_MIN_GAP_HOURS } from "@/features/affiliate/rotation-plan";
import { appPhones, appPlanRunning, planAccounts, readAppPlans, startChosenPlan, stopAppPlan, type AppPlan } from "./app-plan";

/**
 * 2 Jan 2027: the phone's own plan, seen, started and stopped in the app, so nobody needs the website (it runs on the PC).
 * Only this phone's plan, only its own accounts, and the phone makes the clips. Whether it posts for real is the owner's switch
 * on the website, never this call: a start that would post for real is refused unless the app says it told so (live: true).
 */
type Phone = { owner: string; serial: string; live: boolean };
const DEFAULTS = { rounds: 1, gapHours: 2, socialGapHours: 3, dailyCap: 10 };
export const ownPlanSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("stop"), id: z.uuid() }),
  z.object({ do: z.literal("start"), live: z.boolean().default(false), accounts: z.array(z.uuid()).min(1).max(10), socials: z.array(z.string().regex(/^(shopee|facebook|instagram|youtube):.{1,80}$/)).max(12).default([]),
    rounds: z.number().int().min(1).max(ROTATION_MAX_ROUNDS).default(DEFAULTS.rounds), gapHours: z.number().min(ROTATION_MIN_GAP_HOURS).max(ROTATION_MAX_GAP_HOURS).default(DEFAULTS.gapHours),
    socialGapHours: z.number().min(1).max(24).default(DEFAULTS.socialGapHours), dailyCap: z.number().int().min(1).max(20).default(DEFAULTS.dailyCap) }),
]);
const STATES = ["MAKE", "MAKING", "READY", "POSTING", "DONE", "STOPPED"] as const;

const planOf = async (admin: SupabaseClient, phone: Phone) => (await readAppPlans(admin, phone.owner)).plans[phone.serial];
function shown(plan: AppPlan | undefined) {
  if (!plan) return null;
  const last = Math.max(0, ...plan.items.map(i => i.round));
  return { id: plan.id, running: appPlanRunning(plan), live: plan.live, rounds: plan.rounds, roundsStarted: plan.roundsStarted, nextRoundAt: plan.nextRoundAt, startedAt: plan.startedAt, stoppedAt: plan.stoppedAt ?? null, finishedAt: plan.finishedAt ?? null,
    note: plan.note ?? null, quotaUntil: plan.quota?.until ?? null, counts: Object.fromEntries(STATES.map(state => [state, plan.items.filter(i => i.state === state).length])),
    // Places without a post yet say why (note), so a plan that stands still can be understood.
    places: plan.items.filter(i => i.round === last).map(i => ({ account: i.account, product: i.product?.title.slice(0, 80) ?? null, state: i.state, note: i.note?.slice(0, 200) ?? null })),
    posts: plan.items.filter(i => i.round === last).flatMap(i => i.posts.map(p => ({ platform: p.platform, account: p.account, status: p.status, note: p.note?.slice(0, 120) ?? null }))) };
}
export async function ownPlan(admin: SupabaseClient, phone: Phone) {
  const { handle } = await import("@/features/affiliate/rotation-plan"), own = (await appPhones(admin, phone.owner)).find(p => p.serial === phone.serial);
  if (!own) throw new Error("PHONE_NOT_PAIRED");
  return { plan: shown(await planOf(admin, phone)), choices: { accounts: await planAccounts(admin, phone.owner, own, handle), live: own.live, defaults: DEFAULTS,
    socials: Object.entries(own.accounts).filter(([platform]) => platform !== "tiktok").flatMap(([platform, names]) => (names ?? []).map(name => `${platform}:${name}`)) } };
}
export async function changeOwnPlan(admin: SupabaseClient, phone: Phone, input: z.infer<typeof ownPlanSchema>) {
  if (input.do === "stop") { if ((await planOf(admin, phone))?.id === input.id) await stopAppPlan(admin, phone.owner, phone.serial); }
  else {
    const { do: _do, live, ...choices } = input; void _do;
    // The switch itself, not a remembered one: only the kind of plan the app showed is started.
    if (((await (await import("./phone-auth")).pairedPhones(admin, phone.owner))[phone.serial]?.live === true) !== live) throw new Error("PLAN_LIVE_CHANGED");
    await startChosenPlan(admin, phone.owner, { serial: phone.serial, ...choices });
  }
  return { plan: shown(await planOf(admin, phone)) };
}
