-- Read-only shape check for a future staged department writer.
-- No IDs, brands, data rows, grants, or schema changes.
with tab as (
  select 'public.custom_sections'::regclass as sections,
    'public.custom_fields'::regclass as fields
), required(tab_id,column_name,expected_types) as (
  select sections,name,types from tab cross join (values
    ('id',array['integer','bigint','uuid']),('company_id',array['uuid']),('title',array['text','character varying']),
    ('description',array['text','character varying']),('active',array['boolean']),('sort_order',array['integer','bigint']),
    ('icon',array['text','character varying']),('color',array['text','character varying']),
    ('tile_size',array['text','character varying'])
  ) v(name,types)
  union all
  select fields,name,types from tab cross join (values
    ('id',array['integer','bigint','uuid']),('company_id',array['uuid']),('section_id',array['integer','bigint','uuid'])
  ) v(name,types)
), inspected as (
  select r.tab_id,r.column_name,a.atttypid,pg_catalog.format_type(a.atttypid,null) as column_type,
    coalesce(pg_catalog.format_type(a.atttypid,null)=any(r.expected_types),false) as type_matches,
    a.attidentity,a.atthasdef,a.attnum
  from required r left join pg_catalog.pg_attribute a
    on a.attrelid=r.tab_id and a.attname=r.column_name and a.attnum>0 and not a.attisdropped
)
select
  (select column_type from inspected where tab_id=sections and column_name='id') as department_id_type,
  (select column_type from inspected where tab_id=fields and column_name='section_id') as field_section_type,
  coalesce((select s.atttypid=f.atttypid from inspected s cross join inspected f
    where s.tab_id=sections and s.column_name='id' and f.tab_id=fields and f.column_name='section_id'),false)
    as matching_section_key,
  (select coalesce(array_agg(tab_id::text||'.'||column_name order by tab_id,column_name)
    filter (where not type_matches),'{}') from inspected) as missing_or_unexpected_columns,
  (select case when attidentity in ('a','d') then 'identity'
    when atthasdef then 'default_requires_review' else 'no_default' end
    from inspected where tab_id=sections and column_name='id') as department_id_generation,
  exists(select 1 from pg_catalog.pg_constraint x join inspected own on own.tab_id=fields and own.column_name='company_id'
    join inspected child on child.tab_id=fields and child.column_name='section_id'
    join inspected tenant on tenant.tab_id=sections and tenant.column_name='company_id'
    join inspected parent on parent.tab_id=sections and parent.column_name='id'
    where x.contype='f' and x.convalidated and x.conrelid=fields and x.confrelid=sections and
      ((x.conkey=array[own.attnum,child.attnum] and x.confkey=array[tenant.attnum,parent.attnum])
      or (x.conkey=array[child.attnum,own.attnum] and x.confkey=array[parent.attnum,tenant.attnum])))
    as tenant_field_reference_verified,
  (select coalesce(array_agg(a.attname::text order by a.attname),'{}') from pg_catalog.pg_attribute a
    where a.attrelid=sections and a.attnum>0 and not a.attisdropped and a.attnotnull and not a.atthasdef
      and a.attidentity='' and a.attgenerated='' and not exists(
        select 1 from required r where r.tab_id=sections and r.column_name=a.attname))
    as extra_required_department_columns,
  (exists(select 1 from pg_catalog.pg_trigger t where t.tgrelid=sections and not t.tgisinternal
      and t.tgenabled<>'D' and (t.tgtype::integer & 4)<>0)
    or exists(select 1 from pg_catalog.pg_rewrite r where r.ev_class=sections and r.ev_type<>'1' and r.ev_enabled<>'D'))
    as department_hooks_require_review,
  exists(select 1 from pg_catalog.pg_constraint x join inspected a on a.tab_id=sections and a.column_name='id'
    where x.conrelid=sections and x.contype in ('p','u') and x.convalidated and x.conkey=array[a.attnum])
    as exact_department_id_unique,
  true as release_and_writer_review_still_required
from tab;
