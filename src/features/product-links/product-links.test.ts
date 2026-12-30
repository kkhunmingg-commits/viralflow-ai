import { describe, expect, it } from "vitest";
import { parseProductLink, sameMarketplace } from "./link";
import { factCandidates, followLink, readProductPage } from "./source";
import { currentSize, productSize, scaleFor, screenFacts, sizeToSay, shortProductName, speakableName, speechSeconds, speechSyllables, writeProductClip } from "./script";
import { buildProductSubtitles } from "./subtitles";
import { detailsFromBrowser } from "./browser-lookup";

describe("product links", () => {
  it("reads Shopee and Lazada links, short and full, and keeps the pasted link as is", () => {
    expect(parseProductLink("ดูอันนี้ https://s.shopee.co.th/AbC123 ถูกมาก")).toMatchObject({ platform: "SHOPEE", short: true, link: "https://s.shopee.co.th/AbC123" });
    expect(parseProductLink("https://shopee.co.th/product/37251700/7064733451?smtt=0.0.9")).toMatchObject({ platform: "SHOPEE", short: false, externalId: "37251700.7064733451" });
    expect(parseProductLink("https://shopee.co.th/%E0%B8%82%E0%B8%A7%E0%B8%94-i.123456.987654321").externalId).toBe("123456.987654321");
    expect(parseProductLink("https://www.lazada.co.th/products/bottle-i4400123-s17000456.html?spm=x")).toMatchObject({ platform: "LAZADA", externalId: "4400123" });
    expect(parseProductLink("https://s.lazada.co.th/s.xyz")).toMatchObject({ platform: "LAZADA", short: true });
  });
  it("refuses other sites and odd URLs", () => {
    expect(() => parseProductLink("https://evil.example/shopee.co.th")).toThrow("UNSUPPORTED_PRODUCT_LINK");
    expect(() => parseProductLink("https://user:pw@shopee.co.th/product/1/2")).toThrow("INVALID_PRODUCT_LINK");
    expect(() => parseProductLink("ไม่ใช่ลิงก์")).toThrow("INVALID_PRODUCT_LINK");
    expect(sameMarketplace("SHOPEE", "https://shopee.co.th/x")).toBe(true);
    expect(sameMarketplace("SHOPEE", "https://lazada.co.th/x")).toBe(false);
  });
  it("follows a short link only while it stays on the marketplace", async () => {
    const hops: Record<string, Response> = {
      "https://s.shopee.co.th/abc": new Response(null, { status: 302, headers: { location: "https://shopee.co.th/product/1234/5678" } }),
      "https://shopee.co.th/product/1234/5678": new Response("<html></html>", { status: 200 }),
    };
    const fetcher = (async (url: string) => hops[url]) as unknown as typeof fetch;
    expect((await followLink(parseProductLink("https://s.shopee.co.th/abc"), fetcher)).url).toBe("https://shopee.co.th/product/1234/5678");
    const away = (async () => new Response(null, { status: 302, headers: { location: "https://phish.example/" } })) as unknown as typeof fetch;
    await expect(followLink(parseProductLink("https://s.shopee.co.th/abc"), away)).rejects.toThrow("REDIRECT_LEFT_MARKETPLACE");
  });
  it("takes title, photos and description from schema.org data and Open Graph tags", () => {
    const html = `<html><head><title>x</title><meta property="og:title" content="ขวดน้ำ &amp; ฝา | Shopee Thailand">
      <meta property="og:image" content="https://cf.shopee.co.th/file/a.jpg"><meta property="og:image" content="http://insecure/b.jpg">
      <script type="application/ld+json">{"@type":"Product","name":"ขวดน้ำเก็บความเย็น 500ml","image":["https://cf.shopee.co.th/file/c.jpg"],"description":"ความจุ 500 ml\\nวัสดุสแตนเลส 304\\nส่งฟรีทั่วไทย","brand":{"name":"CoolCo"}}</script></head></html>`;
    const page = readProductPage(html);
    expect(page).toMatchObject({ title: "ขวดน้ำเก็บความเย็น 500ml", brand: "CoolCo" });
    expect(page.images).toEqual(["https://cf.shopee.co.th/file/c.jpg", "https://cf.shopee.co.th/file/a.jpg"]);
    expect(factCandidates(page.description)).toEqual(["ความจุ 500 ml", "วัสดุสแตนเลส 304"]);
    expect(readProductPage(`<meta property="og:title" content="ของ | Shopee Thailand">`).title).toBe("ของ");
  });
});

