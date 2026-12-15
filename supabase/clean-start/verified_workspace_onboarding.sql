-- Clean-start identity and workspace provisioning. No signup, email or tenant rows are seeded.
-- Apply only after the reviewed empty-project foundation.
begin;
create schema if not exists private;
revoke all on schema private from public,anon;
grant usage on schema private to authenticated;

create or replace function public.provision_verified_personal_identity(p_user_id uuid,p_username text)
returns void language plpgsql security definer set search_path='' set row_security=off
as $fn$
declare
  v_email text;
  v_username text := pg_catalog.lower(pg_catalog.btrim(p_username));
begin
  if v_username is null or v_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
    raise exception using errcode='22023',message='Invalid username';
  end if;
  select u.email into v_email from auth.users u
    where u.id=p_user_id and u.email_confirmed_at is not null
      and u.email is not null and not u.is_anonymous
      and u.raw_user_meta_data->'teamhub_personal_signup'='true'::jsonb
    for share;
  if not found then
    raise exception using errcode='42501',message='Verified personal signup required';
  end if;
  -- Existing identities are verified by the caller and are never rewritten.
  insert into public.profiles(id,username,full_name,auth_email,role,employee_code,
    active,account_status,discoverable,profile_visibility,connection_policy)
  values(p_user_id,v_username,v_username,v_email,null,null,true,'active',false,'private','nobody')
  on conflict (id) do nothing;
end;
$fn$;

revoke all on function public.provision_verified_personal_identity(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.provision_verified_personal_identity(uuid,text) to service_role;

create or replace function private.insert_neutral_company_workspace_settings(p_company_id uuid)
returns void language plpgsql security invoker set search_path='' as $fn$
begin
  insert into public.company_workspace_settings (
    company_id, address, latitude, longitude, allowed_radius_m,
    grace_minutes, break_minutes, timezone, work_start, work_end,
    manager_logo_url, employee_logo_url,
    late_check_in_enabled, late_check_in_amount,
    early_check_out_enabled, early_check_out_amount,
    daily_report_deduction_enabled, daily_report_activation_date,
    daily_report_deduction_amount
  )
  values (
    -- Placeholder hours satisfy the existing NOT NULL columns only.
    -- No location or deduction policy is inherited, and no module is enabled.
    p_company_id, '', null, null, 150,
    0, 0, 'UTC', time '09:00', time '17:00',
    null, null, false, 0, false, 0, false, null, 0
  );
end;
$fn$;
revoke all on function private.insert_neutral_company_workspace_settings(uuid)
  from public,anon,authenticated,service_role;

create or replace function public.create_company_workspace(
  p_user_id uuid,
  p_name text,
  p_slug text,
  p_display_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_company public.companies%rowtype;
begin
  if p_user_id is null
     or p_name is null
     or length(btrim(p_name)) < 2
     or length(btrim(p_name)) > 100
     or p_slug is null
     or p_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$' then
    raise exception using errcode = '22023', message = 'Invalid workspace details';
  end if;

  perform 1 from public.profiles p
    join auth.users u on u.id=p.id
    where p.id=p_user_id and p.active and p.account_status='active'
      and u.email_confirmed_at is not null and not u.is_anonymous
    for share of p,u;
  if not found then
    raise exception using errcode='42501',message='Active verified account required';
  end if;

  insert into public.companies (name, slug, created_by, status)
  values (btrim(p_name), p_slug, p_user_id, 'active')
  returning * into v_company;

  insert into public.company_memberships (
    company_id, user_id, employee_code, display_name, job_title,
    role, status, joined_at
  )
  values (
    v_company.id, p_user_id, null, nullif(btrim(coalesce(p_display_name, '')), ''),
    null, 'owner', 'active', pg_catalog.now()
  );

  perform private.insert_neutral_company_workspace_settings(v_company.id);

  return pg_catalog.jsonb_build_object(
    'company', pg_catalog.jsonb_build_object(
      'id', v_company.id, 'name', v_company.name,
      'slug', v_company.slug, 'status', v_company.status
    ),
    'membership', pg_catalog.jsonb_build_object(
      'user_id', p_user_id, 'company_id', v_company.id,
      'role', 'owner', 'status', 'active'
    )
  );
end;
$function$;

revoke all on function public.create_company_workspace(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_company_workspace(uuid, text, text, text)
  to service_role;

create or replace function private.has_active_company_membership(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $function$
  select exists (
    select 1
    from public.company_memberships m
    join public.profiles p on p.id = m.user_id
    join public.companies c on c.id = m.company_id and c.status = 'active'
    where m.company_id = p_company_id
      and m.user_id = (select auth.uid())
      and (select auth.jwt()->>'is_anonymous') = 'false'
      and m.status = 'active'
      and p.account_status = 'active'
      and p.active is true
  );
$function$;

create or replace function private.has_company_role(
  p_company_id uuid,
  p_allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $function$
  select exists (
    select 1
    from public.company_memberships m
    join public.profiles p on p.id = m.user_id
    join public.companies c on c.id = m.company_id and c.status = 'active'
    where m.company_id = p_company_id
      and m.user_id = (select auth.uid())
      and (select auth.jwt()->>'is_anonymous') = 'false'
      and m.status = 'active'
      and p.account_status = 'active'
      and p.active is true
      and m.role = any(coalesce(p_allowed_roles, array[]::text[]))
  );
$function$;

revoke all on function private.has_active_company_membership(uuid) from public, anon, authenticated, service_role;
revoke all on function private.has_company_role(uuid, text[]) from public, anon, authenticated, service_role;
grant execute on function private.has_active_company_membership(uuid) to authenticated;
grant execute on function private.has_company_role(uuid, text[]) to authenticated;

grant select (id,name,status) on public.companies to authenticated;
grant select (company_id,user_id,role,status) on public.company_memberships to authenticated;
grant select (company_id,module_key,enabled) on public.company_enabled_modules to authenticated;
create policy clean_companies_select on public.companies for select to authenticated
using (private.has_active_company_membership(id));
create policy clean_memberships_select_own on public.company_memberships for select to authenticated
using (user_id=(select auth.uid()) and private.has_active_company_membership(company_id));
create policy clean_modules_select_admin on public.company_enabled_modules for select to authenticated
using (private.has_company_role(company_id,array['owner','admin']::text[]));

-- Exact column access needed by the verified personal-identity, company-create
-- and company-context Edge entry points. No actor-selected API writes.
grant select (id, full_name, active, account_status) on public.profiles to service_role;
grant select (id, name, slug, status) on public.companies to service_role;
grant select (user_id, company_id, role, status, employee_code, display_name, job_title)
 on public.company_memberships to service_role;
grant select on public.company_workspace_settings to service_role;

commit;
