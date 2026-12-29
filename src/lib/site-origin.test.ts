import { execSync } from "node:child_process";
import { afterEach, expect, test, vi } from "vitest";
import { siteOrigin } from "./site-origin";

afterEach(() => vi.unstubAllEnvs());
test("the request's own address, or the public one on the owner's PC", () => {
  expect(siteOrigin({ url: "https://viralflow-ai-ivory.vercel.app/api/x?y=1" })).toBe("https://viralflow-ai-ivory.vercel.app");
  vi.stubEnv("VF_SITE_ORIGIN", "https://luck.tail831301.ts.net/");
  expect(siteOrigin({ url: "https://localhost:3998/api/x" })).toBe("https://luck.tail831301.ts.net");
});
test("no route compares or builds an address from request.url by itself", () => {
  const found = execSync(String.raw`grep -rnE "URL\(request\.url\)\.origin|nextUrl\.origin|, request\.url\)" src/app src/features --include=*.ts --include=*.tsx || true`, { encoding: "utf8" });
  expect(found.split("\n").filter(line => line && !/\.test\.tsx?:/.test(line))).toEqual([]);
});
