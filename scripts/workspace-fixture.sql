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
-- Minimal Storage schema fixture, not an object server.
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text references storage.buckets,name text,owner_id text default auth.uid()::text,primary key(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select,insert on storage.objects to authenticated;
