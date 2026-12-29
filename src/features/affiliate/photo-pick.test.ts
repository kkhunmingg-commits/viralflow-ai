import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const files = new Map<string, unknown>();
vi.mock("@/features/flow-farm/service", () => ({
  readStateFile: async (_a: unknown, path: string) => structuredClone(files.get(path) ?? null),
  saveStateFile: async (_a: unknown, path: string, value: unknown) => { files.set(path, structuredClone(value)); },
}));
const ranked = (id: string, extra = {}) => ({ product: { product_id: id, title: `สินค้า ${id} เซ็ต 2 ชิ้น`, product_url: `https://shop.tiktok.com/view/product/${id}`, image_url: `https://p16-oec-sg.ibyteimg.com/tos/${id}-cover.jpeg`, ...extra }, clipStatus: null });
let ranking = [ranked("111"), ranked("222")];
vi.mock("./auto", () => ({ affiliateRanking: async () => ranking, needsClip: () => true }));

const { claimPhotoWork, reportPhotoWork, pickedPhotos, pickVerdict, pickQuestion, PHOTO_PICK, setPhotoPickForTest } = await import("./photo-pick");
const OWNER = "79a1dabd-d076-45e4-bd5f-b4edffd75c13", admin = {} as never;
const now = new Date("2026-12-30T05:00:00Z");
const img = (n: string) => `https://p16-oec-sg.ibyteimg.com/tos/${n}.jpeg`;

describe("30 Dec: Meta AI picks the plainest listing photo (off until proven)", () => {
  beforeEach(() => { files.clear(); ranking = [ranked("111"), ranked("222")]; setPhotoPickForTest(true); });
  it("is off: nothing is opened and the cover alone is used", async () => {
    setPhotoPickForTest(false);
    expect(PHOTO_PICK).toBe(false);
    expect(await claimPhotoWork(admin, OWNER, now)).toBeNull();
    expect(await pickedPhotos(admin, OWNER, "111", img("111-cover"), now)).toEqual([img("111-cover")]);
  });
  it("reads one page at a time, then has Meta pick; the picked photo goes first, the cover second", async () => {
    const page = await claimPhotoWork(admin, OWNER, now);
    expect(page).toEqual({ kind: "page", productId: "111", url: "https://shop.tiktok.com/view/product/111" });
    expect(await claimPhotoWork(admin, OWNER, now)).toBeNull(); // one at a time
    await reportPhotoWork(admin, OWNER, { kind: "page", productId: "111", images: [img("a"), img("b"), "https://evil.example/x.jpg", img("a")] }, now);
    const pick = await claimPhotoWork(admin, OWNER, now);
    expect(pick).toMatchObject({ kind: "pick", productId: "111", urls: [img("111-cover"), img("a"), img("b")] });
    expect(pick && "question" in pick && pick.question).toContain("exactly the variant and the number of pieces");
    await reportPhotoWork(admin, OWNER, { kind: "pick", productId: "111", reply: "Picture 3 shows the set alone. PHOTO-3" }, now);
    expect(await pickedPhotos(admin, OWNER, "111", img("111-cover"), now)).toEqual([img("b"), img("111-cover")]);
    // the product is never opened again; the next ranked one is
    expect(await claimPhotoWork(admin, OWNER, now)).toMatchObject({ kind: "page", productId: "222" });
  });
  it("NONE or an unclear answer keeps the cover", async () => {
    await claimPhotoWork(admin, OWNER, now);
    await reportPhotoWork(admin, OWNER, { kind: "page", productId: "111", images: [img("a")] }, now);
    // one more photo only: nothing to pick, the cover stays
    expect(await pickedPhotos(admin, OWNER, "111", img("111-cover"), now)).toEqual([img("111-cover")]);
    expect(pickVerdict("PHOTO-NONE", 3)).toBeNull();
    expect(pickVerdict("PHOTO-7", 3)).toBeNull();
    expect(pickVerdict("I like 2. PHOTO- **2**", 3)).toBe(1);
    expect(pickQuestion('a "b"\nc', 3)).toContain('Listing name: "a b c"');
  });
  it("a sign-in or check page stops all page reading for a day", async () => {
    await claimPhotoWork(admin, OWNER, now);
    await reportPhotoWork(admin, OWNER, { kind: "page", productId: "111", wall: true }, now);
    expect(await claimPhotoWork(admin, OWNER, new Date(now.getTime() + 60 * 60_000))).toBeNull();
    expect(await claimPhotoWork(admin, OWNER, new Date(now.getTime() + 25 * 60 * 60_000))).toMatchObject({ kind: "page", productId: "222" });
  });
  it("opens at most 30 pages a Bangkok day", async () => {
    ranking = Array.from({ length: 40 }, (_, i) => ranked(String(1000 + i)));
    let opened = 0;
    for (let i = 0; i < 40; i++) {
      const w = await claimPhotoWork(admin, OWNER, now);
      if (!w) break;
      opened++;
      await reportPhotoWork(admin, OWNER, { kind: "page", productId: w.productId, images: [] }, now);
    }
    expect(opened).toBeLessThanOrEqual(30);
  });
});
