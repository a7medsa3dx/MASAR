-- Read-only, isolated operator inventory. No attendance rows, trigger bodies,
-- or credentials are read. This does not authorize or certify any writer.
with scope as materialized (
  select case when pg_catalog.current_setting('transaction_read_only')='on'
    then pg_catalog.to_regclass('public.attendance') end as attendance,
    pg_catalog.current_setting('transaction_read_only')='on' as read_only
), required(name,expected_types) as (
  values ('id',array['integer','bigint','uuid']),
    ('company_id',array['uuid']),('employee_id',array['uuid']),('work_date',array['date']),
    ('check_in',array['timestamp with time zone']),('check_out',array['timestamp with time zone']),
    ('check_in_lat',array['numeric','double precision','real']),
    ('check_in_lon',array['numeric','double precision','real']),
    ('late_minutes',array['smallint','integer','bigint']),('status',array['text','character varying']),
    ('attendance_type',array['text','character varying'])
), attrs as materialized (
  select a.attname::text as name,a.attnum,a.attnotnull,a.atthasdef,a.attgenerated,a.attidentity,
    pg_catalog.format_type(a.atttypid,null) as data_type
  from scope s join pg_catalog.pg_attribute a on a.attrelid=s.attendance
  where a.attnum>0 and not a.attisdropped
), keys as materialized (
  select i.indexrelid,i.indisvalid,i.indisready,i.indimmediate,i.indpred is null as full_table,
    i.indexprs is null as simple_columns,
    array(select a.name from pg_catalog.unnest(i.indkey) with ordinality k(attnum,pos)
      join attrs a on a.attnum=k.attnum where k.pos<=i.indnkeyatts order by a.name) names
  from scope s join pg_catalog.pg_index i on i.indrelid=s.attendance where i.indisunique
), shape as (
  select
    (select coalesce(array_agg(r.name order by r.name) filter (where a.name is null or not a.data_type=any(r.expected_types)),'{}')
      from required r left join attrs a using (name)) as missing_or_unexpected_columns,
    (select coalesce(array_agg(a.name order by a.name),'{}') from attrs a where a.attnotnull and not a.atthasdef
      and a.attidentity='' and a.attgenerated='' and not exists(select 1 from required r where r.name=a.name and r.name not in ('id','check_out')))
      as unprovided_required_columns,
    (select coalesce(array_agg(a.name order by a.name),'{}') from attrs a
      where a.name in ('company_id','employee_id','work_date') and not a.attnotnull) as nullable_scope_key_columns,
    (select coalesce(array_agg(a.name order by a.name),'{}') from attrs a
      where a.name in ('check_in_lat','check_in_lon','check_out') and a.attnotnull) as expected_nullable_columns,
    (select case when a.attidentity in ('a','d') then 'identity'
      when a.atthasdef then 'default_requires_review' else 'no_default' end from attrs a where a.name='id')
      as id_generation,
    exists(select 1 from keys k where k.indisvalid and k.indisready and k.indimmediate and k.full_table
      and k.simple_columns and k.names=array['id']::text[]) as exact_id_unique,
    exists(select 1 from keys k where k.indisvalid and k.indisready and k.indimmediate and k.full_table
      and k.simple_columns and k.names=array['company_id','employee_id','work_date']::text[]) as exact_company_employee_day_unique,
    (select count(*)::int from keys k where k.indisvalid and 'employee_id'=any(k.names) and not 'company_id'=any(k.names))
      as unscoped_employee_unique_indexes
), hooks as (
  select
    (select count(*)::int from scope s join pg_catalog.pg_trigger t on t.tgrelid=s.attendance
      where not t.tgisinternal and t.tgenabled<>'D' and (t.tgtype::int & 4)<>0) as enabled_insert_hooks,
    (select count(*)::int from scope s join pg_catalog.pg_rewrite r on r.ev_class=s.attendance
      where r.ev_type='3' and r.ev_enabled<>'D') as enabled_insert_rules
)
select case when not s.read_only then 'read_only_required'
    when c.oid is null then 'attendance_table_missing'
    when c.relkind<>'r' or c.relispartition then 'attendance_relation_requires_review'
    else 'inventory_only' end as scope_state,
  case when c.oid is not null then sh.missing_or_unexpected_columns end as missing_or_unexpected_columns,
  case when c.oid is not null then sh.unprovided_required_columns end as unprovided_required_columns,
  case when c.oid is not null then sh.nullable_scope_key_columns end as nullable_scope_key_columns,
  case when c.oid is not null then sh.expected_nullable_columns end as expected_nullable_columns,
  sh.id_generation, sh.exact_id_unique, sh.exact_company_employee_day_unique,
  case when c.oid is not null then sh.unscoped_employee_unique_indexes end as unscoped_employee_unique_indexes,
  case when c.oid is not null then h.enabled_insert_hooks end as enabled_insert_hooks,
  case when c.oid is not null then h.enabled_insert_rules end as enabled_insert_rules,
  case when c.relkind in ('r','p') then pg_catalog.has_any_column_privilege('authenticated',c.oid,'INSERT') end
    as authenticated_insert_privilege_requires_policy_review,
  coalesce(c.relkind='r' and not c.relispartition and sh.missing_or_unexpected_columns='{}'
    and sh.unprovided_required_columns='{}' and sh.nullable_scope_key_columns='{}'
    and sh.expected_nullable_columns='{}' and sh.id_generation='identity'
    and sh.exact_id_unique and sh.exact_company_employee_day_unique and sh.unscoped_employee_unique_indexes=0
    and h.enabled_insert_hooks=0 and h.enabled_insert_rules=0,false) as known_insert_shape_clear,
  true as writer_and_release_review_still_required
from scope s left join pg_catalog.pg_class c on c.oid=s.attendance cross join shape sh cross join hooks h;
