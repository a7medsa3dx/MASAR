import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildCompanyMonthlyTargetSave} from "../supabase/functions/company-monthly-target-save/handler.mjs";

const company="10000000-0000-4000-8000-000000000001",user="20000000-0000-4000-8000-000000000002";
const origin="https://fixture-preview.example.test",date="2027-01-01",number="999999999999.99";
const body={company_id:company,month:date,employee_id:null,expected_amount:null,proposed_amount:number,confirmed:true};
const reply={company_id:company,month:date,employee_id:null,amount:number,changed:true};

const ask=(data=body,site=origin)=>new Request(origin+"/test",{method:"POST",headers:{Origin:site,Authorization:"Bearer fixture"},body:JSON.stringify(data)});
function setup(result={data:reply}){
  let calls=0;
  const handler=buildCompanyMonthlyTargetSave({enabled:()=>true,origin,
    getAuth:()=>({getUser:async token=>{
      assert.equal(token,"fixture");
      return {data:{user:{id:user,is_anonymous:false,email_confirmed_at:date}}};
    }}),
    getUserClient:token=>({rpc:async(name,args)=>{
      calls++;
      assert.equal(token,"fixture");assert.equal(name,"save_reviewed_company_target");
      assert.deepEqual(args,{p_company:company,p_month:date,p_employee:null,p_expected:null,p_proposed:number,p_confirmed:true});
      return result;
    }})});
  return {handler,calls:()=>calls};
}

test("separate target save requires deliberate confirmation and sends exact decimal strings",async()=>{
  const {handler,calls}=setup();
  const off=buildCompanyMonthlyTargetSave({origin,getAuth:()=>assert.fail("default off")});
  assert.equal((await off(ask())).status,403);
  assert.equal((await handler(ask(body,"https://wrong.example.test"))).status,403);
  for(const change of [{confirmed:false},{expected_amount:0},{expected_amount:"0.00"},{proposed_amount:1},
    {proposed_amount:"1.01\n"},{proposed_amount:"1e4"},{employee_id:"not an id"},{month:"2027-01-02"},{actor_id:user}]){
    assert.equal((await handler(ask({...body,...change}))).status,400);
  }
  assert.equal(calls(),0);
  const r=await handler(ask());
  assert.equal(r.status,200);assert.deepEqual(await r.json(),reply);
  assert.equal(calls(),1);
});

test("stale and malformed receipts fail closed without retry, and no execution grant ships",async()=>{
  const {handler,calls}=setup({error:{code:"PT409"}});
  const conflict=await handler(ask());assert.equal(conflict.status,409);
  assert.deepEqual(await conflict.json(),{code:"TARGET_REVIEW_REQUIRED"});assert.equal(calls(),1);
  for(const change of [{changed:false},{amount:"1.00"},{employee_id:user},{month:"2027-02-01"}]){
    assert.equal((await setup({data:{...reply,...change}}).handler(ask())).status,503);
  }
  const sql=readFileSync(new URL("../supabase/drafts/20261213_company_monthly_target_save_gateway.sql.draft",import.meta.url),"utf8");
  assert.match(sql,/security definer\s*set search_path=''[\s\S]*auth\.uid\(\)[\s\S]*private\.save_reviewed_company_monthly_target/);
  assert.match(sql,/revoke all[\s\S]*from public,anon,authenticated,service_role/);
  assert.doesNotMatch(sql,/grant execute|delete from|insert into public|update public/);
  assert.match(sql,/if changed then\s*insert into private\.company_target_change_audit/);
  assert.match(sql,/before update or delete or truncate on private\.company_target_change_audit/);
  assert.match(sql,/revoke all on private\.company_target_change_audit from public,anon,authenticated,service_role/);
});
