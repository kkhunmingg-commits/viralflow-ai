export interface NavigationItem { href: string; label: string; short: string }
/** A sidebar entry. `also` lists other pages that keep this entry highlighted (its in-page tabs). */
export interface NavigationEntry extends NavigationItem { also?: readonly string[] }

/** Clip studios: one sidebar entry, switched with tabs inside the page. */
/** 16 Nov owner: the AI girl replaces the old warm-up clips on the clip page; product-link clips and drama keep their own pages. */
/** 9 Dec (Lucky): the one-button affiliate flow (find commission products → clips → library → post) comes first. */
export const AFFILIATE_HREF = "/product-clips/affiliate";
/** 9 Dec (Lucky: merge pages that overlap): the TikTok best-seller tab lives inside Affiliate ออโต้ now. */
export const clipStudioTabs: ReadonlyArray<NavigationItem & { note: string }> = [
  { href: AFFILIATE_HREF, label: "Affiliate ออโต้", short: "★", note: "คลิปสินค้าทั้งหมด · ปุ่มเดียว" },
  { href: "/post", label: "คลิปสาว AI", short: "💃", note: "ปั้นช่อง · น้องคนเดิม" },
  { href: "/drama", label: "หนัง/ละครซีรีส์", short: "🎬", note: "ซีรีส์ตอนต่อตอน" },
];
/** Everyday destinations, in the order an owner works through a day. Other feature routes remain reachable. */
export const navigationGroups: ReadonlyArray<{ label: string; items: readonly NavigationEntry[] }> = [
  {
    label: "งานประจำวัน",
    items: [
      { href: AFFILIATE_HREF, label: "Affiliate ออโต้", short: "★" },
      { href: "/auto", label: "หน้าหลัก", short: "⌂" },
      { href: "/post", label: "สร้างคลิป", short: "▶", also: [...clipStudioTabs.filter(tab => tab.href !== AFFILIATE_HREF).map(tab => tab.href), "/girl"] },
      { href: "/ai-live", label: "AI LIVE", short: "●" },
    ],
  },
  {
    label: "บัญชีและรายได้",
    items: [
      { href: "/accounts", label: "บัญชี TikTok", short: "♪" },
      // 14 Dec (Lucky): Android phones on USB post the library's clips from their own apps. Sidebar only, not the phone tab bar.
      { href: "/phones", label: "มือถือ (USB)", short: "📱" },
      { href: "/analytics/finance", label: "รายได้", short: "฿" },
      { href: "/profile", label: "โปรไฟล์", short: "☺" },
    ],
  },
];

export const navigation: readonly NavigationEntry[] = navigationGroups.flatMap(group => group.items);

export const primaryNavigation = navigation;

const onPage = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/");

/** Whether a sidebar/tab-bar entry is the current page (its in-page tabs included). */
export function isNavActive(pathname: string, item: NavigationEntry) {
  const matched = [item.href, ...(item.also ?? [])].filter(href => onPage(pathname, href));
  if (!matched.length) return false;
  // A more specific entry owns its own pages (AI LIVE Lite under AI LIVE, Affiliate ออโต้ under the clip pages).
  const best = Math.max(...matched.map(href => href.length));
  return !navigation.some(other => other !== item && onPage(pathname, other.href) && other.href.length > best);
}
