import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";
const db=await createFixtureClient();
await db.connect();
const a="00000000-0000-4000-8000-000000000001", b="00000000-0000-4000-8000-000000000002", actor="00000000-0000-4000-8000-000000000003";
try {
 await db.query("set search_path to public, auth");
 await db.query(`create schema auth; create schema private;
 grant usage on schema auth,private to authenticated;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
 create table companies(id uuid primary key,status text);
 create table profiles(id uuid primary key,active boolean,account_status text);
 create table company_memberships(company_id uuid,user_id uuid,status text,role text);
 insert into companies values ('${a}','active'),('${b}','active');
 insert into profiles values ('${actor}',true,'active');
 insert into company_memberships values ('${a}','${actor}','active','member');`);
 const read=n=>readFile(new URL("../supabase/drafts/"+n+".sql.draft",import.meta.url),"utf8");
 const rls=await read("20261205_workspace_membership_rls");
 await db.query(rls.slice(rls.indexOf("create or replace function private.has_active_company_membership"),rls.indexOf("drop policy if exists companies_select_active_members")));
 const guards=await read("20261206_operational_tenant_rls_guards");
 for(const table of ["attendance","employee_deductions","employee_days_off","employee_work_schedules","monthly_company_targets","monthly_employee_targets","sales_transactions"]){
  await db.query(`create table ${table}(id int primary key,company_id uuid,employee_id uuid);
   insert into ${table} values (1,'${a}','${actor}'),(2,'${b}','${actor}');
   alter table ${table} enable row level security;
   grant select,insert,update,delete on ${table} to authenticated;
   create policy fixture_permissive on ${table} for all to authenticated using(true) with check(true);`);
  const policy=guards.match(new RegExp("create policy tenant_guard_"+table+"\\b[\\s\\S]*?;"))?.[0];
  assert.ok(policy); await db.query(policy);
  await db.query("select set_config('fixture.actor',$1,false)",[actor]);
  await db.query("set role authenticated");
  try {
   assert.deepEqual((await db.query(`select id from ${table} order by id`)).rows,[{id:1}]);
   await assert.rejects(db.query(`insert into ${table} values (3,$1,$2)`,[b,actor]),{code:"42501"});
   await assert.rejects(db.query(`update ${table} set company_id=$1 where id=1`,[b]),{code:"42501"});
   assert.equal((await db.query(`delete from ${table} where id=2`)).rowCount,0);
   assert.equal((await db.query(`insert into ${table} values (4,$1,$2)`,[a,actor])).rowCount,1);
  } finally {await db.query("reset role");}
  assert.equal((await db.query(`select count(*)::int n from ${table}`)).rows[0].n,3);
 }
 console.log("Native attendance, deductions, leave, schedule, sales and target tenant read/write guards passed");
} finally {await db.end();}
