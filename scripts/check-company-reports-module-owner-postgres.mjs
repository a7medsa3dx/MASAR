/** Reviewed Reports setting on a disposable native PostgreSQL company fixture. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient(),other=await createFixtureClient();
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,legacy,owner,admin,peer,otherOwner,legacyOwner]=[1,2,3,4,5,6,7,8].map(id);
const fn="private.save_reviewed_company_reports_module(uuid,uuid,boolean,timestamptz,boolean)";
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const save=(q,actor,company,expected=null,revision=null,enabled=true)=>
  q.query("select private.save_reviewed_company_reports_module($1,$2,$3,$4,$5) as receipt",[actor,company,expected,revision,enabled])
    .then(r=>r.rows[0].receipt);
const audit=()=>db.query(`select company_id,changed_by,previous_enabled,previous_changed_at::text,enabled
  from private.company_reports_module_changes order by changed_at`).then(r=>r.rows);
try{
  await Promise.all([db.connect(),other.connect()]);
  await db.query(`create schema private; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
    create table public.companies(id uuid primary key,status text,slug text unique not null);
    create table public.company_workspace_settings(company_id uuid primary key);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));`);
  for(const name of ["20261205_workspace_membership_rls","20261212_company_enabled_modules","20261213_reviewed_company_reports_module"])
    await db.query(await draft(name));
  await db.query("insert into public.companies values($1,'active','fixture-north'),($2,'active','fixture-south'),($3,'active','el-lithy-group')",[north,south,legacy]);
  await db.query("insert into public.profiles select id,true,'active' from unnest($1::uuid[]) id",[[owner,admin,peer,otherOwner,legacyOwner]]);
  await db.query(`insert into public.company_memberships values
    ($1,$2,'owner','active'),($1,$3,'admin','active'),($1,$4,'member','active'),($5,$6,'owner','active'),($7,$8,'owner','active')`,
    [north,owner,admin,peer,south,otherOwner,legacy,legacyOwner]);
  for(const role of ["anon","authenticated","service_role"]){
    const {exec,write}= (await db.query("select has_function_privilege($1,$2,'execute') exec,has_table_privilege($1,'private.company_reports_module_changes','insert') write",[role,fn])).rows[0];
    assert.equal(exec,false);assert.equal(write,false);
  }
  await db.query("select set_config('fixture.actor',$1,false)",[owner]);
  await db.query("set role authenticated");
  try{
    await assert.rejects(db.query("select public.set_company_module($1,'reports',true)",[north]),{code:"42501"});
    await db.query("select public.set_company_module($1,'sales',true)",[north]);
  }finally{await db.query("reset role");}
  for(const [actor,company] of [[peer,north],[owner,south],[legacyOwner,legacy]])await assert.rejects(save(db,actor,company),{code:"42501"});
  await assert.rejects(save(db,owner,north,false,null),{code:"22023"});
  await assert.rejects(save(db,owner,north,true,"infinity"),{code:"22023"});
  assert.deepEqual(await save(db,owner,north,null,null,false),{company_id:north,module_key:"reports",enabled:false,changed_at:null,changed:false});
  assert.deepEqual(await audit(),[]);
  const race=await Promise.allSettled([save(db,owner,north),save(other,admin,north)]);
  const success=race.find(row=>row.status==="fulfilled");
  assert.equal(race.filter(row=>row.status==="fulfilled").length,1);
  assert.equal(race.find(row=>row.status==="rejected").reason.code,"PT409");
  const old=success.value;
  assert.equal(old.changed,true);assert.equal(old.enabled,true);assert.equal(old.company_id,north);
  assert.equal((await audit()).length,1);
  const disable=await save(db,admin,north,true,old.changed_at,false);
  assert.equal(disable.enabled,false);assert.notEqual(disable.changed_at,old.changed_at);
  assert.deepEqual(await save(db,owner,north,false,disable.changed_at,false),{...disable,changed:false});
  await assert.rejects(save(db,owner,north,true,old.changed_at),{code:"PT409"});
  await db.query("update public.company_memberships set status='suspended' where user_id=$1",[admin]);
  await assert.rejects(save(db,admin,north,false,disable.changed_at),{code:"42501"});
  await db.query(`create function private.fixture_settings_hook() returns trigger language plpgsql as
    $$ begin return new; end $$;
    create trigger fixture_settings_hook before insert or update on public.company_enabled_modules
      for each row execute function private.fixture_settings_hook();`);
  await assert.rejects(save(db,otherOwner,south),{code:"PT409"});
  await db.query("drop trigger fixture_settings_hook on public.company_enabled_modules");
  await db.query("alter table private.company_reports_module_changes add constraint fixture_deny_south check(company_id<>'"+south+"')");
  await assert.rejects(save(db,otherOwner,south),{code:"23514"});
  assert.equal((await db.query("select enabled from public.company_enabled_modules where company_id=$1 and module_key='reports'",[south])).rowCount,0);
  assert.deepEqual((await audit()).map(row=>[row.company_id,row.previous_enabled,row.enabled]),[[north,null,true],[north,true,false]]);
  assert.deepEqual((await db.query("select module_key,enabled from public.company_enabled_modules where module_key<>'reports'")).rows,[{module_key:"sales",enabled:true}]);
  console.log("Reviewed Reports module: exact owner/admin and company, one first-write winner, stale/no-op handling, atomic audit rollback, direct Reports blocked and unrelated modules intact.");
}finally{await Promise.allSettled([db.end(),other.end()]);}
