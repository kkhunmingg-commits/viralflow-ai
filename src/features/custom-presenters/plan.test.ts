import { describe, expect, it } from "vitest";
import { customChoice, customIdOf, DESCRIPTION_MAX, describePresenter, presenterValueFor, samplePrompt, sampleVerdict } from "./plan";
import { swapPresenterText, PRESENTERS } from "@/features/product-links/presenters";
import { writeProductClip } from "@/features/product-links/script";

const look = { type: "HALF_INDIAN", hair: "CHESTNUT", style: "LONG_WAVY", skin: "WHEAT", age: 28 } as const;

describe("made presenters (24 Dec)", () => {
  it("describes her the same way every time, short and without a ';'", () => {
    const a = describePresenter(look, "Mild"), b = describePresenter(look, "Mild");
    expect(a).toBe(b);
    expect(a).toContain("half-Thai half-Indian woman aged 28");
    expect(a).toContain("chestnut brown long wavy hair");
    expect(a).not.toMatch(/[;"]/);
    expect(a.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });
  it("puts her words first in the sample, with a Thai line", () => {
    const prompt = samplePrompt(describePresenter(look, "Mild"));
    expect(prompt.startsWith(`PERSON: ${describePresenter(look, "Mild")}.`)).toBe(true);
    expect(prompt).toMatch(/ภาษาไทย/);
    expect(prompt.length).toBeLessThan(1900);
  });
  it("judges the sample from its clip row only", () => {
    expect(sampleVerdict({ status: "GENERATING", error: null, storage_path: null, width: null, height: null, duration_seconds: null }).status).toBe("MAKING");
    expect(sampleVerdict({ status: "READY", error: null, storage_path: "owner/x/flow-clips/a.mp4", width: 720, height: 1280, duration_seconds: 8 }).status).toBe("PASSED");
    expect(sampleVerdict({ status: "READY", error: null, storage_path: "owner/x/flow-clips/a.mp4", width: 720, height: 1280, duration_seconds: 2 }).status).toBe("FAILED");
    expect(sampleVerdict({ status: "FAILED", error: "FLOW_REPORTED_FAILURE", storage_path: null, width: null, height: null, duration_seconds: null }).status).toBe("FAILED");
  });
  it("offers a made presenter as C:<id> in the account's select", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    expect(customIdOf(customChoice(id))).toBe(id);
    expect(customIdOf("C:nope")).toBeNull();
    expect(presenterValueFor({ list: [{ id, name: "Mild" }], saved: { acc: id } }, "acc", 2)).toBe(customChoice(id));
    expect(presenterValueFor({ list: [], saved: { acc: id } }, "acc", 2)).toBe("2");
  });
  it("a product clip of an account with a made presenter shows her words in every person take", () => {
    const words = describePresenter(look, "Mild");
    const script = writeProductClip({ platform: "TIKTOK", link: "https://vt.tiktok.com/x", title: "กระเป๋าสะพายข้าง หนัง PU", facts: ["มีช่องซิป"], imageCount: 1,
      lengthSeconds: 16, variant: 3, presenterText: words, sceneSeed: 7 });
    expect(script.presenterText).toBe(words);
    expect(script.presenterIndex).toBeNull();
    const person = script.shots.filter(s => /^(PERSON|PRESENTER)\b/m.test(s.prompt));
    expect(person.length).toBeGreaterThan(0);
    for (const shot of person) { expect(shot.prompt).toContain(words); expect(shot.prompt).toContain("aged about 28"); expect(shot.prompt).not.toContain("never older"); }
  });
  it("swaps a built-in presenter for a made one in a waiting take, age line included", () => {
    const script = writeProductClip({ platform: "TIKTOK", link: "https://vt.tiktok.com/x", title: "กระเป๋าสะพายข้าง หนัง PU", facts: [], imageCount: 1,
      lengthSeconds: 16, presenterIndex: 0, sceneSeed: 7 });
    const shot = script.shots.find(s => s.prompt.includes(PRESENTERS[0]))!;
    const words = describePresenter(look, "Mild");
    const swapped = swapPresenterText(shot.prompt, PRESENTERS[0], words);
    expect(swapped).toContain(words);
    expect(swapped).not.toContain(PRESENTERS[0]);
    expect(swapped).not.toContain("never older");
  });
});
