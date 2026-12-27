import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
vi.mock("server-only", () => ({}));
const { notePicked, takenProducts } = await import("./rotation");

// A read that finds no clip yet: the clips made moments ago are not seen (the showcase and the rows lag behind).
const empty = () => { const q: Record<string, unknown> = {}; for (const k of ["select", "eq", "in", "is", "like", "limit"]) q[k] = () => q; (q as { then: unknown }).then = (ok: (v: unknown) => void) => ok({ data: [] }); return q; };
const admin = { from: () => empty() } as unknown as SupabaseClient;

describe("28 Dec: three holds handled in one tick get three different products", () => {
  it("a product picked moments ago counts as taken for the next pick", async () => {
    const now = new Date("2026-12-28T01:26:00Z");
    const ranking = ["camel-blender", "jmax", "kulthira"];
    const picks: string[] = [];
    for (let i = 0; i < 3; i++) {
      const taken = await takenProducts(admin, "owner", "plan", now);
      const pick = ranking.find(p => !taken.has(p))!;
      notePicked(pick, now);
      picks.push(pick);
    }
    expect(picks).toEqual(["camel-blender", "jmax", "kulthira"]);
    // 15 minutes on, the database has the clips; the memory forgets them.
    expect((await takenProducts(admin, "owner", "plan", new Date(now.getTime() + 16 * 60_000))).size).toBe(0);
  });
});
