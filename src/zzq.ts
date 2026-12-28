import { writeProductClip } from "./features/product-links/script";
import { factsFromTitle } from "./features/tiktok-shop/items";
for (const [title, cat] of [["VILILY White Bloom น้ำหอมผู้หญิง Eau de Parfum 30ml กลิ่นหอมติดทนนาน（โปรโมชั่นจำกัดเวลา）","Beauty & Personal Care"],
  ["Hanky House ก้านไม้หอมปรับอากาศ Reed Diffuser 50ml น้ำหอมปรับอากาศ หอมหรู ดูแพง","Home Supplies"]]) {
  for (const len of [16, 24, 30]) {
  const s = writeProductClip({ presenterText: null, platform: "TIKTOK", link: "https://x", title, facts: factsFromTitle(title, 6), imageCount: 1, lengthSeconds: len as any, presenterIndex: 0, category: cat, sceneSeed: 1, shotSeconds: 8 } as any);
  console.log(len, s.compliance.status, JSON.stringify((s.compliance as any)).slice(0, 400));
  }
}
