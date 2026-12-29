import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb } from "@/test/fake-db";

describe("30 Dec: only a plugged-in phone with an account to post with counts for top-ups and replacements", async () => {
  const { postingPhoneConnected } = await import("./rotation");
  const owner = "00000000-0000-4000-8000-000000000009";
  it("the phone app with no accounts does not count; a phone with a TikTok account does", async () => {
    const app = { owner_id: owner, serial: "app-d35fd241bea24bd8", connected: true, accounts: {} };
    expect(await postingPhoneConnected(fakeDb({ phone_devices: [app] }), owner)).toBe(false);
    expect(await postingPhoneConnected(fakeDb({ phone_devices: [{ ...app, accounts: { tiktok: [] , shopee: [" "] } }] }), owner)).toBe(false);
    expect(await postingPhoneConnected(fakeDb({ phone_devices: [app, { owner_id: owner, serial: "R5C", connected: false, accounts: { tiktok: ["rosie"] } }] }), owner)).toBe(false);
    expect(await postingPhoneConnected(fakeDb({ phone_devices: [app, { owner_id: owner, serial: "R5C", connected: true, accounts: { tiktok: ["rosie"] } }] }), owner)).toBe(true);
  });
});
