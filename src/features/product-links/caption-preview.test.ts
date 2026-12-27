import { describe, expect, it } from "vitest";
import { productCaption, titleType } from "./script";
const items = [
  ["**NEW Package** Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml. 3 ขวด", "GENERAL", ["ขนาด 15 ml. 3 ขวด"]],
  ["YOOLE 5 in 1 High-Speed Air Styler ไดร์เป่าผม แปรงหวีไฟฟ้า ม้วนผมยืดผม เพิ่มวอลลุ่ม เป่าผมแห้งพร้อมไอออนลบ", "GENERAL", ["ม้วนผมยืดผม", "เพิ่มวอลลุ่ม", "เป่าผมแห้งพร้อมไอออนลบ"]],
  ["เครื่องสั่นสลายไขมัน Vibration Plate เครื่องออกกำลังกาย แบบยืน", "GENERAL", ["เครื่องออกกำลังกาย แบบยืน"]],
  ["[รับประกัน 3 ปี] Tpartner Pro II กระเป๋าเดินทางฝาเปิดหน้า Front Open Carry On ใส่ Laptop 14 นิ้ว ซิปขยาย TSA Lock ล้อ Hinomoto 360° 18/20/24/29 นิ้ว", "FASHION", ["3 ปี Tpartner Pro II กระเป๋าเดินทางฝาเปิดหน้า", "Front Open Carry On ใส่ Laptop 14 นิ้ว ซิปขยาย", "TSA Lock ล้อ Hinomoto 360° 18 20 24 29 นิ้ว"]],
  ["Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume นั่งเพลิน นอนสบาย ใช้งานได้หลายแบบ", "GENERAL", ["ปรับนอนได้", "รุ่น Lume นั่งเพลิน", "นอนสบาย", "ใช้งานได้หลายแบบ"]],
  ["เตาอบไฟฟ้า Seagull 60 ลิตร ปรับไฟบนล่างได้", "HOME_KITCHEN", ["ความจุ 60 ลิตร", "ปรับไฟบนล่างและอุณหภูมิได้"]],
] as const;
describe("13 Dec: post text = product, details, ad line and its own tags only (Lucky's Seagull example)", () => {
  it("writes four lines from the listing", () => {
    for (const [title, family, facts] of items) {
      const c = productCaption({ title, facts: [...facts], family, platform: "TIKTOK" });
      expect(c.caption).not.toMatch(/ตะกร้า|ป้ายยา|TikTokShopTH|ViralFlow|http|คอมเมนต์|affiliate|AI|ที่สุด|อันดับ\s*1|100\s*%|การันตี|สลายไขมัน/);
      expect(c.hashtags).toHaveLength(5); expect(c.hashtags.at(-1)).toBe("#tiktokshop");
      expect(c.caption.split("\n").length).toBe(4);
    }
  });

  it("names type, brand and model/size on line 1 and tags the brand", () => {
    const one = (title: string, facts: string[], family = "GENERAL" as const) => productCaption({ title, facts, family, platform: "TIKTOK" });
    expect(one("เตาอบไฟฟ้า Seagull 60 ลิตร ปรับไฟบนล่างได้", ["ความจุ 60 ลิตร"]).caption.split("\n")[0]).toBe("เตาอบไฟฟ้า Seagull 60 ลิตร 🍰");
    expect(one("Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume", []).caption.split("\n")[0]).toBe("โซฟาเบด Solomon รุ่น Lume 🛋️");
    expect(one("**NEW Package** Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml. 3 ขวด", []).hashtags[0]).toBe("#MadameFin");
    expect(productCaption({ title: "YOOLE ไดร์เป่าผม", facts: [], family: "GENERAL", platform: "SHOPEE" as never, link: "https://s.shopee.co.th/x" }).caption).toMatch(/\nดูสินค้า: https:\/\/s\.shopee\.co\.th\/x$/);
  });

  it("says what an unknown product is from its own title (27 Dec: \"สินค้า\" / \"ของกิน\" said nothing)", () => {
    const first = (title: string) => productCaption({ title, facts: [], family: "GENERAL", platform: "TIKTOK" }).caption.split("\n")[0];
    expect(first("VIVA LIFE NEXT LEVEL กาแฟปรุงสำเร็จชนิดผง 3in1 ขนาด 20 ซอง")).toMatch(/^กาแฟ VIVA LIFE/);
    expect(first("Zinney ZNPAC-12A แอร์เคลื่อนที่ 12000 BTU")).toMatch(/^แอร์เคลื่อนที่ Zinney/);
    expect(first("เครื่องหนีบผม LESASHA รุ่น LS1234")).toMatch(/^เครื่องหนีบผม LESASHA/);
    expect(first("ABC ผ้าห่มนาโน นุ่มพิเศษ")).toMatch(/^ผ้าห่ม ABC/);
    expect(titleType("ส่งฟรี ของแท้ ผ้าห่มนาโน")).toBe("ผ้าห่ม");
  });

  it("takes the kind its name says first (27 Dec: a bedding set \"ทนต่อ…ขนสัตว์เลี้ยง\" was captioned as a pet product)", () => {
    const first = (title: string, family = "GENERAL") => productCaption({ title, facts: [], family: family as "GENERAL", platform: "TIKTOK" }).caption.split("\n")[0];
    expect(first("ชุดเครื่องนอน ขนาด 5/6 ฟุต รวมผ้านวมขนเป็ด ทนต่อไรฝุ่นและขนสัตว์เลี้ยง ซักเครื่องได้", "PET")).toMatch(/^ชุดเครื่องนอน/);
    expect(first("RIFOAM เครื่องปั่นจักรยาน Spinning Bike จักรยานออกกำลังกาย")).toMatch(/^จักรยานออกกำลังกาย/);
    expect(first("เครื่องฟอกอากาศ PM2.5 เหมาะสำหรับพื้นที่ไม่เกิน 67 ตร.ม.")).toMatch(/^เครื่องฟอกอากาศ/);
    expect(first("ตู้เสื้อผ้า 2 บาน")).not.toMatch(/^เสื้อผ้า/);
    expect(first("ที่นอนแมว นุ่มสบาย สำหรับสัตว์เลี้ยง")).toMatch(/^ที่นอน|^ของใช้สัตว์เลี้ยง/);
  });

  it("opens only with a known product noun, glued text included (27 Dec: 670 real titles)", () => {
    const first = (title: string) => productCaption({ title, facts: [], family: "PET" as "GENERAL", platform: "TIKTOK" }).caption.split("\n")[0];
    expect(first("JMAX-4PROลำโพงบลูทูธ ปรับเบสได้")).toMatch(/^ลำโพง/);
    expect(first("พร้อมส่งในไทย กระเป๋าเดินทางล้อลาก 20/26")).toMatch(/^กระเป๋าเดินทาง/);
    expect(first("BAGSMART，กระเป๋าสะพายข้าง พร้อมสายสะพายไหล่ปรับระดับได้")).toMatch(/^กระเป๋าสะพายข้าง BAGSMART/);
    expect(first("ขายดีอันดับ 1 | Tpartner กระเป๋าเดินทาง Maxxie")).toMatch(/^กระเป๋าเดินทาง Tpartner/);
    expect(first("PANDA RUN EVA02 แบรนด์คนไทย")).toMatch(/^PANDA RUN EVA02/);
    expect(first("FURYCUBE คีย์บอร์ด Lipstick Series")).toMatch(/^คีย์บอร์ด FURYCUBE/);
    for (const [title, not] of [["Haftigt ไดร์เป่าขนสัตว์เลี้ยง", /ไดร์เป่าผม/], ["VEXOR K38 พัดลมระบายความร้อนมือถือ", /คนขี้ร้อน/], ["KATHWI น้ำหอมรถยนต์", /น้ำหอมพกพา/],
      ["RIN นาฬิกาปลุกหัวเตียง", /นาฬิกาข้อมือ/], ["Love Honey เซรั่มบำรุงผม", /สกินแคร์/], ["รองเท้าส้นสูง แฟชั่น", /รองเท้าผ้าใบ/]] as const)
      expect(productCaption({ title, facts: [], family: "GENERAL", platform: "TIKTOK" }).caption, title).not.toMatch(not);
  });

  it("takes the phone thread's six (27 Dec 16:49) and never a gift's noun", () => {
    const first = (title: string) => productCaption({ title, facts: [], family: "GENERAL", platform: "TIKTOK" }).caption.split("\n")[0];
    expect(first("Goojodoq AC1064 จอมอนิเตอร์พกพา พร้อมเคส")).toMatch(/^จอมอนิเตอร์/);
    expect(first("MAPLE'S ผ้าปู Cooling Satin-Silk พร้อมผ้าห่ม")).toMatch(/^ผ้าปู/);
    expect(first("BioActive Kera คอลลาเจน รสโยเกิร์ต")).not.toMatch(/โยเกิร์ต/);
    expect(first("MISTINE กันแดด ฟิล์มบางเบา SPF50")).toMatch(/^กันแดด MISTINE/);
    expect(first("กันแดดไม่ง้อรองพื้น")).toMatch(/^กันแดด/);
    expect(first("Matcha Powder มัทฉะ ขนมทำได้")).toMatch(/^มัทฉะ/);
    expect(first("KULTHIRA ชุดเครื่องนอน รุ่น Cozy Blossom พิเศษหมอน 4 ใบ!!")).toMatch(/^ชุดเครื่องนอน KULTHIRA/);
    expect(first("KULTHIRA รุ่น Cozy Blossom พิเศษหมอน 4 ใบ!!")).toMatch(/^หมอน|^KULTHIRA/);
    expect(first("พิเศษ! กระเป๋าเดินทาง Tpartner 24 นิ้ว")).toMatch(/^กระเป๋าเดินทาง/);
    expect(first("ส่งฟรี กระเป๋าเป้ BAGSMART")).toMatch(/^กระเป๋าเป้/);
    expect(first("29L ถุงซิปล็อค")).not.toMatch(/^29L$/);
  });

  it("names Tencel bedding and drops fragments and dangling words (27 Dec 18:37)", () => {
    const k = productCaption({ title: "KULTHIRA ชุดผ้า Tencel รุ่น Premium Luxury นุ่มลื่น", facts: ["2 เท่า!!", "นุ่มลื่นเย็นสบาย"], family: "GENERAL", platform: "TIKTOK" });
    expect(k.caption.split("\n")[0]).toMatch(/^ผ้า Tencel KULTHIRA/);
    expect(k.caption).not.toMatch(/2 เท่า/);
    expect(k.hashtags).toContain("#ผ้าTencel");
    const b = productCaption({ title: "BOYA mini 2 Super Mini Mic สําหรับ มือถือ", facts: ["ไมค์ไร้สาย Super Mini Mic สําหรับ"], family: "GENERAL", platform: "TIKTOK" });
    expect(b.caption).not.toMatch(/ส[ำํ]า?หรับ\s*(✨|\n|$)/);
  });
});
