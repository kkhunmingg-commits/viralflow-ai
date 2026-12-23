import { describe, expect, it } from "vitest";
import { defaultPresenterFor, presenterChoiceFor, PRESENTERS, swapPresenter } from "./presenters";
import { writeProductClip } from "./script";

describe("presenters (23 Dec)", () => {
  it("are good-looking, 21 to 24, short enough for the extension's short Meta prompt", () => {
    for (const p of PRESENTERS) {
      expect(p).toMatch(/(pretty|beautiful|gorgeous|lovely|handsome) Thai (wo)?man aged 2[1-4]\b/);
      expect(p).not.toContain(";");
      expect(`PERSON: ${p}`.length).toBeLessThanOrEqual(228);
    }
  });
  it("an account with nothing saved keeps one fixed person; a saved choice or 'random' wins", () => {
    const id = "5b1f4c4e-2d7a-4c1e-9f61-0a7f3b2c9d10";
    expect(defaultPresenterFor(id)).toBe(defaultPresenterFor(id));
    expect(presenterChoiceFor({}, id)).toBe(defaultPresenterFor(id));
    expect(presenterChoiceFor({ [id]: 4 }, id)).toBe(4);
    expect(presenterChoiceFor({ [id]: null }, id)).toBeNull();
  });
  it("swaps one presenter for another in a take, and the voice when the gender changes", () => {
    const script = writeProductClip({ platform: "SHOPEE", link: "https://s.shopee.co.th/x", title: "กระเป๋าสะพายข้าง ผ้าไนลอน กันน้ำ", facts: ["กันน้ำ"], imageCount: 1,
      lengthSeconds: 30, shotSeconds: 10, presenterIndex: 0 });
    for (const shot of script.shots) {
      const swapped = swapPresenter(shot.prompt, 0, 3);
      expect(swapped).not.toContain(PRESENTERS[0]);
      expect(swapped).not.toMatch(/\bfemale\b/);
      if (/^PERSON/m.test(shot.prompt)) expect(swapped).toContain(PRESENTERS[3]);
    }
  });
  it("every person take of one clip names the very same person, word for word", () => {
    for (let seed = 0; seed < 30; seed++) for (const shotSeconds of [8, 10] as const) {
      const script = writeProductClip({ platform: "SHOPEE", link: "https://s.shopee.co.th/x", title: "เครื่องปั่นน้ำผลไม้ พกพา", facts: ["ชาร์จ USB"], imageCount: 1,
        lengthSeconds: shotSeconds === 10 ? 30 : 32, shotSeconds, sceneSeed: seed, variant: seed });
      if (script.presenterIndex == null) continue;
      const people = script.shots.filter(s => /^(PERSON|PRESENTER)\b/m.test(s.prompt));
      for (const s of people) expect(s.prompt).toContain(PRESENTERS[script.presenterIndex]);
    }
  });
});
