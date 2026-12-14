import {test} from "node:test";
import assert from "node:assert/strict";
import {prepareCompanyTeamMemberAssignment} from "../platform/company-team-member-assignment.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const company=id(1), other=id(2), team=id(3), user=id(4), employee=id(5);
function fixture({role="owner",late=false,lost=false,duplicate=false}={}){
  const active={ok:true,actor:{company_id:company,user_id:user,role},company:{id:company,name:"North"}};
  const state={authStatus:"authenticated",userId:user,company:{active},gate:{allowed:true,decision:"open_dashboard",companyId:company,role}};
  const calls=[];
  const provider={enabled:true,getSnapshot:()=>state};
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:user},access_token:"fixture"}}};}},
    functions:{async invoke(action,{body,headers}){
      assert.equal(headers.Authorization,"Bearer fixture");
      calls.push([action,body]);
      if(action==="company-member-admin-directory")return {data:{success:true,company_id:company,employees:[
        {id:employee,active:true,full_name:"Employee A",employee_code:"STAFF01"},
        {id:id(6),active:false,full_name:"Inactive employee",employee_code:"STAFF02"},
      ]}};
      assert.equal(action,"company-team-manage");
      if(late)state.gate.companyId=other;
      if(lost)return {error:Error("missing")};
      if(duplicate)return {error:{context:new Response(JSON.stringify({code:"ALREADY_ASSIGNED"}),{status:409})}};
      return {data:{success:true,assignment:{id:id(7),company_id:company,team_id:team,user_id:employee,
        company_role:"member",team_role:"member",status:"active"}}};
    }}
  };
  return {options:{provider,supabase,team:{company_id:company,id:team,name:"Support"}},calls,state};
}
test("assigns a verified active ordinary member to exactly the reviewed team",async()=>{
  const f=fixture();
  const x=await prepareCompanyTeamMemberAssignment(f.options);
  assert.deepEqual(x.choices,[{id:employee,label:"Employee A · STAFF01"}]);
  await assert.rejects(x.assign(id(6)));
  assert.equal(f.calls.length,1);
  assert.equal(await x.assign(employee),"confirmed");
  assert.deepEqual(f.calls.at(-1),["company-team-manage",{
    action:"assign_member",company_id:company,team_id:team,user_id:employee,team_role:"member",
  }]);
});
test("prevents a non-admin or mismatched team context before the directory read",async()=>{
  for(const f of [fixture({role:"team_leader"}),fixture()]){
    if(f.state.gate.role==="owner")f.options.team.company_id=other;
    await assert.rejects(prepareCompanyTeamMemberAssignment(f.options));
    assert.equal(f.calls.length,0);
  }
});
test("reports duplicate separately and propagates uncertain writes without retry",async()=>{
  const dup=fixture({duplicate:true}),lost=fixture({lost:true});
  assert.equal(await (await prepareCompanyTeamMemberAssignment(dup.options)).assign(employee),"existing");
  assert.equal(await (await prepareCompanyTeamMemberAssignment(lost.options)).assign(employee),"uncertain");
  assert.equal(lost.calls.length,2);
});
test("drops late receipts and prevents any later write when workspace changes",async()=>{
  const f=fixture({late:true}),prepared=await prepareCompanyTeamMemberAssignment(f.options);
  assert.equal(await prepared.assign(employee),null);
  assert.equal(await prepared.assign(employee),null);
  assert.equal(f.calls.length,2);
});
