-- Staging-only read-only metadata assessment, not a migration or release approval.
-- Set teamhub.reviewed_legacy_company_id and teamhub.reviewed_legacy_slug to
-- independently verified values in the staging session; neither is returned.
with expected(table_name) as (values
  ('ad_campaigns'),
  ('attendance'),
  ('custom_fields'),
  ('custom_records'),
  ('custom_sections'),
  ('customer_assignments'),
  ('customer_identity_conflicts'),
  ('customer_sale_executions'),
  ('daily_report_customer_apps'),
  ('daily_report_customers'),
  ('daily_report_deferrals'),
  ('daily_report_exemptions'),
  ('daily_reports'),
  ('employee_chat_messages'),
  ('employee_chat_preferences'),
  ('employee_chat_reactions'),
  ('employee_customer_apps'),
  ('employee_customers'),
  ('employee_daily_notes'),
  ('employee_days_off'),
  ('employee_deduction_notifications'),
  ('employee_deductions'),
  ('employee_employment_acknowledgements'),
  ('employee_employment_responses'),
  ('employee_employment_terms'),
  ('employee_leave_settings'),
  ('employee_note_audience'),
  ('employee_note_reactions'),
  ('employee_note_replies'),
  ('employee_push_subscriptions'),
  ('employee_sale_requests'),
  ('employee_smart_message_deliveries'),
  ('employee_smart_messages'),
  ('employee_task_settings'),
  ('employee_task_settings_audit'),
  ('employee_work_schedules'),
  ('leave_requests'),
  ('leaves'),
  ('manager_alerts'),
  ('master_customer_apps'),
  ('master_customers'),
  ('monthly_company_targets'),
  ('monthly_employee_targets'),
  ('sales_transactions'),
  ('work_policy_acknowledgements'),
  ('work_policy_articles'),
  ('work_policy_proposals'),
  ('work_policy_releases'),
  ('work_policy_round_members'),
  ('work_policy_vote_rounds'),
  ('work_policy_votes'),
  ('work_schedules')
), identity as (
  select (count(*) = 1 and coalesce(bool_and(
    c.id::text=current_setting('teamhub.reviewed_legacy_company_id',true) and
    c.slug=current_setting('teamhub.reviewed_legacy_slug',true) and c.status='active'),false))
    as reviewed_legacy_matches
  from public.company_settings s join public.companies c
    on c.name=coalesce(nullif(btrim(s.company_name),''),'Existing Workspace')
  where s.id is true
), inventory as (
  select e.table_name,c.oid,c.relkind,c.relrowsecurity,
    a.attnum,a.atttypid,a.attnotnull,a.atthasdef,d.oid as default_oid,
    exists(
      select 1 from pg_catalog.pg_constraint f
      join pg_catalog.pg_attribute parent_key on parent_key.attrelid=f.confrelid
        and parent_key.attname='id' and not parent_key.attisdropped
      where f.conrelid=c.oid and f.contype='f' and f.convalidated and f.confdeltype='r'
        and f.confrelid=pg_catalog.to_regclass('public.companies')
        and f.conkey=array[a.attnum] and f.confkey=array[parent_key.attnum]
    ) as validated_company_fk,
    exists(
      select 1 from pg_catalog.pg_policy p
      join pg_catalog.pg_roles r on r.rolname='authenticated'
      where p.polrelid=c.oid and p.polname=('tenant_guard_'||e.table_name)::name
        and not p.polpermissive and p.polcmd='*' and p.polroles=array[r.oid]
        and pg_catalog.pg_get_expr(p.polqual,p.polrelid)='private.has_active_company_membership(company_id)'
        and pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid)='private.has_active_company_membership(company_id)'
    ) as explicit_tenant_guard
  from expected e
  left join pg_catalog.pg_namespace ns on ns.nspname='public'
  left join pg_catalog.pg_class c on c.relnamespace=ns.oid and c.relname=e.table_name
  left join pg_catalog.pg_attribute a on a.attrelid=c.oid and a.attname='company_id' and a.attnum>0 and not a.attisdropped
  left join pg_catalog.pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
), issues as (
  select count(*)::int as expected_table_count,
    coalesce(array_agg(table_name order by table_name) filter(where relkind is distinct from 'r'),'{}') as missing_or_nonordinary_tables,
    coalesce(array_agg(table_name order by table_name) filter(where atttypid is distinct from 'uuid'::regtype or attnotnull is not true),'{}') as company_column_blockers,
    coalesce(array_agg(table_name order by table_name) filter(where atthasdef is true or default_oid is not null),'{}') as company_defaults_present,
    coalesce(array_agg(table_name order by table_name) filter(where not validated_company_fk),'{}') as missing_validated_company_fk,
    coalesce(array_agg(table_name order by table_name) filter(where relrowsecurity is not true or not explicit_tenant_guard),'{}') as missing_tenant_guard
  from inventory
)
select identity.reviewed_legacy_matches,issues.*,
  identity.reviewed_legacy_matches and cardinality(issues.missing_or_nonordinary_tables)=0
    and cardinality(issues.company_column_blockers)=0 and cardinality(issues.company_defaults_present)=0
    and cardinality(issues.missing_validated_company_fk)=0 and cardinality(issues.missing_tenant_guard)=0
    as checked_metadata_pass,
  true as writer_and_release_review_still_required
from identity cross join issues;
