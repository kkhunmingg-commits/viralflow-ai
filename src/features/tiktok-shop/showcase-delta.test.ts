import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import { sellableShowcase } from "./catalog";

const owner = "00000000-0000-4000-8000-0000000000aa";
type Row = Record<string, unknown>;
/** Only what this read uses: the newest-change question, the changed rows, the sellable rows by commission. */
const fakeDb = (rows: Row[]) => ({ from: () => {
  let since = "", after = "", newest = false, whole = false;
  const q: Record<string, unknown> = {
    select() { return q; }, eq() { return q; }, or() { return q; }, gt(c: string, v: string) { if (c === "commission") whole = true; else after = v; return q; },
    gte(_: string, v: string) { since = v; return q; }, order(c: string) { newest = c === "updated_at"; return q; }, range() { return q; }, limit() { return q; },
    then(ok: (v: unknown) => void) {
      const by = (k: string) => (a: Row, b: Row) => a[k]! < b[k]! ? 1 : -1;
      const data = newest ? [...rows].sort(by("updated_at")).slice(0, 1) : whole ? rows.filter(r => Number(r.stock) > 0).sort(by("commission")) : rows.filter(r => String(r.updated_at) >= since && String(r.updated_at) > after);
      ok({ data: data.map(r => ({ ...r })), count: rows.length, error: null });
    },
  };
  return q;
} }) as unknown as SupabaseClient;
const row = (n: number): Row => ({ id: `p${n}`, owner_id: owner, product_id: `${n}`, title: `T${n}`, commission: n, stock: 5, in_showcase: true, updated_at: "2026-12-29T01:00:00Z" });

it("reads the whole showcase once, then only the rows that changed", async () => {
  const rows = [row(1), row(2), row(3)], db = fakeDb(rows);
  const now = Date.parse("2026-12-29T02:00:00Z"), read = () => sellableShowcase(db, owner, { light: true, now });
  const ids = async () => (await read()).map(p => p.id);
  expect(await ids()).toEqual(["p3", "p2", "p1"]);
  // Changed without a new date: not read again, which shows the kept list is used.
  rows[0].title = "not seen"; expect((await read()).find(p => p.id === "p1")?.title).toBe("T1");
  Object.assign(rows[1], { clip_id: "c", commission: 9, updated_at: "2026-12-29T01:30:00Z" });
  const next = await read();
  expect(next.map(p => p.id)).toEqual(["p2", "p3", "p1"]);
  expect(next[0].clip_id).toBe("c");
  expect(next.find(p => p.id === "p1")?.title).toBe("T1");
  // Sold out leaves; another number of products reads everything.
  Object.assign(rows[2], { stock: 0, updated_at: "2026-12-29T01:40:00Z" }); expect(await ids()).toEqual(["p2", "p1"]);
  rows.push(row(4)); expect((await read()).find(p => p.id === "p1")?.title).toBe("not seen");
});
