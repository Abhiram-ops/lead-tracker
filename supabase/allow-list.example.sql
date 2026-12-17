-- Who may sign in. Run this ONCE in the Supabase SQL editor, after schema.sql.
--
-- Replace the two example emails with the real ones (lowercase), then press Run.
-- IMPORTANT: do not save your real emails into any file in this repository. The repo is public.
-- (The list lives only in your Supabase database.)

delete from public.allowed_users where email in ('owner@example.com', 'founder@example.com');

insert into public.allowed_users (email, role, name) values
  ('your-email@example.com',    'owner',   'Your name'),
  ('founder-email@example.com', 'founder', 'Founder name')
on conflict (email) do update set role = excluded.role, name = excluded.name;

select email, role, name from public.allowed_users order by role;
