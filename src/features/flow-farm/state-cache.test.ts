import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { readStateFile } from "./service";

it("downloads a big state file again only when its version changed, a small one every time", async () => {
  let text = JSON.stringify({ v: 1, pad: "x".repeat(5000) }), etag = "a", downloads = 0;
  const admin = { storage: { from: () => ({ info: async () => ({ data: { etag } }), download: async () => { downloads++; return { data: new Blob([text]), error: null }; } }) } } as unknown as SupabaseClient;
  const read = async () => (await readStateFile<{ v: number }>(admin, "owner/x/big.json"))?.v;
  expect([await read(), await read(), await read(), await read()]).toEqual([1, 1, 1, 1]);
  expect(downloads).toBe(2);
  text = text.replace('"v":1', '"v":2'); etag = "b";
  expect(await read()).toBe(2);
  expect(downloads).toBe(3);
  text = JSON.stringify({ v: 3 }); etag = "c";
  expect(await read()).toBe(3); expect(await read()).toBe(3); expect(await read()).toBe(3);
  expect(downloads).toBe(6);
});
