-- ============================================================================
-- Migration 003: chat digest + usage card (schema version 3)
-- Run AFTER schema.sql and 002, once, in the Supabase SQL editor. Safe to re-run.
--
-- Adds:
--   * private_config      a table NO logged-in user or visitor can read (only the functions below can)
--   * digest_summary(tok) counts + company names for the GitHub Action that posts to Slack/Discord/Telegram.
--                         Needs a secret token, so the public anon key alone gets nothing.
--   * db_usage()          database size and row counts for the "Usage" card (logged-in users only)
-- ============================================================================

create table if not exists public.private_config (
  key   text primary key,
  value text not null
);
alter table public.private_config enable row level security;   -- on, with NO policies: nobody can read it
revoke all on public.private_config from anon, authenticated;

-- ---- digest ------------------------------------------------------------------------------------
-- Returns only counts and company names. Never emails, phones, notes, captions or contact names.
create or replace function public.digest_summary(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  wk    date := date_trunc('week', today::timestamp)::date;          -- Monday
  tg    jsonb := '{"dials":60,"emails":20,"invites":25,"posts":1,"chased":5}'::jsonb
                 || coalesce((select value from settings where key = 'targets'), '{}'::jsonb);
  rev   numeric := coalesce((select (value #>> '{}')::numeric from settings where key = 'revenue_target'), 40000);
  stored text := (select value from private_config where key = 'digest_token');
  week_counts jsonb;
begin
  if p_token is null or length(p_token) < 16 or stored is null
     or encode(sha256(convert_to(p_token, 'utf8')), 'hex') <> stored then
    raise exception 'not authorised' using errcode = '42501';
  end if;

  select jsonb_object_agg(m, v) into week_counts from (
    select 'dials' as m, (select count(*) from call_log c
            where c.outcome <> 'snooze' and (c.at at time zone 'Asia/Kolkata')::date between wk and today) as v
    union all
    select metric, coalesce(sum(value), 0) from daily_counts
     where day between wk and today and metric in ('emails', 'invites', 'posts', 'chased') group by metric
  ) t;

  return jsonb_build_object(
    'day', today, 'week_start', wk,
    'week', coalesce(week_counts, '{}'::jsonb),
    'week_targets', jsonb_build_object(            -- Mon-Fri target = daily target x 5
      'dials', (tg ->> 'dials')::int * 5, 'emails', (tg ->> 'emails')::int * 5, 'invites', (tg ->> 'invites')::int * 5,
      'posts', (tg ->> 'posts')::int * 5, 'chased', (tg ->> 'chased')::int * 5),
    'revenue_target', rev,
    'signed_mtd', coalesce((select sum(coalesce(unit_price, 0) * coalesce(volume, 0)) from contracts
                             where status = 'Signed' and signed_date >= date_trunc('month', today)::date and signed_date <= today), 0),
    'pipeline_value', coalesce((select sum(coalesce(unit_price, 0) * coalesce(volume, 0)) from contracts
                                 where status in ('Promised', 'Sent', 'Viewed')), 0),
    'leads_total', (select count(*) from leads),
    'positive',    (select count(*) from leads where class in ('3a','3b','3c','3d','4','5a','5b','5c')),
    'booked',      (select count(*) from leads where class in ('4','5a','5b','5c')),
    'held',        (select count(*) from leads where class in ('5a','5b','5c')),
    'signed',      (select count(distinct coalesce(lead_id, id)) from contracts where status = 'Signed'),
    'waiting_leads', coalesce((select jsonb_agg(company order by created_at) from
                        (select company, created_at from leads
                          where class in ('3a','3b','3c','3d','4','5a') and founder_decision is null
                          order by created_at limit 10) s), '[]'::jsonb),
    'waiting_leads_total', (select count(*) from leads where class in ('3a','3b','3c','3d','4','5a') and founder_decision is null),
    'waiting_contracts', coalesce((select jsonb_agg(company order by created_at) from
                        (select company, created_at from contracts where status = 'Promised' and not approved_to_send
                          order by created_at limit 10) s), '[]'::jsonb),
    'waiting_posts', (select count(*) from linkedin_posts
                       where post_date >= today and (status = 'Hold for verification' or (needs_client_consent and status = 'Draft'))),
    'stuck_contracts', coalesce((select jsonb_agg(jsonb_build_object('company', company, 'days', today - sent_date) order by sent_date) from
                        (select company, sent_date from contracts
                          where status in ('Sent', 'Viewed') and sent_date is not null and today - sent_date >= 7
                          order by sent_date limit 10) s), '[]'::jsonb),
    'posts_today', coalesce((select jsonb_agg(jsonb_build_object('time', to_char(post_time, 'HH24:MI'), 'account', account, 'status', status)
                                               order by post_time) from linkedin_posts where post_date = today), '[]'::jsonb)
  );
end $$;
revoke all on function public.digest_summary(text) from public;
grant execute on function public.digest_summary(text) to anon, authenticated;

-- ---- usage card ----------------------------------------------------------------------------------
create or replace function public.db_usage() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() is null then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'limit_bytes', 524288000,                               -- Supabase free plan: 500 MB
    'rows', jsonb_build_object(
      'leads', (select count(*) from leads), 'contracts', (select count(*) from contracts),
      'linkedin_posts', (select count(*) from linkedin_posts), 'call_log', (select count(*) from call_log),
      'comments', (select count(*) from comments), 'activity_log', (select count(*) from activity_log),
      'daily_snapshots', (select count(*) from daily_snapshots))
  );
end $$;
revoke all on function public.db_usage() from public, anon;
grant execute on function public.db_usage() to authenticated;

insert into public.schema_meta (version, note)
values (3, 'Chat digest (digest_summary), usage card (db_usage), private_config')
on conflict (version) do nothing;

-- ---- ONE-TIME SETUP FOR THE DIGEST (optional) ----------------------------------------------------
-- Pick a long random word (20+ characters), then run this once, replacing YOUR-LONG-RANDOM-TOKEN.
-- Only a fingerprint (hash) is stored. Put the same word in GitHub as the secret DIGEST_TOKEN.
--
--   insert into public.private_config (key, value)
--   values ('digest_token', encode(sha256(convert_to('YOUR-LONG-RANDOM-TOKEN', 'utf8')), 'hex'))
--   on conflict (key) do update set value = excluded.value;
