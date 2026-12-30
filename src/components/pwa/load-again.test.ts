import { describe, expect, it, vi } from "vitest";
import { loadAgainScript } from "./pwa-boot";

function page(answers: Array<string | null>, store = new Map<string, string>()) {
  const asked: unknown[] = [], replace = vi.fn(), reload = vi.fn(), on: Record<string, (e: unknown) => void> = {}, shown: string[] = [];
  const window = { fetch: async (...a: unknown[]) => { asked.push(a); const mark = answers.shift() ?? null; return { headers: { get: (n: string) => n === "x-nextjs-action-not-found" ? mark : null } }; },
    addEventListener: (n: string, f: (e: unknown) => void) => { on[n] = f; } };
  const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  const document = { readyState: "complete", createElement: () => ({ style: {}, setAttribute() {}, remove() {}, textContent: "" }), body: { appendChild: (n: { textContent: string }) => { shown.push(n.textContent); } } };
  new Function("window", "sessionStorage", "location", "document", "setTimeout", loadAgainScript)(window, sessionStorage, { pathname: "/product-clips", search: "?a=1", replace, reload }, document, () => 0);
  return { window, asked, replace, reload, store, on, shown };
}
const settled = (p: Promise<unknown>) => Promise.race([p.then(() => true), new Promise(done => setTimeout(() => done(false), 20))]);

describe("30 Dec: a page left open over a new version", () => {
  it("opens itself anew once, without sending the press again, and then says so", async () => {
    const p = page(["1"]);
    expect(await settled(p.window.fetch("/product-clips", { method: "POST" }))).toBe(false);
    expect(p.replace.mock.calls).toEqual([["/product-clips?a=1"]]);
    expect(p.asked).toHaveLength(1); expect(p.reload).not.toHaveBeenCalled();
    const next = page([], p.store);
    next.on.load({});
    expect(next.asked).toHaveLength(0); expect(next.shown).toHaveLength(1);
    next.on.load({});
    expect(next.shown).toHaveLength(1);
  });
  it("leaves normal answers alone, and never loops", async () => {
    const p = page([null, "1"], new Map([["vf-again", String(Date.now())]]));
    expect(await settled(p.window.fetch("/x"))).toBe(true);
    expect(await settled(p.window.fetch("/x"))).toBe(true);
    expect(p.replace).not.toHaveBeenCalled();
  });
});
