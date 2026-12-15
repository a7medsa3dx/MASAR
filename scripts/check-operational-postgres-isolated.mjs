import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdtemp,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createServer} from "node:net";

const root=fileURLToPath(new URL("../",import.meta.url));
const modulePath=process.env.TEAMHUB_TEST_EMBEDDED_POSTGRES_MODULE;
const pgPath=process.env.TEAMHUB_TEST_PG_MODULE;
if(!modulePath||!pgPath)throw Error("Set both TEAMHUB_TEST_EMBEDDED_POSTGRES_MODULE and TEAMHUB_TEST_PG_MODULE.");
if(process.getuid?.()===0)throw Error("Run as an unprivileged user.");
const embeddedEntry=pathToFileURL(await realpath(modulePath));
const pgEntry=await realpath(pgPath);
const {default:EmbeddedPostgres}=await import(embeddedEntry);
const loopbackPort=()=>new Promise((resolve,reject)=>{
  const probe=createServer();
  probe.once("error",reject).listen(0,"127.0.0.1",()=>{
    const port=probe.address().port;
    probe.close(error=>error?reject(error):resolve(port));
  });
});
const port=await loopbackPort();
const dir=await mkdtemp(join(tmpdir(),"teamhub-native-fixture-"));
const password=randomBytes(24).toString("hex");
const cluster=new EmbeddedPostgres({databaseDir:join(dir,"pgdata"),user:"fixture_operator",
  password,port,persistent:true,initdbFlags:["--locale=C","--encoding=UTF8"],
  postgresFlags:["-c","listen_addresses=127.0.0.1","-c","unix_socket_directories="],
  onLog:message=>{if(process.env.TEAMHUB_TEST_POSTGRES_VERBOSE==="1")console.error(message);}});
const a="00000000-0000-4000-8000-000000000001";
const actor="00000000-0000-4000-8000-000000000003";
async function connected(database,work){
  const client=cluster.getPgClient(database,"127.0.0.1");
  try{await client.connect();return await work(client);}
  finally{await client.end();}
}

