import { describe, expect, it } from "vitest";
import { clipStudioTabs, isNavActive, navigation, navigationGroups, primaryNavigation } from "./navigation";

describe("application navigation", () => {
  it("shows the everyday owner workflow without exposing internal feature pages", () => {
    const routes = navigation.map((item) => item.href);
    expect(routes).toEqual(["/product-clips/affiliate", "/auto", "/post", "/ai-live", "/accounts", "/analytics/finance", "/profile"]);
    expect(primaryNavigation).toBe(navigation);
  });

  it("groups daily work apart from accounts and income", () => {
    expect(navigationGroups.map((group) => group.items.length)).toEqual([4, 3]);
  });

  it("keeps one clip entry; the AI girl and the clip library are tabs inside the page", () => {
    const clip = navigationGroups[0].items.find((item) => item.label === "สร้างคลิป")!;
    expect(clipStudioTabs.map((tab) => [tab.href, tab.label])).toEqual([["/product-clips/affiliate", "Affiliate ออโต้"], ["/post", "คลิปสาว AI"], ["/product-clips", "คลิปสินค้า Shopee/Lazada"], ["/product-clips/tiktok", "สินค้าขายดี TikTok"], ["/drama", "ละครซีรีส์"]]);
    for (const path of ["/girl", "/post", "/drama", "/drama/abc"]) expect(isNavActive(path, clip)).toBe(true);
    expect(isNavActive("/postx", clip)).toBe(false);
    expect(isNavActive("/drama", navigation[0])).toBe(false);
    // 9 Dec: the affiliate page has its own entry; the clip entry is not lit there.
    const affiliate = navigation[0];
    expect(isNavActive("/product-clips/affiliate", affiliate)).toBe(true);
    expect(isNavActive("/product-clips/affiliate", clip)).toBe(false);
    expect(isNavActive("/product-clips", clip)).toBe(true);
  });

  it("keeps one AI LIVE entry; its Lite presenter page stays under it", () => {
    const live = navigation.find((item) => item.href === "/ai-live")!;
    for (const path of ["/ai-live", "/ai-live/lite"]) expect(isNavActive(path, live)).toBe(true);
  });
});
