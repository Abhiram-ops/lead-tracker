-- ============================================================================
-- Permission tests (RLS + triggers). Paste the WHOLE file into the Supabase
-- SQL editor and press Run. The last result is a PASS/FAIL table.
--
-- It creates a few rows named "TEST ...", acts as the owner, the founder and a
-- stranger (by faking the login email), then deletes everything it made.
-- It uses the two emails currently in allowed_users, so edit those first.
-- Re-run it after any schema change.
-- ============================================================================

drop table if exists pg_temp.t_results;
create temp table t_results (name text, ok boolean, detail text);

-- Run one statement as a given logged-in email. Returns 'ok rows=N' or 'ERR ...'.
create or replace function pg_temp.as_user(p_email text, p_sql text) returns text
language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('email', p_email)::text, true);
  set local role authenticated;
  begin
    execute p_sql;
    get diagnostics n = row_count;
    reset role;
    return 'ok rows=' || n;
  exception when others then
    reset role;
    return 'ERR ' || sqlstate || ': ' || sqlerrm;
  end;
end $$;

-- How many rows can this email SEE for a query?
create or replace function pg_temp.count_as(p_email text, p_sql text) returns bigint
language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('email', p_email)::text, true);
  set local role authenticated;
  execute 'select count(*) from (' || p_sql || ') q' into n;
  reset role;
  return n;
end $$;

create or replace function pg_temp.check(p_name text, p_ok boolean, p_detail text default null) returns void
language sql as $$ insert into pg_temp.t_results values (p_name, coalesce(p_ok, false), p_detail) $$;

do $$
declare
  owner_email   text;
  founder_email text;
  stranger      text := 'stranger@example.com';
  lid  uuid := gen_random_uuid();
  lid2 uuid := gen_random_uuid();
  pid  uuid;
  r    text;
  last_log bigint;
  today_ist date := (now() at time zone 'Asia/Kolkata')::date;
  snap_had boolean;
  snap_before jsonb;
