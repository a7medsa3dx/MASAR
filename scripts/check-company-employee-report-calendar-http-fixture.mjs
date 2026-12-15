import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyEmployeeReportCalendar} from "../supabase/functions/company-employee-report-calendar/handler.mjs";

export async function prepareReportCalendarHttp(db){
  for(const draft of ["20261213_company_employee_report_day","20261213_company_employee_report_calendar_gateway"])
    await db.query(await readFile(new URL("../supabase/drafts/"+draft+".sql.draft",import.meta.url),"utf8"));
  const signature="public.read_company_employee_report_calendar(uuid,uuid)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') allowed",[role,signature])).rows[0].allowed,false);
  await db.query("grant execute on function "+signature+" to service_role"); // Only in this disposable database.
}

export async function checkReportCalendarHttp({db,north,south,restOrigin,authOrigin,sessions,fixtureServiceToken,sdkModule}){
  assert.ok([restOrigin,authOrigin].every(url=>url.startsWith("http://127.0.0.1:")));
  const {createClient}=await import(pathToFileURL(sdkModule));
  const sdkAuth={persistSession:false,autoRefreshToken:false};
  const auth=createClient(restOrigin,"fixture-anon-not-a-real-key",{auth:sdkAuth,global:{fetch:(input,init)=>{
    const req=new Request(input,init),url=new URL(req.url);
    assert.equal(url.origin,restOrigin);assert.equal(url.pathname,"/auth/v1/user");
    return fetch(new Request(authOrigin+"/user",req),{redirect:"error"});
  }}}).auth;
  const service=createClient(restOrigin,fixtureServiceToken,{auth:sdkAuth,global:{fetch:async(input,init)=>{
    const req=new Request(input,init),url=new URL(req.url);
    assert.equal(url.origin,restOrigin);assert.equal(url.pathname,"/rest/v1/rpc/read_company_employee_report_calendar");
    assert.equal(req.headers.get("authorization"),"Bearer "+fixtureServiceToken);
    assert.deepEqual(Object.keys(await req.clone().json()).sort(),["p_actor","p_company"]);
    return fetch(new Request(restOrigin+url.pathname.slice(8),req),{redirect:"error"});
  }}});
  let enabled=false;
  const handler=buildCompanyEmployeeReportCalendar({origin:restOrigin,enabled:()=>enabled,getAuth:()=>auth,getService:()=>service});
  const call=async(company=north,index=0,extra={})=>{
    const response=await handler(new Request(restOrigin+"/fixture/reports-calendar",{method:"POST",
      headers:{Authorization:"Bearer "+sessions[index].token,Origin:restOrigin,"Content-Type":"application/json"},
      body:JSON.stringify({company_id:company,...extra})}));
    return [response.status,await response.json()];
  };
  const records=()=>db.query("select id,company_id,report_date::text from public.daily_reports order by id").then(r=>r.rows);
  const history=await records();
  const snapshot=(await db.query(`select c.id,c.slug,s.timezone from public.companies c
    join public.company_workspace_settings s on s.company_id=c.id where c.id in ($1,$2)`,[north,south])).rows;
  const northActor=sessions[0].userId;
  async function verify(zone,company,actor){
    const instant=()=>db.query("select (clock_timestamp() at time zone $1)::date::text d",[zone]).then(r=>r.rows[0].d);
    const before=await instant(),[status,body]=await call(company,actor),after=await instant();
    assert.equal(status,200,JSON.stringify(body));assert.deepEqual(Object.keys(body).sort(),["company_id","report_date","time_zone"]);
    assert.equal(body.company_id,company);assert.equal(body.time_zone,zone);
    assert.ok(body.report_date===before||body.report_date===after);
  }
  try{
    assert.deepEqual(await call(),[403,{code:"REPORT_CALENDAR_DISABLED"}]);
    enabled=true;
    await db.query("update public.company_workspace_settings set timezone='Asia/Tokyo' where company_id=$1",[north]);
    await db.query("update public.company_workspace_settings set timezone='America/Los_Angeles' where company_id=$1",[south]);
    await verify("Asia/Tokyo",north,0);await verify("America/Los_Angeles",south,1);
    assert.deepEqual(await call(south,0),[403,{code:"REPORT_CALENDAR_UNAVAILABLE"}]);
    assert.deepEqual(await call(north,2),[403,{code:"REPORT_CALENDAR_UNAVAILABLE"}]);
    for(const extra of [{time_zone:"UTC"},{report_date:"2001-01-01"},{instant:"2001-01-01T00:00:00Z"},{p_actor:sessions[1].userId}])
      assert.deepEqual(await call(north,0,extra),[400,{code:"INVALID_REQUEST"}]);
    const direct=await fetch(restOrigin+"/rpc/read_company_employee_report_calendar",{method:"POST",redirect:"error",
      headers:{Authorization:"Bearer "+sessions[0].token,"Content-Type":"application/json"},
      body:JSON.stringify({p_actor:northActor,p_company:north})});
    assert.ok([403,404].includes(direct.status));
    await db.query("update public.company_workspace_settings set timezone=null where company_id=$1",[north]);
    assert.deepEqual(await call(),[409,{code:"REPORT_TIMEZONE_UNCONFIRMED"}]);
    await db.query("update public.companies set slug='el-lithy-group' where id=$1",[north]);
    await verify("Africa/Cairo",north,0);
    await db.query("update public.company_memberships set status='inactive' where company_id=$1 and user_id=$2",[north,northActor]);
    assert.deepEqual(await call(),[403,{code:"REPORT_CALENDAR_UNAVAILABLE"}]);
    assert.deepEqual(await records(),history);
  }finally{
    await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,northActor]);
    for(const {id,slug,timezone} of snapshot){
      await db.query("update public.companies set slug=$2 where id=$1",[id,slug]);
      await db.query("update public.company_workspace_settings set timezone=$2 where company_id=$1",[id,timezone]);
    }
  }
  console.log("Employee report calendar through actual local Auth, SDK and PostgREST: exact server day and workspace, legacy Cairo, missing zone and revoked employee denied, report rows unchanged.");
}
