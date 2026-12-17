-- ============================================================================
-- Migration 002: founder tracking (schema version 2)
-- Run AFTER schema.sql, once, in the Supabase SQL editor. Safe to re-run.
--
-- Adds:
--   * contracts.signed_date   (stamped automatically when a contract becomes Signed)
--   * take_snapshot()         (one summary row per day in daily_snapshots)
--   * a pg_cron job that calls it every day at 23:30 IST
-- ============================================================================

-- ---- signed_date ------------------------------------------------------------
alter table public.contracts add column if not exists signed_date date;

-- Same function as in schema.sql plus one rule: status -> Signed stamps signed_date (IST).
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
    if new.status = 'Signed' and new.signed_date is null then
      new.signed_date := (now() at time zone 'Asia/Kolkata')::date;
    elsif new.status <> 'Signed' and tg_op = 'UPDATE' and old.status = 'Signed' then
      new.signed_date := null;   -- un-signed again
    end if;
  end if;
  return new;
end $$;

-- Existing Signed contracts (if any) get a date too.
update public.contracts set signed_date = coalesce(updated_at at time zone 'Asia/Kolkata', now())::date
 where status = 'Signed' and signed_date is null;

-- ---- daily snapshot -----------------------------------------------------------
-- Value of a contract = unit price x volume.
create or replace function public.take_snapshot(p_day date default (now() at time zone 'Asia/Kolkata')::date)
returns void language plpgsql security definer set search_path = public as $$
declare m jsonb;
begin
  m := jsonb_build_object(
    'dials',            (select count(*) from call_log c
                          where c.outcome <> 'snooze' and (c.at at time zone 'Asia/Kolkata')::date = p_day),
    'emails',           coalesce((select value from daily_counts where day = p_day and metric = 'emails'),  0),
    'invites',          coalesce((select value from daily_counts where day = p_day and metric = 'invites'), 0),
    'posts',            coalesce((select value from daily_counts where day = p_day and metric = 'posts'),   0),
    'chased',           coalesce((select value from daily_counts where day = p_day and metric = 'chased'),  0),
    'contracts_sent',   (select count(*) from contracts where sent_date = p_day),
    'contracts_signed', (select count(*) from contracts where signed_date = p_day),
    'leads_total',      (select count(*) from leads),
    'leads_by_class',   coalesce((select jsonb_object_agg(k, n)
                                    from (select coalesce(class, 'none') k, count(*) n from leads group by 1) t), '{}'::jsonb),
    'pipeline_value',   coalesce((select sum(coalesce(unit_price, 0) * coalesce(volume, 0)) from contracts
                                   where status in ('Promised', 'Sent', 'Viewed')), 0),
    'signed_mtd',       coalesce((select sum(coalesce(unit_price, 0) * coalesce(volume, 0)) from contracts
                                   where status = 'Signed'
                                     and signed_date >= date_trunc('month', p_day)::date and signed_date <= p_day), 0)
  );
  insert into daily_snapshots (day, metrics) values (p_day, m)
  on conflict (day) do update set metrics = excluded.metrics, created_at = now();
end $$;

-- Only the database itself (cron) may call it; the app never does.
revoke execute on function public.take_snapshot(date) from public, anon, authenticated;

-- ---- schedule: every day at 23:30 IST (= 18:00 UTC) ------------------------------
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'Could not enable pg_cron here (%). Enable it in Supabase: Database > Extensions > pg_cron, then run this file again.', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('daily-snapshot', '0 18 * * *', 'select public.take_snapshot()');
  end if;
end $$;

insert into public.schema_meta (version, note)
values (2, 'Founder tracking: contracts.signed_date, take_snapshot(), daily 23:30 IST cron')
on conflict (version) do nothing;
