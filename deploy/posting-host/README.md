# Posting host (second, free host for posting calls)

25 Dec 2026, Vercel Hobby free CPU. The website stays on Vercel (pages, sign-in, OAuth callbacks). The PC workers, their
phone posts and their Chrome extensions can send their posting calls (`/api/flow-worker/*`, `/api/social-post/browser`)
to a Render Free web service that runs this same app. The server's background ticks (schedules, rotation, product
clips) then run there too.

**Since 28 Dec 2026 the host is the owner's own PC** (Render asked for a payment card); see "On the owner's PC" below.

## Branches

- `claude/pc-live`: every fix goes here. The PC takes it by itself within minutes, and all computers' workers and phone
  agents update from the PC. Vercel does not build it (`vercel.json`), so a push costs nothing there.
- `claude/project-thread-s1uqs1-web`: what Vercel runs (web pages, sign-in, the fallback). Once or twice a day it is moved
  up to `claude/pc-live`: `git push origin origin/claude/pc-live:claude/project-thread-s1uqs1-web`. Nothing is pushed to
  it alone, except `host.json`, which the computers read from this branch.
- Move Vercel up at once when a change touches a web page, or changes how saved runs, clips or phone jobs are read: while
  the PC is off, Vercel's older copy does the round work.

## On the owner's PC

- Public address `https://luck.tail831301.ts.net` (Tailscale Funnel, free plan), only `/api/flow-worker` and
  `/api/social-post/browser`; the app runs on `127.0.0.1:3999` with `VF_POSTING_ONLY=1`, so pages answer 404
  on that copy (the website is a second copy, see below).
- `D:\vf-host`: runner, `post.env` (secrets, never in the repo), `current.txt` (the live build folder), logs. The logon
  task "ViralFlow Post Host" starts it; it needs someone signed in to Windows.
- `D:\vf-builds\<commit>`: one permanent folder per build. Never move or rename one: pnpm's links are full paths.
- `update-host.mjs` (task "ViralFlow Post Host Update", every 5 minutes) builds, tests and swaps in each new commit of
  `claude/pc-live`, and goes back to the old one when the new one fails. The task runs the copy in `D:\vf-host`; that
  copy does not update itself. What it did is in `D:\vf-host\update.log`.
- `drain.mjs` (loaded by `start-post.cmd` with `node --import file:///D:/vf-host/drain.mjs`) lets the old copy finish before
  a swap: after 5 seconds without requests or database calls (or 5 minutes at most) it takes no new requests, finishes the
  open ones and their `after()` work, and stops.
- **Turn the self-update off:** create an empty file `D:\vf-host\OFF`. Delete it to turn it on again. To remove it for
  good, delete the task.
- Cloudflare WARP on that PC blocks Tailscale unless `tailscale.com`, `*.tailscale.com` and the Singapore and Hong Kong
  relay addresses are excluded in WARP.

### The website on the owner's PC (since 29 Dec 2026)

Vercel paused the project (Hobby CPU limit, HTTP 402 `DEPLOYMENT_DISABLED`), so the owner chose to serve the pages from the
PC too, open to every machine, behind the normal sign-in.

- `web-host.mjs` runs a second copy of the live build on `127.0.0.1:3998` with pages on (`VF_POSTING_ONLY=0`). It is a
  separate process: the posting copy on 3999 is never touched. Task "ViralFlow Web Host" (at logon) starts
  `D:\vf-host\web\run-web-hidden.vbs`. Its folder is `D:\vf-host\web` (`site.txt` = the public address, `web.log`, `web.pid`).
  Its command lines must not match the patterns `restartLive()` stops (`--env-file=D:\vf-host\post.env`, `start-post.cmd`).
- It follows `current.txt`: after a swap it drains (`drain.mjs`) and starts the new build.
- Funnel: `/` goes to 3998; `/api/flow-worker` and `/api/social-post/browser` still go to 3999.
- `VF_SITE_ORIGIN` holds the public address: behind the Funnel, Next only sees `localhost:3998` in `request.url`. Routes use
  `siteOrigin(request)` (`src/lib/site-origin.ts`) for origin checks and redirects, never `request.url` itself.
- Google sign-in needs `https://luck.tail831301.ts.net/auth/callback` in Supabase, Authentication, URL Configuration.
- The PC has no TikTok or Gemini keys, so connecting a TikTok account through TikTok's API does not work on this copy.
- **Off:** an empty file `D:\vf-host\web\OFF`; to close the public address, remove the Funnel's `/` path.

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

`.github/workflows/posting-host-image.yml` builds `ghcr.io/kkhunmingg-commits/viralflow-ai:latest` (public repo:
free minutes, free public package, newest 3 versions kept). It runs only when the repository variable
`POSTING_HOST_IMAGE` is `1`, or by hand. With the Render deploy hook saved as secret `RENDER_DEPLOY_HOOK`, each new image
is deployed there.

## Render service (Free)

New > Web Service > Existing image `ghcr.io/kkhunmingg-commits/viralflow-ai:latest`, instance type Free, region
Singapore, health check path `/login`. No payment method: going over a limit suspends the service, it never bills.

Environment (the same values as on Vercel; nothing else is needed for the posting calls):
`APP_ENV`, `APP_URL` (the Vercel address), `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_SECRET_KEY`, `FLOW_WORKER_TOKEN`, `FLOW_WORKER_OWNER_ID`, and the keys the background ticks use (TikTok,
Gemini/Google AI) copied from Vercel.

## Home network door (30 Dec 2026)

The Funnel's public addresses stopped answering (connect times out, from home and from outside), and the owner does not want
another service in between. `lan-door.mjs` lets computers on the owner's home network reach the same address straight on
this PC: `https://luck.tail831301.ts.net` on `<home address>:443`, with the certificate Tailscale issues for the PC, split
over 3998/3999 like the Funnel. Nothing else changes: same address, same sign-in, same worker programs.

- PC: `D:\vf-host\lan\lan.txt` holds the name of the PC's network card ("Ethernet"); the door follows its address. Task
  "ViralFlow Home Door" at logon, restarts on failure. Off switch: a file `D:\vf-host\lan\OFF`. One inbound firewall rule,
  "ViralFlow Home Door": TCP 443, that card, remote `LocalSubnet` only.
- Computer at home: `home-way.cmd` (run as administrator) looks for the PC on
  the home network, checks its certificate, then writes one line in the hosts file. When the router gives the PC another
  address, that computer cannot open the site until the file is run again.
  `home-way-off.cmd` takes it out again: needed when that computer is used away from home.
- It does not help phones on Wi-Fi (no hosts file) or people elsewhere. A phone on this PC's cable uses `localhost:3000`.
- Never open this port on the router.

## Fewer Supabase calls from the PC (30 Dec 2026)

Supabase's free log allowance is 1 GB a month and every call writes log lines. On the PC both server copies therefore keep the
state files that decide no post in memory (a fixed list; the plans, their stop, `clip-engine.json` and claims are always read fresh) (`src/features/flow-farm/state-memory.ts`) with one stamp per file in `D:\vf-host\state-stamps`;
deleting that folder is safe. A change made from another server (Vercel) is seen within 3 minutes. Each copy writes a
`[supabase-calls]` line about every 10 minutes in its own log: how many calls, by table or file kind.
The every-minute database job `tick_post_account_automation` (no schedules, no code uses it) is paused; to turn it on again:
`select cron.alter_job(1, active := true);`

## Pages left open while a new version goes live

A press on a page from the version before is not known to the new one, and nothing runs. The page opens itself anew once and
asks for the press again (`src/components/pwa/pwa-boot.tsx`); a press is never repeated by itself.
