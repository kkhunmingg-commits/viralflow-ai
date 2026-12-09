-- 9 Dec 2026 (Lucky): Affiliate ออโต้. Google Flow clips are 1–5 takes of 8 s (8–40 s); Meta AI clips are 1–6 takes of
-- 10 s (10–60 s). Allow the Meta AI lengths besides the Google ones.
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.product_link_clips'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%length_seconds%' loop
    execute format('alter table public.product_link_clips drop constraint %I', c);
  end loop;
end $$;
alter table public.product_link_clips add constraint product_link_clips_length_seconds_check
  check(length_seconds in (8,10,16,20,24,30,32,40,50,60));
