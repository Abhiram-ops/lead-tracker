-- ============================================================================
-- Lead tracker: database schema, version 1
-- Run this once in the Supabase SQL editor (Database > SQL editor > New query).
-- Safe to read: it contains NO real data, only placeholder emails you must edit.
--
-- Later changes live in supabase/migrations/NNN_*.sql and bump schema_meta.
-- ============================================================================

-- ---------------------------------------------------------------- meta ------
create table if not exists public.schema_meta (
  version    int primary key,
  applied_at timestamptz not null default now(),
  note       text
);

-- -------------------------------------------------------- allowed users ------
create table if not exists public.allowed_users (
  email            text primary key check (email = lower(email)),
  role             text not null check (role in ('owner', 'founder')),
  name             text,
  last_seen_at     timestamptz,
  mentions_read_at timestamptz
);

-- Placeholders only. Do NOT put real emails in this file (the repo is public).
-- After running this file, set the real ones with supabase/allow-list.example.sql in the SQL editor.
insert into public.allowed_users (email, role, name) values
  ('owner@example.com',   'owner',   'Owner (edit me)'),
  ('founder@example.com', 'founder', 'Founder (edit me)')
on conflict (email) do nothing;

-- ------------------------------------------------------------- helpers ------
-- Email of the logged-in caller ('' when running as admin in the SQL editor).
create or replace function public.current_email() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

-- 'owner' | 'founder' | null (null = not on the allow-list = no access).
create or replace function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.allowed_users where email = public.current_email()
$$;

-- Sign-ups: only allow-listed emails can ever create an auth user.
create or replace function public.enforce_allow_list() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.allowed_users where email = lower(new.email)) then
    raise exception 'This email is not on the allow-list';
  end if;
  return new;
end $$;

drop trigger if exists enforce_allow_list on auth.users;
create trigger enforce_allow_list before insert on auth.users
  for each row execute function public.enforce_allow_list();

-- ---------------------------------------------------------------- leads ------
create table if not exists public.leads (
  id               uuid primary key default gen_random_uuid(),
  company          text not null default '',
  contact          text,
  title            text,
  email            text,
  phone            text check (phone is null or phone ~ '^\+?[0-9]{7,15}$'),
  country          text,
  class            text check (class is null or class in
                     ('2a','2b','2c','3a','3b','3c','3d','4','5a','5b','5c','8','9a','9b','9c')),
  icp_fit          text check (icp_fit is null or icp_fit in ('A','B','Exclude')),
  ticket_over_5k   text not null default 'Unknown' check (ticket_over_5k in ('Yes','No','Unknown')),
  priority         smallint not null default 2 check (priority between 1 and 3), -- 1 = highest
  last_touch       timestamptz,
  next_action      text,
  next_action_date date,
  notes            text,
  founder_decision text check (founder_decision is null or founder_decision in ('Approve','Hold','Reject')),
  decision_by      text,
  decision_at      timestamptz,
  created_by       text,
  created_at       timestamptz not null default now(),
  updated_by       text,
  updated_at       timestamptz not null default now()
);
create unique index if not exists leads_email_uq on public.leads (lower(email)) where email is not null and email <> '';
create index if not exists leads_due_idx   on public.leads (next_action_date) where class is null or class not in ('9a','9b','9c');
create index if not exists leads_class_idx on public.leads (class);
create index if not exists leads_phone_idx on public.leads (phone);

-- ------------------------------------------------------------ contracts ------
create table if not exists public.contracts (
  id               uuid primary key default gen_random_uuid(),
  contract_id      text not null unique check (contract_id ~ '^LG[0-9]{6}[A-Z0-9]{7}[0-9]{3}$'),
  lead_id          uuid references public.leads(id) on delete set null,
  company          text not null default '',
  status           text not null default 'Promised' check (status in ('Promised','Sent','Viewed','Signed','Lost')),
  sent_date        date,
  offer_type       text check (offer_type is null or offer_type in ('per_lead','per_meeting')),
  unit_price       numeric(12,2),
  volume           int,
  notes            text,
  approved_to_send boolean not null default false,
  approved_by      text,
  approved_at      timestamptz,
  created_by       text,
  created_at       timestamptz not null default now(),
  updated_by       text,
  updated_at       timestamptz not null default now()
);

