"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clipStudioTabs } from "@/lib/navigation";

/** In-page switch between the clip studios, the same row on every clip page (icon, name and what it is for). */
export function ClipStudioTabs() {
  const pathname = usePathname();
  // The most specific tab wins (/product-clips/affiliate is not the Shopee tab).
  const current = clipStudioTabs.filter(tab => pathname === tab.href || pathname.startsWith(tab.href + "/")).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return <nav className="studio-tabbar" aria-label="เลือกประเภทคลิป">
    {clipStudioTabs.map(tab => {
      const active = tab.href === current;
      return <Link key={tab.href} href={tab.href} prefetch={false} className={active ? "studio-tab active" : "studio-tab"} aria-current={active ? "page" : undefined}>
        <span className="studio-tab-icon" aria-hidden="true">{tab.short}</span>
        <span className="studio-tab-text"><b>{tab.label}</b><small>{tab.note}</small></span>
      </Link>;
    })}
  </nav>;
}