let started=false;
try {
  await cluster.initialise();
  await cluster.start();started=true;
  await connected("postgres",async db=>{
    assert.equal((await db.query("show listen_addresses")).rows[0].listen_addresses,"127.0.0.1");
    const {server_version:v}=(await db.query("show server_version")).rows[0];
    assert.match(v,/^17\./);
    console.log("Disposable native PostgreSQL "+v+" (loopback only)");
    await db.query("create role anon; create role authenticated; create role service_role");
  });
  const suites={
    attendance:"check-attendance-tenant-postgres.mjs",
    attendance_calendar_cutover:"check-attendance-calendar-cutover-postgres.mjs",
    attendance_start_schema:"check-company-attendance-start-schema-postgres.mjs",
    open_shift_review:"check-company-open-shift-review-summary-postgres.mjs",
    campaign_archive:"check-company-campaign-archive-postgres.mjs",
    employee_private_note:"check-company-private-note-create-postgres.mjs",
    department_schema:"check-company-department-schema-postgres.mjs",
    employment_terms_draft:"check-employment-terms-draft-postgres.mjs",
    upgrade:"check-legacy-tenant-upgrade-postgres.mjs",
    first_wave_catalog:"check-workspace-first-wave-catalog-postgres.mjs",
    first_wave_atomic:"check-workspace-first-wave-atomic-postgres.mjs",
    legacy_relationships:"check-workspace-legacy-relationship-postgres.mjs",
    legacy_reference_actions:"check-tenant-reference-actions-postgres.mjs",
    precutover_writer_keys:"check-precutover-writer-keys-postgres.mjs",
    reviewed_smart_message:"check-reviewed-smart-message-postgres.mjs",
    report_controls:"check-company-report-controls-postgres.mjs",
    reports_module_owner:"check-company-reports-module-owner-postgres.mjs",
    report_day:"check-company-employee-report-day-postgres.mjs",
    report_day_cutover:"check-company-report-calendar-cutover-postgres.mjs",
    commission_summary:"check-company-commission-summary-postgres.mjs",
    report_customers:"check-company-report-customers-postgres.mjs",
  };
  for(const [database,script] of Object.entries(suites)){
    await cluster.createDatabase(database);
    const result=spawnSync(process.execPath,[join(root,"scripts",script)],{
      cwd:root,stdio:"inherit",timeout:120000,
      env:{PATH:process.env.PATH,TEAMHUB_TEST_PG_MODULE:pgEntry,
        TEAMHUB_OPERATIONAL_DATABASE_URL:"postgresql://fixture_operator:"+password+"@127.0.0.1:"+port+"/"+database},
    });
    if(result.status!==0)throw Error(script+" failed: "+(result.error?.code??result.signal??result.status));
  }
  const restBinary=process.env.TEAMHUB_TEST_POSTGREST_BINARY;
  const authBinary=process.env.TEAMHUB_TEST_GOTRUE_BINARY;
  if(process.env.TEAMHUB_TEST_SUPABASE_SDK_MODULE&&!authBinary)throw Error("The attendance SDK fixture requires real Auth.");
  if(authBinary&&!restBinary)throw Error("The Auth bridge requires the PostgREST fixture binary as well.");
  if(restBinary){
    const {checkAttendanceRest}=await import("./check-attendance-postgrest-fixture.mjs");
    await checkAttendanceRest({binary:await realpath(restBinary),connected,loopbackPort,dbPort:port,
      authBinary:authBinary?await realpath(authBinary):null,dbPassword:authBinary?password:undefined,scratchDir:dir});
  }
  if(process.env.TEAMHUB_TEST_PERSONAL_CONFIRMATION==="1"){
    const sdkPath=process.env.TEAMHUB_TEST_SUPABASE_SDK_MODULE;
    if(!authBinary||!sdkPath)throw Error("Personal confirmation requires the local Auth binary and SDK.");
    const {checkPersonalConfirmationNative}=await import("./check-personal-confirmation-native-fixture.mjs");
    await checkPersonalConfirmationNative({binary:await realpath(authBinary),connected,loopbackPort,dbPort:port,
      dbPassword:password,secret:randomBytes(32).toString("hex"),scratchDir:dir},sdkPath,await realpath(restBinary));
  }
  if(process.env.TEAMHUB_TEST_PG_DUMP||process.env.TEAMHUB_TEST_PG_RESTORE){
    const {checkNativeLogicalRestore,checkNativeTenancyWaveRestore}=await import("./check-native-logical-restore-fixture.mjs");
    const restoreOptions={EmbeddedPostgres,source:connected,sourcePort:port,sourcePassword:password,loopbackPort,dir};
    await checkNativeLogicalRestore(restoreOptions);
    await cluster.createDatabase("tenancy_wave");
    await checkNativeTenancyWaveRestore(restoreOptions);
  }
  // A physical copy inside the disposable cluster, not a production disaster-recovery drill.
  await connected("postgres",db=>db.query("create database attendance_snapshot template attendance"));
  await connected("attendance",async db=>{
    await db.query("begin");
    try{
      await db.query("update public.attendance set id=11 where id=1");
      assert.equal((await db.query("select count(*)::int n from public.attendance where id=11")).rows[0].n,1);
    }finally{await db.query("rollback");}
    assert.equal((await db.query("select count(*)::int n from public.attendance where id=11")).rows[0].n,0);
    await db.query("delete from public.attendance where id=4");
  });
  await connected("postgres",db=>db.query("create database attendance_restored template attendance_snapshot"));
  await connected("attendance_restored",async db=>{
    assert.deepEqual((await db.query("select id from public.attendance order by id")).rows,[{id:1},{id:2},{id:4}]);
    await db.query("select set_config('fixture.actor',$1,false)",[actor]);
    await db.query("set role authenticated");
    assert.deepEqual((await db.query("select id from public.attendance where company_id=$1 order by id",[a])).rows,[{id:1},{id:4}]);
    assert.deepEqual((await db.query("select id from public.attendance order by id")).rows,[{id:1},{id:4}]);
  });
  console.log("Attendance transaction rollback and same-cluster snapshot restoration preserved rows and tenant policy.");
}finally{
  if(started)await cluster.stop();
  await rm(dir,{recursive:true,force:true});
}
