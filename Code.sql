-- ============================================================
-- DFLC Portal — Supabase setup (basic backend, capstone scope)
-- Run this once in Supabase Dashboard → SQL Editor → New query
-- ============================================================

-- 1. One table holding the whole app "database" as a single JSON blob,
--    matching the app's existing in-memory `db` object 1:1.
create table if not exists app_state (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2. Row Level Security must be ON, but since this app has its own
--    username/password check (not Supabase Auth), every request comes
--    in using the public "publishable" (anon) key. So we allow that
--    anon role to read/write freely. This is fine for a capstone demo,
--    but note: anyone with the URL + publishable key could read/edit
--    the data directly via the Supabase API — there's no real
--    per-user access control at the database level.
alter table app_state enable row level security;

drop policy if exists "anon full access" on app_state;
create policy "anon full access"
  on app_state
  for all
  to anon
  using (true)
  with check (true);

-- 3. (Optional) seed an empty row so the first load doesn't 404 —
--    not required, the app will create it automatically on first save.
-- insert into app_state (key, value) values ('DFLC_school_db_v1', '{}'::jsonb)
-- on conflict (key) do nothing;