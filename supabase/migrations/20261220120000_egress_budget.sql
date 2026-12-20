-- 20 Dec (Lucky: never go over the Supabase free plan again, however many accounts): clip videos watched or
-- downloaded from Storage are counted per billing cycle; past the cap the site stops handing out Storage links.
create table if not exists public.egress_budget (
  period text primary key,
  video_bytes bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.egress_budget enable row level security;

-- Adds p_bytes to the cycle when it stays within p_cap (null: no cap, always counted). True when counted.
create or replace function public.spend_video_egress(p_period text, p_bytes bigint, p_cap bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare used bigint;
begin
  insert into public.egress_budget(period) values (p_period) on conflict (period) do nothing;
  update public.egress_budget set video_bytes = video_bytes + greatest(p_bytes, 0), updated_at = now()
    where period = p_period and (p_cap is null or video_bytes + greatest(p_bytes, 0) <= p_cap)
    returning video_bytes into used;
  return used is not null;
end $$;
revoke all on function public.spend_video_egress(text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.spend_video_egress(text, bigint, bigint) to service_role;
