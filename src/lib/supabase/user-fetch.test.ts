import { expect, it, vi } from "vitest";
import { userFetch } from "./user-fetch";

it("one page view asks who is signed in once; another sign-in, a refusal or a sign-out is always asked", async () => {
  let time = 1000, status = 200;
  const inner = vi.fn(async () => new Response(JSON.stringify({ id: "u" }), { status })), ask = userFetch(inner as never, () => time);
  const user = (token: string) => ask("https://x.supabase.co/auth/v1/user", { method: "GET", headers: { Authorization: `Bearer ${token}` } });
  expect(await (await user("a")).json()).toEqual({ id: "u" });
  expect(await (await user("a")).json()).toEqual({ id: "u" });
  expect(inner).toHaveBeenCalledTimes(1);
  await user("b"); expect(inner).toHaveBeenCalledTimes(2);
  time += 10_001; status = 401;
  expect((await user("a")).status).toBe(401); expect((await user("a")).status).toBe(401);
  expect(inner).toHaveBeenCalledTimes(4);
  status = 200; await user("a");
  await ask("https://x.supabase.co/auth/v1/logout?scope=global", { method: "POST" }); await user("a");
  expect(inner).toHaveBeenCalledTimes(7);
  await ask("https://x.supabase.co/rest/v1/t"); await ask("https://x.supabase.co/rest/v1/t");
  expect(inner).toHaveBeenCalledTimes(9);
});
