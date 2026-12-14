import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 4 Dec 2026 (owner rule): ViralFlow must stay inside Vercel Hobby's free quota. These checks fail the test run
 * before a change that would split the build past 12 functions or bring back the every-few-seconds polling.
 */
const root = process.cwd();
const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
});
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("Vercel Hobby quota guard", () => {
  it("has no per-route maxDuration / memory / preferredRegion (each one adds a Vercel function)", () => {
    const offenders = files(join(root, "src/app")).filter(f => /export const (maxDuration|memory|preferredRegion)\b/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
  it("does not add ffmpeg/ffprobe to outputFileTracingIncludes (a second copy splits the build)", () => {
    expect(read("next.config.ts")).not.toMatch(/node_modules\/(ffmpeg|ffprobe)-static/);
  });
  it("keeps page polling at 60 s or slower", () => {
    // 14 Dec: 60 s (Fluid Active CPU on the new free account was on course for ~10 h a month against 4 h).
    const fast = Number(/FAST_MS = (\d+)/.exec(read("src/components/live-refresh.tsx"))?.[1]);
    expect(fast).toBeGreaterThanOrEqual(60_000);
  });
  it("keeps the Flow worker's queue check at 3 minutes or slower, whatever farm.env says", () => {
    const min = Number(/watchSeconds: Math\.max\((\d+),/.exec(read("workers/flow-browser/farm.mjs"))?.[1]);
    expect(min).toBeGreaterThanOrEqual(180);
  });
  it("does not prefetch the menu links (every page re-render prefetched each one: a function call per link)", () => {
    for (const f of ["src/components/sidebar-nav.tsx", "src/components/mobile-nav.tsx", "src/components/clip-studio-tabs.tsx"]) {
      expect(read(f)).toMatch(/prefetch=\{false\}/);
    }
  });
  it("keeps the extension's background alarms at 1 minute or slower", () => {
    // Alarms are created through ensureAlarm(name, minutes) since 1.8.1; a literal period still counts.
    const periods = [...read("workers/flow-browser/extension.mjs").matchAll(/(?:periodInMinutes: |ensureAlarm\("[^"]+", )([\d.]+)/g)].map(m => Number(m[1]));
    expect(periods.length).toBeGreaterThan(0);
    expect(Math.min(...periods)).toBeGreaterThanOrEqual(1);
  });
});
