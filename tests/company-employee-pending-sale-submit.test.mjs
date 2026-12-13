import test from "node:test";
import assert from "node:assert/strict";
import {buildCompanyEmployeePendingSaleSubmit} from "../supabase/functions/company-employee-pending-sale-submit/handler.mjs";
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const origin="https://fixture.invalid",employee=id(1),company=id(2),submission=id(3),application=id(4),receipt=id(5);
const payload={company_id:company,submission_id:submission,application_id:application,category_id:null,sale_date:"2026-12-13",
  amount:"120.40",phone:"+15555550199",whatsapp:null,customer_name:"fixture private name",note:"private note",confirmed:true};
const row={company_id:company,employee_id:employee,submission_id:submission,request_id:receipt,replayed:false};
const user={id:employee,email_confirmed_at:"2026-12-01T00:00:00Z",is_anonymous:false};
function fixture(){
  let enabled=true,ready=true,account=user,claims={aal:"aal2",sub:employee},response={data:row},calls=[];
  const handler=buildCompanyEmployeePendingSaleSubmit({origin,enabled:()=>enabled,readListsReady:()=>ready,getAuth:()=>({
    getUser:async token=>({data:{user:token==="fixture"?account:null}}),
    getClaims:async()=>({data:{claims}})
  }),getService:()=>({async rpc(name,params){calls.push({name,params});return response;}})});
  const call=(body,headers={})=>handler(new Request(origin,{method:"POST",body:JSON.stringify(body),
    headers:{Origin:origin,Authorization:"Bearer fixture",...headers}}));
  return {call,calls,enabled:x=>{enabled=x;},ready:x=>{ready=x;},user:x=>{account=x;},claims:x=>{claims=x;},respond:x=>{response=x;}};
}
test("pending submission requires both isolated switches, exact origin and an explicitly confirmed valid form",async()=>{
  const f=fixture();
  f.enabled(false);assert.equal((await f.call(payload)).status,403);
  f.enabled(true);f.ready(false);assert.equal((await f.call(payload)).status,403);
  f.ready(true);assert.equal((await f.call(payload,{Origin:"https://unexpected.invalid"})).status,403);
  for(const patch of [{employee_id:employee},{confirmed:false},{amount:120.4},{amount:"120.400"},{sale_date:"2026-02-30"},
    {phone:"12",whatsapp:null},{phone:null,whatsapp:null},{phone:"+15 5555 0199"},{note:"nul\0byte"},{category_id:"not-an-id"}]){
    const result=await f.call({...payload,...patch});assert.equal(result.status,400,JSON.stringify(patch));
  }
  assert.deepEqual(f.calls,[]);
});
test("submission uses the verified actor, tracks MFA, keeps decimal text and projects minimal receipt",async()=>{
  const f=fixture();
  f.user({...user,email_confirmed_at:null});assert.equal((await f.call(payload)).status,401);
  f.user({...user,is_anonymous:true});assert.equal((await f.call(payload)).status,401);
  f.user({...user,factors:[{status:"verified"}]});
  f.claims({aal:"aal1",sub:employee});assert.equal((await f.call(payload)).status,403);
  f.claims({aal:"aal2",sub:id(9)});assert.equal((await f.call(payload)).status,403);
  assert.deepEqual(f.calls,[]);
  f.claims({aal:"aal2",sub:employee});
  f.respond({data:{...row,note:"not returned",phone:"not returned"}});
  const result=await f.call({...payload,phone:"  +15555550199  "});
  assert.equal(result.status,200);assert.deepEqual(await result.json(),row);
  assert.equal(result.headers.get("Cache-Control"),"private, no-store");
  assert.deepEqual(f.calls[0],{name:"submit_company_pending_sale_after_review",params:{p_actor:employee,p_company:company,
    p_submission:submission,p_application:application,p_category:null,p_sale_date:payload.sale_date,p_amount:"120.40",
    p_phone:"+15555550199",p_whatsapp:null,p_customer_name:payload.customer_name,p_note:payload.note}});
});
test("conflicting or substituted receipts are not confirmation and errors never reflect contact text",async()=>{
  const f=fixture();
  f.respond({error:{code:"PT409",message:"synthetic private contact"}});
  const conflict=await f.call(payload);assert.equal(conflict.status,409);
  assert.deepEqual(await conflict.json(),{code:"PENDING_SUBMISSION_REVIEW_REQUIRED"});
  f.respond({data:{...row,submission_id:id(8)}});assert.equal((await f.call(payload)).status,503);
  f.respond({data:{...row,employee_id:id(9)}});assert.equal((await f.call(payload)).status,503);
  f.respond({data:{...row,replayed:true}});
  assert.deepEqual(await (await f.call(payload)).json(),{...row,replayed:true});
  assert.equal(f.calls.length,4);
});
