-- Run this once in Supabase → SQL Editor to turn on live (real-time) updates
-- for the portal. Without it, the portal still syncs every 20 seconds.
alter publication supabase_realtime add table public.app_state;
