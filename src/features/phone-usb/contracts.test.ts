import { describe, expect, it } from "vitest";
import { addFoundAccounts, leftFromEarlierDay, onUnpluggedPhone, phoneAgentCan, UNREAD_ACCOUNT } from "./contracts";

describe("addFoundAccounts", () => {
  it("adds new accounts and keeps the saved ones", () => {
    expect(addFoundAccounts({ tiktok: ["a"], facebook: ["Page"] }, { tiktok: ["a", "b"] })).toEqual({ tiktok: ["a", "b"], facebook: ["Page"] });
  });
  it("replaces the unread name once a real one is known, and never the other way round", () => {
    expect(addFoundAccounts({ tiktok: [UNREAD_ACCOUNT] }, { tiktok: ["a"] }).tiktok).toEqual(["a"]);
    expect(addFoundAccounts({ youtube: ["Real"] }, { youtube: [UNREAD_ACCOUNT] }).youtube).toEqual(["Real"]);
    expect(addFoundAccounts({}, { instagram: [UNREAD_ACCOUNT] }).instagram).toEqual([UNREAD_ACCOUNT]);
  });
});

describe("onUnpluggedPhone", () => {
  const old = { accounts: { tiktok: ["a"], facebook: ["Page"] }, connected: false }, fresh = { accounts: { tiktok: ["a"] }, connected: true };
  it("sets aside only posts no plugged-in phone can make", () => {
    expect(onUnpluggedPhone({ platform: "facebook", account: "Page" }, [old, fresh])).toBe(true);
    expect(onUnpluggedPhone({ platform: "tiktok", account: "a" }, [old, fresh])).toBe(false);
    expect(onUnpluggedPhone({ platform: "tiktok", account: "unknown" }, [old, fresh])).toBe(false);
  });
  it("keeps everything waiting when no phone is plugged in", () => {
    expect(onUnpluggedPhone({ platform: "facebook", account: "Page" }, [old])).toBe(false);
  });
});

describe("leftFromEarlierDay", () => {
  it("drops yesterday's posts, by Bangkok days", () => {
    expect(leftFromEarlierDay("2026-12-24T09:46:00Z", new Date("2026-12-25T01:00:00Z"))).toBe(true);
    expect(leftFromEarlierDay("2026-12-24T17:30:00Z", new Date("2026-12-25T08:00:00Z"))).toBe(false); // 00:30 on the 25th
  });
  it("gives a post queued just before midnight two hours", () => {
    expect(leftFromEarlierDay("2026-12-24T16:50:00Z", new Date("2026-12-24T17:10:00Z"))).toBe(false);
    expect(leftFromEarlierDay("2026-12-24T16:50:00Z", new Date("2026-12-24T19:00:00Z"))).toBe(true);
  });
});

describe("phoneAgentCan", () => {
  it("holds Shopee posts for a computer that cannot turn the AI label on yet", () => {
    expect(phoneAgentCan("shopee", 0)).toBe(false);
    expect(phoneAgentCan("shopee", 122)).toBe(false);
    expect(phoneAgentCan("shopee", 137)).toBe(true);
    expect(phoneAgentCan("tiktok", 137)).toBe(false); // 27 Dec: TikTok waits for rev 144 (look-alike basket refused)
    expect(phoneAgentCan("tiktok", 144)).toBe(true);
    // 27 Dec: nothing at all before rev 137 (stops when another app is in front)
    expect(phoneAgentCan("tiktok", 136)).toBe(false);
  });
});
