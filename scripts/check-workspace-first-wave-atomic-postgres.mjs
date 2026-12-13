import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";
import {seedLegacyTenantFixture} from "./seed-legacy-tenant-fixture.mjs";

// This fixture only works in the disposable native runner's named loopback DB.
const url=new URL(process.env.TEAMHUB_OPERATIONAL_DATABASE_URL);
assert.equal(url.pathname,"/first_wave_atomic");
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const foundation=await draft("20261205_workspace_membership_foundation");
const backfill=await draft("20261206_operational_company_id_backfill");
const bodyOf=source=>{
  const match=source.match(/^(?:[ \t]*--[^\n]*\n|[ \t]*\n)*begin;[ \t]*\n([\s\S]+)\ncommit;\s*$/i);
  assert.ok(match,"Expected exactly one reviewed top-level transaction wrapper");
  assert.doesNotMatch(match[1],/^\s*(?:begin|commit|rollback|end\s+(?:work|transaction)|start\s+transaction)\s*;/im);
  return match[1];
};
const foundationBody=bodyOf(foundation),backfillBody=bodyOf(backfill);
const inventory=backfill.match(/v_tables text\[\] := array\[([\s\S]*?)\];/)?.[1]??"";
const tables=[...inventory.matchAll(/'([a-z_]+)'/g)].map(m=>m[1]);
const db=await createFixtureClient(),peer=await createFixtureClient();
const worker="00000000-0000-4000-8000-000000000001";
const suspended="00000000-0000-4000-8000-000000000002";
const rows=(client,sql,args)=>client.query(sql,args).then(r=>r.rows);
const columns=async client=>(await rows(client,`select count(*)::int n from information_schema.columns
  where table_schema='public' and table_name=any($1) and column_name='company_id'`,[tables]))[0].n;
const ensureBefore=async client=>{
  assert.equal(await columns(client),0);
  assert.deepEqual(await rows(client,`select to_regclass('public.companies') as companies,
    to_regclass('public.company_memberships') as memberships,
    to_regclass('public.company_workspace_settings') as settings`),
    [{companies:null,memberships:null,settings:null}]);
  assert.deepEqual(await rows(client,`select column_name from information_schema.columns
    where table_schema='public' and table_name='profiles' and column_name='account_status'`),[]);
  assert.deepEqual(await rows(client,"select id,active,employee_code from public.profiles order by id"),
    [{id:worker,active:true,employee_code:"EMP1"},{id:suspended,active:false,employee_code:"EMP2"}]);
  assert.deepEqual(await rows(client,"select * from public.fixture_update_effects"),[]);
};
const applyFixtureWave=async(hooks={})=>{
  await db.query("begin");
  try{
    // Bound the deliberately held local lock and the fixture statement runtimes.
    // This is a rehearsal budget, not a production lock window.
    await db.query("set local lock_timeout='250ms'; set local statement_timeout='15s'");
    await db.query(foundationBody);
    if(hooks.afterFoundation)await hooks.afterFoundation();
    await db.query(backfillBody);
    await db.query("commit");
  }catch(error){
    await db.query("rollback");
    throw error;
  }
};

await db.connect();
try{
  await peer.connect();
  try{
    await seedLegacyTenantFixture(db,tables,worker);
    await db.query("insert into public.profiles(id,role,active,employee_code,full_name) values ($1,'employee',false,'EMP2','Inactive fixture')",[suspended]);
    await ensureBefore(peer);
    // First phase is reached; a held reader on the last backfill table must
    // eventually abort phase two and discard uncommitted phase one as well.
    await peer.query("begin; lock table public.work_schedules in access share mode");
    let reachedFoundation=false;
    try{
      await assert.rejects(applyFixtureWave({afterFoundation:async()=>{
        reachedFoundation=true;
        assert.equal((await rows(db,"select count(*)::int n from public.companies"))[0].n,1);
        assert.deepEqual(await rows(peer,"select to_regclass('public.companies') as visible"),[{visible:null}]);
      }}),{code:"55P03"});
    }finally{await peer.query("rollback");}
    assert.equal(reachedFoundation,true);
    await ensureBefore(peer);

    // Independently prove rollback after a missing later prerequisite, not only a timeout.
    await db.query("alter table public.work_schedules rename to fixture_unavailable_schedule");
    reachedFoundation=false;
    await assert.rejects(applyFixtureWave({afterFoundation:()=>{reachedFoundation=true;}}),{code:"42P01"});
    assert.equal(reachedFoundation,true);
    await ensureBefore(peer);
    await db.query("alter table public.fixture_unavailable_schedule rename to work_schedules");

    const oldRow=await rows(peer,"select id,payload,xmin::text as original_version from public.attendance");
    await applyFixtureWave();
    assert.equal(await columns(peer),52);
    const [{id:legacy}]=await rows(peer,"select id from public.companies where slug='fixture-legacy'");
    assert.deepEqual(await rows(peer,"select id,account_status from public.profiles order by id"),
      [{id:worker,account_status:"active"},{id:suspended,account_status:"suspended"}]);
    assert.equal((await rows(peer,"select count(*)::int n from public.company_memberships where company_id=$1",[legacy]))[0].n,2);
    for(const table of tables)
      assert.deepEqual(await rows(peer,`select company_id,payload from public.${table} order by id`),[{company_id:legacy,payload:"unchanged"}]);
    assert.deepEqual(await rows(peer,"select id,payload,xmin::text as original_version from public.attendance"),oldRow);
    assert.deepEqual(await rows(peer,"select * from public.fixture_update_effects"),[]);
    assert.deepEqual(await rows(peer,"select company_id,address,late_check_in_amount::text as amount from public.company_workspace_settings"),
      [{company_id:legacy,address:"Original",amount:"17"}]);
    await peer.query("insert into public.attendance (id,payload) values (2,'Legacy fixture insert')");
    assert.deepEqual(await rows(peer,"select company_id from public.attendance where id=2"),[{company_id:legacy}]);
    console.log("Atomic first workspace wave: lock timeout and missing last table rolled back both drafts; one committed legacy workspace, 52 backfilled tables, preserved row versions and ordinary trigger effects absent.");
  }finally{await peer.end();}
}finally{await db.end();}
