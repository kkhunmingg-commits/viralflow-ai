-- Phone mode: Android phones plugged into an owner's PC over USB, driven by that PC's worker (workers/phone-usb).
-- Each phone belongs to the owner whose worker token reported it; each phone posts as one or more accounts per platform.
-- The web only records phones and the posts it asked for. The worker reads jobs from its existing one-minute check
-- (GET /api/flow-worker/accounts), so this adds no new polling. Jobs are practice runs (live = false) until the owner
-- turns real posting on.

create table public.phone_devices (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references public.profiles(id) on delete cascade,
 serial text not null check(serial ~ '^[A-Za-z0-9._:-]{3,64}$'),
 label text check(label is null or char_length(label) between 1 and 60),
 brand text check(brand is null or char_length(brand) <= 40),
 model text check(model is null or char_length(model) <= 60),
 -- Which apps the phone has: {"tiktok": true, "facebook": true, "shopee": false, "meta_ai": true, ...}
 apps jsonb not null default '{}'::jsonb check(jsonb_typeof(apps) = 'object' and pg_column_size(apps) <= 2048),
 -- Accounts the phone posts as: {"tiktok": ["user1","user2"], "facebook": ["Page"], "shopee": ["shop"]}
 accounts jsonb not null default '{}'::jsonb check(jsonb_typeof(accounts) = 'object' and pg_column_size(accounts) <= 4096),
 connected boolean not null default false,
 last_seen_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(owner_id, serial)
);

create table public.phone_post_jobs (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references public.profiles(id) on delete cascade,
 clip_id uuid not null,
 platform text not null check(platform in ('tiktok','facebook','shopee')),
 account text not null check(char_length(account) between 1 and 80),
 caption text not null default '' check(char_length(caption) <= 2200),
 live boolean not null default false,
 status text not null default 'QUEUED' check(status in ('QUEUED','RUNNING','DRY_RUN_OK','POSTED','FAILED','CANCELLED')),
 note text check(note is null or char_length(note) <= 300),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 finished_at timestamptz
);
create index phone_post_jobs_queue on public.phone_post_jobs(owner_id, status, created_at);

alter table public.phone_devices enable row level security;
alter table public.phone_post_jobs enable row level security;
create policy phone_devices_read on public.phone_devices for select to authenticated using(owner_id = (select auth.uid()));
create policy phone_post_jobs_read on public.phone_post_jobs for select to authenticated using(owner_id = (select auth.uid()));
revoke all on public.phone_devices, public.phone_post_jobs from public, anon, authenticated;
grant select on public.phone_devices, public.phone_post_jobs to authenticated;
grant all on public.phone_devices, public.phone_post_jobs to service_role;
