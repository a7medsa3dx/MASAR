-- Empty-project foundation. Not a legacy upgrade or data import.
-- No seed rows, role grants, module activation, triggers or API functions.
begin;
do $empty$
begin
 if pg_catalog.to_regclass('auth.users') is null or exists(
   select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relkind in ('r','p','f','v','m')
 ) then raise exception 'Clean TeamHub foundation requires an empty public schema and Supabase Auth'; end if;
end;
$empty$;
create table public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 username text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,29}$'),
 full_name text not null,
 auth_email text not null check (length(btrim(auth_email))>0),
 avatar_url text,
 employee_code text,
 job_title text,
 role text,
 active boolean not null default true,
 account_status text not null default 'active' check (account_status in ('active','suspended','deleted')),
 discoverable boolean not null default false,
 profile_visibility text not null default 'private' check (profile_visibility in ('public','connections','company','private')),
 connection_policy text not null default 'nobody' check (connection_policy in ('nobody','company_only','any_teamhub_user')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index profiles_clean_auth_email_key on public.profiles (lower(btrim(auth_email)));

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  status text not null default 'active' check (status in ('active','suspended','archived')),
  created_by uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.company_memberships (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete cascade,
  employee_code text null,
  display_name text null,
  job_title text null,
  employee_directory_consent boolean not null default false,
  role text not null check (role in ('owner','admin','manager','team_leader','member')),
  status text not null default 'active'
    check (status in ('invited','active','suspended','left')),
  joined_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_memberships_company_user_key unique (company_id, user_id),
  constraint company_memberships_company_user_role_key unique (company_id, user_id, role)
);

create unique index company_memberships_company_employee_code_uidx
  on public.company_memberships (company_id, lower(btrim(employee_code)))
  where employee_code is not null and btrim(employee_code) <> '';

create index company_memberships_user_status_idx
  on public.company_memberships (user_id, status);

create table public.company_workspace_settings (
  company_id uuid primary key
    references public.companies(id) on delete restrict,
  address text not null default '',
  latitude double precision null,
  longitude double precision null,
  allowed_radius_m integer not null default 150
    check (allowed_radius_m > 0 and allowed_radius_m <= 10000),
  grace_minutes integer not null default 0
    check (grace_minutes >= 0 and grace_minutes <= 1440),
  break_minutes integer not null default 0
    check (break_minutes >= 0 and break_minutes <= 1440),
  timezone text not null default 'UTC',
  work_start time not null default '09:00',
  work_end time not null default '17:00',
  manager_logo_url text null,
  employee_logo_url text null,
  late_check_in_enabled boolean not null default false,
  late_check_in_amount numeric(12,2) not null default 0
    check (late_check_in_amount >= 0),
  early_check_out_enabled boolean not null default false,
  early_check_out_amount numeric(12,2) not null default 0
    check (early_check_out_amount >= 0),
  daily_report_deduction_enabled boolean not null default false,
  daily_report_activation_date date null,
  daily_report_deduction_amount numeric(12,2) not null default 0
    check (daily_report_deduction_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint company_workspace_settings_coordinates_check check (
    (latitude is null and longitude is null) or
    (latitude between -90 and 90 and longitude between -180 and 180)
  )
);

create table public.company_enabled_modules (
 company_id uuid not null references public.companies(id) on delete restrict,
 module_key text not null check (module_key in ('attendance','leaves','sales','targets','commissions','customers','reports','campaigns','tasks','contracts','deductions','chat','ratings')),
 enabled boolean not null default false,
 changed_by uuid not null references public.profiles(id),
 changed_at timestamptz not null default now(),
 primary key(company_id,module_key)
);

alter table public.profiles enable row level security;
alter table public.companies enable row level security;
alter table public.company_memberships enable row level security;
alter table public.company_workspace_settings enable row level security;
alter table public.company_enabled_modules enable row level security;
revoke all on table public.profiles, public.companies, public.company_memberships, public.company_workspace_settings, public.company_enabled_modules
  from public,anon,authenticated,service_role;

commit;
