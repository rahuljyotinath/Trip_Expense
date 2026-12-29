-- Accounts: verified email and session revocation.
alter table profiles add column if not exists email_verified_at text;
alter table profiles add column if not exists session_epoch integer not null default 0;
create unique index if not exists profiles_verified_email_idx
  on profiles (lower(email)) where email is not null and email_verified_at is not null;

-- Roster keeps the order people were added in.
alter table members add column if not exists position integer not null default 0;

-- Invites can name one exact account instead of an unverified email or phone.
alter table trip_invites add column if not exists invited_profile_id text references profiles (id) on delete cascade;
create index if not exists trip_invites_email_idx on trip_invites (lower(invited_email)) where status = 'pending';
create index if not exists trip_invites_phone_idx on trip_invites (invited_phone) where status = 'pending';
create index if not exists trip_invites_profile_idx on trip_invites (invited_profile_id) where status = 'pending';

-- One join request per person per trip. Keep the most useful row where there were several.
delete from join_requests where id in (
  select id from (
    select id, row_number() over (
      partition by group_id, profile_id
      order by case status when 'approved' then 0 when 'pending' then 1 else 2 end, created_at desc, id
    ) as rank
    from join_requests
  ) ranked where rank > 1
);
create unique index if not exists join_requests_group_profile_unique on join_requests (group_id, profile_id);

-- Emailed links. Only a hash of the token is stored.
create table if not exists auth_tokens (
  token_hash text primary key,
  profile_id text not null references profiles (id) on delete cascade,
  kind text not null,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists auth_tokens_profile_idx on auth_tokens (profile_id, kind);

create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count integer not null
);

-- The app connects as the table owner, which row level security does not restrict.
-- Turning it on closes these tables to Supabase's public REST API.
alter table ledger_store enable row level security;
alter table ledger_meta enable row level security;
alter table profiles enable row level security;
alter table trips enable row level security;
alter table trip_admin_profiles enable row level security;
alter table members enable row level security;
alter table expenses enable row level security;
alter table payments enable row level security;
alter table join_requests enable row level security;
alter table trip_invites enable row level security;
alter table contacts enable row level security;
alter table auth_tokens enable row level security;
alter table rate_limits enable row level security;
