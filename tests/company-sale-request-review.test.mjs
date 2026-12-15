import test from "node:test";
import assert from "node:assert/strict";
import {buildCompanySaleRequestReview} from "../supabase/functions/company-sale-request-review/handler.mjs";
const id = n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const actor=id(1),company=id(2),request=id(3);
const origin="https://fixture.example";
const stamp="2026-12-13T08:01:00.123456+00:00";
const read={action:"read",company_id:company,request_id:request};
const reject={...read,action:"reject",confirmed:true,expected_updated_at:stamp,comment:"Needs a correction"};
const pending={company_id:company,request_id:request,status:"pending",updated_at:stamp,sale_date:"2026-12-12",amount:"125.50",customer_phone:"never returned"};
const call=(handler,input,options={})=>handler(new Request(origin,{
  method:"POST",body:JSON.stringify(input),
  headers:{Origin:options.origin??origin,Authorization:options.authorization??"Bearer actor-fixture"}
}));
function harness(){
  let user={id:actor,is_anonymous:false,email_confirmed_at:"2026-12-01T00:00:00Z"},claims={sub:actor,aal:"aal2"},enabled=true,res={data:pending};
  const calls=[];
  const handler=buildCompanySaleRequestReview({origin,enabled:()=>enabled,getAuth:()=>({
    getUser:async token=>({data:{user:token==="actor-fixture"?user:null}}),
    getClaims:async()=>({data:{claims}}),
  }),getService:()=>({async rpc(name,body){calls.push({name,body});return res;}})});
  return {handler,calls,setUser:value=>{user=value;},setClaims:value=>{claims=value;},setResponse:value=>{res=value;},disable:()=>{enabled=false;}};
}
test("sale review is separately opt-in, rejects a wrong origin, extra fields and non-reviewed rejection",async()=>{
  const h=harness();
  assert.equal((await call(h.handler,read,{origin:"https://other.example"})).status,403);
  assert.equal((await call(h.handler,{...read,p_actor:id(6)})).status,400);
  assert.equal((await call(h.handler,{...reject,confirmed:false})).status,400);
  assert.equal((await call(h.handler,{...reject,expected_updated_at:"2026-02-30T09:00:00Z"})).status,400);
  assert.equal((await call(h.handler,{...reject,comment:"a".repeat(2001)})).status,400);
  h.disable();
  assert.equal((await call(h.handler,read)).status,403);
  assert.deepEqual(h.calls,[]);
});
test("sale review trusts only confirmed non-anonymous bearer and verified MFA when enrolled",async()=>{
  const h=harness();
  const user={id:actor,is_anonymous:false,email_confirmed_at:"2026-12-01T00:00:00Z"};
  h.setUser({...user,is_anonymous:true});assert.equal((await call(h.handler,read)).status,401);
  h.setUser({...user,email_confirmed_at:null});assert.equal((await call(h.handler,read)).status,401);
  h.setUser({...user,factors:[{status:"verified"}]});
  h.setClaims({sub:actor,aal:"aal1"});assert.equal((await call(h.handler,read)).status,403);
  h.setClaims({sub:id(7),aal:"aal2"});assert.equal((await call(h.handler,read)).status,403);
  assert.deepEqual(h.calls,[]);
  h.setClaims({sub:actor,aal:"aal2"});
  const result=await call(h.handler,read);
  assert.equal(result.status,200);
  assert.equal(result.headers.get("cache-control"),"private, no-store");
  const {customer_phone,...selected}=pending;
  assert.deepEqual(await result.json(),selected);
  assert.deepEqual(h.calls,[{name:"read_company_sale_request_for_review",body:{p_actor:actor,p_company:company,p_request:request}}]);
});
test("sale rejection keeps precise version, requires advancing matching receipt and does not retry",async()=>{
  const h=harness();
  h.setResponse({error:{code:"42501"}});assert.equal((await call(h.handler,reject)).status,403);
  h.setResponse({error:{code:"PT409"}});assert.equal((await call(h.handler,reject)).status,409);
  const saved={company_id:company,request_id:request,status:"rejected",updated_at:"2026-12-13T08:01:00.123457+00:00"};
  h.setResponse({data:{...saved,updated_at:stamp.replace("+00:00","Z")}});
  assert.equal((await call(h.handler,reject)).status,503);
  h.setResponse({data:{...saved,request_id:id(8)}});
  assert.equal((await call(h.handler,reject)).status,503);
  h.setResponse({data:saved});
  const response=await call(h.handler,reject);
  assert.equal(response.status,200);assert.deepEqual(await response.json(),saved);
  assert.equal(h.calls.length,5);
  assert.deepEqual(h.calls[0],{name:"reject_company_sale_request_after_review",body:{
    p_actor:actor,p_company:company,p_request:request,p_expected_updated_at:stamp,p_comment:reject.comment
  }});
});
