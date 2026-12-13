-- Metadata only. Run on the authorized isolated rollout candidate, not the live app.
-- This is a prerequisite, not approval to write. Does not return expression
-- definitions, contacts, sale rows, or function bodies, nor create a callable RPC.
with target as (
  select c.oid,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relispartition,c.relhassubclass
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname='employee_sale_requests'
),
contract(name,kinds,is_written) as (values
 ('id',array['uuid'],false),('company_id',array['uuid'],true),('employee_id',array['uuid'],true),
 ('sale_date',array['date'],true),('application',array['text','varchar'],true),
 ('application_type_id',array['uuid'],true),('company_sale_type_id',array['uuid'],true),
 ('sale_type',array['text','varchar'],true),('amount',array['numeric'],true),
 ('customer_phone',array['text','varchar'],true),('whatsapp_username',array['text','varchar'],true),
 ('customer_name',array['text','varchar'],true),('note',array['text','varchar'],true),
 ('status',array['text','varchar'],true),('updated_at',array['timestamptz'],true),
 ('manager_comment',array['text','varchar'],false),('reviewed_by',array['uuid'],false),
 ('reviewed_at',array['timestamptz'],false)
),
fields as (
 select a.attnum,a.attname::text as name,t.typname::text as kind,n.nspname as type_schema,
   pg_catalog.format_type(a.atttypid,a.atttypmod) as declared,
   a.attnotnull as required,a.attgenerated::text as generated,a.attidentity::text as identity,
   pg_catalog.md5(pg_catalog.pg_get_expr(d.adbin,d.adrelid)) as default_digest
 from target x join pg_catalog.pg_attribute a on a.attrelid=x.oid and a.attnum>0 and not a.attisdropped
 join pg_catalog.pg_type t on t.oid=a.atttypid
 join pg_catalog.pg_namespace n on n.oid=t.typnamespace
 left join pg_catalog.pg_attrdef d on d.adrelid=x.oid and d.adnum=a.attnum
),
checks as (
 select coalesce(jsonb_agg(k.name order by k.name) filter(where f.name is null),'[]'::jsonb) as missing,
   coalesce(jsonb_agg(k.name order by k.name) filter(where f.name is not null and
    (f.type_schema<>'pg_catalog' or not f.kind=any(k.kinds) or (k.is_written and (f.generated<>'' or f.identity<>'')))),'[]'::jsonb) as incompatible,
   coalesce(jsonb_agg(f.name order by f.name) filter(where f.required and f.default_digest is null and f.generated='' and f.identity=''
    and coalesce(k.is_written,false)=false),'[]'::jsonb) as missing_required_defaults
 from contract k full join fields f on f.name=k.name
),
constraints as (
 select c.conname::text as name,c.contype::text as kind,c.convalidated as validated,
   coalesce((select jsonb_agg(f.name order by k.position)
     from unnest(c.conkey) with ordinality k(attnum,position) join fields f on f.attnum=k.attnum),'[]'::jsonb) as fields,
   pn.nspname::text as parent_schema,p.relname::text as parent_table,
   coalesce((select jsonb_agg(a.attname order by k.position)
     from unnest(c.confkey) with ordinality k(attnum,position)
     join pg_catalog.pg_attribute a on a.attrelid=c.confrelid and a.attnum=k.attnum),'[]'::jsonb) as parent_fields,
   pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid,false)) as digest
 from target x join pg_catalog.pg_constraint c on c.conrelid=x.oid
 left join pg_catalog.pg_class p on p.oid=c.confrelid
 left join pg_catalog.pg_namespace pn on pn.oid=p.relnamespace
),
hooks as (
 select 'trigger' as kind,t.tgname::text as name,t.tgenabled::text as mode,
   pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid,false)) as digest,
   pg_catalog.md5(pg_catalog.pg_get_functiondef(t.tgfoid)) as function_digest
 from target x join pg_catalog.pg_trigger t on t.tgrelid=x.oid
 where not t.tgisinternal and (t.tgtype::int & 4)<>0
 union all
 select 'rule',r.rulename::text,r.ev_enabled::text,
   pg_catalog.md5(pg_catalog.pg_get_ruledef(r.oid,false)),null::text
 from target x join pg_catalog.pg_rewrite r on r.ev_class=x.oid where r.ev_type='3'
),
indices as (
 select n.relname::text as name,i.indisunique as is_unique,i.indisvalid as valid,
    pg_catalog.md5(pg_catalog.pg_get_indexdef(i.indexrelid)) as digest
 from target x join pg_catalog.pg_index i on i.indrelid=x.oid
 join pg_catalog.pg_class n on n.oid=i.indexrelid
),
policy_shapes as (
 select p.polname::text as name,p.polcmd::text as operation,p.polpermissive as permissive,
    (select jsonb_agg(coalesce(r.rolname::text,'PUBLIC') order by coalesce(r.rolname::text,'PUBLIC'))
      from unnest(p.polroles) role_id left join pg_catalog.pg_roles r on r.oid=role_id) as roles,
    pg_catalog.md5(pg_catalog.pg_get_expr(p.polqual,p.polrelid)) as using_digest,
    pg_catalog.md5(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid)) as check_digest
 from target x join pg_catalog.pg_policy p on p.polrelid=x.oid
),
inventory as (
 select jsonb_build_object(
  'ordinary_rls_table',coalesce((select relkind='r' and relrowsecurity and not relispartition and not relhassubclass from target),false),
  'force_rls',coalesce((select relforcerowsecurity from target),false),
  'missing_columns',checks.missing,'incompatible_columns',checks.incompatible,
  'unprovided_required_columns',checks.missing_required_defaults,
  'request_id_primary_key',exists(select 1 from constraints where kind='p' and fields='["id"]'::jsonb and validated),
  'application_id_fk',exists(select 1 from constraints where kind='f' and fields='["application_type_id"]'::jsonb
    and parent_schema='public' and parent_table='application_types' and parent_fields='["id"]'::jsonb and validated),
  'tenant_sale_type_fk',exists(select 1 from constraints where kind='f' and fields='["company_id","company_sale_type_id"]'::jsonb
    and parent_schema='private' and parent_table='company_sale_types' and parent_fields='["company_id","id"]'::jsonb and validated),
  'legacy_type_nullable',coalesce((select not required from fields where name='sale_type'),false),
  'category_id_nullable',coalesce((select not required from fields where name='company_sale_type_id'),false),
  'contact_columns_nullable',(select count(*)=4 and bool_and(not required) from fields
    where name in ('customer_phone','whatsapp_username','customer_name','note')),
  'check_constraints_touching_legacy_type',coalesce((select jsonb_agg(name order by name)
    from constraints where kind='c' and fields ? 'sale_type'),'[]'::jsonb),
  'columns',coalesce((select jsonb_agg(to_jsonb(f)-'attnum' order by name) from fields f),'[]'::jsonb),
  'constraints',coalesce((select jsonb_agg(to_jsonb(c) order by name) from constraints c),'[]'::jsonb),
  'indices',coalesce((select jsonb_agg(to_jsonb(i) order by name) from indices i),'[]'::jsonb),
  'policies',coalesce((select jsonb_agg(to_jsonb(p) order by name) from policy_shapes p),'[]'::jsonb),
  'insert_hooks',coalesce((select jsonb_agg(to_jsonb(h) order by kind,name) from hooks h),'[]'::jsonb),
  'existing_app_insert_rights',coalesce((select bool_or(pg_catalog.has_table_privilege(r.oid,x.oid,'INSERT')
      or pg_catalog.has_any_column_privilege(r.oid,x.oid,'INSERT')) from target x
      cross join pg_catalog.pg_roles r where r.rolname in ('anon','authenticated','service_role')),false)
 ) as facts from checks
)
select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(facts::text,'UTF8')),'hex') as catalog_fingerprint,
 facts,
 case when not (facts->>'ordinary_rls_table')::boolean
   or facts->'missing_columns'<>'[]'::jsonb or facts->'incompatible_columns'<>'[]'::jsonb
   or facts->'unprovided_required_columns'<>'[]'::jsonb
   or not ((facts->>'request_id_primary_key')::boolean and (facts->>'application_id_fk')::boolean
     and (facts->>'tenant_sale_type_fk')::boolean and (facts->>'legacy_type_nullable')::boolean
     and (facts->>'category_id_nullable')::boolean and (facts->>'contact_columns_nullable')::boolean)
   or exists(select 1 from hooks where mode in ('O','A'))
 then 'blocked_schema_compatibility'
 else 'requires_isolated_insert_rehearsal'
 end as disposition
from inventory;
