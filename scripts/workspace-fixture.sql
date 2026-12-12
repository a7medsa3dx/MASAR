-- Disposable PostgreSQL only. GoTrue manages auth.users separately.
create role anon;
create role authenticated;
create role service_role;
create role api login password 'fixture' noinherit;
grant anon,authenticated to api;
create schema private;
create schema if not exists auth;
create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
grant usage on schema auth to authenticated;
create table public.company_settings(id boolean primary key,company_name text,address text,latitude float,longitude float,allowed_radius_m int,
 grace_minutes int,break_minutes int,timezone text,work_start time,work_end time,manager_logo_url text,employee_logo_url text);
create table public.profiles(id uuid primary key,role text default 'employee',active boolean default true,employee_code text,full_name text,job_title text,created_at timestamptz default now());
