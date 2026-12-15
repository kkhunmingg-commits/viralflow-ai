-- 15 Dec: phones also post YouTube Shorts (channel Kairisza Ai calibrated).
alter table public.phone_post_jobs drop constraint if exists phone_post_jobs_platform_check;
alter table public.phone_post_jobs add constraint phone_post_jobs_platform_check check (platform in ('tiktok','facebook','shopee','youtube'));
