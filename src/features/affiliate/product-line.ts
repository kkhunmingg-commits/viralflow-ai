import { brandOfTitle, nameLikeness } from "@/features/product-links/shopee-match";

/** 28 Dec 11:14 (coordinator: a second Withat Parfum listing came up after Withat was posted): two names of one product
 * line, another scent, colour or flavour aside: the same brand, and names alike (0.7; tried: VILILY White / Pink Bloom
 * 0.88, two Withat scents 0.77, Llamito cacao / chia seed 0.58, Q RUSS coffee / matcha 0.38). */
export const LINE_LIKENESS = 0.7;
export function sameLine(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  const x = brandOfTitle(a)?.toLowerCase();
  return !!x && x === brandOfTitle(b)?.toLowerCase() && nameLikeness(a, b) >= LINE_LIKENESS;
}
/** The titles grouped by brand, so a name is compared only with names of its own brand. */
export function lineIndex<T>(rows: { title: string | null | undefined; value: T }[]) {
  const by = new Map<string, { title: string; value: T }[]>();
  for (const r of rows) { const b = r.title && brandOfTitle(r.title)?.toLowerCase(); if (b) by.set(b, [...(by.get(b) ?? []), { title: r.title!, value: r.value }]); }
  return (title: string | null | undefined) => { const b = title && brandOfTitle(title)?.toLowerCase(); return b ? (by.get(b) ?? []).filter(r => sameLine(title, r.title)).map(r => r.value) : []; };
}
