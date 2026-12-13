-- Operator-only isolated Staging check, never an application endpoint.
-- Bind reviewed company UUID, exact configured named zone and finite cutover
-- instant ($1, $2, $3). Use an unfiltered role in a read-only transaction.
-- This snapshot returns aggregate counts only and never authorizes activation.
with input as materialized (
  select $1::uuid as company_id,$2::text as expected_zone,$3::timestamptz as as_of,
    pg_catalog.current_setting('transaction_read_only')='on' as read_only,
    not (
      pg_catalog.row_security_active('public.companies'::regclass)
      or pg_catalog.row_security_active('public.company_workspace_settings'::regclass)
      or pg_catalog.row_security_active('public.daily_reports'::regclass)
      or pg_catalog.row_security_active('public.ad_campaigns'::regclass)
      or pg_catalog.row_security_active('public.daily_report_exemptions'::regclass)
      or pg_catalog.row_security_active('public.daily_report_deferrals'::regclass)
    ) as full_visibility
), scope as materialized (
  select i.company_id,i.as_of,s.timezone,
    case
      when not i.full_visibility then 'insufficient_visibility'
      when not i.read_only then 'read_only_required'
      when i.as_of is null or not pg_catalog.isfinite(i.as_of) then 'invalid_cutover_instant'
      when c.id is null or c.status is distinct from 'active' then 'company_unavailable'
      when nullif(pg_catalog.btrim(c.slug),'') is null then 'company_identity_unverified'
      when c.slug='el-lithy-group' then 'legacy_company_excluded'
      when s.company_id is null then 'settings_unavailable'
      when s.timezone is null or s.timezone is distinct from i.expected_zone
        or pg_catalog.char_length(s.timezone)>128 or s.timezone !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+.-]+)+)$'
        or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=s.timezone)
        then 'timezone_unverified'
      else 'verified_scope'
    end as scope_state
  from input i left join public.companies c on c.id=i.company_id
    left join public.company_workspace_settings s on s.company_id=c.id
), days as materialized (
  select company_id,as_of,(as_of at time zone 'Africa/Cairo')::date as cairo_day,
    (as_of at time zone timezone)::date as company_day
  from scope where scope_state='verified_scope'
), day_reports as materialized (
  select r.employee_id,r.report_date,d.cairo_day,d.company_day
  from days d join public.daily_reports r on r.company_id=d.company_id
    and r.report_date in (d.cairo_day,d.company_day)
), report_counts as (
  select count(*) filter(where report_date=cairo_day)::int as cairo_day_reports,
    count(*) filter(where report_date=company_day)::int as company_day_reports,
    count(*) filter(where employee_id is null)::int as unresolved_report_owners
  from day_reports
), employee_counts as (
  select count(*) filter(where cairo_reports>1 or company_reports>1)::int as duplicate_employee_days,
    count(*) filter(where dates_differ and cairo_reports>0 and company_reports>0)::int as employees_on_both_days
  from (
    select employee_id,count(*) filter(where report_date=cairo_day) as cairo_reports,
      count(*) filter(where report_date=company_day) as company_reports,
      pg_catalog.bool_or(cairo_day<>company_day) as dates_differ
    from day_reports where employee_id is not null group by employee_id
  ) grouped
), campaigns as (
  select count(*) filter(where cairo_eligible)::int as cairo_open_campaigns,
    count(*) filter(where company_eligible)::int as company_open_campaigns,
    count(*) filter(where cairo_eligible<>company_eligible)::int as campaign_window_mismatches
  from (
    select (c.starts_on<=d.cairo_day and (c.ends_on is null or c.ends_on>=d.cairo_day)) as cairo_eligible,
      (c.starts_on<=d.company_day and (c.ends_on is null or c.ends_on>=d.company_day)) as company_eligible
    from days d join public.ad_campaigns c on c.company_id=d.company_id
      where c.status='open' and c.archived_at is null
  ) eligible
), exemptions as (
  select count(*)::int as exemptions_in_either_day
  from days d join public.daily_report_exemptions e on e.company_id=d.company_id
    and e.report_date in (d.cairo_day,d.company_day)
), deferrals as (
  select count(*)::int as deferrals_in_either_day,
    count(*) filter(where f.deadline_at is null or not pg_catalog.isfinite(f.deadline_at))::int as unverified_deferral_deadlines
  from days d join public.daily_report_deferrals f on f.company_id=d.company_id
    and f.report_date in (d.cairo_day,d.company_day)
), findings as (
  select d.cairo_day,d.company_day,d.cairo_day<>d.company_day as day_mismatch, r.*, e.*, c.*, x.*, f.*
  from days d cross join report_counts r cross join employee_counts e cross join campaigns c
    cross join exemptions x cross join deferrals f
)
select s.scope_state,
  pg_catalog.to_char(f.cairo_day::timestamp,'YYYY-MM-DD') as cairo_day,
  pg_catalog.to_char(f.company_day::timestamp,'YYYY-MM-DD') as company_day,
  f.day_mismatch,f.cairo_day_reports,f.company_day_reports,f.unresolved_report_owners,
  f.duplicate_employee_days,f.employees_on_both_days,f.cairo_open_campaigns,f.company_open_campaigns,
  f.campaign_window_mismatches,f.exemptions_in_either_day,f.deferrals_in_either_day,f.unverified_deferral_deadlines,
  coalesce(s.scope_state='verified_scope' and not f.day_mismatch and f.duplicate_employee_days=0
    and f.unresolved_report_owners=0 and f.cairo_open_campaigns=1 and f.company_open_campaigns=1
    and f.campaign_window_mismatches=0 and f.exemptions_in_either_day=0 and f.deferrals_in_either_day=0,false)
    as snapshot_clear,
  true as release_review_still_required
from scope s left join findings f on true;
