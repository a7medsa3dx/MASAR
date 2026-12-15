-- Read-only review of the legacy relation catalog before the first tenancy wave.
-- Baseline reviewed on 2026-12-13: 90 prospective tenant links and 3 global application catalog links.
-- No business rows or function definitions. This is a drift check, not an application or release gate.
WITH links AS (
SELECT child.relname AS child_table, c.conname AS constraint_name, parent_ns.nspname AS parent_schema,parent.relname AS parent_table,
ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=child.oid AND a.attnum=k.attnum ORDER BY k.ord) AS child_columns,
ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(attnum,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=parent.oid AND a.attnum=k.attnum ORDER BY k.ord) AS parent_columns,
c.confupdtype::text AS on_update,c.confdeltype::text AS on_delete,c.confmatchtype::text AS match_kind,c.convalidated AS validated,c.condeferrable AS is_deferrable,c.condeferred AS initially_deferred
FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_class child ON child.oid=c.conrelid JOIN pg_catalog.pg_namespace child_ns ON child_ns.oid=child.relnamespace
JOIN pg_catalog.pg_class parent ON parent.oid=c.confrelid JOIN pg_catalog.pg_namespace parent_ns ON parent_ns.oid=parent.relnamespace
WHERE c.contype='f' AND child_ns.nspname='public' AND child.relname=ANY(ARRAY['ad_campaigns','attendance','custom_fields','custom_records','custom_sections','customer_assignments','customer_identity_conflicts','customer_sale_executions','daily_report_customer_apps','daily_report_customers','daily_report_deferrals','daily_report_exemptions','daily_reports','employee_chat_messages','employee_chat_preferences','employee_chat_reactions','employee_customer_apps','employee_customers','employee_daily_notes','employee_days_off','employee_deduction_notifications','employee_deductions','employee_employment_acknowledgements','employee_employment_responses','employee_employment_terms','employee_leave_settings','employee_note_audience','employee_note_reactions','employee_note_replies','employee_push_subscriptions','employee_sale_requests','employee_smart_message_deliveries','employee_smart_messages','employee_task_settings','employee_task_settings_audit','employee_work_schedules','leave_requests','leaves','manager_alerts','master_customer_apps','master_customers','monthly_company_targets','monthly_employee_targets','sales_transactions','work_policy_acknowledgements','work_policy_articles','work_policy_proposals','work_policy_releases','work_policy_round_members','work_policy_vote_rounds','work_policy_votes','work_schedules'])
AND ((parent_ns.nspname='public' AND parent.relname=ANY(ARRAY['ad_campaigns','attendance','custom_fields','custom_records','custom_sections','customer_assignments','customer_identity_conflicts','customer_sale_executions','daily_report_customer_apps','daily_report_customers','daily_report_deferrals','daily_report_exemptions','daily_reports','employee_chat_messages','employee_chat_preferences','employee_chat_reactions','employee_customer_apps','employee_customers','employee_daily_notes','employee_days_off','employee_deduction_notifications','employee_deductions','employee_employment_acknowledgements','employee_employment_responses','employee_employment_terms','employee_leave_settings','employee_note_audience','employee_note_reactions','employee_note_replies','employee_push_subscriptions','employee_sale_requests','employee_smart_message_deliveries','employee_smart_messages','employee_task_settings','employee_task_settings_audit','employee_work_schedules','leave_requests','leaves','manager_alerts','master_customer_apps','master_customers','monthly_company_targets','monthly_employee_targets','sales_transactions','work_policy_acknowledgements','work_policy_articles','work_policy_proposals','work_policy_releases','work_policy_round_members','work_policy_vote_rounds','work_policy_votes','work_schedules','profiles','application_types'])) OR (parent_ns.nspname='auth' AND parent.relname='users'))
), observed AS (
  SELECT count(*) FILTER (WHERE parent_table NOT IN ('profiles','users','application_types'))::int AS operational_links,
    count(*) FILTER (WHERE parent_schema='public' AND parent_table='profiles')::int AS profile_links,
    count(*) FILTER (WHERE parent_schema='auth' AND parent_table='users')::int AS auth_user_links,
    count(*) FILTER (WHERE parent_schema='public' AND parent_table='application_types')::int AS global_catalog_links,
    count(*) FILTER (WHERE NOT validated OR is_deferrable)::int AS unvalidated_or_deferrable,
    count(*) FILTER (WHERE (parent_table='profiles' OR parent_schema='auth')
      AND (cardinality(child_columns)<>1 OR parent_columns<>ARRAY['id']::text[]))::int AS unexpected_identity_shape,
    count(*) FILTER (WHERE on_delete='n')::int AS on_delete_set_null,
    count(*) FILTER (WHERE on_delete='c')::int AS on_delete_cascade,
    md5(coalesce(jsonb_agg(to_jsonb(links) ORDER BY child_table COLLATE "C",constraint_name COLLATE "C"),'[]'::jsonb)::text) AS ordered_link_shape_digest
  FROM links
), unknown AS (
  SELECT count(*)::int AS outside_reviewed_parent_scope
  FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_class child ON child.oid=c.conrelid
  JOIN pg_catalog.pg_namespace cn ON cn.oid=child.relnamespace
  JOIN pg_catalog.pg_class parent ON parent.oid=c.confrelid
  JOIN pg_catalog.pg_namespace pn ON pn.oid=parent.relnamespace
  WHERE c.contype='f' AND cn.nspname='public' AND child.relname=ANY(ARRAY['ad_campaigns','attendance','custom_fields','custom_records','custom_sections','customer_assignments','customer_identity_conflicts','customer_sale_executions','daily_report_customer_apps','daily_report_customers','daily_report_deferrals','daily_report_exemptions','daily_reports','employee_chat_messages','employee_chat_preferences','employee_chat_reactions','employee_customer_apps','employee_customers','employee_daily_notes','employee_days_off','employee_deduction_notifications','employee_deductions','employee_employment_acknowledgements','employee_employment_responses','employee_employment_terms','employee_leave_settings','employee_note_audience','employee_note_reactions','employee_note_replies','employee_push_subscriptions','employee_sale_requests','employee_smart_message_deliveries','employee_smart_messages','employee_task_settings','employee_task_settings_audit','employee_work_schedules','leave_requests','leaves','manager_alerts','master_customer_apps','master_customers','monthly_company_targets','monthly_employee_targets','sales_transactions','work_policy_acknowledgements','work_policy_articles','work_policy_proposals','work_policy_releases','work_policy_round_members','work_policy_vote_rounds','work_policy_votes','work_schedules'])
    AND NOT ((pn.nspname='public' AND parent.relname=ANY(ARRAY['ad_campaigns','attendance','custom_fields','custom_records','custom_sections','customer_assignments','customer_identity_conflicts','customer_sale_executions','daily_report_customer_apps','daily_report_customers','daily_report_deferrals','daily_report_exemptions','daily_reports','employee_chat_messages','employee_chat_preferences','employee_chat_reactions','employee_customer_apps','employee_customers','employee_daily_notes','employee_days_off','employee_deduction_notifications','employee_deductions','employee_employment_acknowledgements','employee_employment_responses','employee_employment_terms','employee_leave_settings','employee_note_audience','employee_note_reactions','employee_note_replies','employee_push_subscriptions','employee_sale_requests','employee_smart_message_deliveries','employee_smart_messages','employee_task_settings','employee_task_settings_audit','employee_work_schedules','leave_requests','leaves','manager_alerts','master_customer_apps','master_customers','monthly_company_targets','monthly_employee_targets','sales_transactions','work_policy_acknowledgements','work_policy_articles','work_policy_proposals','work_policy_releases','work_policy_round_members','work_policy_vote_rounds','work_policy_votes','work_schedules','profiles','application_types']))
      OR (pn.nspname='auth' AND parent.relname='users'))
), reviewed(operational,profiles,auth_users,global_catalog,digest) AS (
  VALUES (32,56,2,3,'d57e43738cc08b4d646f790157a501b7')
)
SELECT observed.*, unknown.outside_reviewed_parent_scope,
  observed.operational_links=reviewed.operational
    AND observed.profile_links=reviewed.profiles
    AND observed.auth_user_links=reviewed.auth_users
    AND observed.global_catalog_links=reviewed.global_catalog
    AND observed.unvalidated_or_deferrable=0
    AND observed.unexpected_identity_shape=0
    AND unknown.outside_reviewed_parent_scope=0
    AND observed.ordered_link_shape_digest=reviewed.digest AS matches_reviewed_legacy_catalog,
  true AS referential_actions_data_and_release_review_still_required
FROM observed CROSS JOIN unknown CROSS JOIN reviewed;
