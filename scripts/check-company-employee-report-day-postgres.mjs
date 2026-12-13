/** Read-only company report calendar in a disposable native PostgreSQL fixture. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient(),id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [east,west,legacy,employee,owner,other]=[1,2,3,4,5,6].map(id);
const midnight="2026-12-01T00:30:00.123456Z";
const resolve=(company,instant=midnight,actor=employee)=>db.query(
  "select private.resolve_company_employee_report_day($1,$2,$3) as receipt",[actor,company,instant]).then(r=>r.rows[0].receipt);
const result=(company_id,report_date,time_zone)=>({company_id,report_date,time_zone});
try {
  await db.connect();
  await db.query(`create schema private;
    create table public.companies(id uuid primary key,status text,slug text unique);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
    create table public.company_workspace_settings(company_id uuid primary key,timezone text);
    create table public.daily_reports(id int primary key,company_id uuid,report_date date);
    insert into public.daily_reports values(1,'${east}','2026-11-30'),(2,'${west}','2026-12-01');
    insert into public.companies values ('${east}','active','east-fixture'),('${west}','active','west-fixture'),
      ('${legacy}','active','el-lithy-group');
    insert into public.company_workspace_settings values ('${east}','Asia/Tokyo'),('${west}','America/Los_Angeles'),('${legacy}','Asia/Tokyo');
    insert into public.profiles values ('${employee}',true,'active'),('${owner}',true,'active'),('${other}',true,'active');
    insert into public.company_memberships values ('${east}','${employee}','member','active'),
      ('${west}','${employee}','member','active'),('${legacy}','${employee}','member','active'),
      ('${east}','${owner}','owner','active'),('${west}','${other}','member','active');`);
  await db.query(await readFile(new URL("../supabase/drafts/20261213_company_employee_report_day.sql.draft",import.meta.url),"utf8"));
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,'private.resolve_company_employee_report_day(uuid,uuid,timestamptz)','execute') allowed",[role])).rows[0].allowed,false);
  const historical=()=>db.query("select id,company_id,report_date::text from public.daily_reports order by id").then(r=>r.rows);
  const before=await historical();
  await db.query("begin read only");
  try{
    await db.query("set local timezone='Pacific/Auckland'"); // Database session timezone isn't the company timezone.
    assert.deepEqual(await resolve(east),result(east,"2026-12-01","Asia/Tokyo"));
    assert.deepEqual(await resolve(west),result(west,"2026-11-30","America/Los_Angeles"));
    assert.deepEqual(await resolve(legacy,"2026-11-30T20:30:00Z"),result(legacy,"2026-11-30","Africa/Cairo"));
    for(const instant of ["2026-11-01T08:30:00Z","2026-11-01T09:30:00Z"])
      assert.deepEqual(await resolve(west,instant),result(west,"2026-11-01","America/Los_Angeles")); // Repeated local hour.
  }finally{await db.query("rollback");}
  await assert.rejects(resolve(east,midnight,owner),{code:"42501"});
  await assert.rejects(resolve(east,midnight,other),{code:"42501"});
  await assert.rejects(resolve(east,midnight,null),{code:"42501"});
  await assert.rejects(resolve(east,"infinity"),{code:"22023"});
  await assert.rejects(resolve(east,null),{code:"22023"});
  for(const zone of [null,"PST","+02:00","Asia/Unknown","america/los_angeles"," UTC","UTC "]) {
    await db.query("update public.company_workspace_settings set timezone=$2 where company_id=$1",[west,zone]);
    await assert.rejects(resolve(west),{code:"PT409"});
  }
  await db.query("update public.company_workspace_settings set timezone='UTC' where company_id=$1",[west]);
  assert.deepEqual(await resolve(west),result(west,"2026-12-01","UTC"));
  await db.query("delete from public.company_workspace_settings where company_id=$1 or company_id=$2",[west,legacy]);
  await assert.rejects(resolve(west),{code:"PT409"});
  assert.deepEqual(await resolve(legacy),result(legacy,"2026-12-01","Africa/Cairo"));
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[east,employee]);
  await assert.rejects(resolve(east),{code:"42501"});
  await db.query("update public.companies set status='inactive' where id=$1",[legacy]);
  await assert.rejects(resolve(legacy),{code:"42501"});
  assert.deepEqual(await historical(),before);
  console.log("Employee report day: same instant yields two company dates, legacy Cairo preserved, missing/drift/revocation denied and report history unchanged.");
}finally{await db.end();}
