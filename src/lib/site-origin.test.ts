import { execSync } from "node:child_process";
import { afterEach, expect, test, vi } from "vitest";
import { siteOrigin } from "./site-origin";

afterEach(() => vi.unstubAllEnvs());
test("the request's own address, or the public one on the owner's PC", () => {
  expect(siteOrigin({ url: "https://viralflow-ai-ivory.vercel.app/api/x?y=1" })).toBe("https://viralflow-ai-ivory.vercel.app");
  vi.stubEnv("VF_SITE_ORIGIN", "https://luck.tail831301.ts.net/");
  expect(siteOrigin({ url: "https://localhost:3998/api/x" })).toBe("https://luck.tail831301.ts.net");
});
test("the phone on the USB cable stays on localhost; any other Host gets the public address", () => {
  const from = (host: string) => siteOrigin({ url: "https://localhost:3998/auth/callback", headers: new Headers({ host }) });
  vi.stubEnv("VF_SITE_ORIGIN", "https://luck.tail831301.ts.net");
  expect(from("localhost:3998")).toBe("http://localhost:3998");
  expect(from("localhost:3000")).toBe("http://localhost:3000");
  for (const host of ["luck.tail831301.ts.net", "evil.example", "localhost:3998.evil.example", "localhost:3999"]) expect(from(host)).toBe("https://luck.tail831301.ts.net");
  expect(siteOrigin({ url: "https://localhost:3998/x", headers: new Headers({ host: "localhost:3998", "x-forwarded-host": "luck.tail831301.ts.net" }) })).toBe("https://luck.tail831301.ts.net");
});
test("no route compares or builds an address from request.url by itself", () => {
  const found = execSync(String.raw`grep -rnE "URL\(request\.url\)\.origin|nextUrl\.origin|, request\.url\)" src/app src/features --include=*.ts --include=*.tsx || true`, { encoding: "utf8" });
  expect(found.split("\n").filter(line => line && !/\.test\.tsx?:/.test(line))).toEqual([]);
});
