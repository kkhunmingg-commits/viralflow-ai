import type { SupabaseClient } from "@supabase/supabase-js";

export type Row = Record<string, unknown>;
const at = (row: Row, path: string): unknown => {
  const parts = path.split(/->>?/);
  let v: unknown = row;
  for (const p of parts) v = v && typeof v === "object" ? (v as Row)[p] : undefined;
  return path.includes("->>") && v !== undefined && v !== null && typeof v !== "string" ? (typeof v === "object" ? JSON.stringify(v) : String(v)) : v;
};
/** A small in-memory PostgREST: the filters this code uses, with their real meaning. */
export function fakeDb(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const rows = (tables[table] ??= []);
      const tests: Array<(r: Row) => boolean> = [];
      let cols = "*", head = false, single = false, limit = Infinity, update: Row | null = null;
      const q: Record<string, unknown> = {
        select(c = "*", o?: { head?: boolean }) { cols = c; head = !!o?.head; return q; },
        eq(p: string, v: unknown) { tests.push(r => at(r, p) === v); return q; },
        neq(p: string, v: unknown) { tests.push(r => at(r, p) !== v); return q; },
        in(p: string, v: unknown[]) { tests.push(r => v.includes(at(r, p))); return q; },
        is(p: string, v: null) { tests.push(r => (at(r, p) ?? null) === v); return q; },
        not(p: string, _op: string, v: null) { tests.push(r => (at(r, p) ?? null) !== v); return q; },
        gt(p: string, v: string) { tests.push(r => String(at(r, p) ?? "") > v); return q; },
        gte(p: string, v: string) { tests.push(r => String(at(r, p) ?? "") >= v); return q; },
        lt(p: string, v: string) { tests.push(r => String(at(r, p) ?? "") < v); return q; },
        lte(p: string, v: string) { tests.push(r => String(at(r, p) ?? "") <= v); return q; },
        like(p: string, v: string) { const re = new RegExp(`^${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`); tests.push(r => re.test(String(at(r, p) ?? ""))); return q; },
        ilike(p: string, v: string) { const re = new RegExp(`^${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "is"); tests.push(r => re.test(String(at(r, p) ?? ""))); return q; },
        or(expr: string) {
          const alts = expr.split(",").map(a => { const m = a.match(/^(.+?)\.(not\.)?(is|eq|neq)\.(.+)$/)!; return { p: m[1], not: !!m[2], op: m[3], v: m[4] }; });
          tests.push(r => alts.some(a => { const x = at(r, a.p) ?? null; const hit = a.op === "is" ? x === null : a.op === "eq" ? String(x) === a.v : String(x) !== a.v; return a.not ? !hit : hit; }));
          return q;
        },
        order() { return q; }, range() { return q; },
        limit(n: number) { limit = n; return q; },
        maybeSingle() { single = true; return q; }, single() { single = true; return q; },
        update(v: Row) { update = v; return q; },
        insert(v: Row | Row[]) { rows.push(...(Array.isArray(v) ? v : [v])); return q; },
        then(ok: (v: unknown) => void) {
          const hits = rows.filter(r => tests.every(t => t(r))).slice(0, limit);
          if (update) { for (const r of hits) Object.assign(r, update); }
          const pick = (r: Row) => {
            if (cols === "*") return r;
            const out: Row = {};
            for (const c of cols.split(",")) { const [alias, path] = c.includes(":") ? c.split(":") : [c.replace(/^.*->>?/, ""), c]; out[alias] = at(r, path); }
            return out;
          };
          const data = hits.map(pick);
          ok({ data: head ? null : single ? (data[0] ?? null) : data, count: hits.length, error: null });
        },
      };
      return q;
    },
    storage: { from: () => ({ list: async () => ({ data: [] }) }) },
  } as unknown as SupabaseClient;
}

