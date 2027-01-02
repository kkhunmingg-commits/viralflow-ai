-- 2 Jan 2027 (Lucky: the phone works with the PC off): phone calls may be answered by another server than the PC. Two small
-- tables, for the server only (service_role): the "anything new?" answer of a phone's check, and one change at a time to
-- the phone state files. Nothing uses them until VF_SHARED_STATE=1.
create table if not exists public.phone_gates (
  owner_id uuid not null, serial text not null check (char_length(serial) <= 64),
  token_hash text unique check (token_hash is null or token_hash ~ '^[0-9a-f]{64}$'),
  live boolean not null default false, quiet_until timestamptz, changed_at timestamptz,
  primary key (owner_id, serial));
create table if not exists public.state_locks (name text primary key check (char_length(name) <= 200), holder uuid not null, until timestamptz not null);
alter table public.phone_gates enable row level security;
alter table public.state_locks enable row level security;
revoke all on public.phone_gates, public.state_locks from anon, authenticated;
grant select, insert, update, delete on public.phone_gates, public.state_locks to service_role;

-- {quiet:true, live}: nothing for this phone. Otherwise {at}: the time to give back to phone_gate_rest.
create or replace function public.phone_gate_ask(p_hash text) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare g public.phone_gates;
begin
  select * into g from public.phone_gates where token_hash = p_hash;
  if g.quiet_until is null or g.quiet_until <= now() then return jsonb_build_object('at', clock_timestamp()); end if;
  if g.live and exists (select 1 from public.phone_post_jobs j join public.phone_devices d on d.owner_id = j.owner_id and d.serial = g.serial
    where j.owner_id = g.owner_id and j.status in ('QUEUED', 'RUNNING') and (d.accounts -> j.platform) ? j.account) then return jsonb_build_object('at', clock_timestamp()); end if;
  -- The phones page shows a phone as calling in for 30 minutes.
  update public.phone_devices set connected = true, last_seen_at = now() where owner_id = g.owner_id and serial = g.serial and last_seen_at < now() - interval '20 minutes';
  return jsonb_build_object('quiet', true, 'live', g.live);
end $$;
-- An empty answer is kept, unless something changed after it was asked for.
create or replace function public.phone_gate_rest(p_hash text, p_owner uuid, p_serial text, p_live boolean, p_until timestamptz, p_at timestamptz) returns void language sql security invoker set search_path = '' as $$
  insert into public.phone_gates as g (owner_id, serial, token_hash, live, quiet_until) values (p_owner, p_serial, p_hash, p_live, least(p_until, now() + interval '2 hours'))
  on conflict (owner_id, serial) do update set token_hash = excluded.token_hash, live = excluded.live, quiet_until = excluded.quiet_until where g.changed_at is null or g.changed_at < p_at;
$$;
create or replace function public.phone_gate_open(p_owner uuid, p_serial text) returns void language sql security invoker set search_path = '' as $$
  insert into public.phone_gates as g (owner_id, serial, changed_at) values (p_owner, p_serial, clock_timestamp())
  on conflict (owner_id, serial) do update set quiet_until = null, token_hash = null, changed_at = clock_timestamp();
$$;
create or replace function public.take_state_lock(p_name text, p_holder uuid, p_seconds int) returns boolean language sql security invoker set search_path = '' as $$
  with got as (insert into public.state_locks as l (name, holder, until) values (p_name, p_holder, now() + make_interval(secs => least(p_seconds, 300)))
    on conflict (name) do update set holder = excluded.holder, until = excluded.until where l.until < now() returning 1)
  select exists (select 1 from got);
$$;
create or replace function public.drop_state_lock(p_name text, p_holder uuid) returns void language sql security invoker set search_path = '' as $$
  delete from public.state_locks where name = p_name and holder = p_holder;
$$;
revoke all on function public.phone_gate_ask(text), public.phone_gate_rest(text, uuid, text, boolean, timestamptz, timestamptz), public.phone_gate_open(uuid, text),
  public.take_state_lock(text, uuid, int), public.drop_state_lock(text, uuid) from public, anon, authenticated;
grant execute on function public.phone_gate_ask(text), public.phone_gate_rest(text, uuid, text, boolean, timestamptz, timestamptz), public.phone_gate_open(uuid, text),
  public.take_state_lock(text, uuid, int), public.drop_state_lock(text, uuid) to service_role;
