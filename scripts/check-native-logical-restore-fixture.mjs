import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {readFile,realpath,stat} from "node:fs/promises";
import {join} from "node:path";
import {seedLegacyTenantFixture} from "./seed-legacy-tenant-fixture.mjs";

const north="00000000-0000-4000-8000-000000000001";
const actor="00000000-0000-4000-8000-000000000003";
const owner="fixture_operator";
const binaryPath=async(name)=>{
  const value=process.env[name];
  if(!value)throw Error("Set both fixture pg_dump and pg_restore binary paths.");
  return realpath(value);
};

async function withRestoredArchive({EmbeddedPostgres,source,sourcePort,sourcePassword,loopbackPort,dir},
  {sourceName,targetName,beforeDump,afterDump,verifyRestore}){
  const dump=await binaryPath("TEAMHUB_TEST_PG_DUMP");
  const restore=await binaryPath("TEAMHUB_TEST_PG_RESTORE");
  const env={LANG:"C"};
  for(const binary of [dump,restore]){
    const version=spawnSync(binary,["--version"],{env,encoding:"utf8",timeout:5000});
    assert.equal(version.status,0);
    assert.match(version.stdout,/\(PostgreSQL\) 17\./);
  }
  const port=await loopbackPort(),password=randomBytes(24).toString("hex");
  assert.notEqual(port,sourcePort);
  const target=new EmbeddedPostgres({databaseDir:join(dir,targetName+"-pgdata"),user:owner,
    password,port,persistent:true,initdbFlags:["--locale=C","--encoding=UTF8"],
    postgresFlags:["-c","listen_addresses=127.0.0.1","-c","unix_socket_directories="],
    onLog:()=>{}});
  const connection=(port,database)=>["--host=127.0.0.1","--port="+port,"--username="+owner,"--dbname="+database,"--no-password"];
  const run=(binary,args,password)=>{
    const result=spawnSync(binary,args,{env:{...env,PGPASSWORD:password},encoding:"utf8",timeout:30000});
    if(result.status!==0)throw Error("Native backup/restore tool failed: "+(result.error?.code??result.signal??result.status)+" "+result.stderr?.slice(-1200));
  };
  const systemId=db=>db.query("select system_identifier::text from pg_control_system()").then(x=>x.rows[0].system_identifier);
  const initial=await source(sourceName,async db=>{await beforeDump(db);return systemId(db);});
  const archive=join(dir,targetName+".dump");
  run(dump,[...connection(sourcePort,sourceName),"--format=custom","--file="+archive],sourcePassword);
  assert.ok((await stat(archive)).size>0);
  if(afterDump)await source(sourceName,afterDump);
  let started=false;
  try{
    await target.initialise();
    await target.start();started=true;
    await target.createDatabase(targetName);
    const db=target.getPgClient(targetName,"127.0.0.1");
    try{
      await db.connect();
      assert.notEqual(await systemId(db),initial);
      assert.equal((await db.query("select to_regclass('public.attendance') as target")).rows[0].target,null);
      // Role definitions are cluster-level, not part of an application database archive.
      await db.query("create role anon; create role authenticated; create role service_role");
      run(restore,[...connection(port,targetName),"--no-owner","--exit-on-error","--single-transaction",archive],password);
      await verifyRestore(db);
    }finally{await db.end();}
  }finally{if(started)await target.stop();}
}

export async function checkNativeLogicalRestore(options){
  const verify=async db=>{
    const expected=[{id:1},{id:2},{id:4}];
    assert.deepEqual((await db.query("select id from public.attendance order by id")).rows,expected);
    const {relrowsecurity}=(await db.query("select relrowsecurity from pg_class where oid='public.attendance'::regclass")).rows[0];
    assert.equal(relrowsecurity,true);
    await db.query("select set_config('fixture.actor',$1,false)",[actor]);
    await db.query("set role authenticated");
    try{
      assert.deepEqual((await db.query("select id from public.attendance order by id")).rows,[{id:1},{id:4}]);
    }finally{await db.query("reset role");}
    await db.query("set role anon");
    try{await assert.rejects(db.query("select id from public.attendance"),{code:"42501"});}
    finally{await db.query("reset role");}
  };

  await withRestoredArchive(options,{
    sourceName:"attendance",targetName:"attendance_restore",beforeDump:verify,
    verifyRestore:async db=>{
      await verify(db);
      await db.query("update public.attendance set id=170 where id=4 and company_id=$1",[north]);
      assert.deepEqual((await db.query("select id from public.attendance order by id")).rows,[{id:1},{id:2},{id:170}]);
    },
  });
  await options.source("attendance",verify);
  console.log("Logical pg_dump/pg_restore to a separate disposable PostgreSQL cluster: restored rows, RLS and grants; source unchanged.");
}

