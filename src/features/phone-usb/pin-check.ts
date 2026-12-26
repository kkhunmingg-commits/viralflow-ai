import { modelNameClash } from "@/features/product-links/shopee-match";

/**
 * 26 Dec (Lucky: "ต้องทำระบบตรวจสอบใหม่ให้ดีกว่านี้ไม่ใช่มานั่งตรวจเองทุกวัน"): what the phone really tagged on a Shopee
 * post, read from its screen, decides whether the post is right; the web's own match never counts as proof.
 */

/** The product name the phone read on the screen after adding it ("ปักจริง: …" in a POSTED note), or "". */
export function pinnedFrom(note: string | null | undefined) {
  return /ปักจริง:\s*([^·]+)/.exec(note ?? "")?.[1]?.trim() ?? "";
}

/** The names a look-only check read on the posted video: its basket strip and the product page it opens. */
export function basketFrom(note: string | null | undefined) {
  const read = (key: string) => new RegExp(`${key}:\\s*([^·]+)`).exec(note ?? "")?.[1]?.trim() ?? "";
  return { basket: read("ตะกร้า"), item: read("สินค้า") };
}

/** "right": the shown name is the clip's product; "wrong": it names another model; "unknown": nothing was read. */
export function pinVerdict(title: string, shown: string): "right" | "wrong" | "unknown" {
  if (!shown.trim()) return "unknown";
  return modelNameClash(title, shown) ? "wrong" : "right";
}

/** The brand: the first word of the clip's name, without brackets (the basket strip starts with it). */
export function brandOf(title: string) {
  return title.replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)/g, " ").trim().split(/[\s—–-]+/)[0]?.slice(0, 30) ?? "";
}

/**
 * Two phrases of the caption's first line that the posted video's page shows (Shopee shows the caption whole in its
 * comment panel): the phone opens videos until one shows both, so it looks at that clip and no other.
 */
export function checkPhrases(caption: string) {
  const line = (caption.split("\n").find(l => l.trim() && !l.trim().startsWith("#")) ?? "")
    .replace(/#\S+/g, " ").replace(/[^\p{L}\p{M}\p{N}\s'.]/gu, " ");
  const words = [...new Set(line.split(/\s+/).filter(w => [...w].length >= 4))];
  return words.sort((a, b) => [...b].length - [...a].length).slice(0, 2);
}
