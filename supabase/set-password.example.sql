-- Give someone a password so they can sign in with email + password.
-- Run in the Supabase SQL editor. Do this once per person, then each person changes it
-- themselves with the "Password" button at the top of the app.
--
-- 1. Replace the example email and the TEMPORARY password below, then press Run.
-- 2. Afterwards delete the query from the SQL editor's history (the password is in its text),
--    and do not save real emails or passwords into any file in this repository. It is public.
--
-- If the check at the bottom returns no row, that person has no account yet:
-- Supabase > Authentication > Users > Add user > Create new user (tick "Auto Confirm User").
-- Their email must also be on the allow-list (see allow-list.example.sql).

update auth.users
set encrypted_password = extensions.crypt('CHOOSE-A-LONG-TEMPORARY-PASSWORD', extensions.gen_salt('bf')),
    email_confirmed_at = coalesce(email_confirmed_at, now())
where lower(email) = lower('person@example.com');

select email,
       email_confirmed_at is not null as confirmed,
       encrypted_password is not null and encrypted_password <> '' as has_password
from auth.users
where lower(email) = lower('person@example.com');
