-- 30 Dec: which phone running the ViralFlow app took this post (its serial). Empty: a computer's, as before.
alter table public.phone_post_jobs add column if not exists taken_by text check (taken_by is null or char_length(taken_by) <= 64);
