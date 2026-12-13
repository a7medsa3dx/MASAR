import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildCompanyMonthlyTargetReview} from "../supabase/functions/company-monthly-target-review/handler.mjs";

const company="10000000-0000-4000-8000-000000000001",user="20000000-0000-4000-8000-000000000002";
const origin="https://fixture-preview.example.test",date="2027-01-01",body={company_id:company,month:date};
const ask=(data=body,referer=origin,method="POST")=>new Request(origin+"/test",{method,
  headers:{Origin:referer,Authorization:"Bearer fixture"},...(method==="POST"?{body:JSON.stringify(data)}:{})});
function mock(reply={company_id:company,month:date,employee_id:null,state:"ready",amount:"1200.01",secret:"never sent"}){
  let called=0;
  const handler=buildCompanyMonthlyTargetReview({enabled:()=>true,origin,
    getAuth:()=>({getUser:async token=>{
      assert.equal(token,"fixture");
      return {data:{user:{id:user,is_anonymous:false,email_confirmed_at:"2027-01-02T01:02:03Z"}}};
    }}),
    getUserClient:token=>({rpc:async(name,args)=>{
      called++;
      assert.equal(token,"fixture");
      assert.equal(name,"read_reviewed_company_monthly_target");
      assert.deepEqual(args,{p_company:company,p_month:date,p_employee:null});
      return {data:reply};
    }}),
  });
  return {handler,calls:()=>called};
}

test("read-only monthly targets gateway denies unknown data and confines exact review requests",async()=>{
  const {handler,calls}=mock();
  const deny=buildCompanyMonthlyTargetReview({origin,getAuth:()=>assert.fail("default-off must not authenticate")});
  assert.equal((await deny(ask())).status,403);
  assert.equal((await handler(ask(body,"https://wrong.example.test"))).status,403);
  assert.equal((await handler(ask(body,origin,"PUT"))).status,405);
  for(const bad of [{...body,amount:"10.00"},{...body,actor_id:user},{...body,month:"2027-01-02"},{...body,month:"2027-01-01\n"},{...body,company_id:company+"\n"},{...body,employee_id:7}]){
    assert.equal((await handler(ask(bad))).status,400);
  }
  assert.equal(calls(),0);
  const r=await handler(ask());
  assert.equal(r.status,200);
  assert.equal(r.headers.get("cache-control"),"private, no-store");
  assert.deepEqual(await r.json(),{...body,employee_id:null,state:"ready",amount:"1200.01"});
  assert.equal(calls(),1);
});

test("review rejects inexact scope, numeric JSON amounts and noneditable amounts",async()=>{
  for(const shape of [{amount:1200.01},{amount:"1200.001"},{amount:"0.00"},{amount:"12.00\n"},{month:"2027-03-01"},
    {employee_id:user},{state:"closed"}]){
    const {handler}=mock({...body,employee_id:null,state:"ready",amount:"1200.01",...shape});
    assert.equal((await handler(ask())).status,503);
  }
  const sql=readFileSync(new URL("../supabase/drafts/20261213_company_monthly_target_review_gateway.sql.draft",import.meta.url),"utf8");
  assert.match(sql,/stable\s*security definer\s*set search_path=''[\s\S]*auth\.uid\(\)[\s\S]*private\.read_company_monthly_target_review/);
  assert.doesNotMatch(sql,/grant execute|save_reviewed_company_monthly_target/);
  assert.match(sql,/revoke all[\s\S]*from public,anon,authenticated,service_role/);
});