describe("product clip script", () => {
  const base = { platform: "SHOPEE" as const, link: "https://s.shopee.co.th/AbC123", title: "【พร้อมส่ง】ขวดน้ำเก็บความเย็น สแตนเลส 500ml 🔥 ส่งไว",
    facts: ["ความจุ 500 ml", "วัสดุสแตนเลส 304", "ดีที่สุดในตลาด", "ลด 50% วันนี้เท่านั้น", "มี 3 สี"], imageCount: 3 };

  it("makes a speakable name and drops exaggerated or price facts", () => {
    expect(shortProductName(base.title)).toBe("ขวดน้ำเก็บความเย็น สแตนเลส 500ml");
    const { kept, dropped } = screenFacts(base.facts, "HOME_KITCHEN");
    expect(kept).toEqual(["ความจุ 500 ml", "วัสดุสแตนเลส 304", "มี 3 สี"]);
    expect(dropped.map(d => d.text)).toEqual(["ดีที่สุดในตลาด", "ลด 50% วันนี้เท่านั้น"]);
  });
  it("drops effect claims for beauty and never speaks benefits for supplements", () => {
    expect(screenFacts(["ช่วยให้ผิวขาวใสใน 7 วัน", "ขนาด 30 ml"], "BEAUTY").kept).toEqual(["ขนาด 30 ml"]);
    const supplement = writeProductClip({ ...base, title: "วิตามินซี 1000 mg", facts: ["บรรจุ 30 เม็ด"], lengthSeconds: 32 });
    expect(supplement.family).toBe("HEALTH_SUPPLEMENT");
    expect(supplement.shots.map(s => s.narration).join(" ")).not.toContain("30 เม็ด");
  });
  it.each([[8, 1], [16, 2], [24, 3], [32, 4], [40, 5]] as const)("%i seconds is %i takes with different framing, one photo, one place", (length, takes) => {
    const script = writeProductClip({ ...base, lengthSeconds: length });
    expect(script.shots).toHaveLength(takes);
    // Every take changes the framing; the hand action repeats only once there are more takes than actions.
    expect(new Set(script.shots.map(s => s.role)).size).toBe(takes);
    expect(new Set(script.shots.map(s => s.action)).size).toBeGreaterThanOrEqual(Math.min(takes, 3));
    if (takes > 1) {
      // The same main photo in every take, so the product looks the same throughout.
      expect(new Set(script.shots.map(s => s.imageIndex))).toEqual(new Set([0]));
      for (const shot of script.shots) expect(shot.prompt).toContain(`of ${takes} of one fast, smoothly edited product advert`);
      // 10 Dec: takes may move to other spots, but every take says it is the same place.
      for (const shot of script.shots) expect(shot.prompt).toContain("another corner of the same place");
    }
    expect(script.compliance.status).toBe("PASS");
    expect(script.caption).toContain(base.link);
    expect(script.comment).toContain(base.link);
    // 13 Dec (Lucky): the post text is the product only; the AI / affiliate note stays in script.disclosure.
    expect(script.disclosure).toContain("AI");
    expect(script.caption).not.toContain("AI");
    for (const s of script.shots) expect(s.narration).not.toMatch(/ดีที่สุด|50%|ลด/);
  });
  it("only speaks numbers that the kept facts contain", () => {
    const script = writeProductClip({ ...base, lengthSeconds: 32 });
    const allowed = new Set(["500", "304", "3"]);
    for (const shot of script.shots) for (const n of shot.narration.match(/\d+/g) ?? []) expect(allowed.has(n)).toBe(true);
  });
  it("a different variant can change the set or hook", () => {
    const sets = new Set([0, 1, 2, 3].map(variant => writeProductClip({ ...base, lengthSeconds: 16, variant }).setId));
    expect(sets.size).toBeGreaterThan(1);
  });
  it("builds every clip around a trend format: scroll-stopping opening, on-screen hook, loop ending, engagement line", () => {
    const script = writeProductClip({ ...base, lengthSeconds: 24, now: new Date("2026-11-09T12:00:00Z") });
    expect(script.format).toBeTruthy();
    expect(script.hookText && [...script.hookText].length).toBeLessThanOrEqual(30);
    expect(script.shots[0].prompt).toContain("OPENING (first second");
    expect(script.shots.at(-1)!.prompt).toContain("LOOP:");
    expect(script.shots[1].prompt).not.toContain("OPENING (first second");
    expect(script.caption.split("\n")[0]).not.toBe(script.shortName);
    expect(script.caption).not.toMatch(/คอมเมนต์|เซฟ|แท็ก|ตะกร้า/);
    expect(script.hashtags).not.toContain("#ป้ายยา");
    expect(script.compliance.status).toBe("PASS");
    // Remakes rotate the format.
    const formats = new Set([0, 1, 2, 3, 4, 5, 6, 7].map(variant => writeProductClip({ ...base, lengthSeconds: 16, variant }).format));
    expect(formats.size).toBeGreaterThan(1);
  });
  it("never puts an exaggerated hook on screen or in the voice", () => {
    for (let variant = 0; variant < 20; variant++) {
      const script = writeProductClip({ ...base, lengthSeconds: 40, variant });
      for (const text of [script.hookText ?? "", ...script.shots.map(s => s.narration)]) expect(text).not.toMatch(/ที่สุด|อันดับ\s*1|ขายดี|100\s*%|การันตี/);
    }
  });
  it("subtitles carry each line, the AI label and the link end card", () => {
    const ass = buildProductSubtitles({ lines: ["หนึ่ง", "สอง"], durations: [8, 8], endCard: "ลิงก์สินค้าอยู่ในคอมเมนต์", aiLabel: "สร้างด้วย AI", hookText: "ทายสิ นี่คืออะไร" });
    expect(ass).toContain("Hook,,0,0,0,,{\\fad(0,250)}ทายสิ นี่คืออะไร");
    expect(ass).toContain("Sub,,0,0,0,,หนึ่ง");
    expect(ass).toContain("0:00:08.40");
    expect(ass).toContain("Label,,0,0,0,,สร้างด้วย AI");
    expect(ass).toContain("End,,0,0,0,,");
    // 10 Nov (owner): one line on a pill, never split inside "อยู่".
    const end = ass.split("\n").find(l => l.includes(",End,"))!;
    expect(end).toMatch(/ลิงก์สินค้าอยู่ในคอมเมนต์$/);
    expect(end).not.toContain("\\N");
    expect(ass).toMatch(/,Pill,,0,0,0,,\{\\an5\\pos\(360,1120\)\\fad\(250,0\)\\p1\}m \d+ 0 /);
  });
});

