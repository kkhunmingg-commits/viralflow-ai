import { describe, expect, it } from "vitest";
import { captionLine } from "./pin-check";

describe("captionLine", () => {
  it("takes the first real line, without hashtags or signs, cut between words", () => {
    expect(captionLine("🔥 ผ้าปูที่นอน KULTHIRA ลาย Clover leaf นุ่มมาก!\n#kulthira #ผ้าปู")).toBe("ผ้าปูที่นอน KULTHIRA ลาย Clover leaf");
    expect(captionLine("สินค้า 🔥\nรองเท้าวิ่ง ONKE Century รุ่นที่ 15 แบรนด์เยอรมัน ใส่สบาย เบามาก ทุกวัน")).toBe("รองเท้าวิ่ง ONKE Century รุ่นที่ 15");
    expect(captionLine("#a #b")).toBe("");
  });
});
