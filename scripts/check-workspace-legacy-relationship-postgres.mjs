import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const check=await readFile(new URL("../supabase/checks/workspace_legacy_relationship_preflight.sql",import.meta.url),"utf8");
const db=await createFixtureClient();
await db.connect();
try{
  await db.query(`create schema auth;
    create table public.profiles(id uuid primary key);
    create table auth.users(id uuid primary key);
    create table public.application_types(id uuid primary key);
    create table public.daily_reports(id uuid primary key);
    create table public.attendance(
      id uuid primary key,
      report_id uuid constraint fixture_report_link references public.daily_reports(id) on delete cascade,
      employee_id uuid references public.profiles(id) on delete set null,
      reviewer_id uuid references auth.users(id),
      application_id uuid references public.application_types(id) on delete restrict
    );`);
  const assess=async(sql=check)=>{
    await db.query("begin read only");
    try{return (await db.query(sql)).rows[0];}
    finally{await db.query("rollback");}
  };
  const fixture=await assess();
  assert.equal(fixture.matches_reviewed_legacy_catalog,false);
  assert.equal(fixture.referential_actions_data_and_release_review_still_required,true);
  assert.deepEqual([fixture.operational_links,fixture.profile_links,fixture.auth_user_links,fixture.global_catalog_links],[1,1,1,1]);
  assert.equal(fixture.on_delete_cascade,1);
  assert.equal(fixture.on_delete_set_null,1);
  assert.match(fixture.ordered_link_shape_digest,/^[0-9a-f]{32}$/);
  // Replace only the stored, reviewed constants in memory for this small synthetic shape.
  const marker=/VALUES \(32,56,2,3,'[0-9a-f]{32}'\)/g;
  assert.equal([...check.matchAll(marker)].length,1);
  const fixtureCheck=check.replace(marker,`VALUES (1,1,1,1,'${fixture.ordered_link_shape_digest}')`);
  assert.equal((await assess(fixtureCheck)).matches_reviewed_legacy_catalog,true);
  await db.query(`alter table public.attendance drop constraint fixture_report_link;
    alter table public.attendance add constraint fixture_report_link
      foreign key(report_id) references public.daily_reports(id) on delete restrict;`);
  const sameCount=await assess(fixtureCheck);
  assert.equal(sameCount.operational_links,1);
  assert.notEqual(sameCount.ordered_link_shape_digest,fixture.ordered_link_shape_digest);
  assert.equal(sameCount.matches_reviewed_legacy_catalog,false);
  await db.query(`create table public.fixture_other(id uuid primary key);
    alter table public.attendance add column another_id uuid references public.fixture_other(id);`);
  assert.equal((await assess(fixtureCheck)).outside_reviewed_parent_scope,1);
  console.log("Legacy relation catalog: matches reviewed fixture, detects changed delete action at identical link count and reports an unreviewed parent, read-only.");
}finally{await db.end();}