describe("reading the product page on the owner's computer", async () => {
  const { detailsFromBrowser, isLoginWall, lookupResultSchema, shopeeImageUrl } = await import("./browser-lookup");
  const jobId = "6f1c1b7e-8a3e-4c1f-9a0e-2b4c6d8e0f12";

  it("uses Shopee's product data: exact title, every photo on the shop's own CDN, the seller's lines", () => {
    const result = lookupResultSchema.parse({ jobId, ok: true, finalUrl: "https://shopee.co.th/ขวดน้ำ-i.123456.987654321?sp_atk=x",
      api: { item: { title: "ขวดน้ำเก็บความเย็น 500ml", description: "ความจุ 500 ml\nวัสดุสแตนเลส 304\nส่งไว", images: ["th-11134207-7r98o-abcdef123456", "th-11134207-7r98o-zzzzzz999999"], shop_id: 123456, item_id: 987654321 } },
      html: "<html></html>", dom: { title: "x | Shopee Thailand", images: [] } });
    const details = detailsFromBrowser("SHOPEE", result);
    expect(details.title).toBe("ขวดน้ำเก็บความเย็น 500ml");
    expect(details.imageUrls[0]).toBe("https://down-th.img.susercontent.com/file/th-11134207-7r98o-abcdef123456");
    expect(details.imageUrls).toHaveLength(2);
    expect(details.externalId).toBe("123456.987654321");
    expect(factCandidates(details.description)).toEqual(["ความจุ 500 ml", "วัสดุสแตนเลส 304"]);
  });
  it("falls back to the page's schema.org / Open Graph data (Lazada) and the page title", () => {
    const html = `<meta property="og:title" content="กระเป๋าผ้า | Lazada.co.th"><meta property="og:image" content="https://img.lazcdn.com/g/p/a.jpg">`;
    const details = detailsFromBrowser("LAZADA", lookupResultSchema.parse({ jobId, ok: true, finalUrl: "https://www.lazada.co.th/products/x-i4400123-s1.html", html }));
    expect(details).toMatchObject({ title: "กระเป๋าผ้า", imageUrls: ["https://img.lazcdn.com/g/p/a.jpg"], externalId: "4400123" });
  });
  it("spots sign-in walls and never trusts a page off the marketplace", () => {
    expect(isLoginWall("https://shopee.co.th/buyer/login?next=x")).toBe(true);
    expect(isLoginWall("https://shopee.co.th/verify/traffic")).toBe(true);
    expect(isLoginWall("https://shopee.co.th/product/1/2")).toBe(false);
    expect(detailsFromBrowser("SHOPEE", lookupResultSchema.parse({ jobId, ok: true, finalUrl: "https://evil.example/x" })).productUrl).toBeNull();
    expect(shopeeImageUrl("../../etc")).toBeNull();
  });
});

