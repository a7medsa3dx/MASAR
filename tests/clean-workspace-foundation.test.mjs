import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const source=await readFile(new URL("../supabase/clean-start/workspace_foundation.sql",import.meta.url),"utf8");
const path=process.env.TEAMHUB_PGLITE_MODULE;
test("clean foundation contains no seed, rules from an old tenant, API grants or live settings",()=>{
 assert.doesNotMatch(source,/insert into|security definer|\bgrant\s+|Africa\/Cairo|xksqddhhnrpmutkxjjaj/i);
});
test("empty-only foundation creates five empty RLS tables and revokes API roles", {skip:!path},async()=>{
 const {PGlite}=await import(pathToFileURL(path).href), db=new PGlite();
 try{
  await db.exec("create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create table public.existing_fixture(id integer);");
  await assert.rejects(db.exec(source),/requires an empty public schema/);
  await db.exec("rollback;drop table public.existing_fixture;");
  await db.exec(source);
  const rows=(await db.query("select relname,relrowsecurity rls, has_table_privilege('authenticated',oid,'SELECT') member_select, has_table_privilege('anon',oid,'INSERT') guest_insert, has_table_privilege('service_role',oid,'INSERT') service_insert from pg_class where relnamespace='public'::regnamespace and relkind='r' order by relname")).rows;
  const tables=["companies","company_enabled_modules","company_memberships","company_workspace_settings","profiles"];
  assert.deepEqual(rows,tables.map(relname=>({relname,rls:true,member_select:false,guest_insert:false,service_insert:false})));
  for(const table of tables) assert.equal((await db.query("select count(*)::int n from public."+table)).rows[0].n,0);
  await assert.rejects(db.exec(source),/requires an empty public schema/);
  await db.exec("rollback;");
 }finally{await db.close();}
});
