-- Read-only first-install compatibility for the workspace foundation and operational backfill.
-- Run with a catalog-readable operator in a READ ONLY transaction. Never reads business rows.
-- A structurally matching catalog is not a data, compatibility, backup or release approval.
WITH required_columns(relation_name,column_name,expected_type,requires_not_null) AS (
  VALUES
    ('attendance_deduction_settings','early_check_out_amount','numeric'::regtype,true),
    ('attendance_deduction_settings','early_check_out_enabled','bool'::regtype,true),
    ('attendance_deduction_settings','id','bool'::regtype,true),
    ('attendance_deduction_settings','late_check_in_amount','numeric'::regtype,true),
    ('attendance_deduction_settings','late_check_in_enabled','bool'::regtype,true),
    ('attendance_deduction_settings','updated_at','timestamptz'::regtype,true),
    ('company_settings','address','text'::regtype,true),
    ('company_settings','allowed_radius_m','int4'::regtype,true),
    ('company_settings','break_minutes','int4'::regtype,true),
    ('company_settings','company_name','text'::regtype,true),
    ('company_settings','employee_logo_url','text'::regtype,false),
    ('company_settings','grace_minutes','int4'::regtype,true),
    ('company_settings','id','bool'::regtype,true),
    ('company_settings','latitude','float8'::regtype,false),
    ('company_settings','longitude','float8'::regtype,false),
    ('company_settings','manager_logo_url','text'::regtype,false),
    ('company_settings','timezone','text'::regtype,true),
    ('company_settings','updated_at','timestamptz'::regtype,true),
    ('company_settings','work_end','time'::regtype,false),
    ('company_settings','work_start','time'::regtype,false),
    ('daily_report_deduction_settings','activation_date','date'::regtype,false),
    ('daily_report_deduction_settings','deduction_amount','numeric'::regtype,true),
    ('daily_report_deduction_settings','enabled','bool'::regtype,true),
    ('daily_report_deduction_settings','id','bool'::regtype,true),
    ('daily_report_deduction_settings','updated_at','timestamptz'::regtype,true),
    ('profiles','active','bool'::regtype,true),
    ('profiles','created_at','timestamptz'::regtype,true),
    ('profiles','employee_code','text'::regtype,true),
    ('profiles','full_name','text'::regtype,true),
    ('profiles','id','uuid'::regtype,true),
    ('profiles','job_title','text'::regtype,false),
    ('profiles','role','text'::regtype,true)
), required_keys(relation_name) AS (
  VALUES ('profiles'),('company_settings'),('attendance_deduction_settings'),('daily_report_deduction_settings')
), required_relations AS (
  SELECT k.relation_name,c.oid
  FROM required_keys k
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname='public'
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid AND c.relname=k.relation_name AND c.relkind='r'
), column_drift AS (
  SELECT r.relation_name||'.'||r.column_name AS column_key
  FROM required_columns r JOIN required_relations rr USING(relation_name)
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=rr.oid AND a.attname=r.column_name AND a.attnum>0 AND NOT a.attisdropped
  WHERE a.atttypid IS DISTINCT FROM r.expected_type::oid
     OR (r.requires_not_null AND a.attnotnull IS DISTINCT FROM true)
), key_drift AS (
  SELECT r.relation_name
  FROM required_relations r
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid AND a.attname='id' AND a.attnum>0 AND NOT a.attisdropped
    WHERE c.conrelid=r.oid AND c.contype='p' AND c.convalidated AND NOT c.condeferrable
      AND c.conkey=ARRAY[a.attnum]::smallint[]
  )
), profile_hooks AS (
  SELECT t.tgname::text AS trigger_name,
    cardinality(t.tgattr::smallint[])=0 OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid=r.oid AND a.attnum=ANY(t.tgattr) AND a.attname='account_status'
    ) AS touches_status
  FROM required_relations r JOIN pg_catalog.pg_trigger t ON t.tgrelid=r.oid
  WHERE r.relation_name='profiles' AND NOT t.tgisinternal AND t.tgenabled<>'D' AND (t.tgtype & 16)<>0
), first_wave_events AS (
  SELECT evtname::text AS trigger_name
  FROM pg_catalog.pg_event_trigger
  WHERE evtenabled<>'D'
    AND evtevent IN ('ddl_command_start','ddl_command_end','table_rewrite')
    AND (evttags IS NULL OR evttags && ARRAY['CREATE TABLE','ALTER TABLE','CREATE INDEX','COMMENT']::text[])
), unexpected_existing AS (
  SELECT target.relation_name
  FROM (VALUES ('companies'),('company_memberships'),('company_workspace_settings')) target(relation_name)
  JOIN pg_catalog.pg_namespace n ON n.nspname='public'
  JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid AND c.relname=target.relation_name
  UNION ALL
  SELECT 'profiles.account_status'
  FROM required_relations r JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid
  WHERE r.relation_name='profiles' AND a.attname='account_status' AND a.attnum>0 AND NOT a.attisdropped
)
SELECT
  coalesce((SELECT array_agg(relation_name ORDER BY relation_name) FROM required_relations WHERE oid IS NULL),ARRAY[]::text[]) AS missing_ordinary_tables,
  coalesce((SELECT array_agg(column_key ORDER BY column_key) FROM column_drift),ARRAY[]::text[]) AS required_column_drift,
  coalesce((SELECT array_agg(relation_name ORDER BY relation_name) FROM key_drift),ARRAY[]::text[]) AS missing_single_column_primary_keys,
  coalesce((SELECT array_agg(relation_name ORDER BY relation_name) FROM unexpected_existing),ARRAY[]::text[]) AS preexisting_first_wave_objects,
  coalesce((SELECT array_agg(trigger_name ORDER BY trigger_name) FROM profile_hooks WHERE touches_status),ARRAY[]::text[]) AS profile_status_hooks_to_review,
  coalesce((SELECT array_agg(trigger_name ORDER BY trigger_name) FROM profile_hooks WHERE NOT touches_status),ARRAY[]::text[]) AS other_column_profile_hooks,
  coalesce((SELECT array_agg(trigger_name ORDER BY trigger_name) FROM first_wave_events),ARRAY[]::text[]) AS ddl_hooks_to_review,
  NOT EXISTS(SELECT 1 FROM column_drift)
    AND NOT EXISTS(SELECT 1 FROM key_drift)
    AND NOT EXISTS(SELECT 1 FROM unexpected_existing)
    AND NOT EXISTS(SELECT 1 FROM profile_hooks WHERE touches_status)
    AND NOT EXISTS(SELECT 1 FROM first_wave_events)
    AND current_setting('server_version_num')::integer>=110000 AS catalog_has_no_unreviewed_blockers,
  true AS data_backup_and_release_review_still_required;