-- ------------------------------------------------------- linkedin posts ------
create table if not exists public.linkedin_posts (
  id                   uuid primary key default gen_random_uuid(),
  post_date            date not null,
  post_time            time not null default '09:00',   -- IST
  account              text not null check (account in ('Company page','Aman profile')),
  topic                text,
  status               text not null default 'Draft' check (status in ('Draft','Hold for verification','Ready','Posted')),
  checks_required      text,
  needs_client_consent boolean not null default false,
  caption              text,
  asset_url            text,
  published_url        text,
  created_by           text,
  created_at           timestamptz not null default now(),
  updated_by           text,
  updated_at           timestamptz not null default now(),
  unique (post_date, post_time, account)
);

-- ------------------------------------------------- comments and reviews ------
create table if not exists public.comments (
  id           uuid primary key default gen_random_uuid(),
  entity_type  text not null check (entity_type in ('lead','contract','post','general')),
  entity_id    text,
  author_email text not null,
  body         text not null check (length(body) between 1 and 4000),
  mentions     text[] not null default '{}',
  created_at   timestamptz not null default now()
);
create index if not exists comments_entity_idx on public.comments (entity_type, entity_id);

create table if not exists public.reviews (
  id          uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id   text not null,
  reviewer    text not null,
  at          timestamptz not null default now()
);

-- ----------------------------------------------------- calls and counters -----
create table if not exists public.call_log (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads(id) on delete cascade,
  outcome     text not null check (outcome in ('called','no_answer','voicemail','booked','not_interested','snooze')),
  note        text,
  by_email    text,
  at          timestamptz not null default now(),
  source      text not null default 'manual',   -- 'manual' or e.g. 'voice-site' (later sync)
  external_id text,                              -- id on the other system, for de-duplication
  duration_s  int,
  campaign    text
);
create index if not exists call_log_lead_idx on public.call_log (lead_id, at desc);
create index if not exists call_log_at_idx   on public.call_log (at desc);
create unique index if not exists call_log_external_uq on public.call_log (source, external_id) where external_id is not null;

create table if not exists public.daily_counts (
  day    date not null,
  metric text not null check (metric in ('emails','invites','posts','chased')),
  value  int  not null default 0 check (value >= 0),
  primary key (day, metric)
);

