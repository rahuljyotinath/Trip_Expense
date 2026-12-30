-- An unmerged branch once made these tables in the live database. The app does not use them.
-- Closing them keeps Supabase's public REST API out, like every other table.
alter table if exists auth_sessions enable row level security;
alter table if exists auth_rate_limits enable row level security;
alter table if exists auth_recovery_codes enable row level security;
