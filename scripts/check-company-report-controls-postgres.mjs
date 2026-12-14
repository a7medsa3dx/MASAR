/** Real SQL drafts in in-memory PostgreSQL, with synthetic operational table fixtures only. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import pg from "npm:pg@8.16.3";
const db=new pg.Client({connectionString:Deno.env.get("TEAMHUB_OPERATIONAL_DATABASE_URL")});
await db.connect();
await db.query("set search_path to public, auth");
const exec=sql=>db.query(sql);
const draft = name => readFile(new URL(`../supabase/drafts/${name}.sql.draft`, import.meta.url),"utf8");
const [northOwner,northMember,southOwner,southMember,northAdmin,south] =
  [1,2,3,4,5,6].map(n=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`);
try {
  await exec(`
    do $roles$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if; end $roles$;
    do $roles$ begin if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; end $roles$;
    create schema auth;
    create schema private;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    create table public.company_settings (id boolean primary key, company_name text);
    create table public.profiles (id uuid primary key, role text not null, active boolean not null,
      employee_code text, full_name text, job_title text, created_at timestamptz not null default now());
    insert into public.company_settings values (true,'North Test');
    insert into public.profiles (id,role,active,employee_code) values ('${northOwner}','owner',true,'ADMIN001'),('${northMember}','employee',true,'EMP001');
  `);
  await exec(await draft("20261205_workspace_membership_foundation"));
  const [{id:north}] = (await db.query("select id from public.companies where slug='north-test'")).rows;
  await exec(`
    create table public.company_workspace_settings (company_id uuid primary key);
    alter table public.company_workspace_settings enable row level security;
    insert into public.profiles (id,role,active) values
      ('${southOwner}','owner',true),('${southMember}','employee',true),('${northAdmin}','employee',true);
    insert into public.companies (id,name,slug,created_by) values ('${south}','South Test','south-test','${southOwner}');
    insert into public.company_memberships (company_id,user_id,role) values
      ('${south}','${southOwner}','owner'),('${south}','${southMember}','member'),('${north}','${northAdmin}','admin');
    create table public.daily_report_deferrals (
      company_id uuid not null, employee_id uuid not null, report_date date not null,
      return_date date not null, deadline_at timestamptz not null, unique(company_id,employee_id,report_date));
    create table public.daily_report_exemptions (
      company_id uuid not null, employee_id uuid not null, report_date date not null,
      unique(company_id,employee_id,report_date));
    alter table public.daily_report_deferrals enable row level security;
    alter table public.daily_report_exemptions enable row level security;
  `);
  await exec(await draft("20261205_workspace_membership_rls"));
  await exec(await draft("20261211_company_report_control_mutations"));

  async function run(user, company, employee, action, deadline=null, daysAgo=0, role="authenticated",revision=null) {
    assert.ok(["anon","authenticated"].includes(role));
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user ?? ""]);
      const res=await db.query(`select public.write_company_report_control($1,$2,
        (now() at time zone 'Africa/Cairo')::date-$5::integer,$3,
        case when $4::int is null then null else date_trunc('day',now()) + $4::int * interval '1 day' + interval '23 hours' end
        ${revision===null?"":",$6"}) as changed`,[company,employee,action,deadline,daysAgo,...(revision===null?[]:[revision])]);
      return res.rows[0].changed;
    } finally {
      await exec('reset role; reset "request.jwt.claim.sub"');
    }
  }
  const expectDenied = (fn,code)=>assert.rejects(fn,err=>err?.code===code);
  await expectDenied(()=>run(null,north,northMember,"exempt",null,0,"anon"),"42501");
  await expectDenied(()=>run(northMember,north,northMember,"exempt"),"42501");
  await expectDenied(()=>run(northOwner,south,southMember,"exempt"),"42501");
  await expectDenied(()=>run(northOwner,north,southMember,"exempt"),"42501");
  await expectDenied(()=>run(northOwner,north,northMember,"exempt",null,-1),"22023");
  await expectDenied(()=>run(northOwner,north,northMember,"defer",-2),"22023");
  assert.equal(await run(northAdmin,north,northMember,"defer",3),true);
  assert.equal(await run(northAdmin,north,northMember,"defer",3),false);
  assert.equal(await run(northOwner,north,northMember,"defer",4),true);
  assert.equal(await run(northAdmin,north,northMember,"exempt"),true);
  assert.equal(await run(northAdmin,north,northMember,"exempt"),false);
  assert.equal(await run(southOwner,south,southMember,"exempt"),true);
  assert.equal((await db.query("select count(*)::int as n from public.daily_report_deferrals")).rows[0].n,1);
  assert.equal((await db.query("select return_date=(deadline_at at time zone 'Africa/Cairo')::date as matches from public.daily_report_deferrals")).rows[0].matches,true);
  const getRevision = async (table,company) => (await db.query(
    `select control_revision from public.${table} where company_id=$1`,[company])).rows[0]?.control_revision;
  const remove = (actor,co,employee,type,rev) => run(actor,co,employee,type,null,0,"authenticated",rev);
  const initialRevision=await getRevision("daily_report_deferrals",north);
  assert.equal(await run(northOwner,north,northMember,"defer",5),true);
  assert.equal(await run(northOwner,north,northMember,"defer",4),true);
  const confirmedRevision=await getRevision("daily_report_deferrals",north);
  assert.notEqual(initialRevision,confirmedRevision);
  assert.equal(await remove(northOwner,north,northMember,"remove_deferral",initialRevision),false);
  assert.equal(await getRevision("daily_report_deferrals",north),confirmedRevision);
  await expectDenied(()=>remove(northOwner,north,northMember,"remove_deferral",null),"22023");
  await expectDenied(()=>remove(northOwner,south,southMember,"remove_deferral",confirmedRevision),"42501");
  await expectDenied(()=>remove(northMember,north,northMember,"remove_deferral",confirmedRevision),"42501");
  assert.equal(await remove(northAdmin,north,northMember,"remove_deferral",confirmedRevision),true);
  assert.equal(await remove(northAdmin,north,northMember,"remove_deferral",confirmedRevision),false);
  const exemption=await getRevision("daily_report_exemptions",north);
  assert.equal(await remove(northOwner,north,northMember,"remove_exemption",exemption),true);
  assert.equal(await run(northOwner,north,northMember,"exempt"),true);
  assert.notEqual(await getRevision("daily_report_exemptions",north),exemption);
  assert.equal(await remove(northOwner,north,northMember,"remove_exemption",exemption),false);
  assert.equal(await remove(northOwner,north,northMember,"remove_exemption",
    await getRevision("daily_report_exemptions",north)),true);
  assert.deepEqual((await db.query("select company_id from public.daily_report_exemptions")).rows,[{company_id:south}]);
  console.log("Company report controls SQL smoke passed (two synthetic companies; stale, repeated, cross-company and valid removals).");
} finally {
  await db.end();
}
