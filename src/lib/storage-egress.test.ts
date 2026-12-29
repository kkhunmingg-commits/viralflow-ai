import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { spendShared } = await import("./storage-egress");

const admin = (rpc: (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown }, size = 200_000) => {
  const signed = vi.fn(async () => ({ data: { signedUrl: "https://x/sign" } }));
  return { signed, db: { rpc: async (n: string, a: Record<string, unknown>) => rpc(n, a),
    storage: { from: () => ({ list: async () => ({ data: [{ name: "c.jpg", metadata: { size } }], error: null }), createSignedUrl: signed }) } } as never };
};
describe("30 Dec: the shared counters for the clip check", () => {
  it("count only when the database says so; an error is a no", async () => {
    expect(await spendShared(admin(() => ({ data: true, error: null })).db, "p", 1, 40)).toBe(true);
    expect(await spendShared(admin(() => ({ data: false, error: null })).db, "p", 1, 40)).toBe(false);
    expect(await spendShared(admin(() => ({ data: null, error: { message: "down" } })).db, "p", 1, 40)).toBe(false);
  });
});
