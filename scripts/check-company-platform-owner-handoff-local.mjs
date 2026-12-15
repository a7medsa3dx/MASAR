/** Database-owner fixture only; never connects to a Supabase project. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(process.env.TEAMHUB_PGLITE_MODULE
  ? pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href : "@electric-sql/pglite");
const db = new PGlite();
const draft = async (name) => db.exec(await readFile(new URL(
  "../supabase/drafts/" + name + ".sql.draft", import.meta.url), "utf8"));
const q = async (sql, args=[]) => (await db.query(sql,args)).rows;
const id = n => "00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [creator, owner, other, unverified] = [1,2,3,4].map(id);
const table = "public.platform_company_owner_handoffs";
const helper = "public.check_platform_company_handoff_parties(uuid,uuid)";
const issue = async (issuer=creator, target=owner, slug="fixture-workspace") => (
  await q("select public.issue_platform_company_owner_handoff($1,$2,'Fixture Workspace',$3) as id",[issuer,target,slug])
)[0].id;
const accept = async (offer, actor=owner) => (
  await q("select public.accept_platform_company_owner_handoff($1,$2) as id",[offer,actor])
)[0].id;

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create table auth.users (id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null default false);
    create table public.profiles (
      id uuid primary key, active boolean not null, role text, employee_code text,
      full_name text, job_title text, auth_email text, created_at timestamptz default now()
    );
    create table public.company_settings (
      id boolean primary key, company_name text, address text, latitude double precision,
      longitude double precision, allowed_radius_m integer, grace_minutes integer,
      break_minutes integer, timezone text, work_start time, work_end time,
      manager_logo_url text, employee_logo_url text
    );
  `);
  for (const [i, person] of [creator, owner, other, unverified].entries()) {
    const mail = "user"+i+"@example.invalid";
    await q("insert into public.profiles (id,active,role,auth_email) values ($1,true,'member',$2)",[person,mail]);
    await q("insert into auth.users (id,email,email_confirmed_at) values ($1,$2,case when $3::boolean then now() end)",[person,mail,person!==unverified]);
  }
  await q(`insert into public.company_settings(id,company_name,allowed_radius_m,grace_minutes,break_minutes,timezone)
    values(true,'Fixture Legacy Workspace',100,0,0,'UTC')`);
  await draft("20261205_workspace_membership_foundation");
  await draft("20261207_company_workspace_settings");
  await draft("20261205_workspace_membership_rls");
  await draft("20261212_company_enabled_modules");
  await draft("20261208_platform_admins");
  await q("insert into public.platform_admins (user_id,status) values ($1,'active')",[creator]);
  await draft("20261211_platform_company_owner_handoff");

  for (const role of ["anon","authenticated","service_role"]) {
    for (const signature of ["private.insert_neutral_company_workspace_settings(uuid)",helper,"public.issue_platform_company_owner_handoff(uuid,uuid,text,text)",
      "public.accept_platform_company_owner_handoff(uuid,uuid)"]) {
      assert.deepEqual(await q("select has_function_privilege($1,$2,'EXECUTE') as ok",[role,signature]),[{ok:false}]);
    }
    assert.deepEqual(await q("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as ok",[role,table]),[{ok:false}]);
  }
  await assert.rejects(issue(other,owner),{code:"42501"});
  await assert.rejects(issue(creator,creator),{code:"42501"});
  await assert.rejects(issue(creator,unverified),{code:"42501"});
  await q("update auth.users set is_anonymous=true where id=$1",[other]);
  await assert.rejects(issue(creator,other),{code:"42501"});
  const expired = await issue(creator,owner,"expired-offer");
  await q("update "+table+" set issued_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where id=$1",[expired]);
  await assert.rejects(accept(expired),{code:"42501"});

  const baselineSettings=await q("select * from public.company_workspace_settings order by company_id");
  const baselineCompanies=await q("select * from public.companies order by id");
  const baselineMemberships=await q("select * from public.company_memberships order by company_id,user_id");
  assert.equal(baselineCompanies.length,1);
  const offer = await issue();
  const duplicate = await issue();
  assert.deepEqual(await q("select * from public.companies order by id"),baselineCompanies);
  assert.deepEqual(await q("select * from public.company_memberships order by company_id,user_id"),baselineMemberships);
  await assert.rejects(accept(offer,other),{code:"42501"});
  await assert.rejects(accept(offer,creator),{code:"42501"});
  await q("update auth.users set email='different@example.invalid' where id=$1",[owner]);
  await assert.rejects(accept(offer),{code:"42501"});
  await q("update auth.users set email='user1@example.invalid' where id=$1",[owner]);
  await q("update public.platform_admins set status='suspended' where user_id=$1",[creator]);
  await assert.rejects(accept(offer),{code:"42501"});
  await q("update public.platform_admins set status='active' where user_id=$1",[creator]);

  // Force failure on initial settings; no company or membership may survive it.
  await db.exec("alter table public.company_workspace_settings add constraint fixture_settings_reject check (false) not valid");
  await assert.rejects(accept(offer),{code:"23514"});
  assert.deepEqual(await q("select * from public.companies order by id"),baselineCompanies);
  assert.deepEqual(await q("select * from public.company_memberships order by company_id,user_id"),baselineMemberships);
  assert.deepEqual(await q("select accepted_at from "+table+" where id=$1",[offer]),[{accepted_at:null}]);
  await db.exec("alter table public.company_workspace_settings drop constraint fixture_settings_reject");

  const company = await accept(offer);
  await assert.rejects(accept(offer),{code:"42501"});
  await assert.rejects(accept(duplicate),{code:"23505"});
  assert.deepEqual(await q("select id,created_by from public.companies where id=$1",[company]),[{id:company,created_by:creator}]);
  assert.deepEqual(await q("select company_id,user_id,role,status from public.company_memberships where company_id=$1",[company]),[
    {company_id:company,user_id:owner,role:"owner",status:"active"}
  ]);
  assert.deepEqual(await q(`select company_id,address,latitude,longitude,grace_minutes,break_minutes,timezone,
    manager_logo_url,employee_logo_url,late_check_in_enabled,early_check_out_enabled,daily_report_deduction_enabled
    from public.company_workspace_settings where company_id=$1`,[company]),[{
      company_id:company,address:"",latitude:null,longitude:null,grace_minutes:0,break_minutes:0,timezone:"UTC",
      manager_logo_url:null,employee_logo_url:null,late_check_in_enabled:false,early_check_out_enabled:false,
      daily_report_deduction_enabled:false,
    }]);
  assert.deepEqual(await q("select module_key from public.company_enabled_modules where company_id=$1",[company]),[]);
  assert.deepEqual(await q("select * from public.company_workspace_settings where company_id<>$1 order by company_id",[company]),baselineSettings);
  await assert.rejects(q("select private.insert_neutral_company_workspace_settings($1)",[company]),{code:"23505"});
  assert.deepEqual(await q("select * from public.companies where id<>$1 order by id",[company]),baselineCompanies);
  assert.deepEqual(await q("select * from public.company_memberships where company_id<>$1 order by company_id,user_id",[company]),baselineMemberships);
  const [receipt] = await q("select accepted_company_id,accepted_at is not null as accepted from "+table+" where id=$1",[offer]);
  assert.deepEqual(receipt,{accepted_company_id:company,accepted:true});
  console.log("Platform owner handoff: exact verified consent, no creator membership, expiry, replay refusal, safe defaults and atomic rollback passed.");
} finally {
  await db.close();
}
