-- Read-only metadata review for a dedicated, authorized staging database.
-- No business rows, definitions, trigger bodies, credentials or writes.
-- A positive result is necessary, not sufficient: review functions and
-- exercise tenant isolation with synthetic data before providing any write path.
with target_table as (
  select c.oid,c.relkind,c.relrowsecurity
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname='employee_sale_requests'
),
required(column_name) as (values
  ('id'),('company_id'),('employee_id'),('sale_date'),('sale_type'),('application'),
  ('customer_phone'),('whatsapp_username'),('customer_name'),('amount'),('status'),
  ('manager_comment'),('reviewed_by'),('reviewed_at'),('updated_at')
),
column_checks as (
  select coalesce(jsonb_agg(r.column_name order by r.column_name)
    filter(where a.attname is null),'[]'::jsonb) as missing_columns
  from required r left join pg_catalog.pg_attribute a
    on a.attrelid=(select oid from target_table) and a.attnum>0 and not a.attisdropped
    and a.attname::text=r.column_name
),
insert_hooks as (
  select count(*) filter(where not t.tgisinternal and t.tgenabled in ('O','A') and (t.tgtype::int&4)<>0)
    as enabled_insert_triggers,
    count(*) filter(where not t.tgisinternal and t.tgenabled in ('O','A') and (t.tgtype::int&4)<>0 and (t.tgtype::int&1)=0)
    as enabled_statement_insert_triggers
  from pg_catalog.pg_trigger t where t.tgrelid=(select oid from target_table)
),
rewrite_hooks as (
  select count(*) as enabled_insert_rules from pg_catalog.pg_rewrite r
    where r.ev_class=(select oid from target_table) and r.ev_type='3' and r.ev_enabled in ('O','A')
)
select coalesce((select relkind='r' from target_table),false) as ordinary_table,
  coalesce((select relrowsecurity from target_table),false) as rls_enabled,
  column_checks.missing_columns,insert_hooks.enabled_insert_triggers,
  insert_hooks.enabled_statement_insert_triggers,rewrite_hooks.enabled_insert_rules
from column_checks cross join insert_hooks cross join rewrite_hooks;
