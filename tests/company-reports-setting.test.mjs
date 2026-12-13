import assert from "node:assert/strict";
import test from "node:test";
import {buildCompanyReportsSetting} from "../supabase/functions/company-reports-setting/handler.mjs";

const origin="http://127.0.0.1:4100",actor="00000000-0000-4000-8000-000000000001",
  company="00000000-0000-4000-8000-000000000002",another="00000000-0000-4000-8000-000000000003";
const time="2026-12-01T09:30:40.123456+02:00";
const verified={id:actor,is_anonymous:false,email_confirmed_at:"2026-11-01T10:00:00Z"};
const write={action:"save",company_id:company,expected_enabled:false,expected_changed_at:time,enabled:true,confirmed:true};
const read={action:"read",company_id:company};
const wrap=({user=verified,claims,returned,enabled=true}={})=>{
  const calls=[];
  const handler=buildCompanyReportsSetting({origin,enabled:()=>enabled,getAuth:()=>({
    getUser:async token=>{assert.equal(token,"fixture");return {data:{user}};},
    getClaims:async()=>({data:{claims}}),
  }),getService:()=>({rpc:async(name,params)=>{calls.push({name,params});return returned;}})});
  return {calls,async request(body,override={}){return handler(new Request(origin+"/reports-setting",{
    method:"POST",headers:{Origin:origin,Authorization:"Bearer fixture"},body:JSON.stringify(body),...override,
  }));}};
};

test("closed by default, exact request fields only, paired origin and explicit confirmation",async()=>{
  const off=wrap({enabled:false});
  assert.equal((await off.request(write)).status,403);
  const {request,calls}=wrap();
  for(const extra of [{module_key:"sales"},{actor_id:another},{confirmed:false},{expected_changed_at:"2026-02-30T00:00:00Z"},
    {expected_enabled:null},{expected_changed_at:time+".1"},{enabled:"true"}])
    assert.equal((await request({...write,...extra})).status,400);
  const oversized=await request({...read,extra:"x".repeat(3000)});assert.equal(oversized.status,413);
  assert.equal(calls.length,0);
});

test("unverified or anonymous cannot access service; existing MFA must match bearer user",async()=>{
  for(const user of [{...verified,is_anonymous:true},{...verified,email_confirmed_at:null}]){
    const x=wrap({user});
    assert.equal((await x.request(read)).status,401);
    assert.deepEqual(x.calls,[]);
  }
  for(const claims of [undefined,{sub:actor,aal:"aal1"},{sub:another,aal:"aal2"}]){
    const x=wrap({user:{...verified,factors:[{status:"verified"}]},claims});
    assert.equal((await x.request(write)).status,403);
    assert.deepEqual(x.calls,[]);
  }
});

test("preserves microseconds, trusted actor, and minimal response; mismatched receipt fails closed",async()=>{
  const result={company_id:company,module_key:"reports",changed:true,enabled:true,changed_at:time};
  const x=wrap({user:{...verified,factors:[{status:"verified"}]},claims:{sub:actor,aal:"aal2"},returned:{data:{...result,ignored:"private"}}});
  const saved=await x.request(write);
  assert.equal(saved.status,200);assert.deepEqual(await saved.json(),result);
  assert.deepEqual(x.calls,[{name:"save_reviewed_company_reports_setting",params:{p_actor:actor,p_company:company,
    p_expected_enabled:false,p_expected_changed_at:time,p_enabled:true}}]);
  for(const data of [{...result,company_id:another},{...result,module_key:"sales"},{...result,changed_at:null}]){
    const bad=wrap({returned:{data}});
    assert.equal((await bad.request(write)).status,503);
  }
  const stale=wrap({returned:{error:{code:"PT409"}}});
  assert.equal((await stale.request(write)).status,409);
});
