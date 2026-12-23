import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 23 Dec 2026 (Lucky: Supabase went over the free 5 GB egress three times; "never over it again"). Reading a file out
 * of Supabase Storage costs egress, so new code must read through src/lib/storage-egress.ts (counted toward the
 * cycle's budget) and prefer the copy on the owner's computer. These checks fail the test run when a change adds a
 * direct Storage read, or a player that downloads clips before ▶ is pressed.
 */
const root = process.cwd();
const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
});
const DIRECT_READ = /storage\s*\.from\([^)]*\)\s*\.download\(|\.createSignedUrls?\(/g;

// Direct reads that existed on 23 Dec (older or rare paths). This list may only shrink: move a path to countedDownload
// (or to the computer's local copy) and lower or remove its number.
const KNOWN: Record<string, number> = {
  "src/app/(app)/auto/page.tsx": 1, "src/features/affiliate/library.ts": 1, "src/features/ai-live/presenter-service.ts": 4,
  "src/features/channel-girl/service.ts": 2, "src/features/content-bank/service.ts": 1, "src/features/content-export/service.ts": 2,
  "src/features/drama/service.ts": 2, "src/features/flow-farm/service.ts": 5, "src/features/live-overlay/service.ts": 1,
  "src/features/manual-post/services.ts": 1, "src/features/presenter-studio/service.ts": 1, "src/features/product-links/service.ts": 3,
  "src/features/publishing/services.ts": 1, "src/features/video-provider/finalize.ts": 1, "src/features/video-provider/service.ts": 3,
  "src/features/video-provider/variations.ts": 1, "src/features/video/auto-fal.ts": 2, "src/features/video/critic-service.ts": 1,
  "src/features/video/real-media-master.ts": 1, "src/features/video/services.ts": 3, "src/lib/storage-egress.ts": 1,
};

describe("Supabase free egress guard", () => {
  it("adds no direct Storage download or signed link outside the counted helper", () => {
    const found: Record<string, number> = {};
    for (const file of files(join(root, "src"))) {
      const n = (readFileSync(file, "utf8").match(DIRECT_READ) ?? []).length;
      if (n) found[relative(root, file).split("\\").join("/")] = n;
    }
    const grown = Object.entries(found).filter(([file, n]) => n > (KNOWN[file] ?? 0)).map(([file, n]) => `${file}: ${n} (allowed ${KNOWN[file] ?? 0})`);
    expect(grown, "use countedDownload from src/lib/storage-egress.ts, or the copy on the owner's computer").toEqual([]);
  });
  it("loads no clip video before ▶ is pressed (preload none; library clips go through ClipVideo)", () => {
    const pages = files(join(root, "src/app")).map(f => [relative(root, f), readFileSync(f, "utf8")] as const);
    expect(pages.filter(([, text]) => /<video[^>]*preload="(metadata|auto)"/.test(text)).map(([f]) => f)).toEqual([]);
    expect(pages.filter(([, text]) => /<video[^>]*src=\{`\/api\/library\//.test(text)).map(([f]) => f)).toEqual([]);
  });
  it("keeps the cloud video budget well under the free 5 GB", async () => {
    const text = readFileSync(join(root, "src/features/flow-farm/egress-budget.ts"), "utf8");
    expect(Number(/VIDEO_EGRESS_CAP = ([\d_]+)/.exec(text)?.[1].replace(/_/g, ""))).toBeLessThanOrEqual(2_000_000_000);
  });
});
