import type { NextConfig } from "next";

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  process.env.NODE_ENV === "development"
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "worker-src 'self' blob:",
].join("; ");

const nextConfig: NextConfig = {
  // Owner browser sessions, signed queue URLs and local caches are never server artifacts.
  outputFileTracingExcludes: {
    "/*": ["./.runtime/**/*", "./workers/flow-browser/workspace/**/*", "./workers/flow-browser/selectors.json", "./.git/**/*", "./.env", "./.env.*"],
  },
  outputFileTracingIncludes: {
    // Real-media composer: Thai caption font. ffmpeg/ffprobe are traced from their imports (4 Dec: an explicit include doubled
    // them and split the build into more functions than Vercel Hobby allows).
    // The Windows installer embeds the Flow worker and its setup script.
    "/api/flow-installer": ["./workers/flow-browser/*.mjs", "./workers/flow-browser/installer/setup.ps1", "./workers/phone-usb/phone_agent.py"],
    // The installed worker pulls its own files from here (self-update).
    // Drama Studio takes last frames and cuts episodes in this route's background work.
    "/api/flow-worker/[action]": ["./workers/flow-browser/*.mjs", "./workers/flow-browser/installer/setup.ps1", "./workers/phone-usb/phone_agent.py", "./assets/fonts/**"],
    "/drama": ["./assets/fonts/**"],
    // The drama tab lives in the clip page; its buttons move a series on, which may check a shot.
    "/post": ["./assets/fonts/**"],
    "/drama/[id]": ["./assets/fonts/**"],
    // Product clips from a pasted link: opening the tab may cut a finished clip in the background.
    "/product-clips/affiliate": ["./assets/fonts/**"],
  },
  // 25 Dec (Vercel Hobby free CPU): the posting host off Vercel runs the same app from a standalone build (Docker).
  ...(process.env.VF_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  poweredByHeader: false,
  // 9 Dec (Lucky): unused and duplicate pages were removed; old links and bookmarks land on the page that does the job now.
  async redirects() {
    const to = (destination: string, ...sources: string[]) => sources.flatMap(source => [
      { source, destination, permanent: false }, { source: `${source}/:path*`, destination, permanent: false }]);
    return [
      { source: "/product-clips", destination: "/product-clips/affiliate", permanent: false },
      ...to("/product-clips/affiliate", "/product-clips/tiktok", "/product-radar", "/recommendations", "/categories", "/commerce"),
      ...to("/post", "/girl", "/library", "/creative-studio", "/video-factory", "/compliance"),
      ...to("/auto", "/dashboard", "/auto-mode", "/learning", "/growth", "/operations"),
      ...to("/profile", "/settings"),
      ...to("/publishing", "/publisher"),
    ];
  },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
      ],
    }, {
      // The browser must always re-check the service worker so fixes reach installed phones.
      source: "/sw.js",
      headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Content-Type", value: "application/javascript; charset=utf-8" }],
    }, {
      // Only AI LIVE Lite may contact its fixed loopback companion (8786: 8766 is taken by IQSuperTrade).
      source: "/ai-live/lite",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy.replace(
          "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
          "connect-src 'self' https://*.supabase.co wss://*.supabase.co http://127.0.0.1:8786",
        ) },
        { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=()" },
      ],
    }];
  },
  // TypeScript is a separate required quality gate (`pnpm typecheck`). This
  // avoids Next spawning a duplicate checker in restricted build runners.
  typescript: { ignoreBuildErrors: true },
  experimental: {
    // Product photos uploaded with a pasted link (resized in the browser first; Vercel caps a request at 4.5 MB).
    serverActions: { bodySizeLimit: "4mb" },
    cpus: 1,
    workerThreads: true,
    // 29 Dec: the copy on the owner's PC sits behind a slow relay; a stylesheet that got lost there left a page without any
    // styling. The styles then come inside the page itself. Vercel keeps separate, cached files.
    ...(process.env.VF_STANDALONE === "1" ? { inlineCss: true } : {}),
  },
};

export default nextConfig;

