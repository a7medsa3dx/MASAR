-- Isolated staging only. Bind the independently reviewed company UUID,
-- exact configured timezone, and explicit cutover instant ($1, $2, $3).
-- Operator-only read: no install, grants, explicit locks, or employee details.
-- Require a role with unfiltered visibility over these tables in a read-only
-- transaction. A clean snapshot never authorizes rollout or proves DST support.
with input as (
  select $1::uuid as company_id, $2::text as expected_zone, $3::timestamptz as as_of,
    not (pg_catalog.row_security_active('public.companies'::regclass)
      or pg_catalog.row_security_active('public.company_workspace_settings'::regclass)
      or pg_catalog.row_security_active('public.employee_work_schedules'::regclass)
      or pg_catalog.row_security_active('public.company_memberships'::regclass)
      or pg_catalog.row_security_active('public.profiles'::regclass)
      or pg_catalog.row_security_active('public.attendance'::regclass)) as full_visibility
), scope as materialized (
  select i.*, s.timezone, s.work_start, s.work_end,
    case
      when not i.full_visibility then 'insufficient_visibility'
      when i.as_of is null or not pg_catalog.isfinite(i.as_of) then 'invalid_cutover_instant'
      when c.id is null or c.status is distinct from 'active' then 'company_unavailable'
      when c.slug is null then 'company_identity_unverified'
      when c.slug = 'el-lithy-group' then 'legacy_company_excluded'
      when s.company_id is null then 'settings_unavailable'
      when s.timezone is distinct from i.expected_zone
        or s.timezone !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+.-]+)+)$'
        or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=s.timezone)
        then 'timezone_unverified'
      else 'verified_scope'
    end as scope_state
  from input i
  left join public.companies c on c.id=i.company_id
  left join public.company_workspace_settings s on s.company_id=c.id
), verified as materialized (
  select company_id, as_of, (as_of at time zone timezone)::date as work_date,
    work_start, work_end
  from scope where scope_state='verified_scope'
), active_members as (
  select distinct v.company_id,m.user_id
  from verified v join public.company_memberships m on m.company_id=v.company_id
  join public.profiles p on p.id=m.user_id
  where m.status='active' and m.role='member' and p.active is true and p.account_status='active'
), schedule_counts as (
  select count(*) filter(where problem.duplicate)::int as duplicate_schedule_employees,
    count(*) filter(where problem.unsupported)::int as unsupported_override_employees
  from active_members m join verified v using(company_id)
  cross join lateral (
    select count(*)>1 as duplicate,
      coalesce(bool_or(s.active is distinct from false and (
        coalesce(s.work_start,v.work_start) is null or coalesce(s.work_end,v.work_end) is null
        or extract(hour from coalesce(s.work_start,v.work_start))=24
        or (extract(hour from coalesce(s.work_end,v.work_end))*60 + extract(minute from coalesce(s.work_end,v.work_end)))
          <= (extract(hour from coalesce(s.work_start,v.work_start))*60 + extract(minute from coalesce(s.work_start,v.work_start)))
      )),false) as unsupported
    from public.employee_work_schedules s
    where s.company_id=m.company_id and s.employee_id=m.user_id
  ) problem
), open_counts as (
  select count(*) filter(where a.work_date < v.work_date and a.check_in<=v.as_of)::int as earlier_open_shifts,
    count(*) filter(where a.work_date = v.work_date and a.check_in<=v.as_of)::int as same_day_open_shifts,
    count(*) filter(where a.work_date is null or a.work_date > v.work_date
      or a.check_in > v.as_of or not pg_catalog.isfinite(a.check_in)
      or not pg_catalog.isfinite(a.work_date))::int as unresolved_open_dates
  from verified v join public.attendance a on a.company_id=v.company_id
  where a.check_in is not null and a.check_out is null
), findings as (
  select v.work_date,
    (v.work_start is null or v.work_end is null or extract(hour from v.work_start)=24
      or (extract(hour from v.work_end)*60 + extract(minute from v.work_end))
        <= (extract(hour from v.work_start)*60 + extract(minute from v.work_start))) as unsupported_default,
    schedules.*, shifts.*
  from verified v cross join schedule_counts schedules cross join open_counts shifts
)
select s.scope_state, f.*,
  coalesce(s.scope_state='verified_scope' and not f.unsupported_default
    and f.duplicate_schedule_employees=0 and f.unsupported_override_employees=0
    and f.earlier_open_shifts=0 and f.same_day_open_shifts=0 and f.unresolved_open_dates=0,false)
    as snapshot_clear,
  true as release_review_still_required
from scope s left join findings f on true;
