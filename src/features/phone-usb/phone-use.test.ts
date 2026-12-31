import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
const files = new Map<string, string>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_: unknown, path: string) => files.has(path) ? JSON.parse(files.get(path)!) : null,
  saveStateFile: async (_: unknown, path: string, value: unknown) => { files.set(path, JSON.stringify(value)); },
}));
import { createHash } from "node:crypto";
import { answers, askPhoneUse, NEVER, readPhoneUses, setPhoneUse } from "./phone-use";
import { phoneUseSchema } from "./contracts";

const owner = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002", tecno = "TECNO2";
NEVER.push(createHash("sha256").update(tecno).digest("hex").slice(0, 24));
let listed: string[] = [], reads = 0;
const query = { select: () => query, eq: () => query, in: async (_: string, serials: string[]) => { reads++; return { data: listed.filter(s => serials.includes(s)).map(serial => ({ serial })), error: null }; } };
const admin = { from: () => query } as unknown as SupabaseClient;
beforeEach(() => { files.clear(); listed = []; reads = 0; });

describe("31 Dec: a new phone waits for the owner's yes", () => {
  it("a new phone is not in the answer, is asked about once, and is allowed or refused by the press", async () => {
    expect(await askPhoneUse(admin, owner, [{ serial: "NEW1", model: "CPH 1" }])).toEqual({});
    expect((await readPhoneUses(admin, owner)).NEW1).toMatchObject({ model: "CPH 1" });
    await askPhoneUse(admin, owner, [{ serial: "NEW1" }]); expect(reads).toBe(1);
    await setPhoneUse(admin, owner, "NEW1", true);
    expect(await askPhoneUse(admin, owner, [{ serial: "NEW1" }])).toMatchObject({ NEW1: { use: true } });
    expect(answers(await readPhoneUses(admin, other))).toEqual({}); // another account asks for itself
    await setPhoneUse(admin, owner, "NEW1", false);
    // A computer that used it before does not overrule a no.
    expect(await askPhoneUse(admin, owner, [{ serial: "NEW1", used: true }])).toMatchObject({ NEW1: { use: false } });
  });
  it("phones in use keep working: on the owner's list, or used by the computer", async () => {
    listed = ["OPPO1"];
    expect(await askPhoneUse(admin, owner, [{ serial: "OPPO1" }, { serial: "OPPO2", used: true }, { serial: "NEW1" }])).toMatchObject({ OPPO1: { use: true }, OPPO2: { use: true } });
    expect(answers(await readPhoneUses(admin, owner))).not.toHaveProperty("NEW1");
  });
  it("the phone Lucky said not to touch stays a no for every account, until pressed", async () => {
    listed = [tecno];
    for (const who of [owner, other]) expect(await askPhoneUse(admin, who, [{ serial: tecno, used: true }])).toMatchObject({ [tecno]: { use: false } });
    expect(await askPhoneUse(admin, owner, [{ serial: "ALONE1", used: true, alone: true }])).toMatchObject({ ALONE1: { use: false } });
    await setPhoneUse(admin, owner, tecno, true);
    expect(await askPhoneUse(admin, owner, [{ serial: tecno }])).toMatchObject({ [tecno]: { use: true } });
  });
  it("refuses odd serials", async () => {
    await expect(setPhoneUse(admin, owner, "a b", true)).rejects.toThrow();
    expect(phoneUseSchema.safeParse({ phones: [{ serial: "<x>" }] }).success).toBe(false);
  });
});
