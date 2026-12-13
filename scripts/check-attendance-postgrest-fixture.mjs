import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {createHmac,randomBytes} from "node:crypto";
import {once} from "node:events";
import {setTimeout as delay} from "node:timers/promises";

const north="00000000-0000-4000-8000-000000000001";
const south="00000000-0000-4000-8000-000000000002";
const fixtureNorth="00000000-0000-4000-8000-000000000003";
const fixtureSouth="00000000-0000-4000-8000-000000000004";
const database="attendance_http";

export async function checkAttendanceRest({binary,connected,loopbackPort,dbPort,authBinary,dbPassword,scratchDir}){
  const version=spawnSync(binary,["--version"],{encoding:"utf8",timeout:5000,env:{}});
  if(version.status!==0||!/^PostgREST 14\.10\s*$/.test(version.stdout))throw Error("Use the verified PostgREST 14.10 fixture binary.");
  const password=randomBytes(24).toString("hex");
  const secret=randomBytes(32).toString("hex");
  const options={binary,connected,loopbackPort,dbPort,password,secret};
  if(!authBinary)return await checkAttendanceWithRest(options);
  const {withFixtureEmployeeSessions}=await import("./check-operational-auth-fixture.mjs");
  return await withFixtureEmployeeSessions(
    {binary:authBinary,connected,loopbackPort,dbPort,dbPassword,secret,scratchDir},
    auth=>checkAttendanceWithRest({...options,...auth}));
}