create table if not exists public.daily_snapshots (
  day        date primary key,
  metrics    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- -------------------------------------------------- settings and notes --------
create table if not exists public.settings (
  key        text primary key,
  value      jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.settings (key, value) values
  ('targets',        '{"dials":60,"emails":20,"invites":25,"posts":1,"chased":5}'),
  ('revenue_target', '40000'),
  ('timezone',       '"Asia/Kolkata"')
on conflict (key) do nothing;

create table if not exists public.notes (
  slug       text primary key,
  title      text not null,
  body       text not null default '',
  sort       int  not null default 0,
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.notes (slug, title, body, sort) values
  ('call-rules',    'Call rules',    '', 1),
  ('scripts',       'Scripts',       '', 2),
  ('booking-slots', 'Booking slots', '', 3),
  ('exit-line',     'Exit line',     '', 4)
on conflict (slug) do nothing;

-- ---------------------------------------------------------- activity log ------
create table if not exists public.activity_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       text not null,
  entity_type text not null,
  entity_id   text,
  lead_id     uuid,            -- no FK on purpose: used to purge a person's history
  action      text not null check (action in ('insert','update','delete')),
  field       text,
  old_value   text,
  new_value   text
);
create index if not exists activity_at_idx   on public.activity_log (at desc);
create index if not exists activity_lead_idx on public.activity_log (lead_id, at desc);

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Stamp who/when on every write, and record decision / approval authorship.
create or replace function public.stamp_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare me text := nullif(public.current_email(), '');
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(me, new.created_by);
    new.created_at := now();
  end if;
  new.updated_by := coalesce(me, new.updated_by);
  new.updated_at := now();

  -- (jsonb access keeps this one function valid for every table it is attached to)
  if tg_table_name = 'leads' then
    if (to_jsonb(new) -> 'founder_decision') is distinct from
       (case when tg_op = 'UPDATE' then to_jsonb(old) -> 'founder_decision' end) then
      new.decision_by := me;
      new.decision_at := case when new.founder_decision is null then null else now() end;
    end if;
  elsif tg_table_name = 'contracts' then
    if (to_jsonb(new) -> 'approved_to_send') is distinct from
       (case when tg_op = 'UPDATE' then to_jsonb(old) -> 'approved_to_send' end) then
      new.approved_by := case when new.approved_to_send then me end;
      new.approved_at := case when new.approved_to_send then now() end;
    end if;
  end if;
  return new;
end $$;

-- Settings / notes only carry updated_by + updated_at.
create or replace function public.stamp_simple() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_by := coalesce(nullif(public.current_email(), ''), new.updated_by);
  new.updated_at := now();
  return new;
end $$;

-- Founder may only change the listed columns (RLS can't do column limits).
-- Usage: execute function enforce_founder_columns('col1','col2',...)
create or replace function public.enforce_founder_columns() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  free text[] := array['updated_at','updated_by'] || tg_argv;
  bad  text;
begin
  if public.app_role() is distinct from 'founder' then
    return new;
  end if;
  select string_agg(n.key, ', ') into bad
  from jsonb_each(to_jsonb(new)) n
  where n.value is distinct from to_jsonb(old) -> n.key
    and n.key <> all (free);
  if bad is not null then
    raise exception 'Founder role cannot change: %', bad using errcode = '42501';
  end if;
  return new;
end $$;

-- Founder may only move LinkedIn posts to Hold for verification or Ready.
create or replace function public.enforce_founder_post_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() = 'founder' and new.status is distinct from old.status
     and new.status not in ('Hold for verification', 'Ready') then
    raise exception 'Founder can only set status to Hold for verification or Ready'
      using errcode = '42501';
  end if;
  return new;
end $$;

-- Comments: force the author, compute @mentions on the server.
create or replace function public.prepare_comment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.author_email := coalesce(nullif(public.current_email(), ''), new.author_email);
  new.mentions := coalesce((
    select array_agg(distinct lower(m[1]))
    from regexp_matches(new.body, '@(owner|founder)\y', 'gi') as m
  ), '{}');
  return new;
end $$;

create or replace function public.prepare_review() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.reviewer := coalesce(nullif(public.current_email(), ''), new.reviewer);
  new.at := now();
  return new;
end $$;

-- Activity log: written ONLY here, so the client cannot skip or forge entries.
create or replace function public.log_changes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor text := coalesce(nullif(public.current_email(), ''), 'system');
  o jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  base jsonb := coalesce(n, o);
  eid text := coalesce(base ->> 'id', base ->> 'key', base ->> 'slug');
  lid uuid;
  k text;
begin
  lid := case tg_table_name
    when 'leads'    then (base ->> 'id')::uuid
    when 'comments' then case when base ->> 'entity_type' = 'lead' then (base ->> 'entity_id')::uuid end
    when 'reviews'  then case when base ->> 'entity_type' = 'lead' then (base ->> 'entity_id')::uuid end
    else nullif(base ->> 'lead_id', '')::uuid
  end;

  if tg_op = 'INSERT' then
    insert into public.activity_log (actor, entity_type, entity_id, lead_id, action, field, new_value)
    values (actor, tg_table_name, eid, lid, 'insert',
            case tg_table_name when 'comments' then 'body' when 'call_log' then 'outcome' end,
            case tg_table_name when 'comments' then left(n ->> 'body', 300)
                               when 'call_log'  then n ->> 'outcome'
                               when 'leads'     then n ->> 'company' end);
  elsif tg_op = 'UPDATE' then
    for k in select key from jsonb_each(n) loop
      if k not in ('updated_at', 'updated_by') and (n -> k) is distinct from (o -> k) then
        insert into public.activity_log (actor, entity_type, entity_id, lead_id, action, field, old_value, new_value)
        values (actor, tg_table_name, eid, lid, 'update', k, o ->> k, n ->> k);
      end if;
    end loop;
  else -- DELETE: record that it happened, never the content
    insert into public.activity_log (actor, entity_type, entity_id, lead_id, action)
    values (actor, tg_table_name, eid, lid, 'delete');
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['leads','contracts','linkedin_posts'] loop
    execute format('drop trigger if exists stamp on public.%I', t);
    execute format('create trigger stamp before insert or update on public.%I
                    for each row execute function public.stamp_row()', t);
  end loop;
  foreach t in array array['settings','notes'] loop
    execute format('drop trigger if exists stamp on public.%I', t);
    execute format('create trigger stamp before insert or update on public.%I
                    for each row execute function public.stamp_simple()', t);
  end loop;
  foreach t in array array['leads','contracts','linkedin_posts','call_log','comments','reviews','settings','notes'] loop
    execute format('drop trigger if exists log_changes on public.%I', t);
    execute format('create trigger log_changes after insert or update or delete on public.%I
                    for each row execute function public.log_changes()', t);
  end loop;
end $$;

drop trigger if exists founder_cols on public.leads;
create trigger founder_cols before update on public.leads
  for each row execute function public.enforce_founder_columns('founder_decision','decision_by','decision_at');

drop trigger if exists founder_cols on public.contracts;
create trigger founder_cols before update on public.contracts
  for each row execute function public.enforce_founder_columns('approved_to_send','approved_by','approved_at');

drop trigger if exists founder_cols on public.linkedin_posts;
create trigger founder_cols before update on public.linkedin_posts
  for each row execute function public.enforce_founder_columns('status');

drop trigger if exists founder_status on public.linkedin_posts;
create trigger founder_status before update on public.linkedin_posts
  for each row execute function public.enforce_founder_post_status();

drop trigger if exists prepare_comment on public.comments;
create trigger prepare_comment before insert on public.comments
  for each row execute function public.prepare_comment();

drop trigger if exists prepare_review on public.reviews;
create trigger prepare_review before insert on public.reviews
  for each row execute function public.prepare_review();

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================
revoke all on all tables in schema public from anon;

do $$
declare t text;
begin
  -- Everyone on the allow-list can read everything; outsiders read nothing.
  foreach t in array array['allowed_users','leads','contracts','linkedin_posts','comments','reviews',
                           'call_log','daily_counts','daily_snapshots','settings','notes','activity_log','schema_meta'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', 'read_' || t, t);
    execute format('create policy %I on public.%I for select to authenticated
                    using (public.app_role() is not null)', 'read_' || t, t);
  end loop;

  -- Owner: full control of the working tables.
  foreach t in array array['leads','contracts','linkedin_posts','comments','reviews',
                           'call_log','daily_counts','daily_snapshots','settings','notes'] loop
    execute format('drop policy if exists %I on public.%I', 'owner_all_' || t, t);
    execute format('create policy %I on public.%I for all to authenticated
                    using (public.app_role() = ''owner'')
                    with check (public.app_role() = ''owner'')', 'owner_all_' || t, t);
  end loop;

  -- Founder: update (column-limited by triggers) on leads / contracts / posts.
  foreach t in array array['leads','contracts','linkedin_posts'] loop
    execute format('drop policy if exists %I on public.%I', 'founder_update_' || t, t);
    execute format('create policy %I on public.%I for update to authenticated
                    using (public.app_role() = ''founder'')
                    with check (public.app_role() = ''founder'')', 'founder_update_' || t, t);
  end loop;
end $$;

-- Founder: targets/settings.
drop policy if exists founder_write_settings  on public.settings;
drop policy if exists founder_update_settings on public.settings;
create policy founder_write_settings on public.settings for insert to authenticated
  with check (public.app_role() = 'founder');
create policy founder_update_settings on public.settings for update to authenticated
  using (public.app_role() = 'founder') with check (public.app_role() = 'founder');

-- Founder: comments and reviews, only as themselves.
drop policy if exists founder_insert_comments on public.comments;
create policy founder_insert_comments on public.comments for insert to authenticated
  with check (public.app_role() = 'founder' and author_email = public.current_email());
drop policy if exists founder_insert_reviews on public.reviews;
create policy founder_insert_reviews on public.reviews for insert to authenticated
  with check (public.app_role() = 'founder' and reviewer = public.current_email());
-- No delete policy exists for the founder anywhere: deletes are denied.

-- The activity_log, allowed_users and schema_meta have NO write policies for
-- clients at all (only triggers and the functions below can change them).

-- ============================================================================
-- FUNCTIONS CALLED FROM THE APP
-- ============================================================================

-- Keep-alive: harmless read the GitHub Action calls once a day (anon key).
create or replace function public.ping() returns timestamptz
language sql stable as $$ select now() $$;
grant execute on function public.ping() to anon, authenticated;

-- "I have looked": drives the "what changed since you last looked" panel.
create or replace function public.touch_me(p_mentions boolean default false) returns void
language sql security definer set search_path = public as $$
  update public.allowed_users
     set last_seen_at     = now(),
         mentions_read_at = case when p_mentions then now() else mentions_read_at end
   where email = public.current_email();
$$;
grant execute on function public.touch_me(boolean) to authenticated;

-- Owner-only: erase a person and ALL their history (GDPR-style deletion).
create or replace function public.delete_lead_cascade(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() is distinct from 'owner' then
    raise exception 'Only the owner can delete leads' using errcode = '42501';
  end if;
  delete from public.comments where entity_type = 'lead' and entity_id = p_id::text;
  delete from public.reviews  where entity_type = 'lead' and entity_id = p_id::text;
  update public.contracts set lead_id = null where lead_id = p_id;
  delete from public.leads where id = p_id;                 -- cascades call_log
  delete from public.activity_log where lead_id = p_id;     -- purge every trace
  insert into public.activity_log (actor, entity_type, entity_id, action)
  values (coalesce(nullif(public.current_email(), ''), 'system'), 'lead', p_id::text, 'delete');
end $$;
grant execute on function public.delete_lead_cascade(uuid) to authenticated;

-- ============================================================================
-- REALTIME (Supabase only; skipped elsewhere)
-- ============================================================================
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['leads','contracts','linkedin_posts','comments','reviews','call_log',
                             'daily_counts','settings','notes','activity_log'] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;
      end;
    end loop;
  end if;
end $$;

-- ============================================================================
-- PERMISSIONS (table privileges). Row Level Security above decides WHICH rows; these grants only let
-- a signed-in user reach the tables at all. Supabase's "grant API access to new tables automatically"
-- switch may be off on a new project, so we do not depend on it. Visitors with only the public
-- (anon) key get no table access whatsoever.
-- ============================================================================
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
revoke all on all tables in schema public from anon;
-- Re-running this file after migration 003 must not re-open the private token table.
do $$ begin
  if to_regclass('public.private_config') is not null then
    revoke all on public.private_config from anon, authenticated;
  end if;
end $$;

insert into public.schema_meta (version, note)
values (1, 'Initial schema: leads, contracts, linkedin_posts, comments, reviews, call_log, counters, settings, notes, activity_log')
on conflict (version) do nothing;
