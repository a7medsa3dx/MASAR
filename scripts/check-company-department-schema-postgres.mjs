import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient();
const sql=await readFile(new URL("../supabase/checks/company_custom_department_schema_preflight.sql",import.meta.url),"utf8");
const scan=async()=>(await db.query(sql)).rows[0];
await db.connect();
try{
  await db.query(`
    create table public.custom_sections(id integer generated always as identity primary key,
      company_id uuid not null,title text not null,description text,active boolean,sort_order integer,
      icon text,color text,tile_size text,unique(company_id,id));
    create table public.custom_fields(id integer primary key,company_id uuid not null,section_id integer not null,
      foreign key(company_id,section_id) references public.custom_sections(company_id,id));
  `);
  await db.query("begin read only");
  try{
    const shape=await scan();
    assert.deepEqual(shape,{department_id_type:"integer",field_section_type:"integer",matching_section_key:true,
      missing_or_unexpected_columns:[],department_id_generation:"identity",tenant_field_reference_verified:true,
      extra_required_department_columns:[],department_hooks_require_review:false,exact_department_id_unique:true,
      release_and_writer_review_still_required:true});
  }finally{await db.query("rollback");}
  await db.query(`
    alter table public.custom_fields drop constraint custom_fields_company_id_section_id_fkey;
    alter table public.custom_fields alter column section_id type uuid using null::uuid;
    alter table public.custom_sections add column extra_required text not null;
    create function public.fixture_insert() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger fixture_insert before insert on public.custom_sections for each row execute function public.fixture_insert();
  `);
  const drift=await scan();
  assert.equal(drift.field_section_type,"uuid");
  assert.equal(drift.matching_section_key,false);
  assert.equal(drift.tenant_field_reference_verified,false);
  assert.equal(drift.department_hooks_require_review,true);
  assert.deepEqual(drift.extra_required_department_columns,["extra_required"]);
  await db.query(`
    drop table public.custom_fields,public.custom_sections;
    create table public.custom_sections(id uuid not null default gen_random_uuid(),company_id uuid,title text,
      description text,active boolean,sort_order integer,icon text,color text);
    create table public.custom_fields(id uuid,company_id uuid,section_id uuid);
  `);
  const uuid=await scan();
  assert.equal(uuid.department_id_type,"uuid");
  assert.equal(uuid.matching_section_key,true);
  assert.equal(uuid.department_id_generation,"default_requires_review");
  assert.equal(uuid.exact_department_id_unique,false);
  assert.ok(uuid.missing_or_unexpected_columns.some(name=>name.endsWith(".tile_size")));
  console.log("Department writer preflight: recognizes exact numeric/UUID shape and identifies key, trigger and required-column drift; no writes or grants.");
}finally{await db.end();}
