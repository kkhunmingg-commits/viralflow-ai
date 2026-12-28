import { describe, expect, it } from "vitest";
import { factsFromTitle } from "@/features/tiktok-shop/items";
import { fillLine, shorten, speakableName, writeProductClip } from "./script";

/** A number left without the unit that followed it in the title. */
const orphan = (line: string) => /(?:^| )(?:18|24)(?! ช่อง)(?: |$)/.test(line);

describe("a cut never leaves a number without its unit", () => {
  it("shorten, fillLine and the spoken name keep '18 ช่อง' together", () => {
    for (let max = 6; max < 40; max++) expect(orphan(shorten("เปิดกว้าง 180° 18 ช่องจัดเก็บ", max)), `max ${max}`).toBe(false);
    const line = "กระเป๋า เปิดกว้าง 180° 18 ช่องจัดเก็บ ใส่ของได้เยอะมากจริง ๆ";
    for (let max = 1; max < 9; max += 0.25) expect(orphan(fillLine(line, 10, [], "", "", { min: 0, max })), `max ${max}`).toBe(false);
    for (let s = 0.5; s < 5; s += 0.25) expect(orphan(speakableName("กระเป๋า 18 ช่องจัดเก็บ", s)), `${s} s`).toBe(false);
  });
  it("in every clip length, for the title that was cut", () => {
    const title = "BAGSMART กระเป๋าเครื่องสำอาง เปิดกว้าง 180° 18 ช่องจัดเก็บ";
    for (const [lengthSeconds, shotSeconds] of [[10, 10], [16, 8], [30, 10], [60, 10]] as const)
      for (let variant = 0; variant < 12; variant++) {
        const s = writeProductClip({ platform: "TIKTOK", link: "x", imageCount: 1, shotSeconds, variant, title, facts: factsFromTitle(title, 6), lengthSeconds });
        for (const shot of s.shots) expect(orphan(shot.narration), shot.narration).toBe(false);
      }
  });
});
