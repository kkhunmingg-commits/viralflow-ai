import { describe, expect, it } from "vitest";
import { addFoundAccounts, onUnpluggedPhone, UNREAD_ACCOUNT } from "./contracts";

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
