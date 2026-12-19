-- Paste this whole file into the Supabase SQL editor and press Run.
-- It is safe to run again. It does not delete boards.

create extension if not exists pgcrypto;

create table if not exists public.workspaces (
  user_id uuid primary key references auth.users (id) on delete cascade,
  rev text not null,
  device_id text not null,
  device_name text not null,
  updated_at timestamptz not null default now(),
  payload jsonb not null
);

create table if not exists public.workspace_copies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  label text not null,
  source_device text not null,
  reason text not null default 'conflict',
  created_at timestamptz not null default now(),
  payload jsonb not null
);

create index if not exists workspace_copies_user_idx
  on public.workspace_copies (user_id, created_at desc);

alter table public.workspaces enable row level security;
alter table public.workspace_copies enable row level security;

drop policy if exists "read own workspace" on public.workspaces;
drop policy if exists "insert own workspace" on public.workspaces;
drop policy if exists "update own workspace" on public.workspaces;
drop policy if exists "read own copies" on public.workspace_copies;
drop policy if exists "insert own copies" on public.workspace_copies;
drop policy if exists "delete own copies" on public.workspace_copies;

create policy "read own workspace" on public.workspaces
  for select to authenticated using (auth.uid() = user_id);
create policy "insert own workspace" on public.workspaces
  for insert to authenticated with check (auth.uid() = user_id);
create policy "update own workspace" on public.workspaces
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "read own copies" on public.workspace_copies
  for select to authenticated using (auth.uid() = user_id);
create policy "insert own copies" on public.workspace_copies
  for insert to authenticated with check (auth.uid() = user_id);
create policy "delete own copies" on public.workspace_copies
  for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update on public.workspaces to authenticated;
grant select, insert, delete on public.workspace_copies to authenticated;

create or replace function public.save_workspace(
  expected_rev text,
  next_rev text,
  device text,
  device_label text,
  body jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  current_rev text;
  written int;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'sign-in');
  end if;
  if next_rev is null or length(next_rev) < 8 then
    return jsonb_build_object('ok', false, 'error', 'rev');
  end if;
  if body is null or body->>'kind' is distinct from 'logicsim-workspace' then
    return jsonb_build_object('ok', false, 'error', 'file');
  end if;

  select rev into current_rev from public.workspaces where user_id = auth.uid();

  if current_rev is null then
    insert into public.workspaces (user_id, rev, device_id, device_name, payload)
    values (auth.uid(), next_rev, device, device_label, body)
    on conflict (user_id) do nothing;
    get diagnostics written = row_count;
    if written = 0 then
      return jsonb_build_object('ok', false);
    end if;
    return jsonb_build_object('ok', true, 'rev', next_rev);
  end if;

  if expected_rev is null or current_rev is distinct from expected_rev then
    return jsonb_build_object('ok', false, 'rev', current_rev);
  end if;

  update public.workspaces
    set rev = next_rev,
        device_id = device,
        device_name = device_label,
        updated_at = now(),
        payload = body
    where user_id = auth.uid() and rev = expected_rev;
  get diagnostics written = row_count;
  if written = 0 then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true, 'rev', next_rev);
end;
$$;

grant execute on function public.save_workspace(text, text, text, text, jsonb) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'workspaces'
     ) then
    alter publication supabase_realtime add table public.workspaces;
  end if;
end $$;