async function checkAttendanceWithRest({binary,connected,loopbackPort,dbPort,password,secret,sessions,authOrigin}){
  const sdkModule=sessions?process.env.TEAMHUB_TEST_SUPABASE_SDK_MODULE:null;
  const [employeeNorth,employeeSouth]=sessions?sessions.map(x=>x.userId):[fixtureNorth,fixtureSouth];
  await connected("postgres",db=>db.query("create database attendance_http template attendance"));
  await connected(database,async db=>{
    // Only scoped app roles, never the fixture operator.
    await db.query("create role fixture_authenticator noinherit login password '"+password+"'");
    await db.query("grant anon, authenticated to fixture_authenticator");
    await db.query("revoke connect on database attendance_http from public; grant connect on database attendance_http to fixture_authenticator");
    await db.query(`create or replace function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub')::uuid $$;`);
    if(sessions){
      await db.query("update public.profiles set id=$1 where id=$2",[employeeNorth,fixtureNorth]);
      await db.query("update public.company_memberships set user_id=$1 where user_id=$2",[employeeNorth,fixtureNorth]);
      await db.query("update public.attendance set employee_id=$1 where company_id=$2",[employeeNorth,north]);
    }
    await db.query("insert into public.profiles values ($1,true,'active')",[employeeSouth]);
    await db.query("insert into public.company_memberships values ($1,$2,'active','member')",[south,employeeSouth]);
    await db.query("update public.attendance set employee_id=$1 where company_id=$2",[employeeSouth,south]);
    if(sessions){
      const {prepareLeaveFixture}=await import("./check-employee-leave-http-fixture.mjs");
      await prepareLeaveFixture(db,[[north,employeeNorth,sessions[2].userId],[south,employeeSouth,sessions[3].userId]]);
      const {prepareTaskCompletionFixture}=await import("./check-employee-task-completion-http-fixture.mjs");
      await prepareTaskCompletionFixture(db,{north,south,northEmployee:employeeNorth,southEmployee:employeeSouth,
        northOwner:sessions[2].userId,southOwner:sessions[3].userId});
      const {prepareDailyReportHttpFixture}=await import("./check-employee-daily-report-http-fixture.mjs");
      await prepareDailyReportHttpFixture(db,north,south);
      if(sdkModule){
        const {prepareReportsSettingHttp}=await import("./check-company-reports-setting-http-fixture.mjs");
        await prepareReportsSettingHttp(db);
        const {prepareAttendanceWriteFixture}=await import("./check-attendance-write-http-fixture.mjs");
        await prepareAttendanceWriteFixture(db,[[north,employeeNorth],[south,employeeSouth]]);
        const {prepareReportCalendarHttp}=await import("./check-company-employee-report-calendar-http-fixture.mjs");
        await prepareReportCalendarHttp(db);
        const {prepareOpenShiftReviewHttp}=await import("./check-company-manager-open-shift-review-http-fixture.mjs");
        await prepareOpenShiftReviewHttp(db);
        const {prepareCampaignArchiveHttp}=await import("./check-company-campaign-archive-http-fixture.mjs");
        await prepareCampaignArchiveHttp(db,north,south);
        const {prepareTeamNotesHttp}=await import("./check-company-team-notes-http-fixture.mjs");
        await prepareTeamNotesHttp(db);
        const {preparePrivateNoteHttp}=await import("./check-company-private-note-http-fixture.mjs");
        await preparePrivateNoteHttp(db);
        const {prepareTeamLeaderHttp}=await import("./check-company-team-leader-http-fixture.mjs");
        await prepareTeamLeaderHttp(db);
      }
    }
  });

  const clientPort=await loopbackPort();
  const origin="http://127.0.0.1:"+clientPort;
  const rest=spawn(binary,[],{env:{
    PGRST_DB_URI:"postgresql://fixture_authenticator:"+password+"@127.0.0.1:"+dbPort+"/"+database,
    PGRST_DB_SCHEMAS:"public",
    PGRST_DB_ANON_ROLE:"anon",
    PGRST_DB_CONFIG:"false",
    PGRST_JWT_SECRET:secret,
    PGRST_SERVER_HOST:"127.0.0.1",
    PGRST_SERVER_PORT:String(clientPort),
    PGRST_OPENAPI_MODE:"disabled",
  },stdio:["ignore","ignore","pipe"]});
  let failure=null;
  rest.on("error",error=>{failure=error;});
  let logs="";
  rest.stderr.setEncoding("utf8").on("data",data=>{logs=(logs+data).slice(-1600);});
  const token=(sub,role="authenticated")=>{
    if(sessions&&role==="authenticated"){
      const session=sessions.find(x=>x.userId===sub);
      if(!session)throw Error("Unknown fixture identity");
      return session.token;
    }
    const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
    const payload=encode({alg:"HS256",typ:"JWT"})+"."+encode({sub,role,exp:Math.floor(Date.now()/1000)+120});
    return payload+"."+createHmac("sha256",secret).update(payload).digest("base64url");
  };
  const request=(path,sub)=>fetch(origin+path,{
    redirect:"error",signal:AbortSignal.timeout(1500),headers:sub?{Authorization:"Bearer "+token(sub)}:{},
  });
  const records=async(path,sub)=>{
    const res=await request(path,sub);
    assert.equal(res.status,200);
    return res.json();
  };
  const list="/attendance?select=id,company_id&order=id";
  try{
    let ready=false;
    for(let i=0;i<40;i++){
      if(failure||rest.exitCode!==null)break;
      try{
        if((await request(list,employeeNorth)).status===200){ready=true;break;}
      }catch{ /* child still starting */ }
      await delay(150);
    }
    if(!ready)throw Error("PostgREST fixture did not start: "+(failure?.code??rest.exitCode??"timeout")+" "+logs);
    assert.deepEqual(await records(list,employeeNorth),[{id:1,company_id:north},{id:4,company_id:north}]);
    assert.deepEqual(await records(list,employeeSouth),[{id:2,company_id:south}]);
    assert.deepEqual(await records(list+"&company_id=eq."+south,employeeNorth),[]);
    assert.equal((await request(list)).status,401);
    if(sessions){
      const {checkLeaveThroughHandler}=await import("./check-employee-leave-http-fixture.mjs");
      const fixtureServiceToken=token("fixture-operational-service","service_role");
      const args={restOrigin:origin,authOrigin,north,south,sessions,fixtureServiceToken};
      await connected(database,db=>checkLeaveThroughHandler({db,...args}));
      const {checkEmployeeTaskWithRest}=await import("./check-employee-task-completion-http-fixture.mjs");
      await connected(database,db=>checkEmployeeTaskWithRest({db,...args}));
      const {checkDailyReportHttp}=await import("./check-employee-daily-report-http-fixture.mjs");
      await connected(database,db=>checkDailyReportHttp({db,...args}));
      if(sdkModule){
        const {checkAttendanceThroughEntry}=await import("./check-attendance-write-http-fixture.mjs");
        await connected(database,db=>checkAttendanceThroughEntry({db,sdkModule,...args}));
        const {checkCampaignArchiveHttp}=await import("./check-company-campaign-archive-http-fixture.mjs");
        await connected(database,db=>checkCampaignArchiveHttp({db,sdkModule,...args}));
        const {checkTeamNotesHttp}=await import("./check-company-team-notes-http-fixture.mjs");
        await connected(database,db=>checkTeamNotesHttp({db,sdkModule,...args}));
        const {checkPrivateNoteHttp}=await import("./check-company-private-note-http-fixture.mjs");
        await connected(database,db=>checkPrivateNoteHttp({db,sdkModule,...args}));
        const {checkTeamLeaderHttp}=await import("./check-company-team-leader-http-fixture.mjs");
        await connected(database,db=>checkTeamLeaderHttp({db,sdkModule,...args}));
        const {checkReportsSettingHttp}=await import("./check-company-reports-setting-http-fixture.mjs");
        await connected(database,db=>checkReportsSettingHttp({db,sdkModule,...args}));
        const {checkReportCalendarHttp}=await import("./check-company-employee-report-calendar-http-fixture.mjs");
        await connected(database,db=>checkReportCalendarHttp({db,sdkModule,...args}));
        const {checkOpenShiftReviewHttp}=await import("./check-company-manager-open-shift-review-http-fixture.mjs");
        await connected(database,db=>checkOpenShiftReviewHttp({db,sdkModule,...args}));
        const saved=await records(list,employeeSouth);
        assert.equal(saved.length,2);
        assert.ok(saved.every(row=>row.company_id===south));
      }
    }
    await connected(database,db=>db.query("update public.company_memberships set status='inactive' where company_id=$1 and user_id=$2",[south,employeeSouth]));
    assert.deepEqual(await records(list,employeeSouth),[]);
    assert.deepEqual(await records(list,employeeNorth),[{id:1,company_id:north},{id:4,company_id:north}]);
    if(sessions)console.log("Real Supabase Auth signup, password login and /user verified; the issued sessions scoped real PostgREST attendance.");
    console.log("Real loopback PostgREST attendance: separate employee sessions, selected company, and no anonymous read.");
  }finally{
    if(rest.exitCode===null&&rest.signalCode===null&&!failure){
      const done=once(rest,"exit");rest.kill();await done;
    }
  }
}
