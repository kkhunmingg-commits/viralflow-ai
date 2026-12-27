# Posting host (second, free host for posting calls)

25 Dec 2026, Vercel Hobby free CPU. The website stays on Vercel (pages, sign-in, OAuth callbacks). The PC workers, their
phone posts and their Chrome extensions can send their posting calls (`/api/flow-worker/*`, `/api/social-post/browser`)
to a Render Free web service that runs this same app. The server's background ticks (schedules, rotation, product
clips) then run there too.

## How it is switched

- Vercel env `POSTING_HOST` = the Render origin, e.g. `https://viralflow-post.onrender.com` (optional
  `POSTING_HOST_OWNERS` = comma-separated account ids to move only those accounts). Redeploy Vercel.
- Every PC worker learns it on its next update check (at most 20 minutes) through `/api/flow-worker/worker-files`
  (still on Vercel), and tells its Chrome extension through `http://127.0.0.1:47391/post-host`.
- Or, with no Vercel deploy (also while Vercel is paused): put the Render origin in `deploy/posting-host/host.json`
  (`{ "postHost": "https://….onrender.com" }`) on the production branch; it wins over `POSTING_HOST`. Workers read it on
  each update check (at most 20 minutes) and then also update themselves from the Render host.
- Back to Vercel: set `host.json` back to `""` and remove `POSTING_HOST` and redeploy. Workers move back within 20 minutes. A host that does not answer
  (asleep for more than 90 s, down, suspended) sends each computer's calls back to Vercel by itself for 10 minutes.

## Image

`.github/workflows/posting-host-image.yml` builds `ghcr.io/kkhunmingg-commits/viralflow-ai-posting:latest` (public repo:
free minutes, free public package, newest 3 versions kept). It runs only when the repository variable
`POSTING_HOST_IMAGE` is `1`, or by hand. With the Render deploy hook saved as secret `RENDER_DEPLOY_HOOK`, each new image
is deployed there.

## Render service (Free)

New > Web Service > Existing image `ghcr.io/kkhunmingg-commits/viralflow-ai-posting:latest`, instance type Free, region
Singapore, health check path `/login`. No payment method: going over a limit suspends the service, it never bills.

Environment (the same values as on Vercel; nothing else is needed for the posting calls):
`APP_ENV`, `APP_URL` (the Vercel address), `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_SECRET_KEY`, `FLOW_WORKER_TOKEN`, `FLOW_WORKER_OWNER_ID`, and the keys the background ticks use (TikTok,
Gemini/Google AI) copied from Vercel.