begin
  select true, metrics into snap_had, snap_before from public.daily_snapshots where day = today_ist;
  select email into owner_email   from public.allowed_users where role = 'owner'   limit 1;
  select email into founder_email from public.allowed_users where role = 'founder' limit 1;
  select coalesce(max(id), 0) into last_log from public.activity_log;

  insert into public.leads (id, company, email, class) values (lid,  'TEST Co',  'test.lead@example.com',  '3a');
  insert into public.leads (id, company, email, class) values (lid2, 'TEST Two', 'test.two@example.com',   '2a');
  insert into public.contracts (contract_id, company, lead_id) values ('LG000101TEST123000', 'TEST Contract', lid);
  insert into public.linkedin_posts (post_date, account, topic, status)
    values (current_date, 'Company page', 'TEST post', 'Draft') returning id into pid;

  -- ---- a stranger sees nothing ----
  perform pg_temp.check('stranger reads 0 leads',      pg_temp.count_as(stranger, 'select 1 from public.leads') = 0);
  perform pg_temp.check('stranger reads 0 contracts',  pg_temp.count_as(stranger, 'select 1 from public.contracts') = 0);
  perform pg_temp.check('stranger reads 0 activity',   pg_temp.count_as(stranger, 'select 1 from public.activity_log') = 0);
  r := pg_temp.as_user(stranger, format('update public.leads set company = ''x'' where id = %L', lid));
  perform pg_temp.check('stranger cannot update a lead', r = 'ok rows=0' or r like 'ERR%', r);

  -- ---- founder: read yes, edit no (except the allowed fields) ----
  perform pg_temp.check('founder can read leads', pg_temp.count_as(founder_email, 'select 1 from public.leads') >= 2);
  r := pg_temp.as_user(founder_email, format('update public.leads set company = ''Hacked'' where id = %L', lid));
  perform pg_temp.check('founder cannot edit a lead''s company', r like 'ERR 42501%', r);
  r := pg_temp.as_user(founder_email, format('update public.leads set founder_decision = ''Approve'' where id = %L', lid));
  perform pg_temp.check('founder can set founder_decision', r = 'ok rows=1', r);
  perform pg_temp.check('decision_by is stamped with the founder',
    (select decision_by from public.leads where id = lid) = founder_email);
  r := pg_temp.as_user(founder_email, format('update public.leads set founder_decision = ''Hold'', notes = ''sneaky'' where id = %L', lid));
  perform pg_temp.check('founder cannot sneak another column in with the decision', r like 'ERR 42501%', r);
  r := pg_temp.as_user(founder_email, format('delete from public.leads where id = %L', lid));
  perform pg_temp.check('founder cannot delete a lead (0 rows)', r = 'ok rows=0'
    and exists (select 1 from public.leads where id = lid), r);
  r := pg_temp.as_user(founder_email, 'insert into public.leads (company) values (''TEST nope'')');
  perform pg_temp.check('founder cannot create a lead', r like 'ERR%', r);
  r := pg_temp.as_user(founder_email, format('delete from public.comments where entity_id = %L', lid::text));
  perform pg_temp.check('founder cannot delete comments', r = 'ok rows=0', r);

  -- ---- comments and @mentions ----
  r := pg_temp.as_user(founder_email, format(
    'insert into public.comments (entity_type, entity_id, author_email, body) values (''lead'', %L, %L, ''@owner please check'')',
    lid::text, 'someone.else@example.com'));
  perform pg_temp.check('founder can comment', r = 'ok rows=1', r);
  perform pg_temp.check('author is forced to the real caller',
    (select author_email from public.comments where entity_id = lid::text limit 1) = founder_email);
  perform pg_temp.check('@owner mention is detected on the server',
    (select 'owner' = any (mentions) from public.comments where entity_id = lid::text limit 1));

  -- ---- owner: full control ----
  r := pg_temp.as_user(owner_email, format('update public.leads set company = ''TEST Co renamed'' where id = %L', lid));
  perform pg_temp.check('owner can edit a lead', r = 'ok rows=1', r);
  r := pg_temp.as_user(owner_email, 'insert into public.contracts (contract_id, company) values (''LG000101TEST123000'', ''dup'')');
  perform pg_temp.check('duplicate contract ID is rejected', r like 'ERR 23505%', r);
  r := pg_temp.as_user(owner_email, 'insert into public.contracts (contract_id, company) values (''BAD-ID'', ''bad'')');
  perform pg_temp.check('malformed contract ID is rejected', r like 'ERR 23514%', r);

  -- ---- contracts and LinkedIn: founder limits ----
  r := pg_temp.as_user(founder_email, 'update public.contracts set approved_to_send = true where contract_id = ''LG000101TEST123000''');
  perform pg_temp.check('founder can approve a contract to send', r = 'ok rows=1', r);
  r := pg_temp.as_user(founder_email, 'update public.contracts set unit_price = 1 where contract_id = ''LG000101TEST123000''');
  perform pg_temp.check('founder cannot change contract price', r like 'ERR 42501%', r);
  r := pg_temp.as_user(founder_email, format('update public.linkedin_posts set status = ''Hold for verification'' where id = %L', pid));
  perform pg_temp.check('founder can put a post on Hold', r = 'ok rows=1', r);
  r := pg_temp.as_user(founder_email, format('update public.linkedin_posts set status = ''Posted'' where id = %L', pid));
  perform pg_temp.check('founder cannot mark a post Posted', r like 'ERR 42501%', r);
  r := pg_temp.as_user(founder_email, format('update public.linkedin_posts set caption = ''x'' where id = %L', pid));
  perform pg_temp.check('founder cannot edit a caption', r like 'ERR 42501%', r);

  -- ---- settings / notes ----
  r := pg_temp.as_user(founder_email, 'update public.settings set value = ''{"dials":50,"emails":20,"invites":25,"posts":1,"chased":5}'' where key = ''targets''');
  perform pg_temp.check('founder can edit targets', r = 'ok rows=1', r);
  update public.settings set value = '{"dials":60,"emails":20,"invites":25,"posts":1,"chased":5}' where key = 'targets';
  r := pg_temp.as_user(founder_email, 'update public.notes set body = ''x'' where slug = ''scripts''');
  perform pg_temp.check('founder cannot edit notes', r = 'ok rows=0', r);

  -- ---- activity log ----
  perform pg_temp.check('owner edit is logged with old and new value',
    exists (select 1 from public.activity_log
             where lead_id = lid and field = 'company' and actor = owner_email
               and old_value = 'TEST Co' and new_value = 'TEST Co renamed'));
  perform pg_temp.check('founder decision is logged',
    exists (select 1 from public.activity_log where lead_id = lid and field = 'founder_decision' and actor = founder_email));
  r := pg_temp.as_user(owner_email, 'insert into public.activity_log (actor, entity_type, action) values (''x'',''x'',''insert'')');
  perform pg_temp.check('nobody can write the activity log from the client', r like 'ERR%', r);
  r := pg_temp.as_user(owner_email, 'delete from public.activity_log');
  perform pg_temp.check('nobody can delete activity log rows from the client', r = 'ok rows=0' or r like 'ERR%', r);

  -- ---- privacy delete ----
  insert into public.call_log (lead_id, outcome) values (lid2, 'called');
  insert into public.comments (entity_type, entity_id, author_email, body) values ('lead', lid2::text, owner_email, 'note');
  r := pg_temp.as_user(founder_email, format('select public.delete_lead_cascade(%L)', lid2));
  perform pg_temp.check('founder cannot use delete-lead-and-history', r like 'ERR 42501%', r);
  r := pg_temp.as_user(owner_email, format('select public.delete_lead_cascade(%L)', lid2));
  perform pg_temp.check('owner can delete a lead and its history', r like 'ok%', r);
  perform pg_temp.check('...lead, calls, comments and log trail are all gone',
    not exists (select 1 from public.leads where id = lid2)
    and not exists (select 1 from public.call_log where lead_id = lid2)
    and not exists (select 1 from public.comments where entity_id = lid2::text)
    and not exists (select 1 from public.activity_log where lead_id = lid2));

  -- ---- allow-list on sign-up ----
  begin
    insert into auth.users (id, email) values (gen_random_uuid(), 'not.allowed@example.com');
    perform pg_temp.check('non-allow-listed email cannot sign up', false, 'insert succeeded');
    delete from auth.users where email = 'not.allowed@example.com';
  exception when others then
    perform pg_temp.check('non-allow-listed email cannot sign up', sqlerrm like '%allow-list%', sqlerrm);
  end;

  -- ---- keep-alive ----
  r := pg_temp.as_user('', 'select public.ping()');
  perform pg_temp.check('ping() works without logging in', r like 'ok%', r);

  -- ---- migration 002 (only if it has been applied) ----
  if to_regprocedure('public.take_snapshot(date)') is not null then
    insert into public.contracts (contract_id, company, status, unit_price, volume, sent_date)
      values ('LG000101TEST123777', 'TEST Signed', 'Signed', 100, 5, current_date);
    perform pg_temp.check('signed_date is stamped automatically when a contract is Signed',
      (select signed_date from public.contracts where contract_id = 'LG000101TEST123777') = (now() at time zone 'Asia/Kolkata')::date);
    perform public.take_snapshot((now() at time zone 'Asia/Kolkata')::date);
    perform pg_temp.check('snapshot counts the signed contract and its value',
      (select (metrics ->> 'contracts_signed')::int >= 1 and (metrics ->> 'signed_mtd')::numeric >= 500
         from public.daily_snapshots where day = (now() at time zone 'Asia/Kolkata')::date));
    perform pg_temp.check('snapshot lists leads by class',
      (select (metrics -> 'leads_by_class' ->> '3a')::int >= 1 from public.daily_snapshots where day = (now() at time zone 'Asia/Kolkata')::date));
    r := pg_temp.as_user(founder_email, 'select public.take_snapshot()');
    perform pg_temp.check('the app (logged-in users) cannot run take_snapshot', r like 'ERR 42501%', r);
    perform pg_temp.check('founder can read snapshots', pg_temp.count_as(founder_email, 'select 1 from public.daily_snapshots') >= 1);
    r := pg_temp.as_user(founder_email, 'delete from public.daily_snapshots');
    perform pg_temp.check('founder cannot delete snapshots', r = 'ok rows=0', r);
    -- put today's snapshot back exactly as it was
    if coalesce(snap_had, false) then
      update public.daily_snapshots set metrics = snap_before where day = today_ist;
    else
      delete from public.daily_snapshots where day = today_ist;
    end if;
  end if;

  -- ---- migration 003 (only if it has been applied) ----
  if to_regprocedure('public.digest_summary(text)') is not null then
    declare
      v jsonb;
      saved text := (select value from public.private_config where key = 'digest_token');
      tok constant text := 'TEST-digest-token-1234567890';
      dl uuid;
    begin
      insert into public.leads (company, email, class, phone) values ('TEST Digest Co', 'test.digest@example.com', '4', '447700900999') returning id into dl;
      insert into public.private_config (key, value)
        values ('digest_token', encode(sha256(convert_to(tok, 'utf8')), 'hex'))
        on conflict (key) do update set value = excluded.value;
      r := pg_temp.as_user('', 'select public.digest_summary(''wrong-token-wrong-token'')');
      perform pg_temp.check('digest refuses a wrong token', r like 'ERR 42501%', r);
      r := pg_temp.as_user('', 'select public.digest_summary(''short'')');
      perform pg_temp.check('digest refuses a short token', r like 'ERR 42501%', r);
      v := public.digest_summary(tok);
      perform pg_temp.check('digest works with the right token and has the expected parts',
        v ? 'week' and v ? 'waiting_leads' and v ? 'stuck_contracts' and v ? 'revenue_target');
      perform pg_temp.check('digest lists company names but never emails or phones',
        v::text like '%TEST Digest Co%' and v::text !~* '@|447700900999|"phone"|"email"|"contact"');
      r := pg_temp.as_user(founder_email, 'select value from public.private_config');
      perform pg_temp.check('logged-in users cannot read private_config', r like 'ERR 42501%', r);
      r := pg_temp.as_user(owner_email, 'select value from public.private_config');
      perform pg_temp.check('even the owner cannot read private_config', r like 'ERR 42501%', r);
      perform pg_temp.check('allowed user can read usage numbers',
        (select pg_temp.count_as(founder_email, 'select public.db_usage()')) = 1);
      r := pg_temp.as_user(stranger, 'select public.db_usage()');
      perform pg_temp.check('a stranger cannot read usage numbers', r like 'ERR 42501%', r);
      delete from public.leads where id = dl;
      if saved is null then delete from public.private_config where key = 'digest_token';
      else update public.private_config set value = saved where key = 'digest_token'; end if;
    end;
  end if;

  -- ---- clean up everything this script created ----
  delete from public.comments       where entity_id in (lid::text, lid2::text);
  delete from public.contracts      where contract_id like 'LG000101TEST123%';
  delete from public.linkedin_posts where id = pid;
  delete from public.leads          where id in (lid, lid2);
  delete from public.activity_log   where id > last_log;
end $$;

select name,
       case when ok then 'PASS' else 'FAIL' end as result,
       detail
from pg_temp.t_results
order by ok, name;
