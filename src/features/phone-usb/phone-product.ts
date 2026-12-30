import type { PhoneJobProduct } from "./contracts";

type MadeClip = { platform: string; external_id: string | null; product_url: string | null; title: string; script: { shopee?: { itemId: string; title: string; link: string; price?: number; rate?: number } } | null };
/** The product a post of this clip carries, real or practice: TikTok's own and the confirmed Shopee item. */
export async function clipJobProduct(made: MadeClip) {
  const { shopeeQuery, matchRefused } = await import("@/features/product-links/shopee-match");
  // 26 Dec: a saved Shopee match of another model is dropped; the phone then searches by the clip's own name.
  const saved = made.script?.shopee, shopee = saved && !matchRefused(made.title, saved) ? saved : undefined;
  const product: PhoneJobProduct = { ...(made.platform === "TIKTOK" && made.external_id ? { tiktokId: made.external_id } : {}),
    ...(made.platform === "TIKTOK" && made.product_url?.startsWith("https://") ? { tiktokUrl: made.product_url.slice(0, 600) } : {}), title: made.title.slice(0, 200), query: shopeeQuery(made.title),
    ...(shopee ? { shopeeItemId: shopee.itemId, shopeeTitle: shopee.title.slice(0, 200), shopeeLink: shopee.link, ...(Number(shopee.price) > 0 ? { shopeePrice: Number(shopee.price) } : {}), ...(Number(shopee.rate) > 0 ? { shopeeRate: Number(shopee.rate) } : {}) } : {}) };
  return { product, shopee };
}
/** 27 Dec: a Shopee post never carries TikTok's own tag. */
export const shopeeCaption = (caption: string) => caption.replace(/[ \t]*#tiktokshop\b/gi, "").replace(/[ \t]+$/gm, "").trim();
/** 16 Dec: Facebook, Instagram and YouTube carry the confirmed Shopee item's link in the text. */
export async function socialCaption(caption: string, link: string) {
  return (await import("@/features/product-links/shopee-match")).shopeeSocialText(caption, { link }).caption.slice(0, 2200);
}
