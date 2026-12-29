import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { spendShared, countedSignedLink } = await import("./storage-egress");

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
  it("a link is signed only after the file's real size fits the day budget and the cycle's video budget", async () => {
    const seen: string[] = [];
    const ok = admin((_n, a) => { seen.push(`${a.p_period}:${a.p_bytes}`); return { data: true, error: null }; });
    expect(await countedSignedLink(ok.db, "video-assets", "owner/o/clip-sheets/c.jpg", 600_000, { period: "meta-check-bytes-d", cap: 10 })).toBe("https://x/sign");
    expect(seen[0]).toBe("meta-check-bytes-d:200000");
    expect(seen).toHaveLength(2);
    const dayFull = admin((_n, a) => ({ data: a.p_period !== "meta-check-bytes-d", error: null }));
    expect(await countedSignedLink(dayFull.db, "video-assets", "owner/o/clip-sheets/c.jpg", 600_000, { period: "meta-check-bytes-d", cap: 10 })).toBeNull();
    expect(dayFull.signed).not.toHaveBeenCalled();
    const cycleFull = admin((_n, a) => ({ data: a.p_period === "meta-check-bytes-d", error: null }));
    expect(await countedSignedLink(cycleFull.db, "video-assets", "owner/o/clip-sheets/c.jpg", 600_000, { period: "meta-check-bytes-d", cap: 10 })).toBeNull();
    const big = admin(() => ({ data: true, error: null }), 900_000);
    expect(await countedSignedLink(big.db, "video-assets", "owner/o/clip-sheets/c.jpg", 600_000, { period: "meta-check-bytes-d", cap: 10 })).toBeNull();
    expect(big.signed).not.toHaveBeenCalled();
  });
});
