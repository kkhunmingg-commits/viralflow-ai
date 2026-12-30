"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isNavActive, navigation } from "@/lib/navigation";

/**
 * Phone navigation: a thumb-reach tab bar at the bottom instead of the sidebar.
 * 30 Dec (Lucky: make the phone layout easy to use): every sidebar entry has a tab, profile (with sign-out) included,
 * and the columns follow the number of tabs so none is left as an empty slot.
 */
const tabs = navigation.filter(item => item.href !== "/phones");
const shortLabels: Record<string, string> = { "/auto": "หน้าหลัก", "/post": "สร้างคลิป", "/ai-live": "LIVE", "/accounts": "บัญชี", "/analytics/finance": "รายได้", "/profile": "โปรไฟล์" };

export function MobileNav() {
  const pathname = usePathname();
  return <nav className="mobile-tabbar" aria-label="เมนูหลัก" style={{ ["--tabs" as string]: tabs.length }}>
    {tabs.map(item => {
      const active = isNavActive(pathname, item);
      return <Link key={item.href} href={item.href} prefetch={false} className={active ? "mobile-tab active" : "mobile-tab"} aria-current={active ? "page" : undefined}>
        <span aria-hidden="true">{item.short}</span>{shortLabels[item.href] ?? item.label}
      </Link>;
    })}
  </nav>;
}
