import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {realpath,stat} from "node:fs/promises";
import {join} from "node:path";

const north="00000000-0000-4000-8000-000000000001";
const actor="00000000-0000-4000-8000-000000000003";
const owner="fixture_operator";
const binaryPath=async(name)=>{
  const value=process.env[name];
  if(!value)throw Error("Set both fixture pg_dump and pg_restore binary paths.");
  return realpath(value);
};

export async function checkNativeLogicalRestore({EmbeddedPostgres,source,sourcePort,sourcePassword,loopbackPort,dir}){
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
  const target=new EmbeddedPostgres({databaseDir:join(dir,"restore-pgdata"),user:owner,
    password,port,persistent:true,initdbFlags:["--locale=C","--encoding=UTF8"],
    postgresFlags:["-c","listen_addresses=127.0.0.1","-c","unix_socket_directories="],
    onLog:()=>{}});
  const connection=(port,database)=>["--host=127.0.0.1","--port="+port,"--username="+owner,"--dbname="+database,"--no-password"];
  const run=(binary,args,password)=>{
    const result=spawnSync(binary,args,{env:{...env,PGPASSWORD:password},encoding:"utf8",timeout:30000});
    if(result.status!==0)throw Error("Native backup/restore tool failed: "+(result.error?.code??result.signal??result.status)+" "+result.stderr?.slice(-1200));
  };
  const systemId=db=>db.query("select system_identifier::text from pg_control_system()").then(x=>x.rows[0].system_identifier);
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

  const initial=await source("attendance",async db=>{await verify(db);return systemId(db);});
  const archive=join(dir,"attendance-fixture.dump");
  run(dump,[...connection(sourcePort,"attendance"),"--format=custom","--file="+archive],sourcePassword);
  assert.ok((await stat(archive)).size>0);
  let started=false;
  try{
    await target.initialise();
    await target.start();started=true;
    await target.createDatabase("attendance_restore");
    const db=target.getPgClient("attendance_restore","127.0.0.1");
    try{
      await db.connect();
      assert.notEqual(await systemId(db),initial);
      assert.equal((await db.query("select to_regclass('public.attendance') as target")).rows[0].target,null);
      // Role definitions are cluster-level, not part of an application database archive.
      await db.query("create role anon; create role authenticated; create role service_role");
      run(restore,[...connection(port,"attendance_restore"),"--no-owner","--exit-on-error","--single-transaction",archive],password);
      await verify(db);
      await db.query("update public.attendance set id=170 where id=4 and company_id=$1",[north]);
      assert.deepEqual((await db.query("select id from public.attendance order by id")).rows,[{id:1},{id:2},{id:170}]);
    }finally{await db.end();}
    await source("attendance",verify);
    console.log("Logical pg_dump/pg_restore to a separate disposable PostgreSQL cluster: restored rows, RLS and grants; source unchanged.");
  }finally{if(started)await target.stop();}
}
