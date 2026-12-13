import assert from "node:assert/strict";
import test from "node:test";
import {buildCompanyManagerOpenShiftReview} from "../supabase/functions/company-manager-open-shift-review/handler.mjs";

const origin="http://127.0.0.1:4721",id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [company,employee,other]=[1,2,3].map(id);
const user={id:employee,is_anonymous:false,email_confirmed_at:"2026-12-01T12:00:00Z"};
const calendar={company_id:company,work_date:"2026-12-01",earlier_open:2,unresolved_open:0,earlier_capped:false,unresolved_capped:false};
const fixture=({enabled=true,identity=user,proof,result={data:calendar}}={})=>{
  const calls=[];
  const edge=buildCompanyManagerOpenShiftReview({origin,enabled:()=>enabled,getAuth:()=>({
    getUser:async token=>{assert.equal(token,"fixture");return {data:{user:identity}};},
    getClaims:async()=>({data:{claims:proof}}),
  }),getService:()=>({rpc:async(name,args)=>{calls.push([name,args]);return result;}})});
  return {calls,request:(body={company_id:company},where=origin)=>edge(new Request(origin+"/calendar",{method:"POST",
    headers:{Authorization:"Bearer fixture",Origin:where},body:JSON.stringify(body)}))};
};

test("open shift review rejects default-off requests, staged origin only and accepts company ID alone",async()=>{
  const off=fixture({enabled:false});
  assert.equal((await off.request()).status,403);assert.deepEqual(off.calls,[]);
  const current=fixture();
  assert.equal((await current.request(undefined,"https://another.invalid")).status,403);
  for(const extra of [{instant:"2026-12-01T12:00:00Z"},{time_zone:"UTC"},{report_date:"2026-12-01"},{p_actor:other}])
    assert.equal((await current.request({company_id:company,...extra})).status,400);
  assert.deepEqual(current.calls,[]);
});

test("verified non-anonymous user, MFA proof when enrolled, and immutable scope",async()=>{
  const unconfirmed=fixture({identity:{...user,email_confirmed_at:null}});
  assert.equal((await unconfirmed.request()).status,401);
  const enrolled={...user,factors:[{status:"verified"}]};
  const mfa=fixture({identity:enrolled,proof:{sub:other,aal:"aal2"}});
  assert.equal((await mfa.request()).status,403);assert.deepEqual(mfa.calls,[]);
  const ok=fixture({identity:enrolled,proof:{sub:employee,aal:"aal2"},result:{data:{...calendar,private_field:"omitted"}}});
  const reply=await ok.request();
  assert.equal(reply.status,200);assert.deepEqual(await reply.json(),calendar);
  assert.deepEqual(ok.calls,[["read_company_manager_open_shift_review",{p_actor:employee,p_company:company}]]);
});

test("foreign or malformed counts and dates fail closed",async()=>{
  for(const extra of [{company_id:other},{work_date:"2026-02-31"},{earlier_open:-1},{unresolved_open:501},{earlier_capped:true},{unresolved_open:"0"}])
    assert.equal((await fixture({result:{data:{...calendar,...extra}}}).request()).status,503);
  assert.equal((await fixture({result:{error:{code:"PT409"}}}).request()).status,409);
  assert.equal((await fixture({result:{error:{code:"42501"}}}).request()).status,403);
});
