import { describe, expect, it } from "vitest";
import { daySeed, kindOf, MAX_PER_KIND, riskyKind, spreadKinds } from "./variety";
import type { BestPick } from "@/features/tiktok-shop/best-picks";

describe("Affiliate ranking variety", () => {
  it("leaves out supplements and skincare / cosmetics", () => {
    expect(riskyKind("เซ็ตโปรตีนพืชเวลา แม่2กระปุก+เวลาแม่1ซอง")).toBe("SUPPLEMENT");
    expect(riskyKind("Gino Vita Plant จีโน โปรตีนจากพืช ผสมแคลเซียม")).toBe("SUPPLEMENT");
    expect(riskyKind("DR.NAME X Perfect Plant เซตดูแลสิวออร์แกนิค")).toBe("SKINCARE");
    expect(riskyKind("เซ็ตคู่ RAD True Radiance Angelic Skin + RAD 4D Air Cushion")).toBe("SKINCARE");
    expect(riskyKind("PURI AURA PRO 4D เครื่องนวดดูแลผิวหน้า")).toBe("SKINCARE");
    expect(riskyKind("Parin Skin Glow อุปกรณ์ดูแลความงามบนใบหน้า")).toBe("SKINCARE");
    expect(riskyKind("คุชชั่นเสกผิว KAGE VELVET CLOUD CUSHION SPF50")).toBe("SKINCARE");
  });
  it("keeps everyday products, also a cream-coloured bag", () => {
    expect(riskyKind("YOOLE 5 in 1 High-Speed Air Styler ไดร์เป่าผม")).toBeNull();
    expect(riskyKind("MAPLE'S ผ้าปู รุ่นCooling Satin-Silk 990เส้น")).toBeNull();
    expect(riskyKind("กระเป๋าสะพาย สีครีม หนังนิ่ม")).toBeNull();
    expect(riskyKind("ผ้าปูที่นอน ผิวสัมผัสนุ่มเย็น")).toBeNull();
    expect(riskyKind("AUTOBOT Scrubbot หุ่นยนต์ขัดห้องน้ำ")).toBeNull();
  });
  it("lets no kind fill the ranking", () => {
    const pick = (title: string) => ({ product: { title }, score: 1, reason: "" }) as unknown as BestPick;
    const ranked = [...Array.from({ length: 8 }, (_, i) => pick(`คีย์บอร์ด รุ่น ${i}`)), pick("ผ้าปูที่นอน"), pick("รองเท้าผ้าใบ"), pick("ของเล่นเด็ก")];
    const out = spreadKinds(ranked, MAX_PER_KIND + 3);
    expect(out.filter(p => kindOf(p.product.title) === "ไอที/เกม")).toHaveLength(MAX_PER_KIND);
    expect(out.map(p => p.product.title)).toContain("ผ้าปูที่นอน");
    expect(spreadKinds(ranked, 11)).toHaveLength(11);
  });
  it("shifts by Bangkok day", () => {
    expect(daySeed(new Date("2026-12-11T18:00:00Z"))).toBe("2026-12-12");
  });
});