describe("send from the owner's Chrome (bookmark)", () => {
  it("accepts only Shopee/Lazada product pages and origins", async () => {
    const { capturePlatform, marketplaceOrigin } = await import("./capture");
    expect(capturePlatform("https://shopee.co.th/product/897244389/27942400787")).toBe("SHOPEE");
    expect(capturePlatform("https://www.lazada.co.th/products/x-i123456-s789.html")).toBe("LAZADA");
    expect(capturePlatform("https://s.shopee.co.th/50aUa6OhmY")).toBeNull();
    expect(capturePlatform("https://evil.example/product/1/2")).toBeNull();
    expect(marketplaceOrigin("https://shopee.co.th")).toBe(true);
    expect(marketplaceOrigin("https://www.lazada.co.th")).toBe(true);
    expect(marketplaceOrigin("https://shopee.co.th.evil.example")).toBe(false);
    expect(marketplaceOrigin(null)).toBe(false);
  });
  it("builds a self-contained bookmark for the ViralFlow origin", async () => {
    const { bookmarkletHref } = await import("./capture");
    const href = bookmarkletHref("https://viralflow.example");
    expect(href.startsWith("javascript:")).toBe(true);
    const code = decodeURIComponent(href.slice("javascript:".length));
    expect(() => new Function(code)).not.toThrow();
    expect(code).toContain("https://viralflow.example");
    expect(code).not.toMatch(/\brequire\(|__webpack|import\(/);
  });
  it("reads a captured Shopee page into product details", async () => {
    const { captureSchema } = await import("./capture");
    const html = `<html><head><title>คุชชั่น KAGE | Shopee Thailand</title><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "คุชชั่น KAGE SPF50", description: "เนื้อบางเบา\nเกลี่ยง่าย", image: "https://down-th.img.susercontent.com/file/th-11134207-81ztc-mv74x3v4scua8b" })}</script></head></html>`;
    const capture = captureSchema.parse({ finalUrl: "https://shopee.co.th/product/897244389/27942400787", html, dom: { title: "x", h1: "คุชชั่น KAGE SPF50", images: [] } });
    const details = detailsFromBrowser("SHOPEE", { ...capture, jobId: "00000000-0000-4000-8000-000000000000", ok: true });
    expect(details.title).toBe("คุชชั่น KAGE SPF50");
    expect(details.externalId).toBe("897244389.27942400787");
    expect(details.imageUrls[0]).toContain("susercontent.com/file/th-11134207");
  });
});

describe("only the product itself", () => {
  it("leaves bundled extras out of the prompt, the name and the spoken lines", async () => {
    const { mainProductTitle } = await import("./script");
    const title = "คุชชั่นเสกผิว KAGE VELVET CLOUD CUSHION | ตลับจริงพร้อมสปาตูล่า SPF50 PA+++ บางเบา";
    expect(mainProductTitle(title)).toBe("คุชชั่นเสกผิว KAGE VELVET CLOUD CUSHION");
    const script = writeProductClip({ platform: "SHOPEE", link: "https://s.shopee.co.th/x", title, facts: ["มาพร้อม Spatula ดีไซน์เฉพาะ", "เนื้อบางเบา เกลี่ยง่าย"], imageCount: 2, lengthSeconds: 16 });
    expect(script.facts.join(" ")).not.toMatch(/Spatula/i);
    for (const shot of script.shots) {
      expect(shot.narration).not.toMatch(/Spatula|สปาตูล่า/i);
      expect(shot.prompt).toMatch(/Show only this product itself/);
      expect(shot.prompt).toMatch(/AVOID:.*spoons, spatulas/);
    }
  });
});

describe("one look for the whole advert", () => {
  it("uses the main photo for every take, the same bare hands, and a Thai voice", () => {
    const script = writeProductClip({ platform: "SHOPEE", link: "https://s.shopee.co.th/x", title: "คุชชั่น KAGE VELVET CLOUD CUSHION", facts: ["เนื้อบางเบา เกลี่ยง่าย"], imageCount: 4, lengthSeconds: 40 });
    expect(script.shots.map(s => s.imageIndex)).toEqual([0, 0, 0, 0, 0]);
    for (const shot of script.shots) {
      expect(shot.prompt).toMatch(/no nail polish/);
      expect(shot.prompt).toMatch(/Thai \(ภาษาไทย\)/);
      expect(shot.prompt).toMatch(/never shows the reference photo itself/);
    }
  });
});

describe("edited like an advert (17 Nov)", () => {
  const input = { platform: "SHOPEE" as const, link: "https://s.shopee.co.th/x", title: "เซรั่มบำรุงผิว Glow Serum 30ml", facts: ["ขนาด 30 ml"], imageCount: 1 };
  it("opens and closes on one real-looking presenter, the same person in every person take", () => {
    const script = writeProductClip({ ...input, lengthSeconds: 32, variant: 0 });
    expect(script.shots.map(s => s.role)).toEqual(["PRESENTER", "DETAIL", "LIFESTYLE", "PRESENTER_CLOSE"]);
    const people = script.shots.filter(s => s.role !== "DETAIL").map(s => s.prompt.split("\n").find(l => l.startsWith("PRESENTER")));
    expect(new Set(people).size).toBe(1);
    expect(people[0]).toMatch(/Thai (wo)?man/);
    // The hands-only macro take never shows a face.
    expect(script.shots[1].prompt).toMatch(/AVOID:.*faces or people/);
    expect(script.shots[2].prompt).toMatch(/sofa|bed|window seat|desk|kitchen/);
  });
  it("keeps supplements hands only", () => {
    const script = writeProductClip({ ...input, title: "วิตามินซี 1000 mg", lengthSeconds: 24 });
    expect(script.shots.map(s => s.role)).toEqual(["HOOK", "DETAIL", "CLOSE"]);
    for (const shot of script.shots) expect(shot.prompt).not.toMatch(/^PRESENTER/m);
  });
});

describe("no AI corner label (18 Nov)", () => {
  it("leaves the label out when none is given", () => {
    const ass = buildProductSubtitles({ lines: [], durations: [7, 8], endCard: "พิกัดในเม้นเลย" });
    expect(ass).not.toMatch(/Label,,/);
    expect(ass).toContain("พิกัดในเม้นเลย");
  });
});

describe("affiliate auto lengths (9 Dec)", () => {
  const input = { platform: "TIKTOK" as const, link: "https://shop.tiktok.com/x", title: "กระเป๋าสะพายข้าง ผ้าไนลอน กันน้ำ", imageCount: 1,
    facts: ["ผ้าไนลอนกันน้ำ", "มีช่องซิปด้านหน้า", "สายปรับความยาวได้", "น้ำหนักเบา"] };
  it("plans Meta AI clips as 10-second takes; 60 s is six sections in 7 takes (28 Dec: trying is two takes, cut at 9.5 s)", () => {
    const script = writeProductClip({ ...input, lengthSeconds: 60, shotSeconds: 10 });
    expect(script.shots).toHaveLength(7);
    expect(script.shotSeconds).toBe(10);
    expect(script.shots[0].prompt).toContain("10 seconds");
    expect(script.shots[1].prompt).toContain("second 8.6");
    expect(writeProductClip({ ...input, lengthSeconds: 50, shotSeconds: 10 }).shots[1].prompt).toContain("second 9.5");
  });
  it("gives Meta AI a short prompt with the Thai line near the top (10 Dec: the cut-off prompt made it speak English)", () => {
    for (const length of [10, 30, 60] as const) {
      const script = writeProductClip({ ...input, title: "YOOLE 5 in 1 High-Speed Air Styler ไดร์เป่าผม หวีไดร์ ม้วนผม ลมแรง ".repeat(3), lengthSeconds: length, shotSeconds: 10 });
      for (const shot of script.shots) {
        expect(shot.prompt.length).toBeLessThanOrEqual(1900);
        expect(shot.prompt).toContain(`"${shot.narration}"`);
        expect(shot.prompt).toMatch(/THAI ONLY/);
        expect(shot.prompt.indexOf(shot.narration)).toBeLessThan(900);
      }
    }
  });
  it("one 10-second clip is a whole mini review: hook, a fact and where to buy", () => {
    const script = writeProductClip({ ...input, lengthSeconds: 10, shotSeconds: 10 });
    expect(script.shots).toHaveLength(1);
    expect(script.shots[0].narration).toMatch(/ตะกร้า/);
  });
  it("never uses a studio backdrop and keeps one place for every take; an account's own presenter is used every time", () => {
    for (let seed = 0; seed < 40; seed++) {
      const script = writeProductClip({ ...input, lengthSeconds: 30, shotSeconds: 10, sceneSeed: seed, presenterIndex: 4, variant: 3 });
      expect(["studio-paper", "pastel-podium", "color-backdrop"]).not.toContain(script.setId);
      expect(script.presenterIndex).toBe(4);
      expect(script.shots[0].prompt).toContain("a handsome Thai man aged 24");
    }
    const sets = new Set(Array.from({ length: 30 }, (_, seed) => writeProductClip({ ...input, lengthSeconds: 10, shotSeconds: 10, sceneSeed: seed }).setId));
    expect(sets.size).toBeGreaterThan(2);
    expect([...sets].some(id => /desk|office/.test(id))).toBe(true);
  });
  it("moves takes to other spots of the same place (10 Dec), never a studio backdrop", () => {
    let moved = 0;
    for (let seed = 0; seed < 20; seed++) {
      const script = writeProductClip({ ...input, lengthSeconds: 40, shotSeconds: 10, sceneSeed: seed });
      const places = script.shots.map(s => s.prompt.match(/PLACE: ([^;]+);/)?.[1]);
      expect(places.every(Boolean)).toBe(true);
      if (new Set(places).size > 1) moved++;
      expect(script.shots.map(s => s.prompt).join(" ")).not.toMatch(/paper sweep|podium|single-colour paper/);
    }
    expect(moved).toBeGreaterThan(15);
  });
  it("keeps Google Flow at 8-second takes (40 s = 5 scenes)", () => {
    const script = writeProductClip({ ...input, lengthSeconds: 40 });
    expect(script.shots).toHaveLength(5);
    expect(script.shots[0].prompt).toContain("8 seconds");
    expect(writeProductClip({ ...input, lengthSeconds: 40, shotSeconds: 10 }).shots).toHaveLength(4);
  });
  it("12 Dec: Lucky's clips talk ~4.6 syllables a second", () => {
    expect(speechSyllables("ส่วนตัวชอบตัวนี้เลยนะ")).toBeCloseTo(7, 0);
    expect(speechSyllables("ใครสนใจ ดูในตะกร้าด้านล่างได้เลยนะ")).toBeCloseTo(12, 0);
    expect(speechSyllables("YOOLE 5 in 1 High-Speed Air")).toBeGreaterThanOrEqual(7);
  });
  it("12 Dec: fills every Meta AI line to its 10 s, names the brand first, closes on the basket, never repeats a line", () => {
    for (const length of [10, 30, 60] as const) {
      const script = writeProductClip({ ...input, title: "YOOLE 5 in 1 High-Speed Air Styler ไดร์เป่าผม", lengthSeconds: length, shotSeconds: 10 });
      const lines = script.shots.map(s => s.narration);
      // 28 Dec: the 60 s takes talk from about 1 s to 8.6 s (cut at 9.5 s after the 0.75 s trim).
      // 28 Dec (dry run): a 60 s take may end early and let the action play rather than stack filler words.
      const [min, max] = length === 60 ? [2, 7.5] : [9.0, 9.5];
      for (const line of lines) { expect(speechSeconds(line)).toBeGreaterThanOrEqual(min); expect(speechSeconds(line)).toBeLessThanOrEqual(max); }
      expect(lines[0]).toContain("YOOLE");
      expect(lines.at(-1)).toMatch(/ตะกร้า[^ ]*$/);
      expect(script.shots[0].prompt).toMatch(/no laughing/);
    }
  });  it("12 Dec: every product (real titles) fits 9.0-9.5 s per 10 s take and names a short brand and model", () => {
    const titles = [
      "[12.12 ดีลสุดพิเศษ]Cheerlux C26 1080P HD 900ANSI โปรเจคเตอร์ 16W HiFi 4K การถอดรหัส โฟกัสอัตโนมัติ Android 13 MONOMAX Whale OS Projector ประกัน 1 ปี",
      "[รับประกัน 3 ปี] Tpartner Pro II กระเป๋าเดินทางฝาเปิดหน้า Front Open Carry On ใส่ Laptop 14 นิ้ว ซิปขยาย TSA Lock ล้อ Hinomoto 360° 18/20/24/29 นิ้ว",
      "【CCC】Disney Power bank 20000mAh ลิขสิทธิ์แท้ รุ่นVP20-05PD PRO (XHD-G99) มีสายในตัว【รับประกัน 2 ปี】",
      "Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume นั่งเพลิน นอนสบาย ใช้งานได้หลายแบบ",
      "คุชชั่นเสกผิว KAGE VELVET CLOUD CUSHION | ตลับจริงพร้อมสปาตูล่า SPF50 PA+++ บางเบา",
      "หมอนหนุนเพื่อสุขภาพ เมมโมรี่โฟมแท้ นุ่มสบาย รองรับต้นคอ ✨🔥 ส่งฟรี",
    ];
    for (const title of titles) for (const length of [10, 30, 60] as const) for (const presenterIndex of [0, undefined]) {
      const script = writeProductClip({ ...input, title, lengthSeconds: length, shotSeconds: 10, presenterIndex });
      for (const shot of script.shots) {
        const phrases = shot.narration.split(/\s+(?!ๆ)/);
        expect(new Set(phrases).size, `repeats in: ${shot.narration}`).toBe(phrases.length);
        expect(speechSeconds(shot.narration), `${title} ${length}: ${shot.narration}`).toBeGreaterThanOrEqual(length === 60 ? 2 : 9.0);
        expect(speechSeconds(shot.narration), `${title} ${length}: ${shot.narration}`).toBeLessThanOrEqual(length === 60 ? 7.5 : 9.5);
      }
      expect(speechSeconds(speakableName(script.shortName))).toBeLessThanOrEqual(2.4);
      expect(script.shots.at(-1)!.narration).toMatch(/ตะกร้า[^ ]*$/);
    }
    // A fact that is also part of the name is not said again.
    const sofa = writeProductClip({ ...input, title: titles[3], facts: ["ปรับนอนได้", "ใช้งานได้หลายแบบ"], lengthSeconds: 10, shotSeconds: 10, presenterIndex: 0 });
    expect(sofa.shots[0].narration.split("ปรับนอนได้").length - 1).toBeLessThanOrEqual(1);
    expect(speechSeconds(sofa.shots[0].narration)).toBeGreaterThanOrEqual(9.0);
  });  it("30 Dec (Cheerlux C10NE Pro): a projector is a table unit; what a product connects to never makes it small", () => {
    for (const title of [
      "Cheerlux C10NE Pro Projector Android 4K Full HD 1080P WiFi6 Netflix Youtube Watch",
      "[ประกันศูนย์] Cheerlux C10NE Pro Mini Projector 1080P โปรเจคเตอร์ ดูหนัง เชื่อมต่อมือถือ",
      "โปรเจคเตอร์ Cheerlux C10NE Pro ฉายภาพ 200 นิ้ว ต่อมือถือ HDMI cable",
      "Cheerlux C10NE Pro โปรเจคเตอร์ 4K Android TV WiFi Bluetooth มินิโปรเจคเตอร์",
      "ลำโพงบลูทูธ เชื่อมต่อมือถือได้ เสียงดี",
      "เครื่องฟอกน้ำ แถมขวด 2 ใบ",
      "Flip Stand Speaker",
      "[12.12 ดีลสุดพิเศษ]Cheerlux C10NE Pro 1080P 900ANSI โปรเจคเตอร์ Netflix การแก้ไขภาพอัตโนมัติ ออโต้โฟกัส Linux WiFi6 รองรับการแชร์หน้าจอมือถือ ตั้งพื้นได้อิสระ MiNi Projector",
      "Wanbo X5 Pro Projector Full HD 4K โปรเจคเตอร์ ความสว่างสูง 1100ANSI Google TV ลำโพง HIFI ASA3.0 ใช้งานอเนกประสงค์",
      "[ผ่อน 0%] Philips เครื่องนวดเท้าอัตโนมัติ Foot Massage กดจุด เครื่องนวดที่บ้าน PPM6331 รับประกัน 2 ปี",
      "【พร้อมส่ง】Philips Water AWH1501 เครื่องทำน้ำอุ่น 4500W ทำความร้อนทันที พร้อมระบบความปลอดภัย เลือกปรับอุณหภูมิได้",
      "Acer OSK221 ลำโพงบลูทูธ คอมพิวเตอร์ เสียง Hi-Fi เบสหนักแน่น Bluetooth 5.4 เชื่อมต่อเร็ว ใช้ได้ทั้งมือถือและโน้ตบุ๊ก ดูหนัง ฟังเพลง",
      "FNKvision กล้องสองเลนส์ IP กลางแจ้ง 8MP การโทรสองทาง สัญญาณเตือนการติดตามมือถือ 360 องศา",
    ]) expect(productSize(title), title).toBe("MEDIUM");
    for (const title of ["ลิปสติก เนื้อแมท", "Lip Tint สีชมพู", "Casio Watch กันน้ำ", "สายชาร์จ USB-C 1 เมตร", "Smartwatch จอ AMOLED", "เคสมือถือ iPhone 15", "Toothbrush ไฟฟ้า", "JisuLife Handheld Fan Life10S พัดลมมือถือ", "[ประกันศูนย์ไทย] จอยเกม Flydigi Apex6 pro จอยเกมส์สำหรับมือถือ"])
      expect(productSize(title), title).toBe("SMALL");
    const clip = writeProductClip({ ...input, title: "Cheerlux C10NE Pro Mini Projector 1080P โปรเจคเตอร์ เชื่อมต่อมือถือ", facts: ["ความละเอียด 1920 x 1080", "ขนาดเครื่อง 20 x 15 x 12 ซม."], lengthSeconds: 60, shotSeconds: 10, presenterIndex: 0 });
    const prompts = clip.shots.map(s => s.prompt).join("\n");
    expect(prompts).not.toContain("SIZE: SMALL");
    expect(prompts).toContain("SIZE: MEDIUM");
    expect(prompts).toContain("real size from the listing: 20");
    expect(prompts.split("\n").filter(l => l.startsWith("SIZE")).join("\n")).not.toContain("1920");
  });  it("30 Dec (job ff96c771): a take saved with a wrong size gets only its size facts brought up to date", () => {
    const title = "[12.12 ดีลสุดพิเศษ]Cheerlux C10NE Pro 1080P 900ANSI โปรเจคเตอร์ Netflix รองรับการแชร์หน้าจอมือถือ MiNi Projector";
    const fresh = writeProductClip({ ...input, title, lengthSeconds: 60, shotSeconds: 10, presenterIndex: 0 }).shots.find(s => s.prompt.includes("PERSON:") && s.prompt.includes("\nSIZE: MEDIUM."))!.prompt;
    const saved = fresh.replace(/^SIZE: MEDIUM\..*$/m, "SIZE: SMALL. A small item at its true real-life size, held in the presenter's hand.")
      .replace(/^SHOT: .*$/m, "SHOT: vertical medium close-up of the presenter from the chest up, face in the upper third, the product held up beside the cheek in the lower third, both sharp. Camera: handheld.");
    const fixed = currentSize(saved, title);
    expect(fixed).not.toContain("SIZE: SMALL");
    expect(fixed).toContain("SIZE: MEDIUM");
    expect(fixed).not.toContain("held up beside the cheek");
    expect(fixed.split("\n").filter(l => !l.startsWith("SIZE") && !l.startsWith("SHOT"))).toEqual(saved.split("\n").filter(l => !l.startsWith("SIZE") && !l.startsWith("SHOT")));
    expect(currentSize(fresh, title)).toBe(fresh);
  });;  it("12 Dec: shows each product at its real size: large ones stand and are pointed at, never held", () => {
    const cases: Array<[string, string]> = [
      ["เครื่องสั่นสลายไขมัน Vibration Plate เครื่องออกกำลังกาย แบบยืน", "LARGE"],
      ["Xiaomi Smart TV A 55 นิ้ว 4K Google TV", "LARGE"],
      ["Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume", "LARGE"],
      ["[รับประกัน 3 ปี] Tpartner Pro II กระเป๋าเดินทางฝาเปิดหน้า Front Open Carry On 20 นิ้ว", "LARGE"],
      ["[12.12 ดีลสุดพิเศษ]Cheerlux C26 1080P HD 900ANSI โปรเจคเตอร์ 16W", "MEDIUM"],
      ["หวีไฟฟ้าสำหรับนวดหนังศีรษะ", "SMALL"],
    ];
    for (const [title, size] of cases) {
      expect(productSize(title), title).toBe(size);
      const script = writeProductClip({ ...input, title, lengthSeconds: 10, shotSeconds: 10, presenterIndex: 0 });
      expect(script.shots[0].prompt).toContain(`SIZE: ${size}.`);
      if (size === "LARGE") {
        expect(script.shots[0].prompt).toMatch(/does not hold or lift it/);
        expect(script.shots[0].prompt).not.toMatch(/lifts the product|held up beside the cheek/);
        expect(script.shots[0].prompt).toMatch(/SHOT: [^\n]*Moving from the first frame/);
        expect(script.shots[0].narration).not.toMatch(/ถือ|หยิบ/);
      }
    }
  });  it("12 Dec (TikTok rules): a large product says its rough size from real numbers only, never a guess", () => {
    expect(sizeToSay("Thames รุ่น BEDDY Sofa Bed โซฟาเบด โซฟาปรับนอนได้ แถมฟรี! หมอน2ใบ")).toBe("ขนาดดูในรายละเอียดสินค้าได้เลย");
    expect(sizeToSay("Tpartner Pro II กระเป๋าเดินทาง ใส่ Laptop 14 นิ้ว ซิปขยาย TSA Lock ล้อ Hinomoto 360° 18/20/24/29 นิ้ว")).toBe("มีขนาด 18 ถึง 29 นิ้ว");
    expect(sizeToSay("โซฟา 3 ที่นั่ง ขนาด 180x80x75 ซม.")).toBe("ขนาดประมาณ 180 คูณ 80 คูณ 75 เซนติเมตร");
    expect(sizeToSay("ที่นอนยางพารา 5 ฟุต")).toBe("ขนาด 5 ฟุต");
    expect(sizeToSay("Xiaomi Smart TV A 55 นิ้ว 4K")).toBe("ขนาด 55 นิ้ว");
    expect(sizeToSay("เครื่องฟอกอากาศ PM2.5 เหมาะสำหรับพื้นที่ไม่เกิน 67 ตร.ม.")).toBe("ขนาดดูในรายละเอียดสินค้าได้เลย");
    const titles = ["Thames รุ่น BEDDY Sofa Bed โซฟาเบด โซฟาปรับนอนได้ แถมฟรี! หมอน2ใบ เหมาะกับคนที่มีพื้นที่จำกัด",
      "Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume นั่งเพลิน นอนสบาย ใช้งานได้หลายแบบ",
      "[รับประกัน 3 ปี] Tpartner Pro II กระเป๋าเดินทางฝาเปิดหน้า Front Open Carry On ใส่ Laptop 14 นิ้ว ซิปขยาย TSA Lock ล้อ Hinomoto 360° 18/20/24/29 นิ้ว",
      "เครื่องสั่นสลายไขมัน Vibration Plate เครื่องออกกำลังกาย แบบยืน", "Xiaomi Smart TV A 55 นิ้ว 4K Google TV"];
    for (const title of titles) for (const length of [10, 30] as const) {
      const script = writeProductClip({ ...input, title, facts: [], lengthSeconds: length, shotSeconds: 10, presenterIndex: 0 });
      expect(script.shots[0].narration, title).toMatch(/ขนาด|55 นิ้ว/);
      for (const shot of script.shots) expect(speechSeconds(shot.narration), shot.narration).toBeGreaterThanOrEqual(9.0);
      for (const shot of script.shots) expect(speechSeconds(shot.narration), shot.narration).toBeLessThanOrEqual(9.5);
      expect(script.shots.at(-1)!.narration).toMatch(/ตะกร้า[^ ]*$/);
    }
    // A backpack is not large and never calls the laptop it holds its size.
    expect(writeProductClip({ ...input, title: "SAMSONITE รุ่น BLAKCE ECO กระเป๋าเป้สะพายหลัง ใส่แล็ปท้อป 15.6 นิ้ว", facts: [], lengthSeconds: 10, shotSeconds: 10 }).shots[0].narration).not.toMatch(/ขนาด 15/);
  });  it("12 Dec: large products are sized against the presenter's body, from real numbers or the usual size of that kind", () => {
    expect(scaleFor("Xiaomi Smart TV A 55 นิ้ว 4K")).toBe("The 55-inch screen is about 120 cm wide, far wider than her shoulders.");
    expect(scaleFor("เครื่องสั่นสลายไขมัน Vibration Plate แบบยืน")).toMatch(/floor platform about 70 cm long.*never a small tray/);
    expect(scaleFor("Solomon โซฟาเบด ปรับนอนได้")).toMatch(/longer than she is tall/);
    expect(scaleFor("โซฟา 3 ที่นั่ง ขนาด 180x80x75 ซม.")).toBe("Its real size is 180 x 80 x 75 cm: longer than she is tall.");
    expect(scaleFor("Tpartner กระเป๋าเดินทาง ใส่ Laptop 14 นิ้ว 18/20/24/29 นิ้ว")).toMatch(/^A 18-inch suitcase is about 46 cm tall, reaching her knee/);
    for (const title of ["เครื่องสั่นสลายไขมัน Vibration Plate เครื่องออกกำลังกาย แบบยืน", "Xiaomi Smart TV A 55 นิ้ว 4K Google TV", "Solomon โซฟาเบด ปรับนอนได้ รุ่น Lume"]) {
      const prompt = writeProductClip({ ...input, title, lengthSeconds: 10, shotSeconds: 10, presenterIndex: 0 }).shots[0].prompt;
      expect(prompt).toContain(scaleFor(title));
      expect(prompt).toMatch(/never miniature, never shrunk to fit her hands or a tabletop; a floor item stands on the floor, never on a table/);
      expect(prompt).toMatch(/exact product \(ตรงปก\)/);
      expect(prompt.length).toBeLessThanOrEqual(1900);
      expect(prompt).toMatch(/SHOT: [^\n]*Moving from the first frame/);
    }
    expect(writeProductClip({ ...input, title: "หวีไฟฟ้าสำหรับนวดหนังศีรษะ BOMIDI", lengthSeconds: 10, shotSeconds: 10, presenterIndex: 0 }).shots[0].prompt).toContain("SIZE: SMALL.");
  });  it("gives every middle scene its own topic", () => {
    const script = writeProductClip({ ...input, lengthSeconds: 60, shotSeconds: 10 });
    const middle = script.shots.slice(1, -1).map(s => s.narration);
    expect(new Set(middle).size).toBe(middle.length);
  });
});
