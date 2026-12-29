<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Vercel free quota (owner rule, 4 Dec 2026: never exceed it again)

The project runs on Vercel **Hobby (free)**. Usage must stay inside its free limits at all times
(roughly per 30 days: 1M function invocations, 1M CDN requests, 4 h Fluid Active CPU, 360 GB-hrs
provisioned memory, 10 GB functions storage). Going over blocks deploys and can pause the site.
- No polling faster than 30 s from pages, the Chrome extension or PC workers; poll only while the tab is visible.
  Prefer Supabase Realtime or the PC talking to Supabase directly over a loop that calls a Vercel route.
- Every deployment keeps ~1 GB of functions (ffmpeg). Batch changes into few deploys and delete old
  deployments, keeping only the newest 3.
- Never suggest upgrading to Pro or any paid add-on.
- Vercel Hobby allows at most 12 functions per deployment (now 4, ~170 MB each). Never add ffmpeg/ffprobe to
  `outputFileTracingIncludes`: they are traced from their imports and an extra copy splits the build. Do not add per-route `maxDuration`, `memory`
  or `preferredRegion` exports and keep `outputFileTracingIncludes` groups few: each distinct setting adds a function.
  Check before deploying: `vercel build`, then count `find .vercel/output/functions -name '*.func' -type d`.
- Before every deploy: if the change adds polling, a loop, a cron, a function, a large file or anything else that
  could push usage toward the free limits, tell Lucky what the risk is (decision card, in Thai) before deploying.
  `src/vercel-quota-guard.test.ts` fails on the known causes (per-route maxDuration, ffmpeg includes, fast polling).

# Supabase free quota (5 GB egress + 5 GB cached per month, cycle starts on the 14th)

27-28 Dec 2026 went to 480-660 MB a day because checks run by Claude downloaded every clip and polled a run. Going over
restricts the database, which stops posting and the site. Keep a posting day under 130 MB in all.
- Never download whole clips to check them. A finished clip has a picture with one frame per second:
  `video-assets/owner/<owner>/clip-sheets/<final clip id>.jpg` (about 0.2 MB). Without one: the copy on the PC, or else one
  pass over the clip, the result kept. No separate seeks into a signed link: these clips have one keyframe, so each seek
  reads it again and several cost more than the clip.
- Watching a run: at most every 5 minutes, only small columns, never `script` or `script->rotation` of a whole plan each time.
- App code that runs on every tick: select the JSON fields it needs (`shopeeTry:script->shopeeTry`), not `script`; keep lists
  such as the showcase (2,000 rows) in memory and read only what changed.
- Look at Supabase > Usage > "Egress per day" after a change that reads more.
