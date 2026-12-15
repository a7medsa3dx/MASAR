import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const sql=await readFile(new URL("../supabase/checks/employee_sale_request_pending_write_compatibility.sql",import.meta.url),"utf8");
const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
test("pending-sale compatibility probe is metadata-only and never claims a write is ready",()=>{
  assert.match(sql,/blocked_schema_compatibility/);
  assert.match(sql,/requires_isolated_insert_rehearsal/);
  assert.doesNotMatch(sql,/\b(grant|insert into|update public\.|delete from|create function|alter table)\b/i);
  assert.doesNotMatch(sql,/\bfrom public\.employee_sale_requests\b/);
  assert.match(sql,/company_id","company_sale_type_id/);
});
test("pending-sales preflight catches strict legacy categories, wrong dependencies and hook drift in an isolated catalog",{skip:!modulePath},async()=>{
  const {PGlite}=await import(pathToFileURL(modulePath).href), pg=new PGlite();
  const report=async()=>(await pg.query(sql)).rows[0];
  try{
    assert.equal((await report()).disposition,"blocked_schema_compatibility");
    await pg.exec(`create role anon;create role authenticated;create role service_role;create schema private;
      create table public.application_types(id uuid primary key);
      create table private.company_sale_types(company_id uuid,id uuid,primary key(company_id,id));
      create table public.employee_sale_requests(
        id uuid primary key default gen_random_uuid(),company_id uuid not null,employee_id uuid not null,
        sale_date date not null,application text not null,amount numeric(14,2) not null,status text not null,
        sale_type text not null constraint fixture_old_sale_type check (sale_type in ('plus','triple_zero')),
        customer_phone text,whatsapp_username text,customer_name text,note text,manager_comment text,
        updated_at timestamptz not null default now(),reviewed_by uuid,reviewed_at timestamptz
      );
      alter table public.employee_sale_requests enable row level security;
      insert into public.employee_sale_requests(company_id,employee_id,sale_date,application,amount,status,sale_type)
        values ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','2026-12-12','Fixture app',100,'pending','plus');
    `);
    const old=await report();
    assert.equal(old.facts.legacy_type_nullable,false);
    assert.equal(old.disposition,"blocked_schema_compatibility");
    assert.deepEqual(old.facts.missing_columns,["application_type_id","company_sale_type_id"]);
    assert.deepEqual(old.facts.check_constraints_touching_legacy_type,["fixture_old_sale_type"]);
    await pg.exec(`alter table public.employee_sale_requests add column application_type_id uuid references public.application_types(id),
       add column company_sale_type_id uuid,
       add constraint exact_category_key foreign key(company_id,company_sale_type_id) references private.company_sale_types(company_id,id),
       alter column sale_type drop not null;`);
    const candidate=await report();
    assert.equal(candidate.disposition,"requires_isolated_insert_rehearsal");
    assert.equal((await report()).catalog_fingerprint,candidate.catalog_fingerprint);
    assert.equal(candidate.facts.request_id_primary_key,true);
    assert.equal(candidate.facts.application_id_fk,true);
    assert.equal(candidate.facts.tenant_sale_type_fk,true);
    await pg.exec(`alter table public.employee_sale_requests drop constraint exact_category_key,
      add constraint exact_category_key foreign key(company_id,company_sale_type_id)
        references private.company_sale_types(company_id,id) not valid;`);
    const unverified=await report();
    assert.equal(unverified.facts.tenant_sale_type_fk,false);
    assert.equal(unverified.disposition,"blocked_schema_compatibility");
    await pg.exec("alter table public.employee_sale_requests validate constraint exact_category_key");
    assert.equal((await report()).catalog_fingerprint,candidate.catalog_fingerprint);
    await pg.exec("alter table public.employee_sale_requests add column added_required text not null default 'private-default-sentinel';");
    const literal=await report();
    assert.doesNotMatch(JSON.stringify(literal),/private-default-sentinel/);
    await pg.exec("alter table public.employee_sale_requests alter column added_required drop default");
    const newRequired=await report();
    assert.equal(newRequired.disposition,"blocked_schema_compatibility");
    assert.deepEqual(newRequired.facts.unprovided_required_columns,["added_required"]);
    await pg.exec("alter table public.employee_sale_requests drop column added_required;");
    await pg.exec(`create function public.fixture_sale_hook() returns trigger language plpgsql as $$
        begin perform length('private-body-sentinel');return new;end$$;
      create trigger fixture_sale_hook before insert on public.employee_sale_requests
        for each row execute function public.fixture_sale_hook();`);
    const before=await report();
    assert.equal(before.disposition,"blocked_schema_compatibility");
    assert.doesNotMatch(JSON.stringify(before),/private-body-sentinel/);
    await pg.exec(`create or replace function public.fixture_sale_hook() returns trigger language plpgsql as $$
      begin perform length('different-sentinel');return new;end$$;`);
    const after=await report();
    assert.equal(after.facts.insert_hooks[0].digest,before.facts.insert_hooks[0].digest);
    assert.notEqual(after.facts.insert_hooks[0].function_digest,before.facts.insert_hooks[0].function_digest);
    assert.notEqual(after.catalog_fingerprint,before.catalog_fingerprint);
    await pg.exec("drop trigger fixture_sale_hook on public.employee_sale_requests");
    await pg.exec("grant insert on public.employee_sale_requests to authenticated");
    const grant=await report();assert.equal(grant.facts.existing_app_insert_rights,true);
    const f=(await pg.query("select sale_type,application_type_id,company_sale_type_id,amount::text from public.employee_sale_requests")).rows;
    assert.deepEqual(f,[{sale_type:"plus",application_type_id:null,company_sale_type_id:null,amount:"100.00"}]);
  }finally{await pg.close();}
});
