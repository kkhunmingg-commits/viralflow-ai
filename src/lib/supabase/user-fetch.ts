import { createHash } from "node:crypto";

/**
 * 30 Dec (Supabase free log allowance): one page view asked Supabase "who is signed in?" two or three times (layout, page,
 * parts of the page). The same sign-in asked again within 10 seconds gets the same answer. Only a good answer is kept, under
 * a hash of the sign-in, never the sign-in itself.
 */
const KEEP_MS = 10_000;
const answers = new Map<string, { body: string; until: number }>();
export const userFetch = (inner: typeof fetch, now: () => number = Date.now): typeof fetch => async (input, init) => {
  const url = input instanceof Request ? input.url : String(input), method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (!/\/auth\/v1\//.test(url)) return inner(input, init);
  // Signing out, changing or refreshing the sign-in: everything is asked again.
  if (method.toUpperCase() !== "GET") { answers.clear(); return inner(input, init); }
  const sign = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("authorization");
  if (!sign || !/\/auth\/v1\/user$/.test(url)) return inner(input, init);
  const key = createHash("sha256").update(sign).digest("hex"), hit = answers.get(key);
  const json = { status: 200, headers: { "content-type": "application/json" } };
  if (hit && hit.until > now()) return new Response(hit.body, json);
  const response = await inner(input, init);
  if (response.status !== 200) { answers.delete(key); return response; }
  const body = await response.text();
  if (answers.size > 500) answers.clear();
  answers.set(key, { body, until: now() + KEEP_MS });
  return new Response(body, json);
};
