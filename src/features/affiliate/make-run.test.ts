import { describe, expect, it } from "vitest";
import { makeDownTheList, startMessage } from "./make-run";

describe("28 Dec: เริ่ม goes down the list until it has the clips asked for", () => {
  const products = ["sofa (no size)", "bad photo", "mattress (no size)", "mask", "blender", "shirt"];
  const make = async (p: string) => { if (p === "bad photo") throw new Error("NO_USABLE_IMAGE"); };
  it("passes over skipped and failed products", async () => {
    const r = await makeDownTheList(products, 2, p => p.includes("no size"), make);
    expect(r.made).toEqual(["mask", "blender"]);
    expect(r.skipped).toHaveLength(2);
    expect(r.failed).toEqual([{ item: "bad photo", reason: "รูปสินค้าโหลดไม่ได้" }]);
  });
  it("stops after five failures", async () => {
    const r = await makeDownTheList(Array(20).fill("x"), 1, () => false, async () => { throw new Error("SCRIPT_REJECTED"); });
    expect(r.failed).toHaveLength(5);
  });
  it("says plainly when nothing was made", () => {
    const none = startMessage({ made: 0, asked: 1, titles: [], failed: [], skippedNoSize: 3, detail: "" });
    expect(none.warn).toBe(true);
    expect(none.text).toMatch(/^ยังไม่ได้ทำคลิปเลย/);
    expect(none.text).not.toContain("รูปสินค้าโหลดไม่ได้");
  });
});
