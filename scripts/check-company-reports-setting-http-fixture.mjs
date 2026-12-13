import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyReportsSetting} from "../supabase/functions/company-reports-setting/handler.mjs";

const adapters=["read_reviewed_company_reports_setting(uuid,uuid)",
  "save_reviewed_company_reports_setting(uuid,uuid,boolean,timestamptz,boolean)"];
export async function prepareReportsSettingHttp(db){
  for(const draft of ["20261213_reviewed_company_reports_module","20261213_reviewed_company_reports_module_gateway"])
    await db.query(await readFile(new URL("../supabase/drafts/"+draft+".sql.draft",import.meta.url),"utf8"));
  for(const name of adapters)for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,'public.'||$2,'execute') as allowed",[role,name])).rows[0].allowed,false);
  await db.query("grant execute on function public."+adapters.join(", public.")+" to service_role"); // Disposable rehearsal only.
}

export async function checkReportsSettingHttp({db,north,south,restOrigin,authOrigin,sessions,fixtureServiceToken,sdkModule}){
  const {createClient}=await import(pathToFileURL(sdkModule));
  assert.ok([restOrigin,authOrigin].every(url=>url.startsWith("http://127.0.0.1:")));
  const auth=createClient(restOrigin,"fixture-anon-not-a-real-key",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>{
    const req=new Request(input,init),url=new URL(req.url);
    assert.equal(url.origin,restOrigin);assert.equal(url.pathname,"/auth/v1/user");
    return fetch(new Request(authOrigin+"/user",req),{redirect:"error"});
  }}}).auth;
  const service=createClient(restOrigin,fixtureServiceToken,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>{
    const req=new Request(input,init),url=new URL(req.url);
    assert.equal(url.origin,restOrigin);assert.ok(adapters.some(signature=>url.pathname==="/rest/v1/rpc/"+signature.split("(")[0]));
    assert.equal(req.headers.get("Authorization"),"Bearer "+fixtureServiceToken);
    return fetch(new Request(restOrigin+url.pathname.slice(8),req),{redirect:"error"});
  }}});
  let enabled=false;
  const handler=buildCompanyReportsSetting({origin:restOrigin,enabled:()=>enabled,getAuth:()=>auth,getService:()=>service});
  const read={action:"read",company_id:north};
  const save=(company,previous,at,desired)=>({action:"save",company_id:company,expected_enabled:previous,
    expected_changed_at:at,enabled:desired,confirmed:true});
  const call=async(body=read,actor=2,origin=restOrigin)=>{
    const response=await handler(new Request(restOrigin+"/fixture/reports-setting",{method:"POST",
      headers:{Authorization:"Bearer "+sessions[actor].token,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)}));
    return [response.status,await response.json()];
  };
  assert.deepEqual(await call(),[403,{code:"REPORTS_SETTING_DISABLED"}]);
  enabled=true;
  assert.equal((await call(read,2,"https://other-preview.invalid"))[0],403);
  assert.equal((await call(read,0))[0],403);
  assert.equal((await call({...read,company_id:south}))[0],403);
  assert.equal((await call({...read,actor_id:sessions[3].userId}))[0],400);
  const direct=await fetch(restOrigin+"/rpc/save_reviewed_company_reports_setting",{method:"POST",redirect:"error",
    headers:{Authorization:"Bearer "+sessions[2].token,"Content-Type":"application/json"},
    body:JSON.stringify({p_actor:sessions[2].userId,p_company:north,p_expected_enabled:null,p_expected_changed_at:null,p_enabled:true})});
  assert.ok([403,404].includes(direct.status)); // No browser ACL.
  await db.query("update public.company_enabled_modules set changed_at='2026-12-01T00:00:00.123456Z' where company_id=$1 and module_key='reports'",[north]);
  const [readStatus,current]=await call();
  assert.equal(readStatus,200);assert.deepEqual(current,{company_id:north,module_key:"reports",enabled:true,changed_at:"2026-12-01T00:00:00.123456+00:00"});
  assert.deepEqual(await call(save(north,true,"2026-12-01T00:00:00.123Z",false)),[409,{code:"REPORTS_REVIEW_REQUIRED"}]);
  const off=save(north,true,current.changed_at,false);
  assert.equal((await call(off,3))[0],403); // Other company's owner.
  const [saved,receipt]=await call(off);
  assert.equal(saved,200);assert.equal(receipt.changed,true);assert.equal(receipt.enabled,false);
  assert.deepEqual(await call(off),[409,{code:"REPORTS_REVIEW_REQUIRED"}]);
  assert.deepEqual(await call(save(north,false,receipt.changed_at,false)),[200,{...receipt,changed:false}]);
  assert.deepEqual(await call(),[200,{company_id:north,module_key:"reports",enabled:false,changed_at:receipt.changed_at}]);
  const aud=await db.query("select previous_enabled,enabled,changed_by from private.company_reports_module_changes");
  assert.deepEqual(aud.rows,[{previous_enabled:true,enabled:false,changed_by:sessions[2].userId}]);
  const oldSlug=(await db.query("select slug from public.companies where id=$1",[north])).rows[0].slug;
  await db.query("update public.companies set slug='el-lithy-group' where id=$1",[north]);
  try{assert.equal((await call())[0],403);}
  finally{await db.query("update public.companies set slug=$2 where id=$1",[north,oldSlug]);}
  // Exercise missing as a different state from off, preserving all unrelated rows.
  await db.query("delete from public.company_enabled_modules where company_id=$1 and module_key='reports'",[south]);
  const southState={company_id:south,module_key:"reports",enabled:null,changed_at:null};
  assert.deepEqual(await call({...read,company_id:south},3),[200,southState]);
  assert.deepEqual(await call(save(south,null,null,false),3),[200,{...southState,enabled:false,changed:false}]);
  assert.equal((await db.query("select count(*)::int n from private.company_reports_module_changes")).rows[0].n,1);
  console.log("Reports settings through actual local Auth, SDK and PostgREST: own admin only, browser cannot call adapter, exact receipt, microsecond review, disabled/missing and no-op kept distinct.");
}
