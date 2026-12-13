/** Runs the complete lifecycle draft against an in-memory synthetic database. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const { PGlite } = await import(process.env.TEAMHUB_PGLITE_MODULE
  ? pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href : "@electric-sql/pglite");
const db = new PGlite();
const draft = async (name) => db.exec(await readFile(new URL(
  "../supabase/drafts/" + name + ".sql.draft", import.meta.url), "utf8"));
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [admin, owner, suspended, inactive, north, south, archived] = Array.from({length: 7}, (_, i) => id(i + 1));
const name = "public.apply_platform_company_lifecycle";
const audit = "public.platform_company_lifecycle_audit";
const apply = (actor, company, before, version, after) =>
  query("select status, lifecycle_version::int from " + name + "($1,$2,$3,$4,$5)", [actor, company, before, version, after]);
const state = () => query("select id,status,lifecycle_version::int from public.companies order by id");
const history = () => query("select company_id, actor_id, lifecycle_version::int, previous_status, next_status from " + audit + " order by lifecycle_version");

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.profiles (
      id uuid primary key, active boolean not null, role text, employee_code text,
      full_name text, job_title text, created_at timestamptz default now()
    );
    create table public.company_settings (id boolean primary key, company_name text);
  `);
  await query("insert into public.profiles (id,active,role) values ($1,true,'member'),($2,true,'owner'),($3,true,'member'),($4,false,'member')",
    [admin, owner, suspended, inactive]);
  await query("insert into public.company_settings(id,company_name) values(true,'Fixture Legacy Workspace')");
  await draft("20261205_workspace_membership_foundation");
  await draft("20261208_platform_admins");
  await query("insert into public.companies (id,name,slug,status) values ($1,'North','north','active'),($2,'South','south','active'),($3,'Archived','archive','archived')", [north, south, archived]);
  await query("insert into public.company_memberships (company_id,user_id,role) values ($1,$2,'owner')", [north, owner]);
  await query("insert into public.platform_admins (user_id,status) values ($1,'active'),($2,'suspended'),($3,'active')",
    [admin, suspended, inactive]);
  await draft("20261211_platform_company_lifecycle");

  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.deepEqual(await query("select has_function_privilege($1,$2,'EXECUTE') as allowed", [
      role, name + "(uuid,uuid,text,bigint,text)"
    ]), [{allowed:false}]);
    assert.deepEqual(await query("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as allowed", [
      role, audit
    ]), [{allowed:false}]);
  }

  const original = await state();
  const profiles = await query("select * from public.profiles order by id");
  const memberships = await query("select * from public.company_memberships order by id");
  for (const actor of [owner, suspended, inactive, null]) {
    await assert.rejects(apply(actor, north, "active", 0, "suspended"), {code:"42501"});
  }
  await assert.rejects(apply(admin, north, "active", 0, "archived"), {code:"22023"});
  await assert.rejects(apply(admin, north, "active", 0, "active"), {code:"22023"});
  await assert.rejects(apply(admin, north, "active", null, "suspended"), {code:"22023"});
  await assert.rejects(apply(admin, archived, "suspended", 0, "active"), {code:"40001"});
  await assert.rejects(apply(admin, id(90), "active", 0, "suspended"), {code:"40001"});
  assert.deepEqual(await state(), original);
  assert.deepEqual(await history(), []);

  // Active platform admin has no company membership. Company change and audit
  // must roll back together when audit cannot be written.
  await db.exec(`
    create function public.fixture_reject_audit_insert() returns trigger language plpgsql as $$
    begin raise exception using errcode = '55000', message = 'Fixture denies audit insert'; end;
    $$;
    create trigger fixture_reject_audit_insert before insert on ${audit}
    for each statement execute function public.fixture_reject_audit_insert();
  `);
  await assert.rejects(apply(admin, north, "active", 0, "suspended"), {code:"55000"});
  assert.deepEqual(await state(), original);
  assert.deepEqual(await history(), []);
  await db.exec("drop trigger fixture_reject_audit_insert on " + audit);

  assert.deepEqual(await apply(admin, north, "active", 0, "suspended"), [{status:"suspended",lifecycle_version:1}]);
  await assert.rejects(apply(admin, north, "active", 0, "suspended"), {code:"40001"});
  assert.deepEqual(await apply(admin, north, "suspended", 1, "active"), [{status:"active",lifecycle_version:2}]);
  await assert.rejects(apply(admin, north, "active", 0, "suspended"), {code:"40001"});
  for (const sql of ["update " + audit + " set changed_at = now()", "delete from " + audit, "truncate " + audit]) {
    await assert.rejects(query(sql), {code:"55000"});
  }
  assert.deepEqual(await query("select * from public.profiles order by id"), profiles);
  assert.deepEqual(await query("select * from public.company_memberships order by id"), memberships);
  assert.deepEqual(await state(), [{...original[0],lifecycle_version:2}, ...original.slice(1)]);
  assert.deepEqual(await history(), [
    {company_id:north,actor_id:admin,lifecycle_version:1,previous_status:"active",next_status:"suspended"},
    {company_id:north,actor_id:admin,lifecycle_version:2,previous_status:"suspended",next_status:"active"}
  ]);
  console.log("Platform lifecycle: no API privileges, exact admin, versioned transitions, atomic audit rollback and company isolation passed.");
} finally {
  await db.close();
}
