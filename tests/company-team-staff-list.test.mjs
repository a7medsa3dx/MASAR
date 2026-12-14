import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCompanyTeamStaff } from "../platform/company-team-staff-list.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const company=id(1), other=id(2), user=id(3), team=id(4), employee=id(5);
function fixture({role="owner", rows, directory, onRead, sessionUser=user}={}){
  const active={ok:true,company:{id:company},actor:{company_id:company,user_id:user,role}};
  const state={authStatus:"authenticated",userId:user,company:{active},gate:{allowed:true,decision:"open_dashboard",companyId:company,role}};
  const provider={enabled:true,getSnapshot:()=>state};
  const calls=[];
  const supabase={
    auth:{async getSession(){return {data:{session:{user:{id:sessionUser},access_token:"fixture"}}};}},
    from(table){
      assert.equal(table,"company_team_memberships");
      const filter={};calls.push(filter);
      return {select(columns){assert.equal(columns,"company_id,team_id,user_id");return this;},
        eq(k,v){filter[k]=v;return this;},order(){return this;},async range(from,to){
          await onRead?.(state);
          assert.deepEqual(filter,{company_id:company,team_id:team,status:"active",team_role:"member"});
          assert.deepEqual([from,to],[0,25]);
          return {data:rows??[{company_id:company,team_id:team,user_id:employee}]};
        }};
    },
    functions:{async invoke(which,{body,headers}) {
      assert.equal(which,"company-member-admin-directory");
      assert.deepEqual(body,{company_id:company});
      assert.equal(headers.Authorization,"Bearer fixture");
      calls.push("directory");
      return {data:directory??{success:true,company_id:company,employees:[
        {id:employee,active:true,full_name:"Support employee",username:"hidden",job_title:"hidden"},
        {id:id(6),active:true,full_name:"Unassigned person"},
      ]}};
    }}
  };
  return {calls,options:{provider,supabase,teamId:team,companyId:company}};
}

test("projects only assigned active staff names for a selected company and team",async()=>{
  const {options}=fixture();
  const out=await loadCompanyTeamStaff(options);
  assert.deepEqual(out.names,["Support employee"]);
  assert.equal(out.hasNext,false);
});
test("does not show suspended or unmatched directory rows",async()=>{
  const {options}=fixture({directory:{success:true,company_id:company,employees:[
    {id:employee,active:false,full_name:"Former active member"}]}});
  assert.deepEqual((await loadCompanyTeamStaff(options)).names,[]);
});
test("empty team does not load the private directory",async()=>{
  const {options,calls}=fixture({rows:[]});
  assert.deepEqual((await loadCompanyTeamStaff(options)).names,[]);
  assert.equal(calls.length,1);
});
test("denies inappropriate role or mismatched session before querying",async()=>{
  for(const config of [{role:"team_leader"},{sessionUser:id(999)}]){
    const {options,calls}=fixture(config);
    await assert.rejects(loadCompanyTeamStaff(options));
    assert.deepEqual(calls,[]);
  }
});
test("drops a late request and never loads the directory after changing workspace",async()=>{
  const {options,calls}=fixture({onRead:state=>{state.gate.companyId=other;}});
  assert.equal(await loadCompanyTeamStaff(options),null);
  assert.equal(calls.length,1);
});
test("fails closed if the backend returns a different team or directory company",async()=>{
  const a=fixture({rows:[{company_id:company,team_id:id(10),user_id:employee}]});
  await assert.rejects(loadCompanyTeamStaff(a.options));
  assert.equal(a.calls.length,1);
  const b=fixture({directory:{success:true,company_id:other,employees:[]}});
  await assert.rejects(loadCompanyTeamStaff(b.options));
});
