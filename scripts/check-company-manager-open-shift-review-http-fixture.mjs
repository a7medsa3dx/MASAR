import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyManagerOpenShiftReview} from "../supabase/functions/company-manager-open-shift-review/handler.mjs";

export async function prepareOpenShiftReviewHttp(db){
  for(const draft of ["20261213_company_open_shift_review_summary","20261213_company_open_shift_review_summary_gateway"])
    await db.query(await readFile(new URL("../supabase/drafts/"+draft+".sql.draft",import.meta.url),"utf8"));
  const signature="public.read_company_manager_open_shift_review(uuid,uuid)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') allowed",[role,signature])).rows[0].allowed,false);
  await db.query("grant execute on function "+signature+" to service_role"); // Only in this disposable database.
}

export async function checkOpenShiftReviewHttp({db,north,south,restOrigin,authOrigin,sessions,fixtureServiceToken,sdkModule}){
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
    assert.equal(url.origin,restOrigin);assert.equal(url.pathname,"/rest/v1/rpc/read_company_manager_open_shift_review");
    assert.equal(req.headers.get("authorization"),"Bearer "+fixtureServiceToken);
    assert.deepEqual(Object.keys(await req.clone().json()).sort(),["p_actor","p_company"]);
    return fetch(new Request(restOrigin+url.pathname.slice(8),req),{redirect:"error"});
  }}});
  let enabled=false;
  const handler=buildCompanyManagerOpenShiftReview({origin:restOrigin,enabled:()=>enabled,getAuth:()=>auth,getService:()=>service});
  const call=async(company=north,index=2,extra={})=>{
    const response=await handler(new Request(restOrigin+"/fixture/open-shift-review",{method:"POST",
      headers:{Authorization:"Bearer "+sessions[index].token,Origin:restOrigin,"Content-Type":"application/json"},
      body:JSON.stringify({company_id:company,...extra})}));
    return [response.status,await response.json()];
  };
  const records=()=>db.query("select id,company_id,work_date::text,check_out from public.attendance order by id").then(r=>r.rows);
  const prior=await records(),inserted=[];
  const scope=(await db.query(`select c.id,c.slug,s.timezone from public.companies c
    join public.company_workspace_settings s on s.company_id=c.id where c.id in ($1,$2)`,[north,south])).rows;
  const mods=(await db.query("select company_id,enabled from public.company_enabled_modules where company_id in ($1,$2) and module_key='attendance'",[north,south])).rows;
  const northMember=(await db.query("select role,status from public.company_memberships where company_id=$1 and user_id=$2",[north,sessions[0].userId])).rows[0];
  const northOwner=(await db.query("select status from public.company_memberships where company_id=$1 and user_id=$2",[north,sessions[2].userId])).rows[0].status;
  try{
    assert.deepEqual(await call(),[403,{code:"OPEN_SHIFT_REVIEW_DISABLED"}]);
    enabled=true;
    for(const [company,i,zone] of [[north,0,"Pacific/Kiritimati"],[south,1,"America/Los_Angeles"]]){
      await db.query("update public.company_workspace_settings set timezone=$2 where company_id=$1",[company,zone]);
      await db.query(`insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by)
        values($1,'attendance',true,$2) on conflict(company_id,module_key) do update set enabled=true`,[company,sessions[i+2].userId]);
      const add=await db.query(`insert into public.attendance(company_id,employee_id,work_date,check_in,attendance_type)
        values($1,$2,(clock_timestamp() at time zone $3)::date-2,clock_timestamp()-interval '48 hours','office') returning id`,
        [company,sessions[i].userId,zone]);
      inserted.push(add.rows[0].id);
    }
    const anomalies=await db.query(`insert into public.attendance(company_id,employee_id,work_date,check_in,attendance_type)
      values($1,$2,null,clock_timestamp()-interval '2 hours','office'),
      ($1,$2,(clock_timestamp() at time zone 'Pacific/Kiritimati')::date,clock_timestamp(),'offsite') returning id`,
      [north,sessions[0].userId]);
    inserted.push(...anomalies.rows.map(row=>row.id));
    const beforeReads=await records();
    for(const [company,actor,zone,earlier,unknown] of [[north,2,"Pacific/Kiritimati",1,1],[south,3,"America/Los_Angeles",1,0]]){
      const before=(await db.query("select (clock_timestamp() at time zone $1)::date::text d",[zone])).rows[0].d;
      const [status,data]=await call(company,actor);
      const after=(await db.query("select (clock_timestamp() at time zone $1)::date::text d",[zone])).rows[0].d;
      assert.equal(status,200,JSON.stringify(data));assert.ok([before,after].includes(data.work_date));
      assert.deepEqual(data,{company_id:company,work_date:data.work_date,earlier_open:earlier,unresolved_open:unknown,
        earlier_capped:false,unresolved_capped:false});
    }
    assert.deepEqual(await call(south,2),[403,{code:"OPEN_SHIFT_REVIEW_UNAVAILABLE"}]);
    assert.deepEqual(await call(north,0),[403,{code:"OPEN_SHIFT_REVIEW_UNAVAILABLE"}]);
    await db.query("update public.company_memberships set role='team_leader',status='active' where company_id=$1 and user_id=$2",[north,sessions[0].userId]);
    assert.deepEqual(await call(north,0),[403,{code:"OPEN_SHIFT_REVIEW_UNAVAILABLE"}]);
    await db.query("update public.company_memberships set status='inactive' where company_id=$1 and user_id=$2",[north,sessions[2].userId]);
    assert.deepEqual(await call(),[403,{code:"OPEN_SHIFT_REVIEW_UNAVAILABLE"}]);
    await db.query("update public.company_memberships set status=$3 where company_id=$1 and user_id=$2",[north,sessions[2].userId,northOwner]);
    await db.query("update public.company_enabled_modules set enabled=false where company_id=$1 and module_key='attendance'",[north]);
    assert.deepEqual(await call(),[403,{code:"OPEN_SHIFT_REVIEW_UNAVAILABLE"}]);
    await db.query("update public.company_enabled_modules set enabled=true where company_id=$1 and module_key='attendance'",[north]);
    await db.query("update public.company_workspace_settings set timezone=null where company_id=$1",[north]);
    assert.deepEqual(await call(),[409,{code:"OPEN_SHIFT_TIMEZONE_UNCONFIRMED"}]);
    for(const extra of [{role:"owner"},{instant:"2026-12-01T00:00:00Z"},{p_actor:sessions[3].userId},{action:"close"}])
      assert.deepEqual(await call(north,2,extra),[400,{code:"INVALID_REQUEST"}]);
    const direct=await fetch(restOrigin+"/rpc/read_company_manager_open_shift_review",{method:"POST",redirect:"error",
      headers:{Authorization:"Bearer "+sessions[2].token,"Content-Type":"application/json"},
      body:JSON.stringify({p_actor:sessions[2].userId,p_company:north})});
    assert.ok([403,404].includes(direct.status));
    assert.deepEqual(await records(),beforeReads);
  }finally{
    if(inserted.length)await db.query("delete from public.attendance where id=any($1::bigint[])",[inserted]);
    await db.query("update public.company_memberships set role=$3,status=$4 where company_id=$1 and user_id=$2",[north,sessions[0].userId,northMember.role,northMember.status]);
    await db.query("update public.company_memberships set status=$3 where company_id=$1 and user_id=$2",[north,sessions[2].userId,northOwner]);
    for(const {id,timezone} of scope)await db.query("update public.company_workspace_settings set timezone=$2 where company_id=$1",[id,timezone]);
    for(const company of [north,south]){
      const old=mods.find(x=>x.company_id===company);
      if(old)await db.query("update public.company_enabled_modules set enabled=$2 where company_id=$1 and module_key='attendance'",[company,old.enabled]);
      else await db.query("delete from public.company_enabled_modules where company_id=$1 and module_key='attendance'",[company]);
    }
  }
  assert.deepEqual(await records(),prior);
  console.log("Open shift review through actual local Auth, SDK and PostgREST: each approved company sees only counts, frontline/lead/revoked denied, no writes or sensitive data.");
}
