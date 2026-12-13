import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient();
const [worker,original,second,unmapped]=[1,2,3,4].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const foundation=await draft("20261205_workspace_membership_foundation");
const backfill=await draft("20261206_operational_company_id_backfill");
const links=await draft("20261206_tenant_composite_foreign_keys");
const tenantRls=await draft("20261205_workspace_membership_rls");
const operationalRls=await draft("20261206_operational_tenant_rls_guards");
const preflight=await readFile(new URL("../supabase/checks/company_operational_cutover_preflight.sql",import.meta.url),"utf8");
const tableList=backfill.match(/v_tables text\[\] := array\[([\s\S]*?)\];/)?.[1]??"";
const tables=[...tableList.matchAll(/'([a-z_]+)'/g)].map(m=>m[1]);
assert.equal(tables.length,52);
const rows=(sql,args)=>db.query(sql,args).then(r=>r.rows);
const fails=async(sql,message)=>{
  await assert.rejects(db.query(sql),message);
  await db.query("rollback");
};
await db.connect();
try{
  await db.query(`create table public.profiles(id uuid primary key,role text not null,active boolean not null,
      employee_code text,full_name text,job_title text,created_at timestamptz not null default now());
    create table public.company_settings(id boolean primary key,company_name text,address text,latitude double precision,
      longitude double precision,allowed_radius_m integer,grace_minutes integer,break_minutes integer,timezone text,work_start time,work_end time,
      manager_logo_url text,employee_logo_url text,updated_at timestamptz default now());
    create table public.attendance_deduction_settings(id boolean primary key,late_check_in_enabled boolean,late_check_in_amount numeric,
      early_check_out_enabled boolean,early_check_out_amount numeric,updated_at timestamptz default now());
    create table public.daily_report_deduction_settings(id boolean primary key,enabled boolean,activation_date date,
      deduction_amount numeric,updated_at timestamptz default now());
    insert into public.company_settings values(true,'Fixture Legacy','Original',null,null,70,15,60,'Africa/Cairo','10:00','19:00',null,null,now());
    insert into public.attendance_deduction_settings values(true,true,17,false,0,now());
    insert into public.daily_report_deduction_settings values(true,false,null,0,now());`);
  await db.query("insert into public.profiles(id,role,active,employee_code,full_name) values($1,'employee',true,'EMP1','Fixture')",[worker]);
  for(const table of tables){
    await db.query(`create table public.${table}(id int primary key,payload text);
      insert into public.${table} values(1,'unchanged');`);
  }
  await db.query("alter table public.attendance add column employee_id uuid references public.profiles(id)");
  await db.query("update public.attendance set employee_id=$1",[worker]);
  const beforeAttendance=await rows("select xmin::text as row_version from public.attendance where id=1");
  const hooked=["attendance","daily_reports","master_customers"];
  await db.query(`create table public.fixture_update_effects (name text not null);
    create function public.fixture_track_update() returns trigger language plpgsql as $$
    begin insert into public.fixture_update_effects values(TG_TABLE_NAME); return new; end $$;`);
  for(const table of hooked)await db.query(`create trigger fixture_track_update after update on public.${table}
    for each row execute function public.fixture_track_update()`);
  await db.query(foundation);
  const [{id:legacy}]=await rows("select id from public.companies where slug='fixture-legacy'");
  await db.query("insert into public.companies(id,name,slug) values($1,'Fixture Legacy','same-display-name'),($2,'Other','other-fixture')",[original,second]);
  await db.query("insert into public.profiles(id,role,active,employee_code) values($1,'employee',true,'EMP2')",[unmapped]);
  await fails(foundation,/missing or ambiguous/);
  assert.deepEqual(await rows("select company_id,user_id from public.company_memberships"),[{company_id:legacy,user_id:worker}]);
  await fails(backfill,/missing or ambiguous/);
  assert.deepEqual(await rows("select * from public.attendance"),[{id:1,payload:"unchanged",employee_id:worker}]);
  await db.query("update public.companies set name='Different' where id=$1",[original]);
  await db.query("alter table public.work_schedules rename to fixture_missing_schedule");
  await fails(backfill,/work_schedules.*does not exist/);
  assert.equal((await rows("select count(*)::int n from information_schema.columns where table_schema='public' and table_name=any($1) and column_name='company_id'",[tables]))[0].n,0);
  assert.equal((await rows("select to_regclass('public.company_workspace_settings') as settings"))[0].settings,null);
  await db.query("alter table public.fixture_missing_schedule rename to work_schedules");
  await db.query("alter table public.attendance add column company_id uuid");
  await fails(backfill,/Existing company_id on public.attendance requires separate compatibility review/);
  assert.deepEqual(await rows("select company_id from public.attendance"),[{company_id:null}]);
  assert.equal((await rows("select count(*)::int n from information_schema.columns where table_schema='public' and table_name=any($1) and column_name='company_id'",[tables]))[0].n,1);
  await db.query("alter table public.attendance drop column company_id");
  await db.query(backfill);
  assert.deepEqual(await rows("select xmin::text as row_version from public.attendance where id=1"),beforeAttendance);
  assert.deepEqual(await rows("select name from public.fixture_update_effects"),[]);
  await db.query("insert into public.attendance(id,payload,employee_id) values(3,'Legacy insert',$1)",[worker]);
  assert.deepEqual(await rows("select company_id from public.attendance where id=3"),[{company_id:legacy}]);
  await db.query("insert into public.attendance(id,payload,employee_id,company_id) values(2,'Already scoped',$1,$2)",[worker,second]);
  for(const table of tables){
    const migrated=await rows(`select company_id,payload from public.${table} where id=1`);
    assert.deepEqual(migrated,[{company_id:legacy,payload:"unchanged"}]);
  }
  assert.deepEqual(await rows("select company_id,payload from public.attendance where id=2"),
    [{company_id:second,payload:"Already scoped"}]);
  assert.deepEqual(await rows("select company_id,address,late_check_in_amount::text amount from public.company_workspace_settings"),
    [{company_id:legacy,address:"Original",amount:"17"}]);
  await db.query("update public.company_workspace_settings set address='Owner reviewed' where company_id=$1",[legacy]);
  await db.query(backfill);
  assert.deepEqual(await rows("select address from public.company_workspace_settings"),[{address:"Owner reviewed"}]);
  assert.deepEqual(await rows("select name from public.fixture_update_effects"),[]);
  assert.deepEqual(await rows("select company_id from public.attendance where id=2"),[{company_id:second}]);
  await db.query("update public.attendance set payload='fixture ordinary edit' where id=3");
  assert.deepEqual(await rows("select name from public.fixture_update_effects"),[{name:"attendance"}]);
  console.log("First backfill without row updates: all 52 defaults, unchanged row version, live fixture hooks only on ordinary edits, partial schema refused, rerun preserves side effects and already scoped records.");
  // Composite backfill rejects inconsistent historic links and rolls back the transaction.
  await fails(links,/violates foreign key constraint/);
  assert.equal((await rows("select count(*)::int n from pg_constraint where conname like 'tenant_member_link_%'"))[0].n,0);
  await db.query("insert into public.company_memberships(company_id,user_id,role) values($1,$2,'member')",[second,worker]);
  await fails(links,/Tenant FK inventory changed/);
  assert.equal((await rows("select count(*)::int n from pg_constraint where conname like 'tenant_member_link_%'"))[0].n,0);
  await db.query("alter table public.attendance alter column company_id drop default");
  await fails(backfill,/another workspace has active members/);
  await fails(foundation,/another workspace has active members/);
  assert.deepEqual(await rows("select company_id from public.company_memberships where user_id=$1",[unmapped]),[]);
  assert.deepEqual(await rows("select column_default from information_schema.columns where table_name='attendance' and column_name='company_id'"),
    [{column_default:null}]);
  const assess=async()=>{
    await db.query("begin read only");
    try{return (await rows(preflight))[0];}
    finally{await db.query("rollback");}
  };
  const unverified=await assess();assert.equal(unverified.reviewed_legacy_matches,false);
  assert.equal(unverified.expected_table_count,52);
  assert.equal(unverified.company_defaults_present.length,51);
  assert.equal(unverified.missing_tenant_guard.length,52);
  await db.query("select set_config('teamhub.reviewed_legacy_company_id',$1,false),set_config('teamhub.reviewed_legacy_slug','other-fixture',false)",[second]);
  assert.equal((await assess()).reviewed_legacy_matches,false);
  await db.query("select set_config('teamhub.reviewed_legacy_company_id',$1,false),set_config('teamhub.reviewed_legacy_slug','fixture-legacy',false)",[legacy]);
  assert.equal((await assess()).reviewed_legacy_matches,true);
  assert.equal((await assess()).checked_metadata_pass,false);
  await db.query(`create schema private;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;`);
  await db.query(tenantRls.slice(tenantRls.indexOf("create or replace function private.has_active_company_membership"),
    tenantRls.indexOf("drop policy if exists companies_select_active_members")));
  for(const table of tables)await db.query(`alter table public.${table} enable row level security;
    alter table public.${table} alter column company_id drop default`);
  await db.query(operationalRls);
  const good=await assess();
  assert.equal(good.checked_metadata_pass,true);
  assert.equal(good.writer_and_release_review_still_required,true);
  await db.query("alter policy tenant_guard_attendance on public.attendance with check(true)");
  await db.query("alter table public.work_schedules rename to fixture_missing_schedule");
  await db.query("alter table public.daily_reports drop constraint daily_reports_company_id_fkey");
  const bad=await assess();
  assert.deepEqual(bad.missing_or_nonordinary_tables,["work_schedules"]);
  assert.deepEqual(bad.missing_tenant_guard,["attendance","work_schedules"]);
  assert.deepEqual(bad.missing_validated_company_fk,["daily_reports","work_schedules"]);
  assert.equal(bad.checked_metadata_pass,false);
  console.log("Read-only cutover preflight: independently reviewed legacy identity, exact policies and defaults, rejected drift without changing settings.");
  console.log("Native tenant upgrade: 52-table backfill, ambiguous mapping and missing-table rollback, preserved reviewed settings, and composite FK inventory failure closed.");
}finally{await db.end();}