export async function checkNativeTenancyWaveRestore(options) {
  const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
  const foundation=await draft("20261205_workspace_membership_foundation");
  const backfill=await draft("20261206_operational_company_id_backfill");
  const list=backfill.match(/v_tables text\[\] := array\[([\s\S]*?)\];/)?.[1]??"";
  const tables=[...list.matchAll(/'([a-z_]+)'/g)].map(m=>m[1]);
  const fixtureWorker="00000000-0000-4000-8000-000000000001";
  const sourceName="tenancy_wave",targetName="tenancy_before_wave";
  const rows=(db,sql,args)=>db.query(sql,args).then(r=>r.rows);
  const hooks=db=>rows(db,"select tgrelid::regclass::text as table_name, tgenabled from pg_trigger where tgname='fixture_track_update' order by 1");
  const expectRows=async db=>{
    for(const table of tables)assert.deepEqual(await rows(db,`select id,payload from public.${table} order by id`),[{id:1,payload:"unchanged"}]);
    assert.deepEqual(await rows(db,"select company_name,address,timezone from public.company_settings"),
      [{company_name:"Fixture Legacy",address:"Original",timezone:"Africa/Cairo"}]);
    assert.deepEqual(await rows(db,"select late_check_in_amount::text as amount from public.attendance_deduction_settings"),[{amount:"17"}]);
    assert.deepEqual(await rows(db,"select id,employee_code from public.profiles"),[{id:fixtureWorker,employee_code:"EMP1"}]);
    assert.deepEqual(await rows(db,"select name from public.fixture_update_effects"),[]);
  };
  const scopeColumns=async db=>(await rows(db,`select count(*)::int n from information_schema.columns
    where table_schema='public' and table_name=any($1) and column_name='company_id'`,[tables]))[0].n;
  await options.source(sourceName,async db=>seedLegacyTenantFixture(db,tables,fixtureWorker));
  let originalHooks;
  await withRestoredArchive(options,{
    sourceName,targetName,
    beforeDump:async db=>{
      await expectRows(db);
      assert.equal(await scopeColumns(db),0);
      originalHooks=await hooks(db);
      assert.equal(originalHooks.length,3);
    },
    afterDump:async db=>{
      await db.query(foundation);
      await db.query(backfill);
      assert.equal(await scopeColumns(db),52);
      await expectRows(db);
      assert.deepEqual(await hooks(db),originalHooks);
    },
    verifyRestore:async db=>{
      await expectRows(db);
      assert.equal(await scopeColumns(db),0);
      assert.deepEqual(await hooks(db),originalHooks);
      assert.deepEqual(await rows(db,`select to_regclass('public.companies') as companies,
        to_regclass('public.company_memberships') as memberships,
        to_regclass('public.company_workspace_settings') as settings`),
        [{companies:null,memberships:null,settings:null}]);
      await db.query("set role authenticated");
      try{assert.deepEqual(await rows(db,"select id,payload from public.attendance"),[{id:1,payload:"unchanged"}]);}
      finally{await db.query("reset role");}
      await db.query("update public.attendance set payload='restored fixture edit' where id=1");
      assert.deepEqual(await rows(db,"select name from public.fixture_update_effects"),[{name:"attendance"}]);
    },
  });
  await options.source(sourceName,async db=>{
    assert.equal(await scopeColumns(db),52);
    await expectRows(db);
  });
  console.log("Tenancy first-wave logical restore: separate PostgreSQL cluster restored all 52 pre-migration rows, settings, enabled hooks and grant; migrated source unchanged.");
}
