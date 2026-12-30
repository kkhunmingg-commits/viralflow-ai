import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { fakeDb } from "@/test/fake-db";
import { COMPUTER_POST_REV } from "@/features/phone-usb/contracts";

// 28 Dec 17:40 (Q RUSS 4ef9ac73 on lunarissie): the shop's other listing of the same coffee was pinned.
const owner = "00000000-0000-4000-8000-000000000041";
const show = (product_id: string, title: string) => ({ owner_id: owner, product_id, title, in_showcase: true });

describe("28 Dec 17:40: a shop's other listings of the same name", () => {
  it("finds them once slogan words are left out, keeps the clip's own leading word in the search, and leaves other products out", async () => {
    const { showcaseTwins, twinQuery } = await import("./service");
    const db = fakeDb({ tiktok_shop_products: [
      show("1734379662168589659", "LIVE Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1 1 ถุง 25 ซอง"),
      show("1729640062232791387", "Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1 1 ถุง 25 ซอง"),
      show("x1", "Q RUSS [แบรนด์คิวรัสส์] ชาไทยปรุงสำเร็จ 1 ถุง"),
      show("c1", "CAMEL เครื่องซักผ้ามินิ ฝาบน 4.5/5.5 kg"), show("c2", "【HOT】CAMEL เครื่องซักผ้ามินิ ฝาบน 7.5/8 kg"), show("c3", "CAMEL พัดลมไอเย็น 20 ลิตร")] });
    const own = "LIVE Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1 1 ถุง 25 ซอง";
    const twins = await showcaseTwins(db, owner, own, "1734379662168589659");
    // The brand's names, the one sharing the longest start first (the phone keeps only those the box fits).
    expect(twins).toEqual(["Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1 1 ถุง 25 ซอง", "Q RUSS [แบรนด์คิวรัสส์] ชาไทยปรุงสำเร็จ 1 ถุง"]);
    expect(twinQuery(own, "Q RUSS กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง", twins!.slice(0, 1))).toBe("LIVE Q RUSS กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง");
    expect(twinQuery(own, "Q RUSS กาแฟ", [])).toBe("Q RUSS กาแฟ");
    expect((await showcaseTwins(db, owner, "CAMEL เครื่องซักผ้ามินิ ฝาบน 4.5/5.5 kg", "c1"))?.[0]).toBe("【HOT】CAMEL เครื่องซักผ้ามินิ ฝาบน 7.5/8 kg");
  });

  it("gives a queued TikTok post its twins when it is handed out, and only to an agent that tells them apart", async () => {
    const now = new Date().toISOString();
    const jobs = [{ id: "qruss", owner_id: owner, clip_id: "v1", platform: "tiktok", account: "lunarissie", status: "QUEUED", caption: "c", live: true, created_at: now,
      product: { title: "LIVE Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1", tiktokId: "1734379662168589659", query: "Q RUSS กาแฟคิวรัสส์" } }];
    const db = fakeDb({
      phone_devices: [{ owner_id: owner, serial: "s1", connected: true, updated_at: now, accounts: { tiktok: ["lunarissie"] } }],
      phone_post_jobs: jobs, product_link_clips: [], flow_clips: [],
      tiktok_shop_products: [show("1734379662168589659", jobs[0].product.title), show("1729640062232791387", "Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1")] });
    const { workerPhoneState } = await import("./service");
    expect((await workerPhoneState(db, owner, 177))?.jobs).toEqual([]);
    const p = jobs[0].product as { twins?: string[]; minRev?: number; query?: string; twinsAt?: string };
    expect(p.twins).toHaveLength(1);
    expect(p.minRev).toBe(178);
    expect(p.query).toBe("LIVE Q RUSS กาแฟคิวรัสส์");
    expect((await workerPhoneState(db, owner, COMPUTER_POST_REV))?.jobs.map(j => j.id)).toEqual(["qruss"]);
  });
});
